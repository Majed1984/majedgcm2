import {projectOperation} from '../../services/project-operation';
/**
 * SOCPA Three-Way Matching Engine
 * 
 * Verifies that incoming supplier/vendor bills match both:
 * 1. The authorized Purchase Order (PO): authorized line items, contracted unit prices (0% price tolerance).
 * 2. The Goods Receipt Note (GRN): physically verified and accepted quantities delivered to site/warehouse.
 * 
 * Flags discrepancies:
 * - PRICE_MISMATCH: Invoiced unit price exceeds authorized PO unit price (SOCPA strict 0% price tolerance).
 * - QTY_EXCEEDED: Invoiced quantity exceeds accepted GRN delivered quantity.
 * - UNACCEPTED_GOODS: Invoiced line item has 0 accepted delivery recorded on any GRN.
 */

import { prisma, roundHalala, getSystemSettings, withSerializableTransaction, logAudit } from "../../utils";
import { AccountingAutomationService } from "../../services/accounting-automation.service";
import { postJournalEntry } from "../../services/journal-posting";
import { accountingYear } from "../../lib/accounting-date";

export interface PoItemMatchInput {
  id: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  receivedQuantity?: number;
}

export interface GrnItemMatchInput {
  id?: string; // Receipt line identity, when available.
  poItemId: string;
  receivedQuantity: number;
}

export interface BillItemMatchInput {
  id?: string;
  poItemId: string;
  quantityBilled: number;
  unitPrice: number;
  totalExVat?: number;
  description?: string;
}

export type DiscrepancyType = "PRICE_MISMATCH" | "QTY_EXCEEDED" | "UNACCEPTED_GOODS";

export interface MatchDiscrepancy {
  poItemId: string;
  itemId?: string;
  description: string;
  discrepancyType: DiscrepancyType;
  type?: DiscrepancyType;
  expectedPrice?: number;
  expected?: number;
  actualPrice?: number;
  actual?: number;
  diffPercent?: number;
  priceVariancePercent?: number;
  expectedQty?: number;
  actualQty?: number;
  qtyVariancePercent?: number;
  message: string;
}

export interface ThreeWayMatchResult {
  isMatched: boolean;
  status: "APPROVED" | "DISCREPANCY";
  matchingStatus: "MATCHED" | "TOLERANCE_EXCEEDED";
  discrepancies: MatchDiscrepancy[];
  summary: {
    totalPoAmount: number;
    totalBilledAmount: number;
    variance: number;
    totalReceivedQty: number;
    totalBilledQty: number;
  };
}

export class ThreeWayMatchingService {
  /**
   * SOCPA strict price tolerance: 0.00% (any price increase is rejected).
   * Vendor discounts are permitted (price decrease is not a discrepancy).
   */
  public static readonly PRICE_TOLERANCE_PCT = 0;
  private static readonly PRICE_EPSILON = 0.001;
  private static readonly QTY_TOLERANCE = 0.001;

