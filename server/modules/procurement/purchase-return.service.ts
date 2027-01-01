import { roundHalala, logAudit } from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { postJournalEntry } from "../../services/journal-posting";
import { accountingYear } from "../../lib/accounting-date";

function purchaseReturnError(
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

export interface CreatePurchaseReturnInput {
  grnId: string;
  vendorBillId?: string | null;
  reason: string;
  notes?: string | null;
  items: Array<{
    grnItemId: string;
    quantity: number;
    reason?: string | null;
  }>;
  actor: { id?: string; email?: string; name?: string; role?: string };
  role: string;
}

/**
 * Create a Vendor Purchase Return in PENDING_APPROVAL status.
 *
 * Enforces:
 * - GRN must exist with received GrnItems.
 * - Returned quantity per GRN line cannot exceed receivedQuantity minus already returned
 *   (counting both PENDING_APPROVAL and APPROVED purchase returns).
 * - Returned quantity cannot exceed current warehouse on-hand (nor dip below reserved stock)
 *   in the receipt's warehouse.
 */
export async function createPurchaseReturnTx(tx: any, input: CreatePurchaseReturnInput) {
  const { grnId, vendorBillId, reason, notes, items, actor, role } = input;
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) {
    purchaseReturnError("Return reason is required.", 400, "REASON_REQUIRED");
  }
  if (!Array.isArray(items) || items.length === 0) {
    purchaseReturnError("At least one purchase return item is required.", 400, "EMPTY_RETURN_ITEMS");
  }

  // Lock GRN row to prevent concurrent over-return creation
  await tx.grn.updateMany({ where: { id: grnId }, data: { id: grnId } });

  const grn = await tx.grn.findUnique({
    where: { id: grnId },
    include: {
      po: {
        include: {
          vendorBills: {
            where: { status: { in: ["APPROVED", "PAID"] } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
      warehouse: true,
      items: {
        include: {
          poItem: true,
          material: true,
          warehouse: true,
          purchaseReturnItems: {
            where: {
              purchaseReturn: { status: { in: ["PENDING_APPROVAL", "APPROVED"] } },
            },
          },
        },
      },
    },
  });

  if (!grn) {
    purchaseReturnError("GRN not found.", 404, "GRN_NOT_FOUND");
  }

  // Resolve optional vendorBillId or latest posted/paid VendorBill on the PO
  let resolvedVendorBillId: string | null = null;
  if (vendorBillId) {
    const explicitBill = await tx.vendorBill.findUnique({ where: { id: vendorBillId } });
    if (!explicitBill || explicitBill.poId !== grn.poId) {
      purchaseReturnError(
        "Specified vendorBillId does not exist or does not belong to this GRN's Purchase Order.",
        400,
        "INVALID_VENDOR_BILL"
      );
    }
    if (!["APPROVED", "PAID"].includes(explicitBill.status)) {
      purchaseReturnError(
        `Vendor bill ${explicitBill.code} must be APPROVED or PAID to attach to a Purchase Return (current: ${explicitBill.status}).`,
        409,
        "VENDOR_BILL_NOT_POSTED"
      );
    }
    resolvedVendorBillId = explicitBill.id;
  } else if (grn.po?.vendorBills?.length > 0) {
    resolvedVendorBillId = grn.po.vendorBills[0].id;
  }

  const grnItemMap = new Map<string, any>(grn.items.map((it: any) => [it.id, it]));
  const seenGrnItemIds = new Set<string>();

  let totalLandedCost = 0;
  let totalGoodsAmount = 0;

  const preparedItems: Array<{
    grnItemId: string;
    poItemId: string;
    materialId: string | null;
    description: string;
    quantity: number;
    reason: string;
    unitPrice: number;
    landedUnitCost: number;
    totalLandedCost: number;
  }> = [];

  for (const rawItem of items) {
    const grnItem = grnItemMap.get(rawItem.grnItemId);
    if (!grnItem) {
      purchaseReturnError(
        `GRN item '${rawItem.grnItemId}' does not belong to GRN ${grn.code}.`,
        400,
        "INVALID_GRN_ITEM"
      );
    }
    if (seenGrnItemIds.has(grnItem.id)) {
      purchaseReturnError(
        `Duplicate grnItemId '${grnItem.id}' in purchase return request.`,
        400,
        "DUPLICATE_RETURN_ITEM"
      );
    }
    seenGrnItemIds.add(grnItem.id);

    const qty = roundHalala(Number(rawItem.quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      purchaseReturnError("Return quantity must be greater than zero.", 400, "INVALID_QUANTITY");
    }

    const alreadyReturned = roundHalala(
      (grnItem.purchaseReturnItems || []).reduce((sum: number, r: any) => sum + Number(r.quantity || 0), 0)
    );
    const maxFromReceipt = roundHalala(Math.max(0, Number(grnItem.receivedQuantity || 0) - alreadyReturned));
    if (qty > maxFromReceipt + 0.0001) {
      purchaseReturnError(
        `Return quantity (${qty}) exceeds remaining returnable receipt quantity (${maxFromReceipt}) for '${grnItem.poItem?.description || grnItem.id}' (received: ${grnItem.receivedQuantity}, already returned/pending: ${alreadyReturned}).`,
        400,
        "RETURN_QUANTITY_EXCEEDED",
        {
          grnItemId: grnItem.id,
          receivedQuantity: grnItem.receivedQuantity,
          alreadyReturnedQuantity: alreadyReturned,
          maxReturnableQuantity: maxFromReceipt,
          requestedQuantity: qty,
        }
      );
    }

    // Check current on-hand stock in the receipt's warehouse
    const targetWhId = grnItem.warehouseId || grn.warehouseId || null;
    if (grnItem.materialId && grnItem.material?.itemType === "PRODUCT" && targetWhId) {
      const ws = await tx.warehouseStock.findUnique({
        where: {
          warehouseId_materialId: {
            warehouseId: targetWhId,
            materialId: grnItem.materialId,
          },
        },
      });
      const currentOnHand = roundHalala(Number(ws?.quantity || 0));
      const reservedQty = roundHalala(Number(ws?.reservedQuantity || 0));
      const availableQty = roundHalala(Math.max(0, currentOnHand - reservedQty));
      if (qty > currentOnHand + 0.0001 || qty > availableQty + 0.0001) {
        purchaseReturnError(
          `Return quantity (${qty}) exceeds current available warehouse on-hand (${availableQty}, on-hand: ${currentOnHand}, reserved: ${reservedQty}) for '${grnItem.material.code}' in receipt warehouse.`,
          409,
          "INSUFFICIENT_STOCK_FOR_RETURN",
          {
            grnItemId: grnItem.id,
            materialId: grnItem.materialId,
            warehouseId: targetWhId,
            onHandQuantity: currentOnHand,
            reservedQuantity: reservedQty,
            availableQuantity: availableQty,
            requestedQuantity: qty,
          }
        );
      }
    }

    const unitPrice = roundHalala(Number(grnItem.unitPrice || 0));
    const landedUnitCost = roundHalala(Number(grnItem.landedUnitCost || grnItem.unitPrice || 0));
    const lineLandedTotal = roundHalala(qty * landedUnitCost);
    const lineGoodsTotal = roundHalala(qty * unitPrice);

    totalLandedCost = roundHalala(totalLandedCost + lineLandedTotal);
    totalGoodsAmount = roundHalala(totalGoodsAmount + lineGoodsTotal);

    preparedItems.push({
      grnItemId: grnItem.id,
      poItemId: grnItem.poItemId,
      materialId: grnItem.materialId || null,
      description: grnItem.poItem?.description || grnItem.material?.name || "Returned Material",
      quantity: qty,
      reason: String(rawItem.reason || cleanReason).trim(),
      unitPrice,
      landedUnitCost,
      totalLandedCost: lineLandedTotal,
    });
  }

  const code = `PR-${accountingYear()}-${Date.now().toString().slice(-6)}-${Math.random()
    .toString(36)
    .slice(2, 5)
    .toUpperCase()}`;

  const created = await tx.purchaseReturn.create({
    data: {
      code,
      grnId: grn.id,
      purchaseOrderId: grn.poId,
      warehouseId: grn.warehouseId || grn.items[0]?.warehouseId || null,
      supplierName: grn.po.supplierName,
      vendorBillId: resolvedVendorBillId,
      status: "PENDING_APPROVAL",
      reason: cleanReason,
      notes: notes ? String(notes).trim() : null,
      totalLandedCost,
      totalGoodsAmount,
      createdById: actor?.id ? String(actor.id) : String(actor?.email || role),
      items: { create: preparedItems },
    },
    include: {
      grn: { select: { id: true, code: true, receivedDate: true } },
      purchaseOrder: { select: { id: true, code: true, supplierName: true, status: true } },
      warehouse: { select: { id: true, code: true, name: true } },
      vendorBill: { select: { id: true, code: true, vendorBillNo: true, status: true, totalAmount: true } },
      items: { include: { material: true, grnItem: true, poItem: true } },
    },
  });

  await logAudit(
    "CREATE",
    "PurchaseReturn",
    created.id,
    `Created Purchase Return ${created.code} against GRN ${grn.code} (PO ${grn.po.code}, supplier ${grn.po.supplierName}): ${preparedItems.length} line(s), landed cost SAR ${totalLandedCost.toFixed(2)}. Reason: ${cleanReason}`,
    actor || role,
    tx
  );

  return created;
}

/**
 * Approve a Vendor Purchase Return (requires procurement:approve or finance:approve AND a second user).
 *
 * Effects on approval:
 * - Re-checks receipt quantity limits and current warehouse on-hand under lock.
 * - Decrements WarehouseStock.quantity and Material.quantity WITHOUT modifying WarehouseStock.avgUnitCost (Group 5 Rule 3).
 * - Stock leaves inventory (Cr 1300) at the original receipt's landed unit cost (GrnItem.landedUnitCost).
 * - Accounting & Vendor Settlement:
 *   1. No posted VendorBill on the PO -> Dr 2020 GRN Clearing / Cr 1300 Inventory (GRN_CLEARING_REVERSAL).
 *   2. APPROVED (unpaid) VendorBill exists -> creates debitNoteCode (VDN-...) against bill and posts
 *      Dr 2010 Accounts Payable / Cr 1300 Inventory (+ Cr 1050 VAT Input when bill included VAT) (AP_DEBIT_NOTE).
 *   3. PAID VendorBill exists -> creates debitNoteCode (VDN-...) and VendorCreditBalance (VCR-...), posting
 *      Dr 1270 Vendor Credits Receivable / Cr 1300 Inventory (+ Cr 1050 VAT Input when bill included VAT) (VENDOR_CREDIT).
 */
export async function approvePurchaseReturnTx(
  tx: any,
  params: {
    purchaseReturnId: string;
    notes?: string | null;
    entryDate?: Date | string | null;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { purchaseReturnId, notes, entryDate: rawEntryDate, actor, role } = params;
  const entryDate = rawEntryDate ? new Date(rawEntryDate) : new Date();
  if (Number.isNaN(entryDate.getTime())) {
    purchaseReturnError("Invalid entryDate provided.", 400, "INVALID_DATE");
  }

  await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

  // Lock PurchaseReturn row
  await tx.purchaseReturn.updateMany({ where: { id: purchaseReturnId }, data: { id: purchaseReturnId } });

  const pr = await tx.purchaseReturn.findUnique({
    where: { id: purchaseReturnId },
    include: {
      grn: { include: { warehouse: true } },
      purchaseOrder: {
        include: {
          vendorBills: {
            where: { status: { in: ["APPROVED", "PAID"] } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
      warehouse: true,
      vendorBill: true,
      items: {
        include: {
          material: true,
          poItem: true,
          grnItem: {
            include: {
              purchaseReturnItems: {
                where: {
                  purchaseReturnId: { not: purchaseReturnId },
                  purchaseReturn: { status: { in: ["PENDING_APPROVAL", "APPROVED"] } },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!pr) {
    purchaseReturnError("Purchase Return not found.", 404, "PURCHASE_RETURN_NOT_FOUND");
  }
  if (pr.status !== "PENDING_APPROVAL") {
    purchaseReturnError(
      `Purchase Return ${pr.code} cannot be approved from status '${pr.status}'.`,
      409,
      "INVALID_RETURN_STATUS"
    );
  }

  // Strict Segregation of Duties: second approver required
  const actorIdentity = actor?.id ? String(actor.id) : String(actor?.email || "");
  if (actorIdentity && String(pr.createdById) === actorIdentity) {
    purchaseReturnError(
      "Separation of Duties violation: a second approver must approve this Purchase Return.",
      403,
      "SOD_VIOLATION"
    );
  }

  let totalLandedCost = 0;
  let totalGoodsAmount = 0;

  // Validate limits and deduct stock WITHOUT altering WarehouseStock.avgUnitCost
  for (const item of pr.items) {
    const qty = roundHalala(Number(item.quantity));
    const otherReturned = roundHalala(
      (item.grnItem.purchaseReturnItems || []).reduce((sum: number, r: any) => sum + Number(r.quantity || 0), 0)
    );
    const maxFromReceipt = roundHalala(Math.max(0, Number(item.grnItem.receivedQuantity || 0) - otherReturned));
    if (qty > maxFromReceipt + 0.0001) {
      purchaseReturnError(
        `Return quantity (${qty}) exceeds remaining returnable receipt quantity (${maxFromReceipt}) for '${item.description}'.`,
        409,
        "RETURN_QUANTITY_EXCEEDED"
      );
    }

    const landedUnitCost = roundHalala(Number(item.landedUnitCost || item.grnItem.landedUnitCost || 0));
    const unitPrice = roundHalala(Number(item.unitPrice || item.grnItem.unitPrice || 0));
    const lineLandedTotal = roundHalala(qty * landedUnitCost);
    const lineGoodsTotal = roundHalala(qty * unitPrice);

    totalLandedCost = roundHalala(totalLandedCost + lineLandedTotal);
    totalGoodsAmount = roundHalala(totalGoodsAmount + lineGoodsTotal);

    const targetWhId = item.grnItem.warehouseId || pr.warehouseId || pr.grn.warehouseId || null;
    if (item.materialId && item.material?.itemType === "PRODUCT" && targetWhId) {
      await tx.material.updateMany({ where: { id: item.materialId }, data: { id: item.materialId } });

      const ws = await tx.warehouseStock.findUnique({
        where: {
          warehouseId_materialId: {
            warehouseId: targetWhId,
            materialId: item.materialId,
          },
        },
      });
      const currentOnHand = roundHalala(Number(ws?.quantity || 0));
      const reservedQty = roundHalala(Number(ws?.reservedQuantity || 0));
      const availableQty = roundHalala(Math.max(0, currentOnHand - reservedQty));
      if (!ws || qty > currentOnHand + 0.0001 || qty > availableQty + 0.0001) {
        purchaseReturnError(
          `Return quantity (${qty}) exceeds current available warehouse on-hand (${availableQty}, on-hand: ${currentOnHand}, reserved: ${reservedQty}) for '${item.material.code}'.`,
          409,
          "INSUFFICIENT_STOCK_FOR_RETURN"
        );
      }

      // Group 5 Rule 3: issue/return MUST NOT change the WAC (avgUnitCost) of remaining stock
      await tx.warehouseStock.update({
        where: { id: ws.id },
        data: {
          quantity: roundHalala(currentOnHand - qty),
        },
      });

      await tx.material.update({
        where: { id: item.materialId },
        data: {
          quantity: roundHalala(Math.max(0, Number(item.material.quantity || 0) - qty)),
        },
      });

      await tx.materialMovement.create({
        data: {
          code: `MOV-PR-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
          materialId: item.materialId,
          warehouseId: targetWhId,
          type: "PURCHASE_RETURN",
          quantity: qty,
          unitCost: landedUnitCost,
          reference: pr.code,
          notes: `Vendor return against GRN ${pr.grn.code} (PO ${pr.purchaseOrder.code}) @ landed cost SAR ${landedUnitCost.toFixed(2)}: ${item.reason}`,
          createdBy: actor?.email || role,
        },
      });
    }
  }

  // Re-check linked vendor bill (or latest APPROVED / PAID vendor bill on the PO)
  let activeBill = pr.vendorBill && ["APPROVED", "PAID"].includes(pr.vendorBill.status) ? pr.vendorBill : null;
  if (!activeBill && pr.purchaseOrder?.vendorBills?.length > 0) {
    activeBill = pr.purchaseOrder.vendorBills[0];
  }

  let settlementType: "GRN_CLEARING_REVERSAL" | "AP_DEBIT_NOTE" | "VENDOR_CREDIT" = "GRN_CLEARING_REVERSAL";
  let debitNoteCode: string | null = null;
  let totalVatAmount = 0;
  let vendorCreditAmount = 0;

  if (activeBill) {
    debitNoteCode = `VDN-${accountingYear()}-${Date.now().toString().slice(-6)}-${Math.random()
      .toString(36)
      .slice(2, 5)
      .toUpperCase()}`;

    const billSubtotal = Number(activeBill.subtotal || 0);
    const billVat = Number(activeBill.vatAmount || 0);
    if (billSubtotal > 0 && billVat > 0) {
      const effectiveVatRate = billVat / billSubtotal;
      totalVatAmount = roundHalala(Math.min(billVat, totalGoodsAmount * effectiveVatRate));
    }

    if (activeBill.status === "PAID") {
      settlementType = "VENDOR_CREDIT";
      vendorCreditAmount = roundHalala(totalLandedCost + totalVatAmount);
    } else {
      settlementType = "AP_DEBIT_NOTE";
    }
  }

  // Post balanced GL entry
  let journalEntry: any = null;
  if (totalLandedCost > 0) {
    await AccountingAutomationService.ensureChartOfAccounts(tx);
    const [invAcc, grnClearAcc, apAcc, vatInputAcc, vendorCreditAcc] = await Promise.all([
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
          code: "2020",
          name: "GRN Accrual & Unbilled Payables",
          nameAr: "مستحقات استلام المواد وفواتير الموردين غير المصدرة",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        },
        tx
      ),
      AccountingAutomationService.getOrCreateAccount(
        {
          code: "2010",
          name: "Accounts Payable (Trade Vendors)",
          nameAr: "الموردون والذمم الدائنة التجارية",
          type: "LIABILITY",
          category: "CURRENT_LIABILITIES",
        },
        tx
      ),
      AccountingAutomationService.getOrCreateAccount(
        {
          code: "1050",
          name: "VAT Input Tax Receivable (ZATCA)",
          nameAr: "ضريبة القيمة المضافة المدخلات المستردة",
          type: "ASSET",
          category: "CURRENT_ASSETS",
        },
        tx
      ),
      AccountingAutomationService.getOrCreateAccount(
        {
          code: "1270",
          name: "Vendor Credits & Debit Notes Receivable",
          nameAr: "أرصدة دائنة وإشعارات مدينة لدى الموردين",
          type: "ASSET",
          category: "CURRENT_ASSETS",
        },
        tx
      ),
    ]);

    const debitAcc =
      settlementType === "VENDOR_CREDIT"
        ? vendorCreditAcc
        : settlementType === "AP_DEBIT_NOTE"
          ? apAcc
          : grnClearAcc;

    if (!invAcc.isActive || !debitAcc.isActive || (totalVatAmount > 0 && !vatInputAcc.isActive)) {
      purchaseReturnError(
        `Required GL accounts (1300 Inventory, ${debitAcc.code}${totalVatAmount > 0 ? ", 1050 VAT Input" : ""}) must be active.`,
        409,
        "INACTIVE_GL_ACCOUNT"
      );
    }

    const totalDebit = roundHalala(totalLandedCost + totalVatAmount);
    const jvLines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [
      {
        accountId: debitAcc.id,
        debit: totalDebit,
        credit: 0,
        description:
          settlementType === "VENDOR_CREDIT"
            ? `Debit Vendor Credits Receivable (1270) for paid bill ${activeBill.code} return ${pr.code} (${debitNoteCode})`
            : settlementType === "AP_DEBIT_NOTE"
              ? `Debit Accounts Payable (2010) Debit Note ${debitNoteCode} against Vendor Bill ${activeBill.code} for return ${pr.code}`
              : `Debit GRN Clearing (2020) reversal for unbilled Purchase Return ${pr.code} (GRN ${pr.grn.code})`,
      },
      {
        accountId: invAcc.id,
        debit: 0,
        credit: totalLandedCost,
        description: `Credit Inventory (1300) returned to vendor ${pr.supplierName} at receipt landed cost for ${pr.code}`,
      },
    ];

    if (totalVatAmount > 0) {
      jvLines.push({
        accountId: vatInputAcc.id,
        debit: 0,
        credit: totalVatAmount,
        description: `Credit VAT Input (1050) reversal for vendor debit note ${debitNoteCode} (${pr.code})`,
      });
    }

    const jvCode = await AccountingAutomationService.generateJvCode("JV-PR", tx);
    journalEntry = await postJournalEntry(tx, {
      code: jvCode,
      entryDate,
      description: `Purchase Return ${pr.code} (GRN ${pr.grn.code}, PO ${pr.purchaseOrder.code}): ${settlementType}`,
      referenceType: "PURCHASE_RETURN",
      referenceId: pr.id,
      lines: jvLines,
      actor: actor || role,
      auditDetails: `Approved Purchase Return ${pr.code} (${settlementType}): Dr ${debitAcc.code} SAR ${totalDebit.toFixed(2)} / Cr 1300 SAR ${totalLandedCost.toFixed(2)}${totalVatAmount > 0 ? ` + Cr 1050 SAR ${totalVatAmount.toFixed(2)}` : ""}.`,
    });
  }

  // If the vendor bill was already PAID, create a VendorCreditBalance ledger record
  let vendorCredit: any = null;
  if (settlementType === "VENDOR_CREDIT" && activeBill && vendorCreditAmount > 0) {
    const vcrCode = `VCR-${accountingYear()}-${Date.now().toString().slice(-6)}-${Math.random()
      .toString(36)
      .slice(2, 5)
      .toUpperCase()}`;

    vendorCredit = await tx.vendorCreditBalance.create({
      data: {
        code: vcrCode,
        supplierName: pr.supplierName,
        purchaseOrderId: pr.purchaseOrderId,
        vendorBillId: activeBill.id,
        purchaseReturnId: pr.id,
        originalAmount: vendorCreditAmount,
        remainingAmount: vendorCreditAmount,
        vatAmount: totalVatAmount,
        status: "OPEN",
        notes: `Vendor credit balance from Purchase Return ${pr.code} (${debitNoteCode}) on already-paid Vendor Bill ${activeBill.code}.`,
        journalEntryId: journalEntry?.id || null,
        createdById: actor?.id ? String(actor.id) : String(actor?.email || role),
      },
    });

    await logAudit(
      "CREATE",
      "VendorCreditBalance",
      vendorCredit.id,
      `Recorded Vendor Credit Balance ${vendorCredit.code} for ${pr.supplierName}: SAR ${vendorCreditAmount.toFixed(2)} from paid Vendor Bill ${activeBill.code} (${pr.code}).`,
      actor || role,
      tx
    );
  }

  const approved = await tx.purchaseReturn.update({
    where: { id: pr.id },
    data: {
      status: "APPROVED",
      vendorBillId: activeBill?.id || pr.vendorBillId || null,
      totalLandedCost,
      totalGoodsAmount,
      totalVatAmount,
      debitNoteCode,
      vendorCreditAmount,
      settlementType,
      journalEntryId: journalEntry?.id || null,
      approvedById: actor?.id ? String(actor.id) : String(actor?.email || role),
      approvedAt: new Date(),
      approvalNotes: notes ? String(notes).trim() : null,
    },
    include: {
      grn: { select: { id: true, code: true, receivedDate: true } },
      purchaseOrder: { select: { id: true, code: true, supplierName: true, status: true } },
      warehouse: { select: { id: true, code: true, name: true } },
      vendorBill: { select: { id: true, code: true, vendorBillNo: true, status: true, totalAmount: true } },
      vendorCredit: true,
      items: { include: { material: true, grnItem: true, poItem: true } },
    },
  });

  await logAudit(
    "APPROVE",
    "PurchaseReturn",
    pr.id,
    `Approved Purchase Return ${pr.code} (${settlementType}): Inventory Cr 1300 SAR ${totalLandedCost.toFixed(2)}${debitNoteCode ? `, Debit Note ${debitNoteCode}` : ""}${vendorCredit ? `, Vendor Credit ${vendorCredit.code} SAR ${vendorCreditAmount.toFixed(2)}` : ""}.`,
    actor || role,
    tx
  );

  return {
    ...approved,
    journalEntry,
    vendorCredit,
  };
}

/**
 * Reject a PENDING_APPROVAL Vendor Purchase Return (requires second user).
 */
export async function rejectPurchaseReturnTx(
  tx: any,
  params: {
    purchaseReturnId: string;
    reason: string;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { purchaseReturnId, reason, actor, role } = params;
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) {
    purchaseReturnError("Rejection reason is required.", 400, "REASON_REQUIRED");
  }

  await tx.purchaseReturn.updateMany({ where: { id: purchaseReturnId }, data: { id: purchaseReturnId } });
  const pr = await tx.purchaseReturn.findUnique({ where: { id: purchaseReturnId } });
  if (!pr) {
    purchaseReturnError("Purchase Return not found.", 404, "PURCHASE_RETURN_NOT_FOUND");
  }
  if (pr.status !== "PENDING_APPROVAL") {
    purchaseReturnError(
      `Purchase Return ${pr.code} cannot be rejected from status '${pr.status}'.`,
      409,
      "INVALID_RETURN_STATUS"
    );
  }

  const actorIdentity = actor?.id ? String(actor.id) : String(actor?.email || "");
  if (actorIdentity && String(pr.createdById) === actorIdentity) {
    purchaseReturnError(
      "Separation of Duties violation: a second approver must reject or approve this Purchase Return.",
      403,
      "SOD_VIOLATION"
    );
  }

  const rejected = await tx.purchaseReturn.update({
    where: { id: pr.id },
    data: {
      status: "REJECTED",
      rejectedById: actor?.id ? String(actor.id) : String(actor?.email || role),
      rejectedAt: new Date(),
      approvalNotes: cleanReason,
    },
    include: {
      grn: { select: { id: true, code: true, receivedDate: true } },
      purchaseOrder: { select: { id: true, code: true, supplierName: true, status: true } },
      warehouse: { select: { id: true, code: true, name: true } },
      vendorBill: { select: { id: true, code: true, vendorBillNo: true, status: true } },
      items: { include: { material: true } },
    },
  });

  await logAudit(
    "REJECT",
    "PurchaseReturn",
    pr.id,
    `Rejected Purchase Return ${pr.code}. Reason: ${cleanReason}`,
    actor || role,
    tx
  );

  return rejected;
}
