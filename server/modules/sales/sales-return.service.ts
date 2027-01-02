import { prisma, roundHalala, logAudit, withSerializableTransaction } from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { postJournalEntry } from "../../services/journal-posting";
import { accountingYear } from "../../lib/accounting-date";
import { executeDurableInvoiceIssuance } from "../../routes/finance";

function returnError(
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

export interface CreateSalesReturnInput {
  deliveryNoteId: string;
  reason: string;
  notes?: string | null;
  items: Array<{
    deliveryNoteItemId: string;
    quantity: number;
    condition: "RESELLABLE" | "DAMAGED";
    reason?: string | null;
  }>;
  actor: { id?: string; email?: string; name?: string; role?: string };
  role: string;
}

/**
 * Create a Customer Sales Return in PENDING_APPROVAL status.
 *
 * Enforces:
 * - Delivery note must exist and be DELIVERED or INVOICED.
 * - Each return item must map to a distinct DeliveryNoteItem on that delivery note.
 * - Returned quantity per delivery line cannot exceed delivered minus already returned
 *   (counting both PENDING_APPROVAL and APPROVED returns).
 */
export async function createSalesReturnTx(tx: any, input: CreateSalesReturnInput) {
  const { deliveryNoteId, reason, notes, items, actor, role } = input;
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) {
    returnError("Return reason is required.", 400, "REASON_REQUIRED");
  }
  if (!Array.isArray(items) || items.length === 0) {
    returnError("At least one return item is required.", 400, "EMPTY_RETURN_ITEMS");
  }

  // Acquire write lock on DeliveryNote to prevent concurrent over-return creation
  await tx.deliveryNote.updateMany({ where: { id: deliveryNoteId }, data: { id: deliveryNoteId } });

  const dn = await tx.deliveryNote.findUnique({
    where: { id: deliveryNoteId },
    include: {
      salesOrder: { include: { items: true } },
      client: true,
      warehouse: true,
      items: {
        include: {
          material: true,
          salesOrderItem: true,
          salesReturnItems: {
            where: {
              salesReturn: { status: { in: ["PENDING_APPROVAL", "APPROVED"] } },
            },
          },
        },
      },
    },
  });

  if (!dn) {
    returnError("Delivery Note not found.", 404, "DELIVERY_NOTE_NOT_FOUND");
  }
  if (!["DELIVERED", "INVOICED"].includes(dn.status)) {
    returnError(
      `Sales return requires a DELIVERED or INVOICED delivery note (current: ${dn.status}).`,
      409,
      "DELIVERY_NOTE_NOT_DELIVERED"
    );
  }

  const dnItemMap = new Map<string, any>(dn.items.map((it: any) => [it.id, it]));
  const seenItemIds = new Set<string>();

  let totalReturnCost = 0;
  let totalRestockedCost = 0;
  let totalDamagedCost = 0;

  const preparedItems: Array<{
    deliveryNoteItemId: string;
    salesOrderItemId: string | null;
    materialId: string | null;
    description: string;
    quantity: number;
    condition: "RESELLABLE" | "DAMAGED";
    reason: string;
    unitCost: number;
    totalCost: number;
    unitPrice: number;
    vatRate: number;
    lineNetAmount: number;
    lineVatAmount: number;
  }> = [];

  for (const rawItem of items) {
    const dnItem = dnItemMap.get(rawItem.deliveryNoteItemId);
    if (!dnItem) {
      returnError(
        `Delivery note item '${rawItem.deliveryNoteItemId}' does not belong to Delivery Note ${dn.code}.`,
        400,
        "INVALID_DELIVERY_NOTE_ITEM"
      );
    }
    if (seenItemIds.has(dnItem.id)) {
      returnError(
        `Duplicate deliveryNoteItemId '${dnItem.id}' in sales return request.`,
        400,
        "DUPLICATE_RETURN_ITEM"
      );
    }
    seenItemIds.add(dnItem.id);

    const qty = roundHalala(Number(rawItem.quantity));
    if (!Number.isFinite(qty) || qty <= 0) {
      returnError("Return quantity must be greater than zero.", 400, "INVALID_QUANTITY");
    }

    const alreadyReturned = roundHalala(
      (dnItem.salesReturnItems || []).reduce((sum: number, r: any) => sum + Number(r.quantity || 0), 0)
    );
    const maxReturnable = roundHalala(Math.max(0, Number(dnItem.quantity || 0) - alreadyReturned));
    if (qty > maxReturnable + 0.0001) {
      returnError(
        `Return quantity (${qty}) exceeds remaining returnable quantity (${maxReturnable}) for '${dnItem.description}' (delivered: ${dnItem.quantity}, already returned/pending: ${alreadyReturned}).`,
        400,
        "RETURN_QUANTITY_EXCEEDED",
        {
          deliveryNoteItemId: dnItem.id,
          deliveredQuantity: dnItem.quantity,
          alreadyReturnedQuantity: alreadyReturned,
          maxReturnableQuantity: maxReturnable,
          requestedQuantity: qty,
        }
      );
    }

    const unitCost = roundHalala(Number(dnItem.unitCost || 0));
    const totalCost = roundHalala(qty * unitCost);
    const soItem = dnItem.salesOrderItem;
    const unitPrice = soItem && Number(soItem.quantity) > 0
      ? roundHalala(Number(soItem.lineTotal) / Number(soItem.quantity))
      : 0;
    const taxCategoryCode = soItem?.taxCategoryCode || "S";
    const vatRate = taxCategoryCode === "S" ? Number(soItem?.vatRate ?? 0.15) : 0;
    const lineNetAmount = roundHalala(qty * unitPrice);
    const lineVatAmount = roundHalala(lineNetAmount * vatRate);

    const condition = rawItem.condition === "DAMAGED" ? "DAMAGED" : "RESELLABLE";
    const isStockedProduct = Boolean(dnItem.materialId && dnItem.material?.itemType === "PRODUCT");
    if (isStockedProduct) {
      totalReturnCost = roundHalala(totalReturnCost + totalCost);
      if (condition === "RESELLABLE") {
        totalRestockedCost = roundHalala(totalRestockedCost + totalCost);
      } else {
        totalDamagedCost = roundHalala(totalDamagedCost + totalCost);
      }
    }

    preparedItems.push({
      deliveryNoteItemId: dnItem.id,
      salesOrderItemId: dnItem.salesOrderItemId || null,
      materialId: dnItem.materialId || null,
      description: dnItem.description,
      quantity: qty,
      condition,
      reason: String(rawItem.reason || cleanReason).trim(),
      unitCost,
      totalCost,
      unitPrice,
      vatRate,
      lineNetAmount,
      lineVatAmount,
    });
  }

  const code = `SR-${accountingYear()}-${Date.now().toString().slice(-6)}-${Math.random()
    .toString(36)
    .slice(2, 5)
    .toUpperCase()}`;

  const created = await tx.salesReturn.create({
    data: {
      code,
      deliveryNoteId: dn.id,
      salesOrderId: dn.salesOrderId,
      clientId: dn.clientId,
      warehouseId: dn.warehouseId || dn.salesOrder?.warehouseId || null,
      status: "PENDING_APPROVAL",
      reason: cleanReason,
      notes: notes ? String(notes).trim() : null,
      totalReturnCost,
      totalRestockedCost,
      totalDamagedCost,
      createdById: actor?.id ? String(actor.id) : String(actor?.email || role),
      items: { create: preparedItems },
    },
    include: {
      deliveryNote: { select: { id: true, code: true, status: true } },
      salesOrder: { select: { id: true, code: true, status: true } },
      client: { select: { id: true, code: true, name: true } },
      warehouse: { select: { id: true, code: true, name: true } },
      items: { include: { material: true, deliveryNoteItem: true } },
    },
  });

  await logAudit(
    "CREATE",
    "SalesReturn",
    created.id,
    `Created Sales Return ${created.code} against Delivery Note ${dn.code} (SO ${dn.salesOrder.code}): ${preparedItems.length} line(s), total cost SAR ${totalReturnCost.toFixed(2)}. Reason: ${cleanReason}`,
    actor || role,
    tx
  );

  return created;
}