  /**
   * Evaluates 3-way matching between PO Items, GRN Receipts, and Vendor Bill Items.
   */
  public static evaluateMatch(params: {
    poItems: PoItemMatchInput[];
    grnItems?: GrnItemMatchInput[];
    billItems: BillItemMatchInput[];
    historicalBilledItems?: { poItemId: string; quantityBilled: number }[];
  }): ThreeWayMatchResult {
    const { poItems, grnItems = [], billItems, historicalBilledItems = [] } = params;

    const discrepancies: MatchDiscrepancy[] = [];

    // Map poItems by ID
    const poMap = new Map<string, PoItemMatchInput>();
    for (const item of poItems) {
      poMap.set(item.id, item);
    }

    // Standard decimal rounding helper for bulk materials (e.g. cubic meters, metric tons)
    const roundQty = (val: number, decimals: number = 4) => {
      const factor = Math.pow(10, decimals);
      return Math.round((Number(val) + Number.EPSILON) * factor) / factor;
    };

    // Explicit GRN rows are the authoritative receipt source when supplied.
    // POItem.receivedQuantity is already a roll-up of those GRNs, so adding both
    // sources double-counts the same accepted goods. Keep the legacy PO roll-up
    // only for callers that do not provide GRN details.
    const acceptedQtyMap = new Map<string, number>();
    if (params.grnItems !== undefined) {
      const seen = new Set<string>();
      for (const item of poItems) acceptedQtyMap.set(item.id, 0);
      for (const grn of grnItems) {
        if ((grn.id && seen.has(grn.id)) || !poMap.has(grn.poItemId) || !Number.isFinite(grn.receivedQuantity) || grn.receivedQuantity < 0) {
          discrepancies.push({
            poItemId: grn.poItemId,
            itemId: grn.poItemId,
            description: `PO Item ${grn.poItemId}`,
            discrepancyType: "UNACCEPTED_GOODS",
            type: "UNACCEPTED_GOODS",
            expectedQty: 0,
            expected: 0,
            actualQty: grn.receivedQuantity,
            actual: grn.receivedQuantity,
            priceVariancePercent: 0,
            qtyVariancePercent: 100,
            message: `Invalid GRN receipt row for PO item ${grn.poItemId}.`,
          });
          continue;
        }
        if (grn.id) seen.add(grn.id);
        acceptedQtyMap.set(grn.poItemId, roundQty((acceptedQtyMap.get(grn.poItemId) || 0) + grn.receivedQuantity));
      }
    } else {
      for (const poItem of poItems) {
        acceptedQtyMap.set(poItem.id, roundQty(Number(poItem.receivedQuantity || 0)));
      }
    }

    // Aggregate historical approved billed quantities by poItemId
    const historicalBilledMap = new Map<string, number>();
    for (const h of historicalBilledItems) {
      const current = historicalBilledMap.get(h.poItemId) || 0;
      historicalBilledMap.set(h.poItemId, roundQty(current + Number(h.quantityBilled || 0)));
    }

    // Aggregate duplicate bill lines by poItemId
    const aggregatedBillMap = new Map<string, {
      totalQty: number;
      maxPrice: number;
      minPrice: number;
      totalLineAmount: number;
      descriptions: string[];
      rawItems: BillItemMatchInput[];
    }>();

    let totalBilledAmount = 0;
    let totalBilledQty = 0;

    for (const billItem of billItems) {
      const poItem = poMap.get(billItem.poItemId);
      const itemDesc = billItem.description || poItem?.description || `PO Item ${billItem.poItemId}`;
      const rawQty = Number(billItem.quantityBilled);
      const rawPrice = Number(billItem.unitPrice);

      // 1. Numerical Sanity Check: Reject NaN, Infinity, zero or negative quantities and negative prices
      if (typeof billItem.quantityBilled !== "number" || isNaN(rawQty) || !Number.isFinite(rawQty) || rawQty <= 0) {
        discrepancies.push({
          poItemId: billItem.poItemId,
          itemId: billItem.poItemId,
          description: itemDesc,
          discrepancyType: "QTY_EXCEEDED",
          type: "QTY_EXCEEDED",
          expectedQty: 0,
          expected: 0,
          actualQty: rawQty,
          actual: rawQty,
          priceVariancePercent: 0,
          qtyVariancePercent: 100,
          message: `Invalid billed quantity: ${billItem.quantityBilled}. Quantity must be a valid positive number greater than zero.`
        });
      }

      if (typeof billItem.unitPrice !== "number" || isNaN(rawPrice) || !Number.isFinite(rawPrice) || rawPrice < 0) {
        discrepancies.push({
          poItemId: billItem.poItemId,
          itemId: billItem.poItemId,
          description: itemDesc,
          discrepancyType: "PRICE_MISMATCH",
          type: "PRICE_MISMATCH",
          expectedPrice: 0,
          expected: 0,
          actualPrice: rawPrice,
          actual: rawPrice,
          priceVariancePercent: 100,
          qtyVariancePercent: 0,
          message: `Invalid unit price: ${billItem.unitPrice}. Price must be a valid non-negative number.`
        });
      }

      const billedQty = roundQty(isNaN(rawQty) || rawQty <= 0 ? 0 : rawQty);
      const billedPrice = isNaN(rawPrice) || rawPrice < 0 ? 0 : rawPrice;
      const lineTotal = billItem.totalExVat !== undefined 
        ? Number(billItem.totalExVat) 
        : roundQty(billedQty * billedPrice, 2);

      totalBilledAmount += lineTotal;
      totalBilledQty += billedQty;

      if (!poItem) {
        discrepancies.push({
          poItemId: billItem.poItemId,
          itemId: billItem.poItemId,
          description: itemDesc,
          discrepancyType: "UNACCEPTED_GOODS",
          type: "UNACCEPTED_GOODS",
          actualPrice: billedPrice,
          actual: billedPrice,
          actualQty: billedQty,
          priceVariancePercent: 100,
          qtyVariancePercent: 100,
          message: `Line item references non-existent or unlinked PO item ID: ${billItem.poItemId}`
        });
        continue;
      }

      // Aggregate into map
      const agg = aggregatedBillMap.get(billItem.poItemId) || {
        totalQty: 0,
        maxPrice: billedPrice,
        minPrice: billedPrice,
        totalLineAmount: 0,
        descriptions: [],
        rawItems: []
      };
      agg.totalQty = roundQty(agg.totalQty + billedQty);
      agg.maxPrice = Math.max(agg.maxPrice, billedPrice);
      agg.minPrice = Math.min(agg.minPrice, billedPrice);
      agg.totalLineAmount += lineTotal;
      if (billItem.description && !agg.descriptions.includes(billItem.description)) {
        agg.descriptions.push(billItem.description);
      }
      agg.rawItems.push(billItem);
      aggregatedBillMap.set(billItem.poItemId, agg);
    }

    // Now evaluate each aggregated PO item
    for (const [poItemId, agg] of aggregatedBillMap.entries()) {
      const poItem = poMap.get(poItemId);
      if (!poItem) continue;

      const itemDesc = agg.descriptions[0] || poItem.description || `PO Item ${poItemId}`;
      const authorizedPrice = Number(poItem.unitPrice || 0);
      const acceptedQty = roundQty(acceptedQtyMap.get(poItemId) || 0);
      const historicalBilled = roundQty(historicalBilledMap.get(poItemId) || 0);
      const remainingAllowedQty = Math.max(0, roundQty(acceptedQty - historicalBilled));
      const currentBilledQty = agg.totalQty;

      // 2. Zero Division Guard & SOCPA 0% Price Tolerance Check (Against max billed unit price)
      if (authorizedPrice === 0) {
        if (agg.maxPrice > 0) {
          discrepancies.push({
            poItemId,
            itemId: poItemId,
            description: itemDesc,
            discrepancyType: "PRICE_MISMATCH",
            type: "PRICE_MISMATCH",
            expectedPrice: 0,
            expected: 0,
            actualPrice: agg.maxPrice,
            actual: agg.maxPrice,
            diffPercent: 100,
            priceVariancePercent: 100,
            qtyVariancePercent: 0,
            message: `Price mismatch: Authorized PO unit price is SAR 0.00, but billed unit price is SAR ${agg.maxPrice.toFixed(2)}.`
          });
        }
      } else {
        const priceIncreasePct = ((agg.maxPrice - authorizedPrice) / authorizedPrice) * 100;
        if (priceIncreasePct > this.PRICE_TOLERANCE_PCT) {
          discrepancies.push({
            poItemId,
            itemId: poItemId,
            description: itemDesc,
            discrepancyType: "PRICE_MISMATCH",
            type: "PRICE_MISMATCH",
            expectedPrice: authorizedPrice,
            expected: authorizedPrice,
            actualPrice: agg.maxPrice,
            actual: agg.maxPrice,
            diffPercent: Number(priceIncreasePct.toFixed(2)),
            priceVariancePercent: Number(priceIncreasePct.toFixed(2)),
            qtyVariancePercent: 0,
            message: `Price mismatch: Invoiced unit price SAR ${agg.maxPrice.toFixed(2)} exceeds authorized PO price SAR ${authorizedPrice.toFixed(2)} (${priceIncreasePct.toFixed(2)}% variance; SOCPA 0% tolerance violated).`
          });
        }
      }

      // 3. Goods Acceptance Check (GRN delivery verification)
      if (acceptedQty <= 0) {
        discrepancies.push({
          poItemId,
          itemId: poItemId,
          description: itemDesc,
          discrepancyType: "UNACCEPTED_GOODS",
          type: "UNACCEPTED_GOODS",
          expectedQty: 0,
          expected: 0,
          actualQty: currentBilledQty,
          actual: currentBilledQty,
          priceVariancePercent: 0,
          qtyVariancePercent: 100,
          message: `Unaccepted goods: No physical delivery or accepted GRN recorded for "${itemDesc}".`
        });
      } else if (currentBilledQty > remainingAllowedQty + this.QTY_TOLERANCE) {
        // 4. Cumulative Quantity Check against accepted GRN minus historical approved bills
        const qtyVariancePercent = remainingAllowedQty > 0 
          ? ((currentBilledQty - remainingAllowedQty) / remainingAllowedQty) * 100
          : 100;

        const histNote = historicalBilled > 0 
          ? ` (${historicalBilled} already approved on previous bills; remaining deliverable: ${remainingAllowedQty})`
          : ``;

        discrepancies.push({
          poItemId,
          itemId: poItemId,
          description: itemDesc,
          discrepancyType: "QTY_EXCEEDED",
          type: "QTY_EXCEEDED",
          expectedQty: remainingAllowedQty,
          expected: remainingAllowedQty,
          actualQty: currentBilledQty,
          actual: currentBilledQty,
          diffPercent: Number(qtyVariancePercent.toFixed(2)),
          priceVariancePercent: 0,
          qtyVariancePercent: Number(qtyVariancePercent.toFixed(2)),
          message: `Quantity exceeded: Billed quantity ${currentBilledQty}${histNote} exceeds accepted GRN delivered quantity ${acceptedQty}.`
        });
      }
    }

    const totalPoAmount = poItems.reduce((sum, item) => sum + (Number(item.quantity) * Number(item.unitPrice)), 0);
    const totalReceivedQty = Array.from(acceptedQtyMap.values()).reduce((sum, qty) => sum + qty, 0);
    const variance = Number((totalBilledAmount - totalPoAmount).toFixed(2));

    const isMatched = discrepancies.length === 0;

    return {
      isMatched,
      status: isMatched ? "APPROVED" : "DISCREPANCY",
      matchingStatus: isMatched ? "MATCHED" : "TOLERANCE_EXCEEDED",
      discrepancies,
      summary: {
        totalPoAmount: Number(totalPoAmount.toFixed(2)),
        totalBilledAmount: Number(totalBilledAmount.toFixed(2)),
        variance,
        totalReceivedQty,
        totalBilledQty
      }
    };
  }

