import { roundHalala, isSameActor, logAudit } from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { postJournalEntry } from "../../services/journal-posting";
import { recomputeSalesOrderProcurementStatus } from "../commercial/material-trading.service";

function transferError(
  message: string,
  httpStatus: number,
  code?: string,
  extra?: Record<string, any>
): never {
  const err: any = new Error(message);
  err.httpStatus = httpStatus;
  err.statusCode = httpStatus;
  if (code) err.code = code;
  if (extra) Object.assign(err, extra);
  throw err;
}

async function getInventoryAndTransitAccounts(tx: any) {
  const [invAcc, transitAcc] = await Promise.all([
    AccountingAutomationService.getOrCreateAccount(
      {
        code: "1300",
        name: "Materials & Spare Parts Inventory",
        nameAr: "مخزون المواد وقطع الغيار",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      tx
    ),
    AccountingAutomationService.getOrCreateAccount(
      {
        code: "1310",
        name: "Inventory in Transit",
        nameAr: "المخزون في الطريق (تحويلات بين المستودعات)",
        type: "ASSET",
        category: "CURRENT_ASSETS",
      },
      tx
    ),
  ]);

  if (!invAcc.isActive || !transitAcc.isActive) {
    transferError(
      "Required inventory GL accounts (1300 Inventory and 1310 Inventory in Transit) must be active.",
      409,
      "INACTIVE_GL_ACCOUNT"
    );
  }
  return { invAcc, transitAcc };
}

/**
 * Step 1: Dispatch a two-step inter-warehouse stock transfer.
 *
 * - Drops source warehouse quantity (WAC of remaining source stock stays unchanged).
 * - Creates a StockTransfer in status `DISPATCHED` and a StockInTransit record with
 *   `inTransitQuantity = qty` at the source warehouse's frozen WAC (`unitCost`).
 * - Posts balanced GL: Dr 1310 Inventory in Transit / Cr 1300 Inventory at source WAC.
 * - Does NOT raise destination warehouse stock or reserve against a linked Sales Order yet.
 */
export async function dispatchStockTransferTx(
  tx: any,
  params: {
    transferCode: string;
    materialId: string;
    fromWarehouseId: string;
    toWarehouseId: string;
    quantity: number;
    batchNumber?: string | null;
    serialNumber?: string | null;
    notes?: string | null;
    salesOrderId?: string | null;
    salesOrderItemId?: string | null;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const {
    transferCode,
    materialId,
    fromWarehouseId,
    toWarehouseId,
    quantity,
    batchNumber,
    serialNumber,
    notes,
    salesOrderId,
    salesOrderItemId,
    actor,
    role,
  } = params;

  const qty = roundHalala(Number(quantity));
  if (!Number.isFinite(qty) || qty <= 0) {
    transferError("Transfer quantity must be a positive number.", 400, "INVALID_QUANTITY");
  }
  if (fromWarehouseId === toWarehouseId) {
    transferError("Source and destination warehouses must be different.", 400, "SAME_WAREHOUSE");
  }

  const now = new Date();
  await AccountingAutomationService.assertAccountingPeriodOpen(now, tx);

  const [fromWh, toWh] = await Promise.all([
    tx.warehouse.findUnique({ where: { id: String(fromWarehouseId) } }),
    tx.warehouse.findUnique({ where: { id: String(toWarehouseId) } }),
  ]);
  if (!fromWh || !fromWh.isActive) {
    transferError(
      "Source warehouse does not exist or is inactive.",
      !fromWh ? 404 : 400,
      !fromWh ? "WAREHOUSE_NOT_FOUND" : "INACTIVE_WAREHOUSE"
    );
  }
  if (!toWh || !toWh.isActive) {
    transferError(
      "Destination warehouse does not exist or is inactive.",
      !toWh ? 404 : 400,
      !toWh ? "WAREHOUSE_NOT_FOUND" : "INACTIVE_WAREHOUSE"
    );
  }

  // Acquire write lock on material row for serializable consistency
  await tx.material.updateMany({ where: { id: materialId }, data: { id: materialId } });
  const material = await tx.material.findUnique({ where: { id: materialId } });
  if (!material) {
    transferError("Material item not found.", 404, "MATERIAL_NOT_FOUND");
  }

  const sourceStock = await tx.warehouseStock.findUnique({
    where: { warehouseId_materialId: { warehouseId: fromWarehouseId, materialId } },
  });
  const sourceAvailable = sourceStock
    ? roundHalala(Number(sourceStock.quantity || 0) - Number(sourceStock.reservedQuantity || 0))
    : 0;
  if (sourceAvailable + 0.0001 < qty) {
    transferError(
      `Insufficient available stock in source warehouse ${fromWh.code}. Available: ${sourceAvailable}, Requested: ${qty}.`,
      409,
      "INSUFFICIENT_STOCK"
    );
  }

  // Validate optional Sales Order & Sales Order Line linkage
  let resolvedSalesOrderId: string | null = salesOrderId ? String(salesOrderId) : null;
  let resolvedSalesOrderItemId: string | null = salesOrderItemId ? String(salesOrderItemId) : null;
  let linkedSo: any = null;

  if (resolvedSalesOrderItemId) {
    const soItem = await tx.salesOrderItem.findUnique({
      where: { id: resolvedSalesOrderItemId },
      include: { salesOrder: true },
    });
    if (!soItem) {
      transferError("Linked Sales Order line not found.", 404, "SALES_ORDER_ITEM_NOT_FOUND");
    }
    if (soItem.materialId && soItem.materialId !== materialId) {
      transferError(
        "Linked Sales Order line does not match the transferred material.",
        400,
        "MATERIAL_MISMATCH"
      );
    }
    if (resolvedSalesOrderId && soItem.salesOrderId !== resolvedSalesOrderId) {
      transferError(
        "Linked Sales Order line does not belong to the specified Sales Order.",
        400,
        "SALES_ORDER_MISMATCH"
      );
    }
    resolvedSalesOrderId = soItem.salesOrderId;
    linkedSo = soItem.salesOrder;
  } else if (resolvedSalesOrderId) {
    linkedSo = await tx.salesOrder.findUnique({
      where: { id: resolvedSalesOrderId },
      include: { items: true },
    });
    if (!linkedSo) {
      transferError("Linked Sales Order not found.", 404, "SALES_ORDER_NOT_FOUND");
    }
    // Auto-bind to matching Sales Order line if a single line with shortage matches this material
    const matchingLines = (linkedSo.items || []).filter(
      (it: any) =>
        it.materialId === materialId &&
        Number(it.quantity || 0) -
          Math.max(0, Number(it.deliveredQuantity || 0) - Number(it.returnedQuantity || 0)) -
          Number(it.reservedQuantity || 0) >
          0.0001
    );
    if (matchingLines.length === 1) {
      resolvedSalesOrderItemId = matchingLines[0].id;
    }
  }

  const unitCost = roundHalala(Number(sourceStock!.avgUnitCost || material.unitCost || 0));
  const transferValue = roundHalala(qty * unitCost);

  // Drop source warehouse on-hand quantity (destination is NOT touched until receive!)
  await tx.warehouseStock.update({
    where: { id: sourceStock!.id },
    data: { quantity: roundHalala(Number(sourceStock!.quantity) - qty) },
  });

  const created = await tx.stockTransfer.create({
    data: {
      code: transferCode,
      salesOrderId: resolvedSalesOrderId,
      salesOrderItemId: resolvedSalesOrderItemId,
      materialId,
      fromWarehouseId,
      toWarehouseId,
      quantity: qty,
      unitCost,
      receivedQuantity: 0,
      discrepancyQuantity: 0,
      batchNumber: batchNumber || null,
      serialNumber: serialNumber || null,
      status: "DISPATCHED",
      notes: notes || (linkedSo ? `Transfer dispatched for Sales Order ${linkedSo.code}` : null),
      createdBy: actor?.email || actor?.name || role,
      dispatchedById: actor?.id ? String(actor.id) : null,
      dispatchedAt: now,
    },
    include: {
      material: true,
      fromWarehouse: true,
      toWarehouse: true,
      salesOrder: { select: { id: true, code: true, status: true } },
      salesOrderItem: { select: { id: true, description: true, quantity: true, reservedQuantity: true } },
    },
  });

  // Create StockInTransit row
  const inTransit = await tx.stockInTransit.create({
    data: {
      transferId: created.id,
      materialId,
      fromWarehouseId,
      toWarehouseId,
      dispatchedQuantity: qty,
      inTransitQuantity: qty,
      receivedQuantity: 0,
      unitCost,
      status: "IN_TRANSIT",
    },
  });

  // Post GL: Dr 1310 Inventory in Transit / Cr 1300 Materials Inventory at source WAC
  let journalEntry: any = null;
  if (transferValue > 0) {
    const { invAcc, transitAcc } = await getInventoryAndTransitAccounts(tx);
    const jvCode = await AccountingAutomationService.generateJvCode("JV-TRD", tx);
    journalEntry = await postJournalEntry(tx, {
      code: jvCode,
      entryDate: now,
      description: `Stock Transfer Dispatch ${transferCode}: ${qty} ${material.unit} of ${material.code} (${fromWh.code} -> ${toWh.code})`,
      referenceType: "STOCK_TRANSFER_DISPATCH",
      referenceId: created.id,
      lines: [
        {
          accountId: transitAcc.id,
          debit: transferValue,
          credit: 0,
          description: `Debit Inventory in Transit (1310) for ${transferCode} (${qty} @ SAR ${unitCost.toFixed(2)})`,
        },
        {
          accountId: invAcc.id,
          debit: 0,
          credit: transferValue,
          description: `Credit Materials Inventory (1300) dispatched from ${fromWh.code} for ${transferCode}`,
        },
      ],
      actor: actor || role,
      auditDetails: `Dispatched Stock Transfer ${transferCode} (${fromWh.code} -> ${toWh.code}): Dr 1310 / Cr 1300 SAR ${transferValue.toFixed(2)}.`,
    });

    await tx.stockTransfer.update({
      where: { id: created.id },
      data: { dispatchJournalEntryId: journalEntry.id },
    });
  }

  await tx.materialMovement.create({
    data: {
      code: `MOV-TOUT-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
      materialId,
      warehouseId: fromWarehouseId,
      type: "TRANSFER_OUT",
      quantity: qty,
      unitCost,
      journalEntryId: journalEntry?.id || null,
      batchNumber: batchNumber || null,
      serialNumber: serialNumber || null,
      reference: transferCode,
      notes: `Dispatched in-transit to ${toWh.code}`,
      createdBy: actor?.email || role,
    },
  });

  if (resolvedSalesOrderId) {
    await recomputeSalesOrderProcurementStatus(resolvedSalesOrderId, tx);
  }

  await logAudit(
    "DISPATCH",
    "StockTransfer",
    created.id,
    `Dispatched ${qty} ${material.unit} of ${material.code} from ${fromWh.code} to ${toWh.code} (In-Transit @ SAR ${unitCost.toFixed(2)}, total SAR ${transferValue.toFixed(2)})`,
    actor || role,
    tx
  );

  return {
    ...created,
    dispatchJournalEntryId: journalEntry?.id || null,
    inTransitItems: [inTransit],
    journalEntry,
  };
}

/**
 * Step 2: Receive a dispatched inter-warehouse transfer at the destination warehouse.
 *
 * - Enforces SoD: receiver must be a different user from the dispatcher UNLESS role === "Admin".
 * - Rejects over-receipt (`receivedQuantity > inTransitQuantity`) with 400 OVER_RECEIPT_NOT_ALLOWED.
 * - Increases destination warehouse quantity and blends WAC with the transfer's frozen unitCost.
 * - Posts balanced GL: Dr 1300 Materials Inventory / Cr 1310 Inventory in Transit for received value.
 * - Short receipt leaves the difference in `IN_TRANSIT_DISCREPANCY` (still held in 1310) awaiting
 *   Finance-approved write-off or re-dispatch.
 * - Auto-reserves received quantity to linked Sales Order / Sales Order line if linked.
 */
export async function receiveStockTransferTx(
  tx: any,
  params: {
    transferId: string;
    receivedQuantity?: number;
    lines?: Array<{ materialId?: string | null; receivedQuantity: number }>;
    notes?: string | null;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { transferId, receivedQuantity, lines, notes, actor, role } = params;

  // Lock transfer row
  await tx.stockTransfer.updateMany({ where: { id: transferId }, data: { id: transferId } });
  const transfer = await tx.stockTransfer.findUnique({
    where: { id: transferId },
    include: {
      material: true,
      fromWarehouse: true,
      toWarehouse: true,
      salesOrder: { include: { items: true } },
      salesOrderItem: true,
      inTransitItems: true,
    },
  });

  if (!transfer) {
    transferError("Stock transfer not found.", 404, "TRANSFER_NOT_FOUND");
  }
  if (transfer.status !== "DISPATCHED") {
    transferError(
      `Stock transfer ${transfer.code} is in '${transfer.status}' status and cannot be received (must be DISPATCHED).`,
      409,
      "TRANSFER_NOT_DISPATCHED"
    );
  }

  // SoD: dispatcher cannot receive their own transfer unless the user is Admin
  const isAdmin = role === "Admin";
  const sameDispatcher =
    (Boolean(transfer.dispatchedById) && Boolean(actor?.id) && String(transfer.dispatchedById) === String(actor.id)) ||
    isSameActor(transfer.createdBy, actor, role);
  if (!isAdmin && sameDispatcher) {
    transferError(
      "Separation of Duties violation: the user who dispatched this stock transfer cannot receive it (unless Admin).",
      403,
      "SOD_VIOLATION"
    );
  }

  const inTransit = transfer.inTransitItems.find((row: any) => row.materialId === transfer.materialId);
  if (!inTransit || Number(inTransit.inTransitQuantity || 0) <= 0) {
    transferError(
      `Stock transfer ${transfer.code} has no remaining in-transit quantity to receive.`,
      409,
      "NO_IN_TRANSIT_QUANTITY"
    );
  }

  // Resolve received quantity from either `receivedQuantity` or per-line `lines`
  let resolvedReceivedQty: number;
  if (Array.isArray(lines) && lines.length > 0) {
    const matchedLine = lines.find(
      (l) => !l.materialId || String(l.materialId) === String(transfer.materialId)
    );
    if (!matchedLine) {
      transferError(
        `No received line matched material ${transfer.material.code} on transfer ${transfer.code}.`,
        400,
        "MATERIAL_LINE_MISMATCH"
      );
    }
    resolvedReceivedQty = roundHalala(Number(matchedLine.receivedQuantity));
  } else {
    resolvedReceivedQty = roundHalala(Number(receivedQuantity));
  }

  if (!Number.isFinite(resolvedReceivedQty) || resolvedReceivedQty <= 0) {
    transferError("Received quantity must be a positive number.", 400, "INVALID_RECEIVED_QUANTITY");
  }

  const expectedInTransitQty = roundHalala(Number(inTransit.inTransitQuantity));
  if (resolvedReceivedQty > expectedInTransitQty + 0.0001) {
    transferError(
      `Over-receipt rejected: received quantity (${resolvedReceivedQty}) exceeds in-transit quantity (${expectedInTransitQty}) for transfer ${transfer.code}.`,
      400,
      "OVER_RECEIPT_NOT_ALLOWED",
      { expectedQuantity: expectedInTransitQty, receivedQuantity: resolvedReceivedQty }
    );
  }

  const now = new Date();
  await AccountingAutomationService.assertAccountingPeriodOpen(now, tx);

  // Lock material row
  await tx.material.updateMany({ where: { id: transfer.materialId }, data: { id: transfer.materialId } });

  const unitCost = roundHalala(Number(inTransit.unitCost || transfer.unitCost || 0));
  const receivedValue = roundHalala(resolvedReceivedQty * unitCost);
  const discrepancyQty = roundHalala(Math.max(0, expectedInTransitQty - resolvedReceivedQty));
  const hasDiscrepancy = discrepancyQty > 0.0001;

  // Auto-reserve for linked Sales Order / Sales Order Item upon physical receipt
  let allocForSo = 0;
  if (transfer.salesOrderId && transfer.salesOrder) {
    const linkedSo = transfer.salesOrder;
    if (!linkedSo.warehouseId || linkedSo.warehouseId === transfer.toWarehouseId) {
      let remainingToAllocate = resolvedReceivedQty;
      const orderedItems = [...(linkedSo.items || [])].sort((a: any, b: any) => {
        if (transfer.salesOrderItemId) {
          if (a.id === transfer.salesOrderItemId) return -1;
          if (b.id === transfer.salesOrderItemId) return 1;
        }
        return 0;
      });
      for (const soItem of orderedItems) {
        if (soItem.materialId !== transfer.materialId || remainingToAllocate <= 0.0001) continue;
        // If explicitly linked to a single salesOrderItemId, reserve only on that line
        if (transfer.salesOrderItemId && soItem.id !== transfer.salesOrderItemId) continue;
        const netDelivered = Math.max(0, Number(soItem.deliveredQuantity || 0) - Number(soItem.returnedQuantity || 0));
        const need = Math.max(
          0,
          roundHalala(
            Number(soItem.quantity || 0) -
              netDelivered -
              Number(soItem.reservedQuantity || 0)
          )
        );
        const take = roundHalala(Math.min(remainingToAllocate, need));
        if (take > 0) {
          allocForSo = roundHalala(allocForSo + take);
          remainingToAllocate = roundHalala(remainingToAllocate - take);
          await tx.salesOrderItem.update({
            where: { id: soItem.id },
            data: { reservedQuantity: { increment: take } },
          });
        }
      }
    }
  }

  // Update destination warehouse stock & blend WAC with transfer unitCost
  const destStock = await tx.warehouseStock.findUnique({
    where: {
      warehouseId_materialId: {
        warehouseId: transfer.toWarehouseId,
        materialId: transfer.materialId,
      },
    },
  });

  let previousDestWac: number | null = null;
  let newDestWac: number = unitCost;
  if (destStock) {
    const prevQty = Number(destStock.quantity || 0);
    previousDestWac = Number(destStock.avgUnitCost || 0);
    const newQty = roundHalala(prevQty + resolvedReceivedQty);
    newDestWac =
      newQty > 0
        ? roundHalala((prevQty * previousDestWac + resolvedReceivedQty * unitCost) / newQty)
        : unitCost;
    await tx.warehouseStock.update({
      where: { id: destStock.id },
      data: {
        quantity: newQty,
        avgUnitCost: newDestWac,
        ...(allocForSo > 0 ? { reservedQuantity: { increment: allocForSo } } : {}),
        ...(transfer.batchNumber ? { batchNumber: transfer.batchNumber } : {}),
        ...(transfer.serialNumber ? { serialNumber: transfer.serialNumber } : {}),
      },
    });
  } else {
    await tx.warehouseStock.create({
      data: {
        warehouseId: transfer.toWarehouseId,
        materialId: transfer.materialId,
        quantity: resolvedReceivedQty,
        reservedQuantity: allocForSo,
        avgUnitCost: unitCost,
        batchNumber: transfer.batchNumber || null,
        serialNumber: transfer.serialNumber || null,
      },
    });
  }

  // Post GL: Dr 1300 Materials Inventory / Cr 1310 Inventory in Transit for received value
  let journalEntry: any = null;
  if (receivedValue > 0) {
    const { invAcc, transitAcc } = await getInventoryAndTransitAccounts(tx);
    const jvCode = await AccountingAutomationService.generateJvCode("JV-TRR", tx);
    const priorReceiptJes = await tx.journalEntry.count({
      where: {
        referenceType: "STOCK_TRANSFER_RECEIVE",
        referenceId: { startsWith: transfer.id },
      },
    });
    const receiveReferenceId =
      priorReceiptJes === 0 ? transfer.id : `${transfer.id}:rcv:${priorReceiptJes + 1}`;
    journalEntry = await postJournalEntry(tx, {
      code: jvCode,
      entryDate: now,
      description: `Stock Transfer Receipt ${transfer.code}: ${resolvedReceivedQty} ${transfer.material.unit} of ${transfer.material.code} received at ${transfer.toWarehouse.code}`,
      referenceType: "STOCK_TRANSFER_RECEIVE",
      referenceId: receiveReferenceId,
      lines: [
        {
          accountId: invAcc.id,
          debit: receivedValue,
          credit: 0,
          description: `Debit Materials Inventory (1300) received at ${transfer.toWarehouse.code} for ${transfer.code} (${resolvedReceivedQty} @ SAR ${unitCost.toFixed(2)})`,
        },
        {
          accountId: transitAcc.id,
          debit: 0,
          credit: receivedValue,
          description: `Credit Inventory in Transit (1310) cleared by receipt of ${transfer.code}`,
        },
      ],
      actor: actor || role,
      auditDetails: `Received Stock Transfer ${transfer.code} at ${transfer.toWarehouse.code}: Dr 1300 / Cr 1310 SAR ${receivedValue.toFixed(2)}${hasDiscrepancy ? ` (shortage ${discrepancyQty} left in IN_TRANSIT_DISCREPANCY)` : ""}.`,
    });
  }

  const cumulativeReceivedQty = roundHalala(Number(transfer.receivedQuantity || 0) + resolvedReceivedQty);
  const nextStatus = hasDiscrepancy ? "IN_TRANSIT_DISCREPANCY" : "RECEIVED";

  await tx.stockInTransit.update({
    where: { id: inTransit.id },
    data: {
      inTransitQuantity: discrepancyQty,
      receivedQuantity: cumulativeReceivedQty,
      status: hasDiscrepancy ? "IN_TRANSIT_DISCREPANCY" : "RECEIVED",
    },
  });

  const updatedTransfer = await tx.stockTransfer.update({
    where: { id: transfer.id },
    data: {
      status: nextStatus,
      receivedQuantity: cumulativeReceivedQty,
      discrepancyQuantity: discrepancyQty,
      receivedById: actor?.id ? String(actor.id) : null,
      receivedBy: actor?.email || actor?.name || role,
      receivedAt: now,
      receiveJournalEntryId: journalEntry?.id || transfer.receiveJournalEntryId || null,
      notes: notes
        ? transfer.notes
          ? `${transfer.notes} | Receipt: ${String(notes).trim()}`
          : String(notes).trim()
        : transfer.notes,
    },
    include: {
      material: true,
      fromWarehouse: true,
      toWarehouse: true,
      salesOrder: { select: { id: true, code: true, status: true } },
      salesOrderItem: { select: { id: true, description: true, quantity: true, reservedQuantity: true } },
      inTransitItems: true,
    },
  });

  await tx.materialMovement.create({
    data: {
      code: `MOV-TIN-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
      materialId: transfer.materialId,
      warehouseId: transfer.toWarehouseId,
      type: "TRANSFER_IN",
      quantity: resolvedReceivedQty,
      unitCost,
      journalEntryId: journalEntry?.id || null,
      batchNumber: transfer.batchNumber || null,
      serialNumber: transfer.serialNumber || null,
      reference: transfer.code,
      notes: hasDiscrepancy
        ? `Short receipt from ${transfer.fromWarehouse.code} (${resolvedReceivedQty} received, ${discrepancyQty} in discrepancy)`
        : `Received in full from ${transfer.fromWarehouse.code}`,
      createdBy: actor?.email || role,
    },
  });

  if (transfer.salesOrderId) {
    await recomputeSalesOrderProcurementStatus(transfer.salesOrderId, tx);
  }

  await logAudit(
    "RECEIVE",
    "StockTransfer",
    transfer.id,
    `Received ${resolvedReceivedQty}/${expectedInTransitQty} ${transfer.material.unit} of ${transfer.material.code} at ${transfer.toWarehouse.code} (Status: ${nextStatus}, Destination WAC: SAR ${newDestWac.toFixed(2)}, Reserved for SO: ${allocForSo})`,
    actor || role,
    tx
  );

  return {
    ...updatedTransfer,
    journalEntry,
    reservedForSalesOrder: allocForSo,
    previousDestinationWac: previousDestWac,
    newDestinationWac: newDestWac,
  };
}

/**
 * Step 3: Cancel a dispatched transfer that has not been received yet.
 *
 * - Restores the dispatched quantity back to the source warehouse at the original frozen unitCost.
 * - Zeroes StockInTransit and sets status = CANCELLED.
 * - Posts balanced reversing GL: Dr 1300 Materials Inventory / Cr 1310 Inventory in Transit.
 */
export async function cancelStockTransferTx(
  tx: any,
  params: {
    transferId: string;
    reason?: string | null;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { transferId, reason, actor, role } = params;

  await tx.stockTransfer.updateMany({ where: { id: transferId }, data: { id: transferId } });
  const transfer = await tx.stockTransfer.findUnique({
    where: { id: transferId },
    include: {
      material: true,
      fromWarehouse: true,
      toWarehouse: true,
      inTransitItems: true,
    },
  });

  if (!transfer) {
    transferError("Stock transfer not found.", 404, "TRANSFER_NOT_FOUND");
  }
  if (transfer.status !== "DISPATCHED" || Number(transfer.receivedQuantity || 0) > 0) {
    transferError(
      `Stock transfer ${transfer.code} cannot be cancelled (status: ${transfer.status}, receivedQuantity: ${transfer.receivedQuantity}). Only unreceived DISPATCHED transfers can be cancelled.`,
      409,
      "TRANSFER_NOT_CANCELLABLE"
    );
  }

  const inTransit = transfer.inTransitItems.find((row: any) => row.materialId === transfer.materialId);
  const qtyToReturn = roundHalala(Number(inTransit?.inTransitQuantity ?? transfer.quantity));
  const unitCost = roundHalala(Number(inTransit?.unitCost ?? transfer.unitCost ?? 0));
  const cancelValue = roundHalala(qtyToReturn * unitCost);

  const now = new Date();
  await AccountingAutomationService.assertAccountingPeriodOpen(now, tx);
  await tx.material.updateMany({ where: { id: transfer.materialId }, data: { id: transfer.materialId } });

  // Restore quantity to source warehouse at original frozen unitCost
  const srcStock = await tx.warehouseStock.findUnique({
    where: {
      warehouseId_materialId: {
        warehouseId: transfer.fromWarehouseId,
        materialId: transfer.materialId,
      },
    },
  });

  if (srcStock) {
    const prevQty = Number(srcStock.quantity || 0);
    const prevWac = Number(srcStock.avgUnitCost || 0);
    const restoredQty = roundHalala(prevQty + qtyToReturn);
    const restoredWac =
      restoredQty > 0
        ? roundHalala((prevQty * prevWac + qtyToReturn * unitCost) / restoredQty)
        : unitCost;
    await tx.warehouseStock.update({
      where: { id: srcStock.id },
      data: {
        quantity: restoredQty,
        avgUnitCost: restoredWac,
      },
    });
  } else {
    await tx.warehouseStock.create({
      data: {
        warehouseId: transfer.fromWarehouseId,
        materialId: transfer.materialId,
        quantity: qtyToReturn,
        reservedQuantity: 0,
        avgUnitCost: unitCost,
      },
    });
  }

  // Reversing GL: Dr 1300 Inventory / Cr 1310 Inventory in Transit
  let journalEntry: any = null;
  if (cancelValue > 0) {
    const { invAcc, transitAcc } = await getInventoryAndTransitAccounts(tx);
    const jvCode = await AccountingAutomationService.generateJvCode("JV-TRC", tx);
    journalEntry = await postJournalEntry(tx, {
      code: jvCode,
      entryDate: now,
      description: `Stock Transfer Cancellation ${transfer.code}: return ${qtyToReturn} ${transfer.material.unit} of ${transfer.material.code} to ${transfer.fromWarehouse.code}`,
      referenceType: "STOCK_TRANSFER_CANCEL",
      referenceId: transfer.id,
      lines: [
        {
          accountId: invAcc.id,
          debit: cancelValue,
          credit: 0,
          description: `Debit Materials Inventory (1300) returned to ${transfer.fromWarehouse.code} on cancel of ${transfer.code}`,
        },
        {
          accountId: transitAcc.id,
          debit: 0,
          credit: cancelValue,
          description: `Credit Inventory in Transit (1310) reversed on cancel of ${transfer.code}`,
        },
      ],
      actor: actor || role,
      auditDetails: `Cancelled Stock Transfer ${transfer.code} and returned ${qtyToReturn} units to ${transfer.fromWarehouse.code}: Dr 1300 / Cr 1310 SAR ${cancelValue.toFixed(2)}.`,
    });
  }

  if (inTransit) {
    await tx.stockInTransit.update({
      where: { id: inTransit.id },
      data: {
        inTransitQuantity: 0,
        status: "CANCELLED",
      },
    });
  }

  const cleanReason = reason ? String(reason).trim() : null;
  const cancelledTransfer = await tx.stockTransfer.update({
    where: { id: transfer.id },
    data: {
      status: "CANCELLED",
      cancelledById: actor?.id ? String(actor.id) : null,
      cancelledBy: actor?.email || actor?.name || role,
      cancelledAt: now,
      cancelReason: cleanReason,
      cancelJournalEntryId: journalEntry?.id || null,
    },
    include: {
      material: true,
      fromWarehouse: true,
      toWarehouse: true,
      salesOrder: { select: { id: true, code: true, status: true } },
      salesOrderItem: { select: { id: true, description: true, quantity: true, reservedQuantity: true } },
      inTransitItems: true,
    },
  });

  await tx.materialMovement.create({
    data: {
      code: `MOV-TCAN-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
      materialId: transfer.materialId,
      warehouseId: transfer.fromWarehouseId,
      type: "TRANSFER_CANCEL_RETURN",
      quantity: qtyToReturn,
      unitCost,
      journalEntryId: journalEntry?.id || null,
      reference: transfer.code,
      notes: cleanReason ? `Cancelled transfer returned to source: ${cleanReason}` : "Cancelled transfer returned to source",
      createdBy: actor?.email || role,
    },
  });

  if (transfer.salesOrderId) {
    await recomputeSalesOrderProcurementStatus(transfer.salesOrderId, tx);
  }

  await logAudit(
    "CANCEL",
    "StockTransfer",
    transfer.id,
    `Cancelled dispatched Stock Transfer ${transfer.code}: restored ${qtyToReturn} ${transfer.material.unit} of ${transfer.material.code} to ${transfer.fromWarehouse.code} @ SAR ${unitCost.toFixed(2)}${cleanReason ? ` (Reason: ${cleanReason})` : ""}`,
    actor || role,
    tx
  );

  return {
    ...cancelledTransfer,
    journalEntry,
  };
}

/**
 * Step 4: Resolve an IN_TRANSIT_DISCREPANCY left after a short receipt.
 *
 * - WRITE_OFF (Finance-approved): posts Dr 5080 Inventory Write-Off / Cr 1310 Inventory in Transit,
 *   decrements global Material.quantity, zeroes StockInTransit, closes transfer as RECEIVED.
 * - REDISPATCH: returns the remaining in-transit discrepancy back to DISPATCHED / IN_TRANSIT
 *   so the destination warehouse can receive the remaining units when they arrive.
 */
export async function resolveTransferDiscrepancyTx(
  tx: any,
  params: {
    transferId: string;
    resolution: "WRITE_OFF" | "REDISPATCH";
    reason: string;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { transferId, resolution, reason, actor, role } = params;
  const cleanReason = String(reason || "").trim();

  await tx.stockTransfer.updateMany({ where: { id: transferId }, data: { id: transferId } });
  const transfer = await tx.stockTransfer.findUnique({
    where: { id: transferId },
    include: {
      material: true,
      fromWarehouse: true,
      toWarehouse: true,
      inTransitItems: true,
    },
  });

  if (!transfer) {
    transferError("Stock transfer not found.", 404, "TRANSFER_NOT_FOUND");
  }
  if (transfer.status !== "IN_TRANSIT_DISCREPANCY") {
    transferError(
      `Stock transfer ${transfer.code} is in '${transfer.status}' status and has no open in-transit discrepancy.`,
      409,
      "NO_OPEN_DISCREPANCY"
    );
  }

  const inTransit = transfer.inTransitItems.find((row: any) => row.materialId === transfer.materialId);
  const discrepancyQty = roundHalala(Number(inTransit?.inTransitQuantity || transfer.discrepancyQuantity || 0));
  if (discrepancyQty <= 0.0001) {
    transferError("No remaining discrepancy quantity to resolve.", 409, "NO_OPEN_DISCREPANCY");
  }

  const now = new Date();
  const unitCost = roundHalala(Number(inTransit?.unitCost || transfer.unitCost || 0));

  if (resolution === "WRITE_OFF") {
    // Finance SoD: receiver who reported the shortage cannot self-approve write-off unless Admin
    const isAdmin = role === "Admin";
    if (!isAdmin && transfer.receivedById && actor?.id && String(transfer.receivedById) === String(actor.id)) {
      transferError(
        "Separation of Duties violation: the user who logged the short receipt cannot approve the Finance write-off.",
        403,
        "SOD_VIOLATION"
      );
    }

    await AccountingAutomationService.assertAccountingPeriodOpen(now, tx);
    await tx.material.updateMany({ where: { id: transfer.materialId }, data: { id: transfer.materialId } });

    const writeOffValue = roundHalala(discrepancyQty * unitCost);
    let journalEntry: any = null;
    if (writeOffValue > 0) {
      const { transitAcc } = await getInventoryAndTransitAccounts(tx);
      const writeOffAcc = await AccountingAutomationService.getOrCreateAccount(
        {
          code: "5080",
          name: "Inventory Write-Off & Damaged Returns Expense",
          nameAr: "مصروف شطب المخزون والمرتجعات التالفة",
          type: "EXPENSE",
          category: "COGS",
        },
        tx
      );
      if (!writeOffAcc.isActive) {
        transferError("Account 5080 (Inventory Write-Off Expense) must be active to post discrepancy write-off.", 409, "INACTIVE_GL_ACCOUNT");
      }

      const jvCode = await AccountingAutomationService.generateJvCode("JV-TRW", tx);
      journalEntry = await postJournalEntry(tx, {
        code: jvCode,
        entryDate: now,
        description: `In-Transit Discrepancy Write-Off ${transfer.code}: ${discrepancyQty} ${transfer.material.unit} of ${transfer.material.code}`,
        referenceType: "STOCK_TRANSFER_WRITEOFF",
        referenceId: transfer.id,
        lines: [
          {
            accountId: writeOffAcc.id,
            debit: writeOffValue,
            credit: 0,
            description: `Debit Inventory Write-Off Expense (5080) for ${transfer.code}: ${cleanReason}`,
          },
          {
            accountId: transitAcc.id,
            debit: 0,
            credit: writeOffValue,
            description: `Credit Inventory in Transit (1310) written off for ${transfer.code}`,
          },
        ],
        actor: actor || role,
        auditDetails: `Finance write-off of ${discrepancyQty} units in-transit shortage on ${transfer.code}: Dr 5080 / Cr 1310 SAR ${writeOffValue.toFixed(2)}. Reason: ${cleanReason}`,
      });
    }

    // Reduce global Material.quantity by written-off units
    await tx.material.update({
      where: { id: transfer.materialId },
      data: {
        quantity: roundHalala(Math.max(0, Number(transfer.material.quantity || 0) - discrepancyQty)),
      },
    });

    if (inTransit) {
      await tx.stockInTransit.update({
        where: { id: inTransit.id },
        data: { inTransitQuantity: 0, status: "WRITTEN_OFF" },
      });
    }

    const resolved = await tx.stockTransfer.update({
      where: { id: transfer.id },
      data: {
        status: "RECEIVED",
        discrepancyResolution: "WRITTEN_OFF",
        discrepancyResolvedById: actor?.id ? String(actor.id) : null,
        discrepancyResolvedAt: now,
        discrepancyNotes: cleanReason,
        discrepancyJournalEntryId: journalEntry?.id || null,
      },
      include: {
        material: true,
        fromWarehouse: true,
        toWarehouse: true,
        salesOrder: { select: { id: true, code: true, status: true } },
        salesOrderItem: { select: { id: true, description: true, quantity: true, reservedQuantity: true } },
        inTransitItems: true,
      },
    });

    await tx.materialMovement.create({
      data: {
        code: `MOV-TRW-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
        materialId: transfer.materialId,
        warehouseId: transfer.toWarehouseId,
        type: "ADJUSTMENT",
        quantity: discrepancyQty,
        unitCost,
        journalEntryId: journalEntry?.id || null,
        reference: transfer.code,
        notes: `In-transit discrepancy write-off (${discrepancyQty} units): ${cleanReason}`,
        createdBy: actor?.email || role,
      },
    });

    await logAudit(
      "RESOLVE_DISCREPANCY",
      "StockTransfer",
      transfer.id,
      `Wrote off ${discrepancyQty} units in-transit discrepancy on ${transfer.code} (SAR ${writeOffValue.toFixed(2)}). Reason: ${cleanReason}`,
      actor || role,
      tx
    );

    return { ...resolved, journalEntry };
  }

  // REDISPATCH: re-open remaining in-transit quantity so destination warehouse can receive it upon arrival
  if (inTransit) {
    await tx.stockInTransit.update({
      where: { id: inTransit.id },
      data: { status: "IN_TRANSIT" },
    });
  }

  const redispatched = await tx.stockTransfer.update({
    where: { id: transfer.id },
    data: {
      status: "DISPATCHED",
      discrepancyResolution: "REDISPATCHED",
      discrepancyResolvedById: actor?.id ? String(actor.id) : null,
      discrepancyResolvedAt: now,
      discrepancyNotes: cleanReason,
    },
    include: {
      material: true,
      fromWarehouse: true,
      toWarehouse: true,
      salesOrder: { select: { id: true, code: true, status: true } },
      salesOrderItem: { select: { id: true, description: true, quantity: true, reservedQuantity: true } },
      inTransitItems: true,
    },
  });

  await logAudit(
    "REDISPATCH",
    "StockTransfer",
    transfer.id,
    `Re-dispatched remaining ${discrepancyQty} units of ${transfer.material.code} on ${transfer.code} back to IN_TRANSIT. Reason: ${cleanReason}`,
    actor || role,
    tx
  );

  return { ...redispatched, journalEntry: null };
}
