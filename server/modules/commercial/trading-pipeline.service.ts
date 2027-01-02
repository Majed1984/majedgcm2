import { prisma, roundHalala } from "../../utils";
import { enrichPurchaseOrderWithLandedCosts } from "../procurement/landed-cost.service";

export type PipelineStageStatus = "DONE" | "IN_PROGRESS" | "PENDING" | "SKIPPED" | "BLOCKED";

export interface TradingPipelineStage {
  order: number;
  key: string;
  label: string;
  status: PipelineStageStatus;
  ref: string | null;
  detail: string;
}

function httpError(message: string, statusCode: number) {
  const err: any = new Error(message);
  err.httpStatus = statusCode;
  err.statusCode = statusCode;
  return err;
}

/**
 * Builds the complete 14-stage Buy-and-Resell Trading Pipeline view for a single
 * Sales Order, linking RFQ, sourcing decisions, vendor bids, quote & margin guard,
 * back-to-back POs, GRNs & landed-cost charges, two-step transfers, delivery notes,
 * ZATCA invoices, payments, and customer/vendor returns, plus live margin.
 */
export async function getTradingPipeline(salesOrderId: string) {
  const order = await prisma.salesOrder.findUnique({
    where: { id: salesOrderId },
    include: {
      client: true,
      warehouse: true,
      rfq: {
        include: {
          lineSourcings: {
            include: {
              material: { select: { id: true, code: true, name: true, unit: true } },
            },
          },
          vendorBids: {
            include: {
              vendor: { select: { id: true, code: true, name: true } },
              material: { select: { id: true, code: true, name: true, unit: true } },
            },
            orderBy: [{ isSelected: "desc" }, { unitCost: "asc" }],
          },
        },
      },
      transaction: {
        include: {
          lineItems: true,
          financialSummary: true,
          marginApprovals: { orderBy: { createdAt: "desc" } },
        },
      },
      proposal: true,
      contract: true,
      items: {
        include: {
          material: { select: { id: true, code: true, name: true, unit: true, minMarginPct: true } },
          preferredVendor: { select: { id: true, code: true, name: true } },
          poItems: {
            include: {
              po: { select: { id: true, code: true, status: true, deliveryMode: true, supplierName: true } },
              grnItems: true,
            },
          },
        },
      },
      purchaseOrders: {
        include: {
          vendor: { select: { id: true, code: true, name: true } },
          items: { include: { material: { select: { id: true, code: true, name: true, weightKg: true } } } },
          charges: { orderBy: { createdAt: "desc" } },
          grns: {
            include: {
              warehouse: { select: { id: true, code: true, name: true } },
              items: { include: { material: { select: { id: true, code: true, name: true } } } },
              charges: { orderBy: { createdAt: "desc" } },
            },
            orderBy: { createdAt: "desc" },
          },
          vendorBills: {
            include: { billItems: true },
            orderBy: { createdAt: "desc" },
          },
          purchaseReturns: {
            include: {
              vendorCredit: true,
              items: true,
            },
            orderBy: { createdAt: "desc" },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      stockTransfers: {
        include: {
          fromWarehouse: { select: { id: true, code: true, name: true } },
          toWarehouse: { select: { id: true, code: true, name: true } },
          material: { select: { id: true, code: true, name: true, unit: true } },
          inTransitItems: true,
        },
        orderBy: { createdAt: "desc" },
      },
      deliveryNotes: {
        include: {
          warehouse: { select: { id: true, code: true, name: true } },
          items: true,
        },
        orderBy: { createdAt: "desc" },
      },
      invoices: {
        include: {
          lines: true,
          payments: { orderBy: { createdAt: "desc" } },
          adjustmentNotes: true,
        },
        orderBy: { createdAt: "desc" },
      },
      salesReturns: {
        include: {
          creditNote: {
            select: {
              id: true,
              code: true,
              status: true,
              invoiceTypeCode: true,
              amount: true,
              vatAmount: true,
              grossAmount: true,
              isIssued: true,
              zatcaUuid: true,
            },
          },
          items: true,
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!order) {
    throw httpError("Sales Order not found.", 404);
  }

  const enrichedPurchaseOrders = order.purchaseOrders.map((po) => enrichPurchaseOrderWithLandedCosts(po));
  const activePos = enrichedPurchaseOrders.filter((po) => !["CANCELLED", "REJECTED"].includes(po.status));
  const allGrns = activePos.flatMap((po) => po.grns || []);
  const allVendorBills = activePos.flatMap((po) => po.vendorBills || []).filter((vb) => vb.status !== "CANCELLED");
  const allPurchaseReturns = order.purchaseOrders.flatMap((po) => po.purchaseReturns || []);
  const approvedPurchaseReturns = allPurchaseReturns.filter((pr) => pr.status === "APPROVED");

  const activeInvoices = order.invoices.filter((inv) => inv.status !== "CANCELLED");
  const taxInvoices = activeInvoices.filter((inv) => inv.invoiceTypeCode === "388");
  const creditNotes = activeInvoices.filter((inv) => inv.invoiceTypeCode === "381");
  const issuedTaxInvoices = taxInvoices.filter((inv) => inv.isIssued || ["UNPAID", "PARTIAL", "PAID", "OVERDUE"].includes(inv.status));
  const allPayments = taxInvoices.flatMap((inv) =>
    (inv.payments || []).map((p) => ({
      ...p,
      invoiceId: inv.id,
      invoiceCode: inv.code,
    }))
  );

  const deliveredDns = order.deliveryNotes.filter((dn) => ["DELIVERED", "INVOICED"].includes(dn.status));
  const dispatchedDns = order.deliveryNotes.filter((dn) => dn.status === "DISPATCHED");
  const approvedSalesReturns = (order.salesReturns || []).filter((sr) => sr.status === "APPROVED");

  // Live Margin & Economics (including landed-cost adjustments and customer returns)
  const orderRevenueExVat = roundHalala(Number(order.subtotal || 0));
  const quotedRevenueExVat = roundHalala(Number(order.transaction?.financialSummary?.totalRevenueExVat ?? order.subtotal ?? 0));
  const grossInvoicedRevenueExVat = roundHalala(taxInvoices.reduce((s, inv) => s + Number(inv.amount || 0), 0));
  const creditNotesExVat = roundHalala(creditNotes.reduce((s, cn) => s + Number(cn.amount || 0), 0));
  const netInvoicedRevenueExVat = roundHalala(Math.max(0, grossInvoicedRevenueExVat - creditNotesExVat));
  const invoicedGrossIncVat = roundHalala(
    taxInvoices.reduce((s, inv) => s + Number(inv.grossAmount || 0), 0) -
      creditNotes.reduce((s, cn) => s + Number(cn.grossAmount || 0), 0)
  );
  const collectedCash = roundHalala(allPayments.reduce((s, p) => s + Number(p.amount || 0), 0));

  const deliveryCogsExVat = roundHalala(deliveredDns.reduce((s, dn) => s + Number(dn.totalCogs || 0), 0));
  const lateLandedCostCogsExVat = roundHalala(
    activePos.reduce(
      (s, po) =>
        s +
        (po.grns || []).reduce(
          (gs: number, grn: any) =>
            gs +
            (grn.charges || [])
              .filter((c: any) => c.status === "APPROVED")
              .reduce((cs: number, c: any) => cs + Number(c.expensedCogsAmount || 0), 0),
          0
        ),
      0
    )
  );
  const totalLandedChargesExVat = roundHalala(
    activePos.reduce((s, po) => s + Number(po.landedCostSummary?.totalAllocatedCharges || 0), 0)
  );
  const returnsRestockedCogsReversal = roundHalala(
    approvedSalesReturns.reduce((s, sr) => s + Number(sr.totalRestockedCost || 0), 0)
  );
  const returnsDamagedWriteOff = roundHalala(
    approvedSalesReturns.reduce((s, sr) => s + Number(sr.totalDamagedCost || 0), 0)
  );

  // Landed COGS reflects delivered goods + late landed-cost charges expensed to COGS - restocked returns
  const landedCogsExVat = roundHalala(
    Math.max(0, deliveryCogsExVat + lateLandedCostCogsExVat - returnsRestockedCogsReversal)
  );
  const activeRevenueExVat = netInvoicedRevenueExVat > 0 ? netInvoicedRevenueExVat : orderRevenueExVat;
  const liveGrossProfit = roundHalala(activeRevenueExVat - landedCogsExVat);
  const liveMarginPct = activeRevenueExVat > 0 ? roundHalala((liveGrossProfit / activeRevenueExVat) * 100) : 0;

  // Compute statuses for all 14 stages
  const rfq = order.rfq;
  const sourcingDecisions = rfq?.lineSourcings || [];
  const vendorBids = rfq?.vendorBids || [];
  const selectedBids = vendorBids.filter((b) => b.isSelected);
  const quote = order.transaction;
  const marginApprovals = quote?.marginApprovals || [];

  const needsBuy =
    sourcingDecisions.some((s) => Number(s.buyQty || 0) > 0) ||
    order.items.some((it) => it.costBasis === "BID" || Number(it.procuredQuantity || 0) > 0) ||
    activePos.length > 0;
  const needsTransfer =
    sourcingDecisions.some((s) => Number(s.transferQty || 0) > 0) ||
    order.items.some((it) => it.costBasis === "TRANSFER") ||
    (order.stockTransfers || []).length > 0;

  const totalOrderedQty = roundHalala(order.items.reduce((s, it) => s + Number(it.quantity || 0), 0));
  const totalReservedQty = roundHalala(order.items.reduce((s, it) => s + Number(it.reservedQuantity || 0), 0));
  const totalDeliveredQty = roundHalala(order.items.reduce((s, it) => s + Number(it.deliveredQuantity || 0), 0));
  const totalReturnedQty = roundHalala(order.items.reduce((s, it) => s + Number(it.returnedQuantity || 0), 0));
  const totalNetDeliveredQty = roundHalala(
    order.items.reduce(
      (s, it) => s + Math.max(0, Number(it.deliveredQuantity || 0) - Number(it.returnedQuantity || 0)),
      0
    )
  );

  const transfers = order.stockTransfers || [];
  const activeTransfers = transfers.filter((t) => t.status !== "CANCELLED");
  const allTransfersReceived =
    activeTransfers.length > 0 && activeTransfers.every((t) => ["RECEIVED", "COMPLETED"].includes(t.status));
  const hasDiscrepancyTransfer = activeTransfers.some((t) => t.status === "IN_TRANSIT_DISCREPANCY");

  const allPosApproved = activePos.length > 0 && activePos.every((po) => !["DRAFT", "PENDING_APPROVAL"].includes(po.status));
  const allPosReceived =
    activePos.length > 0 &&
    activePos.every(
      (po) =>
        ["FULLY_RECEIVED", "DELIVERED", "RECEIVED", "COMPLETED", "CLOSED"].includes(po.status) ||
        (po.items.length > 0 &&
          po.items.every((it) => Number(it.receivedQuantity || 0) >= Number(it.quantity || 0) - 0.0001))
    );

  const approvedBills = allVendorBills.filter((vb) => ["APPROVED", "PAID"].includes(vb.status));
  const paidBills = allVendorBills.filter((vb) => vb.status === "PAID");

  const allInvoicesPaid =
    issuedTaxInvoices.length > 0 &&
    issuedTaxInvoices.every((inv) => inv.status === "PAID") &&
    (collectedCash >= roundHalala(invoicedGrossIncVat) - 0.01 || invoicedGrossIncVat <= 0.01);

  const isConfirmed = order.status !== "DRAFT" && order.status !== "CANCELLED";

  const stages: TradingPipelineStage[] = [
    {
      order: 1,
      key: "RFQ_INTAKE",
      label: "RFQ Intake",
      status: rfq ? "DONE" : order.status === "DRAFT" ? "PENDING" : "SKIPPED",
      ref: rfq?.code || null,
      detail: rfq ? `${rfq.title} (${rfq.status})` : "Direct sales order without RFQ",
    },
    {
      order: 2,
      key: "SOURCING_DECISION",
      label: "Line Sourcing Decision",
      status: sourcingDecisions.length > 0
        ? "DONE"
        : order.items.some((it) => it.costBasis)
          ? "DONE"
          : rfq
            ? "IN_PROGRESS"
            : "SKIPPED",
      ref: sourcingDecisions.length > 0 ? `${sourcingDecisions.length} line(s)` : null,
      detail: sourcingDecisions.length > 0
        ? sourcingDecisions.map((s) => `${s.mode}`).join(", ")
        : order.fulfillmentMode,
    },
    {
      order: 3,
      key: "VENDOR_RFQ_BIDS",
      label: "Vendor Bids & Selection",
      status: !needsBuy && vendorBids.length === 0
        ? "SKIPPED"
        : selectedBids.length > 0
          ? "DONE"
          : vendorBids.length > 0
            ? "IN_PROGRESS"
            : "PENDING",
      ref: vendorBids.length > 0 ? `${selectedBids.length}/${vendorBids.length} selected` : null,
      detail: vendorBids.length > 0
        ? `${vendorBids.length} bid(s) received, ${selectedBids.length} selected`
        : needsBuy
          ? "Awaiting vendor bids"
          : "No vendor purchase required",
    },
    {
      order: 4,
      key: "QUOTE_COSTING",
      label: "Quote Costing (WAC / Bid)",
      status: quote ? "DONE" : order.status === "DRAFT" ? "PENDING" : "SKIPPED",
      ref: quote?.code || null,
      detail: quote ? `Quoted SAR ${quotedRevenueExVat.toFixed(2)} (${quote.status})` : "Direct sales order",
    },
    {
      order: 5,
      key: "MARGIN_GUARD",
      label: "Margin Guard & Approval",
      status: quote?.status === "NEEDS_MARGIN_APPROVAL"
        ? "BLOCKED"
        : marginApprovals.length > 0
          ? "DONE"
          : quote
            ? "DONE"
            : "SKIPPED",
      ref: marginApprovals.length > 0 ? `${marginApprovals[0].overallMarginPct}%` : quote ? `${liveMarginPct}%` : null,
      detail: quote?.status === "NEEDS_MARGIN_APPROVAL"
        ? "Awaiting independent margin approval"
        : marginApprovals.length > 0
          ? `Approved by ${marginApprovals[0].approverName || marginApprovals[0].approverEmail}`
          : quote
            ? "Passed minimum margin policy"
            : "No linked quote",
    },
    {
      order: 6,
      key: "CUSTOMER_ACCEPTANCE",
      label: "Customer Acceptance & PO",
      status: order.clientPoNumber
        ? "DONE"
        : isConfirmed
          ? "IN_PROGRESS"
          : "PENDING",
      ref: order.clientPoNumber || null,
      detail: order.clientPoNumber ? `Client PO: ${order.clientPoNumber}` : "Awaiting client PO reference",
    },
    {
      order: 7,
      key: "SALES_ORDER_CONFIRM",
      label: "Order Confirm & Credit Check",
      status: order.status === "CANCELLED"
        ? "BLOCKED"
        : isConfirmed
          ? "DONE"
          : "PENDING",
      ref: order.code,
      detail: `Order status: ${order.status} (SAR ${orderRevenueExVat.toFixed(2)} ex VAT)`,
    },
    {
      order: 8,
      key: "STOCK_RESERVATION",
      label: "Stock Reservation",
      status: totalNetDeliveredQty >= totalOrderedQty && totalOrderedQty > 0
        ? "DONE"
        : roundHalala(totalReservedQty + totalNetDeliveredQty) >= totalOrderedQty && totalOrderedQty > 0
          ? "DONE"
          : totalReservedQty > 0 || totalNetDeliveredQty > 0
            ? "IN_PROGRESS"
            : "PENDING",
      ref: `${totalReservedQty}/${totalOrderedQty} units`,
      detail: totalReservedQty > 0
        ? `${totalReservedQty} of ${totalOrderedQty} unit(s) reserved`
        : totalNetDeliveredQty > 0
          ? `${totalNetDeliveredQty}/${totalOrderedQty} net unit(s) delivered${totalReturnedQty > 0 ? ` (${totalReturnedQty} returned)` : ""}`
          : "No warehouse stock reserved yet",
    },
    {
      order: 9,
      key: "INTER_WAREHOUSE_TRANSFER",
      label: "Two-Step Stock Transfer",
      status: !needsTransfer && activeTransfers.length === 0
        ? "SKIPPED"
        : hasDiscrepancyTransfer
          ? "BLOCKED"
          : allTransfersReceived
            ? "DONE"
            : activeTransfers.length > 0
              ? "IN_PROGRESS"
              : "PENDING",
      ref: activeTransfers.length > 0 ? activeTransfers.map((t) => t.code).join(", ") : null,
      detail: activeTransfers.length > 0
        ? `${activeTransfers.filter((t) => ["RECEIVED", "COMPLETED"].includes(t.status)).length}/${activeTransfers.length} received`
        : needsTransfer
          ? "Pending inter-warehouse transfer"
          : "No transfer required",
    },
    {
      order: 10,
      key: "BACK_TO_BACK_PO",
      label: "Back-to-Back PO",
      status: !needsBuy && activePos.length === 0
        ? "SKIPPED"
        : allPosApproved
          ? "DONE"
          : activePos.length > 0
            ? "IN_PROGRESS"
            : "PENDING",
      ref: activePos.length > 0 ? activePos.map((p) => p.code).join(", ") : null,
      detail: activePos.length > 0
        ? `${activePos.length} active PO(s), ${activePos.filter((p) => !["DRAFT", "PENDING_APPROVAL"].includes(p.status)).length} approved`
        : needsBuy
          ? "Shortage requires back-to-back PO"
          : "Fulfilled from stock",
    },
    {
      order: 11,
      key: "GRN_LANDED_COST",
      label: "Goods Receipt & Landed Cost",
      status: !needsBuy && allGrns.length === 0
        ? "SKIPPED"
        : allPosReceived
          ? "DONE"
          : allGrns.length > 0
            ? "IN_PROGRESS"
            : activePos.length > 0
              ? "PENDING"
              : "PENDING",
      ref: allGrns.length > 0 ? `${allGrns.length} GRN(s)` : null,
      detail: allGrns.length > 0
        ? `${allGrns.length} receipt(s), charges SAR ${totalLandedChargesExVat.toFixed(2)}`
        : needsBuy
          ? "Awaiting goods receipt"
          : "No receipt required",
    },
    {
      order: 12,
      key: "VENDOR_BILL_MATCH",
      label: "Vendor Bill 3-Way Match",
      status: !needsBuy && allVendorBills.length === 0
        ? "SKIPPED"
        : paidBills.length > 0 && paidBills.length === allVendorBills.length
          ? "DONE"
          : approvedBills.length > 0 || allVendorBills.length > 0
            ? "IN_PROGRESS"
            : activePos.length > 0
              ? "PENDING"
              : "PENDING",
      ref: allVendorBills.length > 0 ? allVendorBills.map((b) => b.code).join(", ") : null,
      detail: allVendorBills.length > 0
        ? `${approvedBills.length}/${allVendorBills.length} approved, ${paidBills.length} paid`
        : needsBuy
          ? "Awaiting vendor bill"
          : "No vendor bill required",
    },
    {
      order: 13,
      key: "DELIVERY_COGS",
      label: "Delivery Dispatch & COGS",
      status: totalNetDeliveredQty >= totalOrderedQty && totalOrderedQty > 0
        ? "DONE"
        : deliveredDns.length > 0 || dispatchedDns.length > 0
          ? "IN_PROGRESS"
          : "PENDING",
      ref: order.deliveryNotes.length > 0 ? order.deliveryNotes.map((d) => d.code).join(", ") : null,
      detail: deliveredDns.length > 0
        ? `${deliveredDns.length} delivered (${totalNetDeliveredQty}/${totalOrderedQty} net units${totalReturnedQty > 0 ? `, ${totalReturnedQty} returned` : ""}, COGS SAR ${deliveryCogsExVat.toFixed(2)})`
        : dispatchedDns.length > 0
          ? `${dispatchedDns.length} dispatched`
          : "Awaiting delivery note",
    },
    {
      order: 14,
      key: "INVOICE_CASH_RETURNS",
      label: "ZATCA Invoice, Cash & Returns",
      status: allInvoicesPaid
        ? "DONE"
        : issuedTaxInvoices.length > 0 || collectedCash > 0
          ? "IN_PROGRESS"
          : "PENDING",
      ref: taxInvoices.length > 0 ? taxInvoices.map((i) => i.code).join(", ") : null,
      detail: `${issuedTaxInvoices.length} issued invoice(s), collected SAR ${collectedCash.toFixed(2)}, ${approvedSalesReturns.length} customer return(s), ${approvedPurchaseReturns.length} vendor return(s)`,
    },
  ];

  const countedStages = stages.filter((s) => s.status !== "SKIPPED");
  const completedStages = countedStages.filter((s) => s.status === "DONE").length;
  const overallProgressPct = countedStages.length > 0
    ? roundHalala((completedStages / countedStages.length) * 100)
    : 0;

  return {
    salesOrder: {
      id: order.id,
      code: order.code,
      status: order.status,
      fulfillmentMode: order.fulfillmentMode,
      procurementStatus: order.procurementStatus,
      clientPoNumber: order.clientPoNumber,
      orderDate: order.orderDate,
      subtotal: order.subtotal,
      vatTotal: order.vatTotal,
      grossTotal: order.grossTotal,
      client: order.client,
      warehouse: order.warehouse,
      items: order.items,
    },
    rfq: rfq
      ? {
          id: rfq.id,
          code: rfq.code,
          title: rfq.title,
          status: rfq.status,
          sourcingDecisions,
        }
      : null,
    vendorBids,
    quote: quote
      ? {
          id: quote.id,
          code: quote.code,
          subject: quote.subject,
          status: quote.status,
          financialSummary: quote.financialSummary,
          marginApprovals,
          lineCount: quote.lineItems.length,
        }
      : null,
    purchaseOrders: enrichedPurchaseOrders,
    transfers,
    deliveries: order.deliveryNotes,
    invoices: activeInvoices,
    payments: allPayments,
    returns: {
      salesReturns: order.salesReturns || [],
      purchaseReturns: allPurchaseReturns,
    },
    liveMargin: {
      quotedRevenueExVat,
      orderRevenueExVat,
      grossInvoicedRevenueExVat,
      creditNotesExVat,
      netInvoicedRevenueExVat,
      activeRevenueExVat,
      invoicedGrossIncVat,
      collectedCash,
      deliveryCogsExVat,
      lateLandedCostCogsExVat,
      totalLandedChargesExVat,
      returnsRestockedCogsReversal,
      returnsDamagedWriteOff,
      landedCogsExVat,
      liveGrossProfit,
      liveMarginPct,
    },
    stages,
    summary: {
      totalStages: 14,
      applicableStages: countedStages.length,
      completedStages,
      inProgressStages: stages.filter((s) => s.status === "IN_PROGRESS").length,
      blockedStages: stages.filter((s) => s.status === "BLOCKED").length,
      skippedStages: stages.filter((s) => s.status === "SKIPPED").length,
      overallProgressPct,
    },
  };
}