  /**
   * Unified transactional vendor bill receipt-matching, persistence, and SOCPA GL posting service.
   * Used by both POST /api/procurement/vendor-bills and POST /api/procurement/pos/:id/vendor-invoices/approve.
   * Guarantees:
   * - Serializable row locking on the parent PurchaseOrder
   * - Replay detection on (poId, vendorBillNo) -> 409 DUPLICATE_VENDOR_BILL
   * - Duplicate line aggregation and cumulative check against historical APPROVED VendorBills
   * - Atomic GL posting (Dr 5010/2020, Dr 1050 VAT Input, Cr 2010 AP) and Account.balance updates when APPROVED
   * - Full transaction rollback if GL posting fails
   */
  public static async processAndPostVendorBill(params: {
    poId: string;
    vendorBillNo: string;
    supplierName?: string;
    billItems?: Array<{
      poItemId?: string;
      description?: string;
      quantityBilled?: number;
      quantity?: number;
      unitPrice: number;
    }>;
    user?: any;
    role: string;
    requireStrictApproval?: boolean;
    simulateGlFailure?: boolean;
  }): Promise<{
    vendorBill: any;
    matchResult: ThreeWayMatchResult;
    journalEntry: any;
  }> {
    const {
      poId,
      vendorBillNo,
      supplierName,
      billItems: rawInputItems,
      user,
      role,
      requireStrictApproval = false,
      simulateGlFailure = false,
    } = params;

    const cleanBillNo = String(vendorBillNo || "").trim();
    if (!cleanBillNo) {
      const err: any = new Error("vendorBillNo / invoiceNumber is required");
      err.statusCode = 400;
      throw err;
    }

    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);
    const year = accountingYear();