/**
 * Approve a Customer Sales Return (requires finance:approve and a DIFFERENT user from creator).
 *
 * Step 1 (serializable transaction):
 * - Enforces SoD (approver !== creator) and re-checks return quantity limits.
 * - RESELLABLE items: restocks at original delivery unitCost (blending WAC ONLY when origCost != current WAC)
 *   and debits 1300 Inventory / credits 5010 COGS.
 * - DAMAGED items: does NOT restock (leaves stock & WAC untouched) and debits 5080 Inventory Write-Off Expense / credits 5010 COGS.
 * - If an issued tax invoice (388) exists for the delivery note / sales order, creates a DRAFT Credit Note (381)
 *   with line-level net + VAT amounts.
 *
 * Step 2 (durable ZATCA issuance):
 * - If a Credit Note (381) was created, issues it via executeDurableInvoiceIssuance (ZATCA clearance/reporting +
 *   balanced Dr 4010 Revenue + Dr 2050 VAT Output / Cr 1200 AR journal entry).
 */
export async function approveSalesReturnTx(
  tx: any,
  params: {
    salesReturnId: string;
    notes?: string | null;
    entryDate?: Date | string | null;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { salesReturnId, notes, entryDate: rawEntryDate, actor, role } = params;
  const entryDate = rawEntryDate ? new Date(rawEntryDate) : new Date();
  if (Number.isNaN(entryDate.getTime())) {
    returnError("Invalid entryDate provided.", 400, "INVALID_DATE");
  }

  await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

    // Lock SalesReturn row
    await tx.salesReturn.updateMany({ where: { id: salesReturnId }, data: { id: salesReturnId } });

    const sr = await tx.salesReturn.findUnique({
      where: { id: salesReturnId },
      include: {
        deliveryNote: {
          include: {
            warehouse: true,
            salesOrder: { include: { items: true } },
            invoices: {
              where: { invoiceTypeCode: "388", isIssued: true, status: { not: "CANCELLED" } },
              include: {
                lines: { orderBy: { lineNumber: "asc" } },
                adjustmentNotes: { where: { invoiceTypeCode: "381", status: { not: "CANCELLED" } } },
              },
            },
          },
        },
        salesOrder: {
          include: {
            invoices: {
              where: { invoiceTypeCode: "388", isIssued: true, status: { not: "CANCELLED" } },
              include: {
                lines: { orderBy: { lineNumber: "asc" } },
                adjustmentNotes: { where: { invoiceTypeCode: "381", status: { not: "CANCELLED" } } },
              },
            },
          },
        },
        client: true,
        warehouse: true,
        items: {
          include: {
            material: true,
            deliveryNoteItem: {
              include: {
                salesOrderItem: true,
                salesReturnItems: {
                  where: {
                    salesReturnId: { not: salesReturnId },
                    salesReturn: { status: { in: ["PENDING_APPROVAL", "APPROVED"] } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!sr) {
      returnError("Sales Return not found.", 404, "SALES_RETURN_NOT_FOUND");
    }
    if (sr.status !== "PENDING_APPROVAL") {
      returnError(
        `Sales Return ${sr.code} cannot be approved from status '${sr.status}'.`,
        409,
        "INVALID_RETURN_STATUS"
      );
    }

    // Strict Segregation of Duties: approver MUST be a second user (different from creator)
    const actorIdentity = actor?.id ? String(actor.id) : String(actor?.email || "");
    if (actorIdentity && String(sr.createdById) === actorIdentity) {
      returnError(
        "Separation of Duties violation: a second user with finance:approve must approve this Sales Return.",
        403,
        "SOD_VIOLATION"
      );
    }

    // Re-verify return quantity limits under lock
    for (const item of sr.items) {
      const otherReturned = roundHalala(
        (item.deliveryNoteItem.salesReturnItems || []).reduce(
          (sum: number, r: any) => sum + Number(r.quantity || 0),
          0
        )
      );
      const maxAllowed = roundHalala(Math.max(0, Number(item.deliveryNoteItem.quantity || 0) - otherReturned));
      if (Number(item.quantity) > maxAllowed + 0.0001) {
        returnError(
          `Return quantity (${item.quantity}) exceeds remaining returnable quantity (${maxAllowed}) for '${item.description}'.`,
          409,
          "RETURN_QUANTITY_EXCEEDED"
        );
      }
    }

    // Determine target warehouse for restocking RESELLABLE goods
    let targetWhId = sr.warehouseId || sr.deliveryNote.warehouseId || sr.salesOrder.warehouseId || null;
    if (!targetWhId) {
      const defaultWh = await tx.warehouse.findFirst({ where: { isDefault: true, isActive: true } });
      targetWhId = defaultWh?.id || null;
    }

    let totalRestockedCost = 0;
    let totalDamagedCost = 0;

    for (const item of sr.items) {
      const origUnitCost = roundHalala(Number(item.unitCost || item.deliveryNoteItem.unitCost || 0));
      const lineCost = roundHalala(Number(item.quantity) * origUnitCost);
      const isStockedProduct = Boolean(item.materialId && item.material?.itemType === "PRODUCT");
      const canRestock = Boolean(isStockedProduct && targetWhId);

      if (item.condition === "RESELLABLE") {
        if (canRestock) {
          // Debit 1300 Inventory ONLY for RESELLABLE PRODUCT lines that are actually restocked into a warehouse
          totalRestockedCost = roundHalala(totalRestockedCost + lineCost);

          // Lock material row
          await tx.material.updateMany({ where: { id: item.materialId }, data: { id: item.materialId } });

          const ws = await tx.warehouseStock.findUnique({
            where: {
              warehouseId_materialId: {
                warehouseId: targetWhId,
                materialId: item.materialId,
              },
            },
          });

          if (ws) {
            const prevQty = Number(ws.quantity || 0);
            const prevWac = Number(ws.avgUnitCost || 0);
            const newQty = roundHalala(prevQty + Number(item.quantity));
            // Group 5 Rule 3: restock blends cost ONLY when its cost differs from current WAC
            let newWac: number;
            if (prevQty <= 0) {
              newWac = origUnitCost;
            } else if (Math.abs(origUnitCost - prevWac) < 0.0001) {
              newWac = prevWac;
            } else {
              newWac = roundHalala((prevQty * prevWac + Number(item.quantity) * origUnitCost) / newQty);
            }

            await tx.warehouseStock.update({
              where: { id: ws.id },
              data: {
                quantity: newQty,
                avgUnitCost: newWac,
              },
            });
          } else {
            await tx.warehouseStock.create({
              data: {
                warehouseId: targetWhId,
                materialId: item.materialId,
                quantity: roundHalala(Number(item.quantity)),
                reservedQuantity: 0,
                avgUnitCost: origUnitCost,
              },
            });
          }

          // Increment global Material.quantity
          await tx.material.update({
            where: { id: item.materialId },
            data: { quantity: { increment: roundHalala(Number(item.quantity)) } },
          });

          await tx.materialMovement.create({
            data: {
              code: `MOV-SR-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
              materialId: item.materialId,
              warehouseId: targetWhId,
              type: "SALES_RETURN",
              quantity: roundHalala(Number(item.quantity)),
              unitCost: origUnitCost,
              reference: sr.code,
              notes: `Customer return restock (RESELLABLE) from ${sr.deliveryNote.code}: ${item.reason}`,
              createdBy: actor?.email || role,
            },
          });
        }
      } else {
        // DAMAGED: do NOT restock or touch WarehouseStock / Material.quantity / WAC
        // Only reclassify COGS (5010 -> 5080) for stocked PRODUCT lines that posted COGS on delivery
        if (isStockedProduct) {
          totalDamagedCost = roundHalala(totalDamagedCost + lineCost);
        }
      }

      // Increment SalesOrderItem.returnedQuantity so net delivered (delivered - returned) allows re-delivery
      const soItemId = item.salesOrderItemId || item.deliveryNoteItem?.salesOrderItemId || null;
      if (soItemId) {
        await tx.salesOrderItem.update({
          where: { id: soItemId },
          data: { returnedQuantity: { increment: roundHalala(Number(item.quantity)) } },
        });
      }
    }

    const totalCostReversal = roundHalala(totalRestockedCost + totalDamagedCost);

    // Post balanced Inventory / Write-Off vs COGS GL entry
    let journalEntry: any = null;
    if (totalCostReversal > 0) {
      await AccountingAutomationService.ensureChartOfAccounts(tx);
      const [invAcc, cogsAcc, writeOffAcc] = await Promise.all([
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
            code: "5010",
            name: "Direct Operating & Mobilization Costs (COGS)",
            nameAr: "تكاليف التشغيل المباشرة والتحشيد (COGS)",
            type: "EXPENSE",
            category: "COGS",
          },
          tx
        ),
        AccountingAutomationService.getOrCreateAccount(
          {
            code: "5080",
            name: "Inventory Write-Off & Damaged Returns Expense",
            nameAr: "مصروف شطب المخزون والمرتجعات التالفة",
            type: "EXPENSE",
            category: "COGS",
          },
          tx
        ),
      ]);

      if (!invAcc.isActive || !cogsAcc.isActive || !writeOffAcc.isActive) {
        returnError(
          "Required GL accounts (1300 Inventory, 5010 COGS, 5080 Inventory Write-Off Expense) must be active.",
          409,
          "INACTIVE_GL_ACCOUNT"
        );
      }

      const jvLines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [];
      if (totalRestockedCost > 0) {
        jvLines.push({
          accountId: invAcc.id,
          debit: totalRestockedCost,
          credit: 0,
          description: `Debit Inventory (1300) restocked resellable return ${sr.code} at original delivery cost`,
        });
      }
      if (totalDamagedCost > 0) {
        jvLines.push({
          accountId: writeOffAcc.id,
          debit: totalDamagedCost,
          credit: 0,
          description: `Debit Inventory Write-Off Expense (5080) for damaged return ${sr.code}`,
        });
      }
      jvLines.push({
        accountId: cogsAcc.id,
        debit: 0,
        credit: totalCostReversal,
        description: `Credit COGS (5010) reversal for Sales Return ${sr.code} (${sr.deliveryNote.code})`,
      });

      const jvCode = await AccountingAutomationService.generateJvCode("JV-SR", tx);
      journalEntry = await postJournalEntry(tx, {
        code: jvCode,
        entryDate,
        description: `Sales Return ${sr.code} (${sr.deliveryNote.code}): Restock SAR ${totalRestockedCost.toFixed(2)}, Damaged Write-Off SAR ${totalDamagedCost.toFixed(2)}`,
        referenceType: "SALES_RETURN",
        referenceId: sr.id,
        lines: jvLines,
        actor: actor || role,
        auditDetails: `Approved Sales Return ${sr.code}: Dr 1300 (${totalRestockedCost.toFixed(2)}), Dr 5080 (${totalDamagedCost.toFixed(2)}) / Cr 5010 (${totalCostReversal.toFixed(2)}).`,
      });
    }

    // Create DRAFT ZATCA Credit Note (381) if an issued tax invoice exists for this delivery note or sales order
    const candidateInvoices = [
      ...(sr.deliveryNote.invoices || []),
      ...(sr.salesOrder.invoices || []).filter(
        (soInv: any) => !(sr.deliveryNote.invoices || []).some((dnInv: any) => dnInv.id === soInv.id)
      ),
    ];

    let draftCreditNote: any = null;
    if (candidateInvoices.length > 0) {
      // Pick the first issued invoice that still has uncredited headroom
      let targetOriginal: any = null;
      for (const inv of candidateInvoices) {
        const alreadyCredited = roundHalala(
          (inv.adjustmentNotes || []).reduce((s: number, n: any) => s + Number(n.amount || 0), 0)
        );
        if (roundHalala(Number(inv.amount || 0) - alreadyCredited) > 0.01) {
          targetOriginal = inv;
          break;
        }
      }

      if (targetOriginal) {
        const alreadyCreditedNet = roundHalala(
          (targetOriginal.adjustmentNotes || []).reduce((s: number, n: any) => s + Number(n.amount || 0), 0)
        );
        const alreadyCreditedVat = roundHalala(
          (targetOriginal.adjustmentNotes || []).reduce((s: number, n: any) => s + Number(n.vatAmount || 0), 0)
        );
        const origTotalVat = roundHalala(
          targetOriginal.vatAmount ??
            (targetOriginal.lines || []).reduce((s: number, l: any) => s + Number(l.taxAmount || 0), 0)
        );

        const cnLines = sr.items
          .map((item: any, idx: number) => {
            const matchedInvLine =
              (targetOriginal.lines || []).find((l: any) => item.materialId && l.materialId === item.materialId) ||
              (targetOriginal.lines || []).find((l: any) => l.name === item.description) ||
              (targetOriginal.lines || [])[0];
            const unitPrice = roundHalala(
              item.unitPrice > 0 ? item.unitPrice : Number(matchedInvLine?.unitPrice || 0)
            );
            const taxCategoryCode = matchedInvLine?.taxCategoryCode || "S";
            const vatRate = taxCategoryCode === "S" ? Number(matchedInvLine?.vatRate ?? item.vatRate ?? 0.15) : 0;
            const lineExt = roundHalala(Number(item.quantity) * unitPrice);
            const lineTax = roundHalala(lineExt * vatRate);
            return {
              lineNumber: idx + 1,
              materialId: item.materialId || matchedInvLine?.materialId || null,
              name: item.description,
              description: `Sales Return ${sr.code} (${item.condition}): ${item.reason}`,
              quantity: roundHalala(Number(item.quantity)),
              unitCode: matchedInvLine?.unitCode || "PCE",
              unitPrice,
              taxCategoryCode,
              vatRate,
              taxExemptionReasonCode:
                taxCategoryCode !== "S" ? matchedInvLine?.taxExemptionReasonCode || "VATEX-SA-29" : null,
              taxExemptionReason: taxCategoryCode !== "S" ? matchedInvLine?.taxExemptionReason || sr.reason : null,
              discountAmount: 0,
              lineExtensionAmount: lineExt,
              taxAmount: lineTax,
              roundingAmount: roundHalala(lineExt + lineTax),
            };
          })
          .filter((l: any) => l.lineExtensionAmount > 0);

        if (cnLines.length > 0) {
          const cnNet = roundHalala(cnLines.reduce((s: number, l: any) => s + l.lineExtensionAmount, 0));
          const cnVat = roundHalala(cnLines.reduce((s: number, l: any) => s + l.taxAmount, 0));
          const cnGross = roundHalala(cnNet + cnVat);

          if (
            roundHalala(alreadyCreditedNet + cnNet) > roundHalala(Number(targetOriginal.amount || 0)) + 0.01 ||
            roundHalala(alreadyCreditedVat + cnVat) > origTotalVat + 0.01
          ) {
            returnError(
              `Credit Note for Sales Return ${sr.code} (SAR ${cnNet.toFixed(2)} ex VAT) would exceed remaining uncredited amount on original invoice ${targetOriginal.code}.`,
              409,
              "CREDIT_NOTE_EXCEEDS_ORIGINAL"
            );
          }

          const cnCode = `CN-${accountingYear()}-${Date.now().toString().slice(-6)}-${Math.random()
            .toString(36)
            .slice(2, 6)
            .toUpperCase()}`;

          draftCreditNote = await tx.financeInvoice.create({
            data: {
              code: cnCode,
              clientId: targetOriginal.clientId,
              originalInvoiceId: targetOriginal.id,
              salesOrderId: targetOriginal.salesOrderId || sr.salesOrderId,
              deliveryNoteId: targetOriginal.deliveryNoteId || sr.deliveryNoteId,
              invoiceTypeCode: "381",
              invoiceSubtype: targetOriginal.invoiceSubtype || "0100000",
              adjustmentReason: `Sales Return ${sr.code}: ${sr.reason}`,
              amount: cnNet,
              vatAmount: cnVat,
              grossAmount: cnGross,
              status: "DRAFT",
              issuanceStatus: "DRAFT",
              isIssued: false,
              lines: { create: cnLines },
            },
            include: { client: true, lines: true, originalInvoice: true },
          });

          await logAudit(
            "CREATE",
            "FinanceInvoice",
            draftCreditNote.id,
            `Created ZATCA Credit Note (381) ${draftCreditNote.code} for Sales Return ${sr.code} against ${targetOriginal.code} (Gross SAR ${cnGross.toFixed(2)} incl. VAT SAR ${cnVat.toFixed(2)}).`,
            actor || role,
            tx
          );

          // Reduce net invoiced tracking on the Sales Order and its lines so re-delivered replacement units can be invoiced cleanly
          for (const item of sr.items) {
            const soItemId = item.salesOrderItemId || item.deliveryNoteItem?.salesOrderItemId || null;
            if (soItemId) {
              const soItemRow = await tx.salesOrderItem.findUnique({ where: { id: soItemId } });
              if (soItemRow && Number(soItemRow.invoicedQuantity || 0) > 0) {
                const nextInvoicedQty = roundHalala(
                  Math.max(0, Number(soItemRow.invoicedQuantity || 0) - Number(item.quantity))
                );
                await tx.salesOrderItem.update({
                  where: { id: soItemId },
                  data: { invoicedQuantity: nextInvoicedQty },
                });
              }
            }
          }
          const nextOrderInvoiced = roundHalala(
            Math.max(0, Number(sr.salesOrder.invoicedAmount || 0) - cnGross)
          );
          await tx.salesOrder.update({
            where: { id: sr.salesOrderId },
            data: { invoicedAmount: nextOrderInvoiced },
          });
        }
      }
    }

    // Recompute SalesOrder fulfillment status based on net delivered (deliveredQuantity - returnedQuantity)
    if (!["DRAFT", "CANCELLED"].includes(sr.salesOrder.status)) {
      const refreshedOrderItems = await tx.salesOrderItem.findMany({
        where: { salesOrderId: sr.salesOrderId },
      });
      if (refreshedOrderItems.length > 0) {
        const allNetDelivered = refreshedOrderItems.every(
          (it: any) =>
            roundHalala(Math.max(0, Number(it.deliveredQuantity || 0) - Number(it.returnedQuantity || 0))) >=
            Number(it.quantity || 0) - 0.0001
        );
        const anyNetDelivered = refreshedOrderItems.some(
          (it: any) =>
            roundHalala(Math.max(0, Number(it.deliveredQuantity || 0) - Number(it.returnedQuantity || 0))) >
            0.0001
        );
        if (!allNetDelivered) {
          await tx.salesOrder.update({
            where: { id: sr.salesOrderId },
            data: { status: anyNetDelivered ? "PARTIALLY_DELIVERED" : "CONFIRMED" },
          });
        }
      }
    }

    const updatedReturn = await tx.salesReturn.update({
      where: { id: sr.id },
      data: {
        status: "APPROVED",
        totalReturnCost: totalCostReversal,
        totalRestockedCost,
        totalDamagedCost,
        creditNoteId: draftCreditNote?.id || null,
        journalEntryId: journalEntry?.id || null,
        approvedById: actor?.id ? String(actor.id) : String(actor?.email || role),
        approvedAt: new Date(),
        approvalNotes: notes ? String(notes).trim() : null,
      },
      include: {
        deliveryNote: { select: { id: true, code: true, status: true } },
        salesOrder: { select: { id: true, code: true, status: true } },
        client: { select: { id: true, code: true, name: true } },
        warehouse: { select: { id: true, code: true, name: true } },
        creditNote: { include: { lines: true } },
        items: { include: { material: true, deliveryNoteItem: true } },
      },
    });

    await logAudit(
      "APPROVE",
      "SalesReturn",
      sr.id,
      `Approved Sales Return ${sr.code}: Restocked SAR ${totalRestockedCost.toFixed(2)}, Damaged Write-Off SAR ${totalDamagedCost.toFixed(2)}${draftCreditNote ? `, Credit Note ${draftCreditNote.code}` : ""}.`,
      actor || role,
      tx
    );

    return {
      salesReturn: updatedReturn,
      journalEntry,
      draftCreditNoteId: draftCreditNote?.id || null,
    };
}

export async function finalizeSalesReturnCreditNote(
  txResult: { salesReturn: any; journalEntry: any; draftCreditNoteId: string | null },
  actor: { id?: string; email?: string; name?: string; role?: string },
  role: string
) {
  // Step 2: Issue the Credit Note through the shared ZATCA Phase 2 + GL pipeline (Dr 4010 + Dr 2050 / Cr 1200)
  let issuedCreditNote: any = txResult.salesReturn.creditNote || null;
  let creditNoteJournalEntry: any = null;
  let zatcaComplianceStatus: string | null = null;

  if (txResult.draftCreditNoteId) {
    const outcome = await executeDurableInvoiceIssuance({
      invoiceId: txResult.draftCreditNoteId,
      user: actor,
      role,
      alreadyIssuedStatusCode: 409,
    });
    if (!outcome.ok) {
      returnError(
        outcome.errorBody?.error || "Failed to issue ZATCA Credit Note for approved Sales Return.",
        outcome.httpStatus || 500,
        outcome.errorBody?.code || "CREDIT_NOTE_ISSUANCE_FAILED"
      );
    }
    issuedCreditNote = outcome.invoice;
    creditNoteJournalEntry = outcome.journalEntry || null;
    zatcaComplianceStatus = outcome.complianceStatus || null;
  }

  // Re-fetch SalesReturn with issued Credit Note details
  const finalReturn = await prisma.salesReturn.findUnique({
    where: { id: txResult.salesReturn.id },
    include: {
      deliveryNote: { select: { id: true, code: true, status: true } },
      salesOrder: { select: { id: true, code: true, status: true } },
      client: { select: { id: true, code: true, name: true } },
      warehouse: { select: { id: true, code: true, name: true } },
      creditNote: { include: { lines: true } },
      items: { include: { material: true, deliveryNoteItem: true } },
    },
  });

  return {
    ...(finalReturn || txResult.salesReturn),
    journalEntry: txResult.journalEntry,
    creditNote: issuedCreditNote,
    creditNoteJournalEntry,
    zatcaComplianceStatus,
  };
}

export async function approveSalesReturn(params: {
  salesReturnId: string;
  notes?: string | null;
  entryDate?: Date | string | null;
  actor: { id?: string; email?: string; name?: string; role?: string };
  role: string;
}) {
  const txResult = await withSerializableTransaction(async (tx) =>
    approveSalesReturnTx(tx, params)
  );
  return finalizeSalesReturnCreditNote(txResult, params.actor, params.role);
}

/**
 * Reject a PENDING_APPROVAL Customer Sales Return (requires finance:approve and second user).
 */
export async function rejectSalesReturnTx(
  tx: any,
  params: {
    salesReturnId: string;
    reason: string;
    actor: { id?: string; email?: string; name?: string; role?: string };
    role: string;
  }
) {
  const { salesReturnId, reason, actor, role } = params;
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) {
    returnError("Rejection reason is required.", 400, "REASON_REQUIRED");
  }

  await tx.salesReturn.updateMany({ where: { id: salesReturnId }, data: { id: salesReturnId } });
  const sr = await tx.salesReturn.findUnique({ where: { id: salesReturnId } });
  if (!sr) {
    returnError("Sales Return not found.", 404, "SALES_RETURN_NOT_FOUND");
  }
  if (sr.status !== "PENDING_APPROVAL") {
    returnError(
      `Sales Return ${sr.code} cannot be rejected from status '${sr.status}'.`,
      409,
      "INVALID_RETURN_STATUS"
    );
  }

  const actorIdentity = actor?.id ? String(actor.id) : String(actor?.email || "");
  if (actorIdentity && String(sr.createdById) === actorIdentity) {
    returnError(
      "Separation of Duties violation: a second user must reject or approve this Sales Return.",
      403,
      "SOD_VIOLATION"
    );
  }

  const rejected = await tx.salesReturn.update({
    where: { id: sr.id },
    data: {
      status: "REJECTED",
      rejectedById: actor?.id ? String(actor.id) : String(actor?.email || role),
      rejectedAt: new Date(),
      approvalNotes: cleanReason,
    },
    include: {
      deliveryNote: { select: { id: true, code: true, status: true } },
      salesOrder: { select: { id: true, code: true, status: true } },
      client: { select: { id: true, code: true, name: true } },
      warehouse: { select: { id: true, code: true, name: true } },
      items: { include: { material: true } },
    },
  });

  await logAudit(
    "REJECT",
    "SalesReturn",
    sr.id,
    `Rejected Sales Return ${sr.code}. Reason: ${cleanReason}`,
    actor || role,
    tx
  );

  return rejected;
}