    return await withSerializableTransaction(async (tx) => {
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${poId} FOR UPDATE`;
      }

      const lockPo = await projectOperation(tx,'purchaseOrder','updateMany',{
        where: { id: poId },
        data: { updatedAt: new Date() },
      });
      if (lockPo.count === 0) {
        const err: any = new Error("Purchase Order not found");
        err.statusCode = 404;
        throw err;
      }

      const po = await tx.purchaseOrder.findUnique({
        where: { id: poId },
        include: { items: true, grns: true },
      });
      if (!po) {
        const err: any = new Error("Purchase Order not found");
        err.statusCode = 404;
        throw err;
      }

      if (!po.items || po.items.length === 0) {
        const err: any = new Error("Purchase Order has no line items to match against.");
        err.statusCode = 400;
        err.code = "NO_PO_ITEMS";
        throw err;
      }

      // Check for duplicate bill replay inside serialized transaction
      const duplicateInTx = await tx.vendorBill.findFirst({
        where: { poId: po.id, vendorBillNo: cleanBillNo },
      });
      if (duplicateInTx) {
        const dupErr: any = new Error(
          `Vendor bill '${cleanBillNo}' has already been processed for Purchase Order ${po.code || po.id}`
        );
        dupErr.statusCode = 409;
        dupErr.code = "DUPLICATE_VENDOR_BILL";
        dupErr.existingBillId = duplicateInTx.id;
        throw dupErr;
      }

      // Normalize bill items (support both billItems[{poItemId, quantityBilled, unitPrice}] and items[{poItemId, quantity, unitPrice}])
      const normalizedInput: BillItemMatchInput[] =
        rawInputItems && rawInputItems.length > 0
          ? rawInputItems.map((it) => {
              const candidates = po.items.filter((line: any) => it.poItemId
                ? line.id === it.poItemId
                : it.description ? line.description.trim().toLowerCase() === String(it.description).trim().toLowerCase()
                : rawInputItems.length === 1 && po.items.length === 1);
              if (candidates.length !== 1) throw Object.assign(new Error("Bill line must identify a unique item on this PO."), {statusCode:400, httpStatus:400});
              const matchedPoItem = candidates[0];
              const qtyVal = it.quantityBilled !== undefined ? Number(it.quantityBilled) : Number(it.quantity);
              const priceVal = Number(it.unitPrice);
              return {
                poItemId: it.poItemId || matchedPoItem?.id || "UNKNOWN_PO_ITEM",
                quantityBilled: qtyVal,
                unitPrice: priceVal,
                description: it.description || matchedPoItem?.description,
              };
            })
          : po.items.map((pi: any) => ({
              poItemId: pi.id,
              quantityBilled: Number(pi.quantity),
              unitPrice: Number(pi.unitPrice),
              description: pi.description,
            }));

      if (!normalizedInput.length || new Set(normalizedInput.map(it=>it.poItemId)).size !== normalizedInput.length)
        throw Object.assign(new Error("One bill line per PO item is required."), {statusCode:400, httpStatus:400});
      for (const it of normalizedInput) {
        const q = Number(it.quantityBilled);
        const p = Number(it.unitPrice);
        if (!Number.isFinite(q) || !Number.isFinite(p) || q <= 0 || p < 0) {
          const invalidErr: any = new Error(
            "Invalid bill item: quantityBilled must be positive (>0) and unitPrice non-negative (>=0)"
          );
          invalidErr.statusCode = 400;
          invalidErr.code = "INVALID_BILL_ITEM";
          throw invalidErr;
        }
      }

      // Fetch historical approved AND paid bills on this PO (never drop PAID bills from cumulative 3-way match history!)
      const priorApprovedBills = await tx.vendorBill.findMany({
        where: { poId: po.id, status: { in: ["APPROVED", "PAID"] } },
        include: { billItems: true },
      });
      const historicalBilledItems: { poItemId: string; quantityBilled: number }[] = [];
      for (const pb of priorApprovedBills) {
        for (const bit of pb.billItems) {
          historicalBilledItems.push({
            poItemId: bit.poItemId,
            quantityBilled: Number(bit.quantityBilled),
          });
        }
      }

      const evalResult = ThreeWayMatchingService.evaluateMatch({
        poItems: po.items,
        billItems: normalizedInput,
        historicalBilledItems,
      });

      if (requireStrictApproval && !evalResult.isMatched) {
        const matchErr: any = new Error(
          `3-Way Matching failed: ${evalResult.discrepancies.map((d) => d.message).join("; ")}`
        );
        matchErr.statusCode = 400;
        matchErr.code = "MATCHING_TOLERANCE_EXCEEDED";
        matchErr.discrepancies = evalResult.discrepancies;
        throw matchErr;
      }

      const subtotal = roundHalala(
        normalizedInput.reduce(
          (sum: number, it: BillItemMatchInput) => sum + roundHalala(Number(it.quantityBilled) * Number(it.unitPrice)),
          0
        )
      );
      const vatAmount = roundHalala(subtotal * vatRate);
      const totalAmount = roundHalala(subtotal + vatAmount);

      const count = await tx.vendorBill.count();
      const code = `VB-${year}-${String(count + 1).padStart(6, "0")}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;

      const createdBill = await tx.vendorBill.create({
        data: {
          code,
          vendorBillNo: cleanBillNo,
          submittedById: user?.id || null,
          supplierName: supplierName || po.supplierName,
          poId: po.id,
          projectId: po.projectId || null,
          subtotal,
          vatAmount,
          totalAmount,
          status: evalResult.status,
          matchingStatus: evalResult.matchingStatus,
          matchNotes: evalResult.isMatched
            ? "SOCPA 3-Way Matching Verified: 0% price tolerance and GRN delivered quantities satisfied."
            : `Discrepancies found (${evalResult.discrepancies.length}): ${evalResult.discrepancies.map((d: any) => d.message).join("; ")}`,
          billItems: {
            create: normalizedInput
              .map((it) => ({
                poItemId: it.poItemId,
                quantityBilled: Number(it.quantityBilled),
                unitPrice: Number(it.unitPrice),
                totalExVat: roundHalala(Number(it.quantityBilled) * Number(it.unitPrice)),
              })),
          },
        },
        include: { billItems: true, po: true },
      });

      let journalEntry: any = null;

      if (evalResult.isMatched && evalResult.status === "APPROVED") {
        if (simulateGlFailure && process.env.NODE_ENV !== "production") {
          const simErr: any = new Error("SIMULATED_GL_POSTING_FAILURE: General Ledger posting failed inside transaction.");
          simErr.statusCode = 500;
          simErr.code = "GL_POSTING_FAILED";
          throw simErr;
        }

        journalEntry = await ThreeWayMatchingService.postApprovedVendorBillAccounting({
          tx,
          po,
          bill: createdBill,
          cleanBillNo,
          subtotal,
          vatAmount,
          totalAmount,
          priorApprovedBills,
          historicalBilledItems,
          normalizedInput,
          isOverride: false,
        });
      }

      await logAudit(
        evalResult.isMatched ? "APPROVE" : "CREATE",
        "VendorBill",
        createdBill.id,
        `Processed Vendor Bill ${createdBill.code} (Invoice: ${cleanBillNo}) for PO ${po.code}. Status: ${createdBill.status}, Matching: ${createdBill.matchingStatus}.`,
        user || role,
        tx
      );

      return { vendorBill: createdBill, matchResult: evalResult, journalEntry };
    });
  }

  /**
   * Shared transactional helper to post SOCPA GL and ProjectCost for an approved VendorBill.
   */
  private static async postApprovedVendorBillAccounting(params: {
    tx: any;
    po: any;
    bill: any;
    cleanBillNo: string;
    subtotal: number;
    vatAmount: number;
    totalAmount: number;
    priorApprovedBills: any[];
    historicalBilledItems: { poItemId: string; quantityBilled: number }[];
    normalizedInput: BillItemMatchInput[];
    isOverride: boolean;
  }): Promise<any> {
    const {
      tx,
      po,
      bill: createdBill,
      cleanBillNo,
      subtotal,
      vatAmount,
      totalAmount,
      priorApprovedBills,
      historicalBilledItems,
      normalizedInput,
      isOverride,
    } = params;

    const postingDate = new Date();
    await AccountingAutomationService.assertAccountingPeriodOpen(postingDate, tx);

    const grnAccrualAcc = await tx.account.findUnique({ where: { code: "2020" } });
    const expenseAcc = await tx.account.findUnique({ where: { code: "5010" } });
    const vatInputAcc = await tx.account.findUnique({ where: { code: "1050" } });
    const apAcc = await tx.account.findUnique({ where: { code: "2010" } });

    const grnIds = (po.grns || []).map((g: any) => g.id);
    const receipts = grnIds.length
      ? await tx.journalEntryLine.aggregate({
          where: {
            account: { code: "2020" },
            journalEntry: { referenceType: "GRN", referenceId: { in: grnIds }, status: "POSTED" },
          },
          _sum: { credit: true, debit: true },
        })
      : { _sum: { credit: 0, debit: 0 } };
    const accrued = roundHalala((receipts._sum.credit || 0) - (receipts._sum.debit || 0));
    let existingGrnAccrualJv = accrued > 0;
    let clearing = subtotal;
    if (existingGrnAccrualJv) {
      const priorBillIds = priorApprovedBills.map((b: any) => b.id);
      const prior = priorBillIds.length
        ? await tx.journalEntryLine.aggregate({
            where: {
              account: { code: "2020" },
              journalEntry: { referenceType: "VENDOR_BILL", referenceId: { in: priorBillIds }, status: "POSTED" },
            },
            _sum: { debit: true, credit: true },
          })
        : { _sum: { debit: 0, credit: 0 } };
      const open = roundHalala(accrued - (prior._sum.debit || 0) + (prior._sum.credit || 0));
      const remaining = (includeNew: boolean) => {
        const billed = new Map<string, number>();
        for (const row of includeNew ? [...historicalBilledItems, ...normalizedInput] : historicalBilledItems) {
          billed.set(row.poItemId, (billed.get(row.poItemId) || 0) + row.quantityBilled);
        }
        return roundHalala(
          po.items.reduce(
            (sum: number, line: PoItemMatchInput) =>
              sum + Math.max(0, Number(line.receivedQuantity || 0) - (billed.get(line.id) || 0)) * line.unitPrice,
            0
          )
        );
      };
      const after = remaining(true);
      if (!isOverride) {
        if (Math.abs(open - remaining(false)) > 0.010001 || open < 0 || after > open + 0.010001) {
          throw Object.assign(new Error("Reconcile posted receipts and previous vendor bills before billing this PO."), {
            code: "GRNI_RECONCILIATION_REQUIRED",
            statusCode: 409,
            httpStatus: 409,
          });
        }
        clearing = roundHalala(Math.max(0, open - after));
      } else {
        // Override approval clears any remaining open GRN accrual up to open balance; excess posts to 5010 variance.
        if (open > 0) {
          clearing = roundHalala(Math.min(open, Math.max(0, open - after) || Math.min(open, subtotal)));
        } else {
          existingGrnAccrualJv = false;
          clearing = subtotal;
        }
      }
      if (existingGrnAccrualJv && clearing <= 0) {
        existingGrnAccrualJv = false;
        clearing = subtotal;
      }
    }
    const variance = roundHalala(clearing - subtotal);
    if ((variance !== 0 && !expenseAcc?.isActive) || (vatAmount > 0 && !vatInputAcc?.isActive)) {
      throw Object.assign(new Error("Activate the required purchase variance and input VAT accounts before billing."), {
        code: "GL_ACCOUNT_MISSING",
        statusCode: 409,
        httpStatus: 409,
      });
    }

    const debitTargetAcc = existingGrnAccrualJv && grnAccrualAcc ? grnAccrualAcc : expenseAcc;

    if (!debitTargetAcc || !apAcc || !debitTargetAcc.isActive || !apAcc.isActive) {
      const glErr: any = new Error(
        "GL_ACCOUNT_MISSING: Required SOCPA General Ledger accounts (2020 GRN Accrual / 5010 Project Cost, 2010 Trade Accounts Payable) are missing or inactive. Vendor bill approval rolled back."
      );
      glErr.statusCode = 500;
      glErr.code = "GL_ACCOUNT_MISSING";
      throw glErr;
    }

    // Net out landed-cost charges already linked to this VendorBill so AP (2010) and Input VAT (1050)
    // are never credited/debited twice:
    //  - Invoiced charges (invoiceRef set at posting) already credited AP 2010 & debited VAT 1050 on GRN/GRN-charge.
    //  - Accrued charges settled via link-bill already posted Dr 2025 / Cr AP 2010 (and Dr 1050 for any charge VAT).
    const [linkedPoCharges, linkedGrnCharges] = await Promise.all([
      tx.purchaseOrderCharge.findMany({ where: { vendorBillId: createdBill.id } }),
      tx.grnCharge.findMany({ where: { vendorBillId: createdBill.id } }),
    ]);

    let alreadyApTotal = 0;
    let alreadyVatDebit = 0;
    for (const c of linkedPoCharges) {
      const exVat = roundHalala(Number(c.allocatedAmount || 0));
      const vat = roundHalala(Number(c.allocatedVatAmount || 0));
      if (exVat <= 0) continue;
      const hasInv = Boolean(c.invoiceRef && String(c.invoiceRef).trim().length > 0);
      if (hasInv || c.settlementJournalEntryId) {
        alreadyApTotal = roundHalala(alreadyApTotal + exVat + vat);
        alreadyVatDebit = roundHalala(alreadyVatDebit + vat);
      }
    }
    for (const c of linkedGrnCharges) {
      if (c.status !== "APPLIED") continue;
      const exVat = roundHalala(Number(c.amount || 0));
      const vat = roundHalala(Number(c.vatAmount || 0));
      if (exVat <= 0) continue;
      const hasInv = Boolean(c.invoiceRef && String(c.invoiceRef).trim().length > 0);
      if (hasInv || c.settlementJournalEntryId) {
        alreadyApTotal = roundHalala(alreadyApTotal + exVat + vat);
        alreadyVatDebit = roundHalala(alreadyVatDebit + vat);
      }
    }

    let journalEntry: any = null;
    if (alreadyApTotal > 0) {
      const netApCredit = roundHalala(Math.max(0, totalAmount - alreadyApTotal));
      const netVatDebit = roundHalala(Math.max(0, vatAmount - alreadyVatDebit));
      const netBaseDebit = roundHalala(Math.max(0, netApCredit - netVatDebit));

      if (netApCredit > 0.001) {
        if (netVatDebit > 0 && !vatInputAcc?.isActive) {
          throw Object.assign(new Error("Activate the required input VAT account before billing."), {
            code: "GL_ACCOUNT_MISSING",
            statusCode: 409,
            httpStatus: 409,
          });
        }
        const jvCode = await AccountingAutomationService.generateJvCode("JV-VB", tx);
        const jvLines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [];

        if (netBaseDebit > 0) {
          const grniClearAmt = existingGrnAccrualJv && grnAccrualAcc ? roundHalala(Math.min(clearing, netBaseDebit)) : 0;
          const expAmt = roundHalala(netBaseDebit - grniClearAmt);
          if (grniClearAmt > 0 && grnAccrualAcc) {
            jvLines.push({
              accountId: grnAccrualAcc.id,
              debit: grniClearAmt,
              credit: 0,
              description: `Clear GRN Accrual (2020) net of linked landed-cost charges for Vendor Bill ${createdBill.code} (${cleanBillNo})`,
            });
          }
          if (expAmt > 0 && expenseAcc) {
            jvLines.push({
              accountId: expenseAcc.id,
              debit: expAmt,
              credit: 0,
              description: `Debit Direct Cost / Expense (5010) net of linked landed-cost charges for Vendor Bill ${createdBill.code} (${cleanBillNo})`,
            });
          }
        }
        if (netVatDebit > 0 && vatInputAcc) {
          jvLines.push({
            accountId: vatInputAcc.id,
            debit: netVatDebit,
            credit: 0,
            description: `Debit VAT Input Recoverable (1050) for Vendor Bill ${createdBill.code} (${cleanBillNo})`,
          });
        }
        jvLines.push({
          accountId: apAcc.id,
          debit: 0,
          credit: netApCredit,
          description: `Credit Trade Accounts Payable (2010) net of linked landed-cost charges for Vendor Bill ${createdBill.code} (${cleanBillNo})`,
        });

        journalEntry = await postJournalEntry(tx, {
          code: jvCode,
          entryDate: postingDate,
          description: `${isOverride ? "Override-Approved" : "3-Way Matched"} Vendor Bill ${createdBill.code} (net of linked landed-cost charges, Supplier Inv: ${cleanBillNo}) for PO ${po.code}`,
          referenceType: "VENDOR_BILL",
          referenceId: createdBill.id,
          lines: jvLines,
          actor: (params as any).actor || createdBill.approvedBy || "Finance Manager",
        });
      }
    } else {
      const useVatInput = Boolean(vatInputAcc && vatInputAcc.isActive && vatAmount > 0);
      const debitBaseAmt = clearing;
      const jvCode = await AccountingAutomationService.generateJvCode("JV-VB", tx);

      const jvLines: Array<{ accountId: string; debit: number; credit: number; description: string }> = [
        {
          accountId: debitTargetAcc.id,
          debit: debitBaseAmt,
          credit: 0,
          description: existingGrnAccrualJv
            ? `Clear GRN Accrual / Unbilled Payables (2020) for Vendor Bill ${createdBill.code} (${cleanBillNo}) on PO ${po.code}`
            : `Debit Direct Cost / Expense (5010) for Vendor Bill ${createdBill.code} (${cleanBillNo}) on PO ${po.code}`,
        },
      ];

      if (variance !== 0) {
        jvLines.push({
          accountId: expenseAcc.id,
          debit: Math.max(0, -variance),
          credit: Math.max(0, variance),
          description: "Purchase price variance for " + createdBill.code,
        });
      }
      if (useVatInput && vatInputAcc) {
        jvLines.push({
          accountId: vatInputAcc.id,
          debit: vatAmount,
          credit: 0,
          description: `Debit VAT Input Recoverable (1050) for Vendor Bill ${createdBill.code} (${cleanBillNo})`,
        });
      }

      jvLines.push({
        accountId: apAcc.id,
        debit: 0,
        credit: totalAmount,
        description: `Credit Trade Accounts Payable (2010) to ${createdBill.supplierName} for Vendor Bill ${createdBill.code} (${cleanBillNo})`,
      });

      journalEntry = await postJournalEntry(tx, {
        code: jvCode,
        entryDate: postingDate,
        description: `${isOverride ? "Override-Approved" : "3-Way Matched"} Vendor Bill ${createdBill.code} (Supplier Inv: ${cleanBillNo}) for PO ${po.code}`,
        referenceType: "VENDOR_BILL",
        referenceId: createdBill.id,
        lines: jvLines,
        actor: (params as any).actor || createdBill.approvedBy || "Finance Manager",
      });
    }

    const projectOrigin = po.requisitionId
      ? await tx.siteMaterialRequisition.findUnique({ where: { id: po.requisitionId }, select: { stageId: true } })
      : null;
    if (po.projectId && subtotal > 0) {
      const pcSourceKey = `PROC-VB-${createdBill.id}`;
      const existingPc = await tx.projectCost.findFirst({ where: { sourceKey: pcSourceKey } });
      if (!existingPc) {
        const pcCode = `PC-VB-${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`;
        await projectOperation(tx, "projectCost", "create", {
          data: {
            code: pcCode,
            projectId: po.projectId,
            stageId: projectOrigin?.stageId || null,
            category: "Materials",
            description: `Procurement Vendor Bill ${createdBill.code} (${cleanBillNo}) — PO ${po.code} (${createdBill.supplierName})`,
            quantity: 1,
            unit: "LS",
            unitCost: subtotal,
            estimatedCost: 0,
            actualCost: subtotal,
            supplier: createdBill.supplierName,
            reference: createdBill.code,
            sourceModule: "PROCUREMENT",
            sourceKey: pcSourceKey,
            notes: isOverride ? `Finance override-approved against PO ${po.code}` : `3-Way Matched against PO ${po.code}`,
          },
        });
      }
    }
    if (po.projectId) {
      const ledger = await tx.projectCost.findMany({ where: { projectId: po.projectId } });
      const lines = await tx.stageCostLineItem.findMany({
        where: { stage: { milestone: { projectId: po.projectId } }, isActual: true },
      });
      await tx.project.update({
        where: { id: po.projectId },
        data: {
          actualCost: roundHalala(
            ledger.reduce((sum, cost) => sum + cost.actualCost, 0) +
              lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
          ),
        },
      });
      if (projectOrigin?.stageId) {
        const stageId = projectOrigin.stageId;
        const stage = await tx.stage.update({
          where: { id: stageId },
          data: {
            actMaterials: roundHalala(
              ledger
                .filter((cost) => cost.stageId === stageId && ["MATERIAL", "MATERIALS"].includes(cost.category.toUpperCase()))
                .reduce((sum, cost) => sum + cost.actualCost, 0) +
                lines
                  .filter((line) => line.stageId === stageId && ["MATERIAL", "MATERIALS"].includes(line.category.toUpperCase()))
                  .reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
            ),
            actualCost: roundHalala(
              ledger.filter((cost) => cost.stageId === stageId).reduce((sum, cost) => sum + cost.actualCost, 0) +
                lines.filter((line) => line.stageId === stageId).reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
            ),
          },
        });
        const total = await tx.stage.aggregate({ where: { milestoneId: stage.milestoneId }, _sum: { actualCost: true } });
        await tx.milestone.update({
          where: { id: stage.milestoneId },
          data: { actualCost: roundHalala(total._sum.actualCost || 0) },
        });
      }
    }

    return journalEntry;
  }

  /**
   * Finance override-approval for a DISCREPANCY / TOLERANCE_EXCEEDED VendorBill.
   * Atomically transitions status to APPROVED and posts SOCPA GL + ProjectCost.
   */
  public static async approveOverrideVendorBill(params: {
    billId: string;
    reason?: string;
    user?: any;
    role: string;
  }): Promise<{ vendorBill: any; journalEntry: any }> {
    const { billId, reason, user, role } = params;
    const cleanReason = typeof reason === "string" ? reason.trim() : "";
    if (!cleanReason) throw Object.assign(new Error("A finance override reason is required."), {statusCode:400});

    return await withSerializableTransaction(async (tx) => {
      const dbUrl = (process.env.DATABASE_URL || "").toLowerCase();
      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "VendorBill" WHERE "id" = ${billId} FOR UPDATE`;
      }

      const bill = await tx.vendorBill.findUnique({
        where: { id: billId },
        include: {
          billItems: true,
          po: { include: { items: true, grns: true } },
        },
      });
      if (!bill) {
        const err: any = new Error("Vendor bill not found.");
        err.statusCode = 404;
        err.httpStatus = 404;
        throw err;
      }
      if (bill.status === "CANCELLED") {
        const err: any = new Error(`Vendor bill ${bill.code} is CANCELLED and cannot be approved.`);
        err.statusCode = 409;
        err.httpStatus = 409;
        err.code = "VENDOR_BILL_CANCELLED";
        throw err;
      }
      if (bill.status === "APPROVED" || bill.status === "PAID") {
        const err: any = new Error(`Vendor bill ${bill.code} is already ${bill.status}.`);
        err.statusCode = 409;
        err.httpStatus = 409;
        err.code = "VENDOR_BILL_ALREADY_APPROVED";
        throw err;
      }

      if (bill.totalAmount >= 50_000 && role !== "MD / Executive Director")
        throw Object.assign(new Error("An MD / Executive Director must approve overrides from SAR 50,000."),{statusCode:403});
      if (!bill.submittedById && bill.status === "DISCREPANCY") {
        const evidence = await tx.auditLog.findMany({where:{entity:"VendorBill",entityId:bill.id,action:"CREATE"},select:{actorId:true}});
        if (evidence.length !== 1 || !evidence[0].actorId)
          throw Object.assign(new Error("Submitter unknown. Reconcile the creation audit or cancel and resubmit."),{statusCode:409,code:"UNKNOWN_SUBMITTER"});
        bill.submittedById=evidence[0].actorId;
        await tx.vendorBill.update({where:{id:bill.id},data:{submittedById:bill.submittedById}});
        await logAudit("RECOVER_SUBMITTER","VendorBill",bill.id,"Creation audit identifies "+bill.submittedById,user,tx);
      }
      if (bill.status !== "DISCREPANCY" || !bill.submittedById || !user?.id || bill.submittedById === user.id)
        throw Object.assign(new Error("Only a different finance approver can override a discrepancy with a known submitter."), {statusCode:403});
      const po = bill.po;
      if (!po) {
        const err: any = new Error("Parent Purchase Order not found for vendor bill.");
        err.statusCode = 404;
        err.httpStatus = 404;
        throw err;
      }

      if (dbUrl.startsWith("postgres://") || dbUrl.startsWith("postgresql://")) {
        await tx.$executeRaw`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${po.id} FOR UPDATE`;
      }

      const priorApprovedBills = await tx.vendorBill.findMany({
        where: { poId: po.id, id: { not: bill.id }, status: { in: ["APPROVED", "PAID"] } },
        include: { billItems: true },
      });
      const historicalBilledItems: { poItemId: string; quantityBilled: number }[] = [];
      for (const pb of priorApprovedBills) {
        for (const bit of pb.billItems) {
          historicalBilledItems.push({
            poItemId: bit.poItemId,
            quantityBilled: Number(bit.quantityBilled),
          });
        }
      }

      const normalizedInput: BillItemMatchInput[] = bill.billItems.map((it: any) => ({
        poItemId: it.poItemId,
        quantityBilled: Number(it.quantityBilled),
        unitPrice: Number(it.unitPrice),
      }));

      const subtotal = roundHalala(bill.billItems.reduce((sum, line) => sum + roundHalala(line.quantityBilled * line.unitPrice), 0));
      if (!bill.billItems.length || bill.billItems.some(line => !po.items.some(row=>row.id===line.poItemId)
        || line.quantityBilled <= 0 || line.unitPrice < 0 || line.totalExVat !== roundHalala(line.quantityBilled * line.unitPrice))
        || !Number.isFinite(subtotal) || subtotal !== bill.subtotal || bill.vatAmount < 0
        || roundHalala(subtotal + bill.vatAmount) !== bill.totalAmount)
        throw Object.assign(new Error("Stored bill lines do not reconcile with the PO or payable. Cancel and re-enter the bill."), {statusCode:409});
      const journalEntry = await ThreeWayMatchingService.postApprovedVendorBillAccounting({
        tx,
        po,
        bill,
        cleanBillNo: bill.vendorBillNo,
        subtotal: roundHalala(bill.subtotal),
        vatAmount: roundHalala(bill.vatAmount),
        totalAmount: roundHalala(bill.totalAmount),
        priorApprovedBills,
        historicalBilledItems,
        normalizedInput,
        isOverride: true,
      });

      const overrideNote = `Finance override-approved${cleanReason ? `: ${cleanReason}` : ""}`;
      const updatedBill = await tx.vendorBill.update({
        where: { id: bill.id },
        data: {
          status: "APPROVED",
          matchingStatus: bill.matchingStatus === "MATCHED" ? "MATCHED" : "OVERRIDE_APPROVED",
          matchNotes: bill.matchNotes ? `${bill.matchNotes} | ${overrideNote}` : overrideNote,
        },
        include: { billItems: true, po: true },
      });

      await logAudit(
        "APPROVE",
        "VendorBill",
        updatedBill.id,
        `Finance override-approved Vendor Bill ${updatedBill.code} (Invoice: ${updatedBill.vendorBillNo}) for PO ${po.code}${cleanReason ? `. Reason: ${cleanReason}` : ""}`,
        user || role,
        tx
      );

      return { vendorBill: updatedBill, journalEntry };
    });
  }

  /**
   * Cancels an unapproved / discrepancy VendorBill so it is not a workflow dead-end.
   */
  public static async cancelVendorBill(params: {
    billId: string;
    reason?: string;
    user?: any;
    role: string;
  }): Promise<any> {
    const { billId, reason, user, role } = params;
    const cleanReason = reason ? String(reason).trim() : "";

    return await withSerializableTransaction(async (tx) => {
      const bill = await tx.vendorBill.findUnique({ where: { id: billId } });
      if (!bill) {
        const err: any = new Error("Vendor bill not found.");
        err.statusCode = 404;
        err.httpStatus = 404;
        throw err;
      }
      if (bill.status === "APPROVED" || bill.status === "PAID") {
        const err: any = new Error(`Cannot cancel Vendor Bill ${bill.code} with status ${bill.status}.`);
        err.statusCode = 409;
        err.httpStatus = 409;
        err.code = "VENDOR_BILL_NOT_CANCELLABLE";
        throw err;
      }
      if (bill.status === "CANCELLED") {
        const err: any = new Error(`Vendor Bill ${bill.code} is already CANCELLED.`);
        err.statusCode = 409;
        err.httpStatus = 409;
        err.code = "VENDOR_BILL_ALREADY_CANCELLED";
        throw err;
      }

      const cancelNote = `Cancelled${cleanReason ? `: ${cleanReason}` : ""}`;
      const cancelled = await tx.vendorBill.update({
        where: { id: bill.id },
        data: {
          status: "CANCELLED",
          matchNotes: bill.matchNotes ? `${bill.matchNotes} | ${cancelNote}` : cancelNote,
        },
        include: { billItems: true, po: true },
      });

      await logAudit(
        "CANCEL",
        "VendorBill",
        cancelled.id,
        `Cancelled Vendor Bill ${cancelled.code} (Invoice: ${cancelled.vendorBillNo})${cleanReason ? `. Reason: ${cleanReason}` : ""}`,
        user || role,
        tx
      );

      return cancelled;
    });
  }

  /**
   * Helper instance wrapper
   */
  public match(poItems: PoItemMatchInput[], grnItems: GrnItemMatchInput[], billItems: BillItemMatchInput[]): ThreeWayMatchResult {
    return ThreeWayMatchingService.evaluateMatch({ poItems, grnItems, billItems });
  }
}
