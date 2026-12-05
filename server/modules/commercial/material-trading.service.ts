import crypto from "node:crypto";
import {
  prisma,
  generateCode,
  hasPermission,
  logAudit,
  roundHalala,
  getSystemSettings,
  sendNotification,
  withSerializableTransaction,
} from "../../utils";
import { updateTransactionFinancialSummary } from "../../routes/transactions";
import { projectOperation } from "../../services/project-operation";

function httpError(message: string, httpStatus = 400, code?: string) {
  return Object.assign(new Error(message), { httpStatus, code });
}

async function ensureDefaultWarehouseTx(tx: any) {
  let wh = await tx.warehouse.findFirst({ where: { isDefault: true, isActive: true } });
  if (!wh) {
    wh = await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
  }
  if (!wh) {
    wh = await tx.warehouse.create({
      data: {
        code: "WH-MAIN",
        name: "Main Yanbu Central Warehouse",
        location: "Yanbu Industrial City, KSA",
        managerName: "Warehouse Supervisor",
        isDefault: true,
        isActive: true,
      },
    });
  }
  return wh;
}

async function checkCustomerCreditLimitTx(
  db: any,
  client: { id: string; creditLimit?: number | null },
  additionalOrderGross: number,
  excludeOrderId?: string
) {
  const limit = Number(client.creditLimit || 0);
  if (limit <= 0) {
    return { ok: true, creditLimit: 0, currentExposure: 0, projectedExposure: additionalOrderGross };
  }

  const [unpaidInvoices, openOrders] = await Promise.all([
    db.financeInvoice.findMany({
      where: { clientId: client.id, isIssued: true, status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] } },
      include: { payments: true },
    }),
    db.salesOrder.findMany({
      where: {
        clientId: client.id,
        status: { in: ["CONFIRMED", "PARTIALLY_DELIVERED", "DELIVERED"] },
        ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}),
      },
    }),
  ]);

  let openAr = 0;
  for (const inv of unpaidInvoices) {
    const gross = inv.grossAmount ?? roundHalala(inv.amount * 1.15);
    const paid = inv.payments.reduce((pSum: number, p: any) => pSum + Number(p.amount || 0), 0);
    const remaining = Math.max(0, gross - paid);
    openAr = inv.invoiceTypeCode === "381" ? roundHalala(openAr - remaining) : roundHalala(openAr + remaining);
  }
  openAr = Math.max(0, openAr);

  const unbilledOrders = openOrders.reduce(
    (sum: number, o: any) => sum + Math.max(0, Number(o.grossTotal || 0) - Number(o.invoicedAmount || 0)),
    0
  );
  const currentExposure = roundHalala(openAr + unbilledOrders);
  const projectedExposure = roundHalala(currentExposure + additionalOrderGross);
  return {
    ok: projectedExposure <= limit,
    creditLimit: limit,
    currentExposure,
    projectedExposure,
  };
}

// ============================================================================
// 1. SUPPLIER BIDS MATRIX (RFQ -> VENDOR QUOTES -> WINNER SELECTION -> BOQ QUOTE)
// ============================================================================

export async function listRfqVendorBids(rfqId: string) {
  const rfq = await prisma.rfq.findUnique({ where: { id: rfqId }, select: { id: true, code: true, title: true } });
  if (!rfq) throw httpError("RFQ not found", 404);

  const bids = await prisma.vendorQuoteBid.findMany({
    where: { rfqId },
    include: {
      vendor: { select: { id: true, code: true, name: true, email: true, phone: true, vatNumber: true } },
      material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, sellingPrice: true, quantity: true } },
    },
    orderBy: [{ isSelected: "desc" }, { unitCost: "asc" }, { createdAt: "asc" }],
  });

  // Compute lowest unitCost per item group (materialId or normalized description)
  const lowestByGroup = new Map<string, number>();
  for (const bid of bids) {
    const groupKey = bid.materialId ? `mat:${bid.materialId}` : `desc:${bid.description.trim().toLowerCase()}`;
    const existing = lowestByGroup.get(groupKey);
    if (existing === undefined || bid.unitCost < existing) {
      lowestByGroup.set(groupKey, bid.unitCost);
    }
  }

  return bids.map((bid) => {
    const groupKey = bid.materialId ? `mat:${bid.materialId}` : `desc:${bid.description.trim().toLowerCase()}`;
    const lowest = lowestByGroup.get(groupKey) ?? bid.unitCost;
    const totalCost = roundHalala(bid.quantity * bid.unitCost);
    return {
      ...bid,
      totalCost,
      isLowestBid: Math.abs(bid.unitCost - lowest) < 0.005,
    };
  });
}

export async function createRfqVendorBid(rfqId: string, body: any, actor: any, role: string) {
  const rfq = await prisma.rfq.findUnique({ where: { id: rfqId } });
  if (!rfq) throw httpError("RFQ not found", 404);

  const vendorId = String(body.vendorId || "").trim();
  if (!vendorId) throw httpError("vendorId is required", 400);

  const vendor = await prisma.client.findUnique({ where: { id: vendorId } });
  if (!vendor) throw httpError("Supplier / vendor not found", 404);

  const materialId = body.materialId ? String(body.materialId).trim() : null;
  const material = materialId ? await prisma.material.findUnique({ where: { id: materialId } }) : null;
  if (materialId && !material) throw httpError("Material SKU not found", 404);

  const description = String(body.description || material?.name || "").trim();
  if (!description) throw httpError("Item description or materialId is required", 400);

  const quantity = Number(body.quantity || 0);
  const unitCost = roundHalala(Number(body.unitCost));
  if (!Number.isFinite(quantity) || quantity <= 0) throw httpError("Quantity must be greater than zero", 400);
  if (!Number.isFinite(unitCost) || unitCost < 0) throw httpError("Unit cost must be a non-negative number", 400);

  const leadTimeDays = body.leadTimeDays !== undefined && body.leadTimeDays !== "" && body.leadTimeDays !== null
    ? Math.max(0, Math.round(Number(body.leadTimeDays)))
    : null;
  const validUntil = body.validUntil ? new Date(body.validUntil) : null;
  if (validUntil && Number.isNaN(validUntil.getTime())) {
    throw httpError("Invalid validUntil date", 400);
  }

  return withSerializableTransaction(async (tx) => {
    const code = `BID-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const created = await tx.vendorQuoteBid.create({
      data: {
        code,
        rfqId,
        materialId: material?.id || null,
        description,
        quantity,
        unit: String(body.unit || material?.unit || "PCS").trim(),
        vendorId: vendor.id,
        unitCost,
        currency: String(body.currency || "SAR").trim().toUpperCase(),
        leadTimeDays,
        validUntil,
        isSelected: false,
        notes: body.notes ? String(body.notes).trim() : null,
        createdBy: actor?.email || actor?.name || role,
      },
      include: {
        vendor: { select: { id: true, code: true, name: true, email: true, phone: true, vatNumber: true } },
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, sellingPrice: true, quantity: true } },
      },
    });

    await logAudit(
      "CREATE",
      "VendorQuoteBid",
      created.id,
      `Recorded supplier bid ${created.code} from ${vendor.name} on RFQ ${rfq.code}: ${description} (${quantity} ${created.unit} @ SAR ${unitCost})`,
      actor || role,
      tx
    );

    return {
      ...created,
      totalCost: roundHalala(created.quantity * created.unitCost),
    };
  });
}

export async function selectRfqVendorBid(rfqId: string, bidId: string, actor: any, role: string) {
  return withSerializableTransaction(async (tx) => {
    const bid = await tx.vendorQuoteBid.findUnique({
      where: { id: bidId },
      include: { vendor: true, material: true, rfq: true },
    });
    if (!bid || bid.rfqId !== rfqId) {
      throw httpError("Vendor quote bid not found on this RFQ", 404);
    }

    // Deselect competing bids for the exact same material SKU or normalized description on this RFQ
    const siblings = await tx.vendorQuoteBid.findMany({ where: { rfqId } });
    const normalizedDesc = bid.description.trim().toLowerCase();
    const competingIds = siblings
      .filter((s) =>
        s.id !== bid.id &&
        (bid.materialId
          ? s.materialId === bid.materialId
          : !s.materialId && s.description.trim().toLowerCase() === normalizedDesc)
      )
      .map((s) => s.id);

    if (competingIds.length > 0) {
      await tx.vendorQuoteBid.updateMany({
        where: { id: { in: competingIds } },
        data: { isSelected: false },
      });
    }

    const updated = await tx.vendorQuoteBid.update({
      where: { id: bid.id },
      data: { isSelected: true },
      include: {
        vendor: { select: { id: true, code: true, name: true, email: true, phone: true, vatNumber: true } },
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, sellingPrice: true, quantity: true } },
      },
    });

    await logAudit(
      "UPDATE",
      "VendorQuoteBid",
      bid.id,
      `Selected winning supplier bid ${bid.code} (${bid.vendor.name} @ SAR ${bid.unitCost}) for RFQ ${bid.rfq.code}`,
      actor || role,
      tx
    );

    return {
      ...updated,
      totalCost: roundHalala(updated.quantity * updated.unitCost),
    };
  });
}

export async function buildQuoteFromSelectedBids(rfqId: string, body: any, actor: any, role: string) {
  const markupPct = Math.max(0, Number(body?.markupPct ?? 20));
  const vatRatePercentage = body?.vatRatePercentage !== undefined ? Math.max(0, Number(body.vatRatePercentage)) : 15;
  const currency = String(body?.currency || "SAR").trim().toUpperCase();
  const sysSettings = await getSystemSettings();

  return withSerializableTransaction(async (tx) => {
    const rfq = await tx.rfq.findUnique({
      where: { id: rfqId },
      include: { client: true },
    });
    if (!rfq) throw httpError("RFQ not found", 404);

    const selectedBids = await tx.vendorQuoteBid.findMany({
      where: { rfqId, isSelected: true },
      include: { material: true, vendor: true },
      orderBy: { createdAt: "asc" },
    });
    if (selectedBids.length === 0) {
      throw httpError("Select at least one winning vendor bid before building a BoQ quotation.", 400, "NO_SELECTED_BIDS");
    }

    const createdByStr = actor?.email || actor?.name || role || "SYSTEM";

    let header: any = null;
    if (body?.transactionId) {
      header = await tx.transactionHeader.findUnique({
        where: { id: String(body.transactionId) },
        include: { lineItems: true },
      });
      if (!header || header.rfqId !== rfq.id) {
        throw httpError("Target quotation header not found for this RFQ", 404);
      }
      if (["Approved", "Converted"].includes(header.status)) {
        throw httpError(`Target quotation ${header.code} is locked in ${header.status} status.`, 400);
      }
    }

    if (!header) {
      const year = new Date().getFullYear();
      const count = await tx.transactionHeader.count();
      const suffix = crypto.randomUUID().slice(0, 4).toUpperCase();
      let code = `TRN-${year}-${String(count + 1).padStart(4, "0")}`;
      const dup = await tx.transactionHeader.findUnique({ where: { code } });
      if (dup) code = `${code}-${suffix}`;

      const maxLead = selectedBids.reduce((m, b) => Math.max(m, Number(b.leadTimeDays || 7)), 7);
      header = await tx.transactionHeader.create({
        data: {
          code,
          rfqId: rfq.id,
          clientId: rfq.clientId,
          subject: String(body?.subject || rfq.title).trim(),
          transactionType: "Material Supply",
          currency,
          status: "Draft",
          revisionCount: 0,
          createdBy: createdByStr,
          financialSummary: {
            create: {
              currency,
              vatRatePercentage,
              totalCostExVat: 0,
              totalRevenueExVat: 0,
              netProfitExVat: 0,
              markupPercentage: 0,
              grossMarginPercentage: 0,
              clientVatAmount: 0,
              clientGrandTotalIncVat: 0,
            },
          },
          terms: {
            create: {
              quoteValidityDays: Number(body?.quoteValidityDays || 30),
              paymentTerms:
                body?.paymentTerms || "50% Advance upon PO Confirmation, 50% upon Delivery & ZATCA Invoice",
              deliveryWindowMinDays: Math.max(1, maxLead),
              deliveryWindowMaxDays: Math.max(maxLead + 5, 14),
              subVendorDeliveryType: body?.subVendorDeliveryType || "WAREHOUSE_CROSS_DOCK",
              clientFacingDeliveryMinDays: Math.max(1, maxLead + 2),
              clientFacingDeliveryMaxDays: Math.max(maxLead + 7, 14),
            },
          },
          parties: {
            create: [
              {
                partyType: "CLIENT",
                name: rfq.client.name,
                email: rfq.client.email || null,
                phone: rfq.client.phone || null,
                crNumber: rfq.client.crNumber || null,
                vatNumber: rfq.client.vatNumber || null,
                address: rfq.client.street
                  ? `${rfq.client.street}, ${rfq.client.city || "Riyadh"}`
                  : rfq.client.city || "Riyadh, Kingdom of Saudi Arabia",
              },
              {
                partyType: "SELLER",
                name: sysSettings.companyName || "Gulf Contracting & Manpower Co.",
                contactName: actor?.name || "Commercial Estimating Desk",
                email: actor?.email || "commercial@gcm.com.sa",
                crNumber: sysSettings.crNumber || "1010123456",
                vatNumber: sysSettings.vatNumber || "300000000000003",
                address: `${sysSettings.street || "King Fahd Road"}, ${sysSettings.city || "Riyadh"}`,
              },
            ],
          },
          versions: {
            create: [
              {
                versionCode: `${code}-REV0`,
                revisionNumber: 0,
                status: "Draft",
                isLocked: false,
                createdBy: createdByStr,
              },
            ],
          },
        },
        include: { lineItems: true },
      });
    }

    let nextNum = (header.lineItems?.length || 0) + 1;
    for (const bid of selectedBids) {
      const qty = Math.max(0.01, Number(bid.quantity));
      const costPrice = roundHalala(Number(bid.unitCost));
      const sellingPrice = roundHalala(costPrice * (1 + markupPct / 100));
      const totalCostExVat = roundHalala(qty * costPrice);
      const totalSellingExVat = roundHalala(qty * sellingPrice);
      const netProfitExVat = roundHalala(totalSellingExVat - totalCostExVat);
      const lineMarkup = totalCostExVat > 0 ? roundHalala((netProfitExVat / totalCostExVat) * 100) : 0;
      const lineMargin = totalSellingExVat > 0 ? roundHalala((netProfitExVat / totalSellingExVat) * 100) : 0;
      const vatAmount = roundHalala(totalSellingExVat * (vatRatePercentage / 100));
      const totalIncVat = roundHalala(totalSellingExVat + vatAmount);

      await tx.transactionLineItem.create({
        data: {
          transactionId: header.id,
          itemNumber: nextNum++,
          materialId: bid.materialId,
          preferredVendorId: bid.vendorId,
          leadTimeDays: bid.leadTimeDays,
          description: bid.description,
          quantity: qty,
          unit: bid.unit || "PCS",
          costPricePerUnitExVat: costPrice,
          sellingPricePerUnitExVat: sellingPrice,
          totalCostExVat,
          totalSellingExVat,
          netProfitExVat,
          markupPercentage: lineMarkup,
          grossMarginPercentage: lineMargin,
          vatRatePercentage,
          vatAmount,
          totalIncVat,
        },
      });
    }

    await updateTransactionFinancialSummary(header.id, tx);

    if (["Pending Review", "Accepted", "Assigned", "On Sourcing"].includes(rfq.status)) {
      await tx.rfq.update({
        where: { id: rfq.id },
        data: { status: "Proposal Preparation" },
      });
    }

    const fullHeader = await tx.transactionHeader.findUnique({
      where: { id: header.id },
      include: {
        client: true,
        lineItems: {
          orderBy: { itemNumber: "asc" },
          include: {
            material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, quantity: true } },
            preferredVendor: { select: { id: true, code: true, name: true } },
          },
        },
        financialSummary: true,
        terms: true,
      },
    });

    await logAudit(
      "CREATE",
      "TransactionHeader",
      header.id,
      `Built BoQ Quotation ${header.code} from ${selectedBids.length} winning vendor bids on RFQ ${rfq.code} (+${markupPct}% markup)`,
      actor || role,
      tx
    );

    return fullHeader;
  });
}

// ============================================================================
// 2. QUOTE ACCEPTANCE -> ITEMIZED SALES ORDER (PRESERVING SKU & PREFERRED VENDOR)
// ============================================================================

export async function createSalesOrderFromQuote(transactionId: string, body: any, actor: any, role: string) {
  return withSerializableTransaction(async (tx) => {
    const quote = await tx.transactionHeader.findUnique({
      where: { id: transactionId },
      include: {
        client: true,
        lineItems: {
          orderBy: { itemNumber: "asc" },
          include: { material: true, preferredVendor: true },
        },
        financialSummary: true,
      },
    });
    if (!quote) throw httpError("Commercial quotation not found.", 404);
    if (!quote.lineItems || quote.lineItems.length === 0) {
      throw httpError("Cannot create Sales Order from a quotation with zero BoQ line items.", 400);
    }

    const allowedStatuses = body?.allowDraft
      ? ["Draft", "Pending Approval", "Approved", "Sent", "Accepted", "Converted"]
      : ["Approved", "Sent", "Accepted", "Converted"];
    if (!allowedStatuses.includes(quote.status)) {
      throw httpError(
        `Quotation ${quote.code} must be Approved or Sent before converting to a Sales Order (current: ${quote.status}).`,
        400,
        "QUOTE_NOT_APPROVED"
      );
    }

    if (!body?.allowAdditionalOrder) {
      const existingSo = await tx.salesOrder.findFirst({
        where: { transactionId: quote.id, status: { not: "CANCELLED" } },
      });
      if (existingSo) {
        throw httpError(
          `Sales Order ${existingSo.code} is already linked to quotation ${quote.code}.`,
          409,
          "DUPLICATE_SALES_ORDER"
        );
      }
    }

    let subtotal = 0;
    let vatTotal = 0;
    const preparedItems = quote.lineItems.map((li) => {
      const qty = Math.max(0.01, Number(li.quantity));
      const unitPrice = roundHalala(Number(li.sellingPricePerUnitExVat || 0));
      const estimatedUnitCost = roundHalala(Number(li.costPricePerUnitExVat || li.material?.unitCost || 0));
      const lineTotal = roundHalala(qty * unitPrice);
      const vatRate = roundHalala(Number(li.vatRatePercentage ?? 15) / 100);
      const taxCategoryCode = vatRate > 0 ? "S" : "Z";
      const vatAmount = roundHalala(lineTotal * vatRate);
      const grossAmount = roundHalala(lineTotal + vatAmount);

      subtotal = roundHalala(subtotal + lineTotal);
      vatTotal = roundHalala(vatTotal + vatAmount);

      return {
        materialId: li.materialId || null,
        sourceLineItemId: li.id,
        preferredVendorId: li.preferredVendorId || null,
        estimatedUnitCost,
        description: li.description,
        quantity: qty,
        unitPrice,
        discountPct: 0,
        discountAmount: 0,
        taxCategoryCode,
        vatRate,
        taxExemptionReasonCode: taxCategoryCode !== "S" ? "VATEX-SA-32" : null,
        taxExemptionReason: taxCategoryCode !== "S" ? "Zero-Rated / Exempt Supply" : null,
        lineTotal,
        vatAmount,
        grossAmount,
      };
    });

    const grossTotal = roundHalala(subtotal + vatTotal);

    if (
      quote.client?.creditLimit &&
      quote.client.creditLimit > 0 &&
      !(body?.overrideCreditLimit && hasPermission(role, "finance", "approve"))
    ) {
      const creditCheck = await checkCustomerCreditLimitTx(tx, quote.client, grossTotal);
      if (!creditCheck.ok) {
        throw httpError(
          `Customer credit limit exceeded. Limit: SAR ${creditCheck.creditLimit.toFixed(2)}, Projected: SAR ${creditCheck.projectedExposure.toFixed(2)}.`,
          409,
          "CREDIT_LIMIT_EXCEEDED"
        );
      }
    }

    const wh = body?.warehouseId
      ? await tx.warehouse.findUnique({ where: { id: String(body.warehouseId) } })
      : await ensureDefaultWarehouseTx(tx);
    if (!wh) throw httpError("Selected fulfillment warehouse not found.", 404);

    const code = await generateCode("SalesOrder", "sales", undefined, tx);
    const commRate = Math.max(0, Number(body?.commissionRate ?? 2.5));
    const commAmount = roundHalala(subtotal * (commRate / 100));

    const order = await tx.salesOrder.create({
      data: {
        code,
        clientId: quote.clientId,
        rfqId: quote.rfqId || null,
        transactionId: quote.id,
        proposalId: quote.proposalId || null,
        contractId: body?.contractId || null,
        clientPoNumber: body?.clientPoNumber ? String(body.clientPoNumber).trim() : null,
        warehouseId: wh.id,
        salespersonName: body?.salespersonName || actor?.name || actor?.email || role,
        commissionRate: commRate,
        commissionAmount: commAmount,
        expectedDeliveryDate: body?.expectedDeliveryDate ? new Date(body.expectedDeliveryDate) : null,
        status: "DRAFT",
        fulfillmentMode: "STOCK_ONLY",
        procurementStatus: "NONE",
        subtotal,
        discountTotal: 0,
        vatTotal,
        grossTotal,
        notes: body?.notes || `Converted from Commercial Quote ${quote.code}: ${quote.subject}`,
        items: { create: preparedItems },
      },
      include: {
        client: true,
        rfq: { select: { id: true, code: true, title: true, enquiryCategory: true } },
        transaction: { select: { id: true, code: true, subject: true, status: true } },
        warehouse: true,
        items: { include: { material: true, preferredVendor: { select: { id: true, code: true, name: true } } } },
      },
    });

    await tx.transactionHeader.update({
      where: { id: quote.id },
      data: { status: "Converted" },
    });

    if (quote.rfqId) {
      await tx.rfq.update({
        where: { id: quote.rfqId },
        data: { status: "Closed Won" },
      });
    }

    await logAudit(
      "CREATE",
      "SalesOrder",
      order.id,
      `Converted Commercial Quote ${quote.code} into Sales Order ${order.code} (${preparedItems.length} lines, Gross SAR ${grossTotal.toFixed(2)})${order.clientPoNumber ? ` | Client PO: ${order.clientPoNumber}` : ""}`,
      actor || role,
      tx
    );

    return order;
  });
}

// ============================================================================
// 3. BACK-TO-BACK PO GENERATION FROM SALES ORDER SHORTAGES
// ============================================================================

export async function generateBackToBackPosFromSalesOrder(
  salesOrderId: string,
  body: any,
  actor: any,
  role: string
) {
  const deliveryModeRaw = String(body?.deliveryMode || "BACK_TO_BACK_SALES").trim().toUpperCase();
  if (!["BACK_TO_BACK_SALES", "DROP_SHIP"].includes(deliveryModeRaw)) {
    throw httpError("deliveryMode must be 'BACK_TO_BACK_SALES' or 'DROP_SHIP'.", 400);
  }
  const deliveryMode = deliveryModeRaw as "BACK_TO_BACK_SALES" | "DROP_SHIP";
  const vendorOverrides: Record<string, string> =
    body?.vendorOverrides && typeof body.vendorOverrides === "object" ? body.vendorOverrides : {};
  const defaultVendorId = body?.defaultVendorId ? String(body.defaultVendorId).trim() : null;
  const defaultSupplierName = body?.defaultSupplierName ? String(body.defaultSupplierName).trim() : null;

  const txResult = await withSerializableTransaction(async (tx) => {
    await tx.salesOrder.updateMany({ where: { id: salesOrderId }, data: { id: salesOrderId } });
    const order = await tx.salesOrder.findUnique({
      where: { id: salesOrderId },
      include: {
        client: true,
        items: {
          include: {
            material: true,
            preferredVendor: true,
            poItems: { include: { po: true } },
          },
        },
      },
    });
    if (!order) throw httpError("Sales Order not found.", 404);
    if (!["CONFIRMED", "PARTIALLY_DELIVERED"].includes(order.status)) {
      throw httpError(
        `Sales Order ${order.code} must be CONFIRMED or PARTIALLY_DELIVERED before generating Back-to-Back POs (current: ${order.status}).`,
        400,
        "INVALID_SO_STATUS"
      );
    }

    type ShortageLine = {
      soItem: (typeof order.items)[number];
      shortageQty: number;
      unitCost: number;
      vendorId: string | null;
      supplierName: string;
    };

    const shortageLines: ShortageLine[] = [];
    let hasAnyReserved = false;

    for (const item of order.items) {
      if (item.reservedQuantity > 0) hasAnyReserved = true;
      if (item.material && item.material.itemType === "SERVICE" && !body?.includeServices) {
        continue;
      }

      const openPoQty = item.poItems
        .filter((pi) => pi.po && !["CANCELLED", "REJECTED"].includes(pi.po.status))
        .reduce((sum, pi) => sum + Math.max(0, Number(pi.quantity || 0) - Number(pi.receivedQuantity || 0)), 0);

      const shortageQty = roundHalala(
        Math.max(0, Number(item.quantity) - Number(item.deliveredQuantity) - Number(item.reservedQuantity) - openPoQty)
      );
      if (shortageQty <= 0.0001) continue;

      const chosenVendorId = vendorOverrides[item.id] || item.preferredVendorId || defaultVendorId || null;
      let resolvedVendor: { id: string; name: string } | null = null;
      if (chosenVendorId) {
        resolvedVendor = await tx.client.findUnique({
          where: { id: chosenVendorId },
          select: { id: true, name: true },
        });
      }
      const supplierName = resolvedVendor?.name || defaultSupplierName || "General Material Supplier";
      const unitCost = roundHalala(
        Number(item.estimatedUnitCost) > 0
          ? Number(item.estimatedUnitCost)
          : Number(item.material?.unitCost || 0)
      );

      shortageLines.push({
        soItem: item,
        shortageQty,
        unitCost,
        vendorId: resolvedVendor?.id || null,
        supplierName,
      });
    }

    if (shortageLines.length === 0) {
      throw httpError(
        "No uncovered stock shortages found on this Sales Order. All items are already reserved, covered by open POs, or delivered.",
        400,
        "NO_SHORTAGES"
      );
    }

    // Group shortages by supplier (vendorId or supplierName)
    const groups = new Map<string, { vendorId: string | null; supplierName: string; lines: ShortageLine[] }>();
    for (const line of shortageLines) {
      const key = line.vendorId ? `id:${line.vendorId}` : `name:${line.supplierName.toLowerCase()}`;
      if (!groups.has(key)) {
        groups.set(key, { vendorId: line.vendorId, supplierName: line.supplierName, lines: [] });
      }
      groups.get(key)!.lines.push(line);
    }

    const createdPos: any[] = [];
    for (const group of groups.values()) {
      const poCode = await generateCode("PO", "procurement", undefined, tx);
      const totalAmount = roundHalala(
        group.lines.reduce((sum, ln) => sum + ln.shortageQty * ln.unitCost, 0)
      );

      const po = await projectOperation(tx, "purchaseOrder", "create", {
        data: {
          code: poCode,
          salesOrderId: order.id,
          rfqId: order.rfqId || null,
          vendorId: group.vendorId,
          supplierName: group.supplierName,
          deliveryMode,
          totalAmount,
          status: "DRAFT",
        },
      });

      for (const ln of group.lines) {
        await tx.poItem.create({
          data: {
            poId: po.id,
            salesOrderItemId: ln.soItem.id,
            materialId: ln.soItem.materialId || null,
            description: ln.soItem.description,
            quantity: ln.shortageQty,
            unitPrice: ln.unitCost,
            receivedQuantity: 0,
          },
        });
      }

      const hydrated = await tx.purchaseOrder.findUnique({
        where: { id: po.id },
        include: {
          items: true,
          vendor: { select: { id: true, code: true, name: true, vatNumber: true } },
        },
      });
      createdPos.push(hydrated);

      await logAudit(
        "CREATE",
        "PurchaseOrder",
        po.id,
        `Generated Back-to-Back Draft PO ${po.code} (${deliveryMode}) for Sales Order ${order.code} -> ${group.supplierName} (SAR ${totalAmount.toFixed(2)})`,
        actor || role,
        tx
      );
    }

    const nextFulfillmentMode =
      deliveryMode === "DROP_SHIP"
        ? "DROP_SHIP"
        : hasAnyReserved
          ? "MIXED"
          : "BACK_TO_BACK";

    await tx.salesOrder.update({
      where: { id: order.id },
      data: {
        fulfillmentMode: nextFulfillmentMode,
        procurementStatus: "PO_ISSUED",
      },
    });

    return {
      salesOrderId: order.id,
      salesOrderCode: order.code,
      clientName: order.client.name,
      deliveryMode,
      fulfillmentMode: nextFulfillmentMode,
      procurementStatus: "PO_ISSUED",
      createdPos,
    };
  });

  await sendNotification(
    "Procurement Manager",
    `Back-to-Back PO Draft Ready (${txResult.salesOrderCode})`,
    `${txResult.createdPos.length} Draft PO(s) generated for Sales Order ${txResult.salesOrderCode} (${txResult.clientName}) — awaiting Procurement approval.`
  );

  return {
    salesOrderId: txResult.salesOrderId,
    salesOrderCode: txResult.salesOrderCode,
    deliveryMode: txResult.deliveryMode,
    fulfillmentMode: txResult.fulfillmentMode,
    procurementStatus: txResult.procurementStatus,
    createdPos: txResult.createdPos,
  };
}

// ============================================================================
// 4. SHARED RECOMPUTATION OF SALES ORDER PROCUREMENT STATUS
// ============================================================================

export async function recomputeSalesOrderProcurementStatus(salesOrderId: string, tx: any) {
  const order = await tx.salesOrder.findUnique({
    where: { id: salesOrderId },
    include: {
      items: {
        include: {
          material: true,
          poItems: { include: { po: true } },
        },
      },
      purchaseOrders: true,
    },
  });
  if (!order) return null;

  const physicalItems = order.items.filter((it: any) => !it.material || it.material.itemType === "PRODUCT");
  if (physicalItems.length === 0) return order.procurementStatus;

  let allReadyOrDelivered = true;
  let anyOpenPo = false;
  let anyReceived = false;
  let anyUncoveredShortage = false;

  for (const item of physicalItems) {
    const coveredByStockOrDelivery = roundHalala(Number(item.reservedQuantity || 0) + Number(item.deliveredQuantity || 0));
    const openPoQty = item.poItems
      .filter((pi: any) => pi.po && !["CANCELLED", "REJECTED"].includes(pi.po.status))
      .reduce((sum: number, pi: any) => sum + Math.max(0, Number(pi.quantity || 0) - Number(pi.receivedQuantity || 0)), 0);
    if (openPoQty > 0.0001) anyOpenPo = true;
    if (Number(item.procuredQuantity || 0) > 0.0001) anyReceived = true;

    if (coveredByStockOrDelivery < Number(item.quantity) - 0.0001) {
      allReadyOrDelivered = false;
      if (coveredByStockOrDelivery + openPoQty < Number(item.quantity) - 0.0001) {
        anyUncoveredShortage = true;
      }
    }
  }

  let nextStatus = "NONE";
  if (allReadyOrDelivered) {
    nextStatus = order.purchaseOrders.length > 0 || anyReceived ? "READY_TO_DISPATCH" : "NONE";
  } else if (anyReceived) {
    nextStatus = "PARTIALLY_RECEIVED";
  } else if (anyOpenPo) {
    nextStatus = "PO_ISSUED";
  } else if (anyUncoveredShortage) {
    nextStatus = "SHORTAGE_DETECTED";
  }

  await tx.salesOrder.update({
    where: { id: salesOrderId },
    data: { procurementStatus: nextStatus },
  });
  return nextStatus;
}

// ============================================================================
// 5. FULL END-TO-END FULFILLMENT CHAIN & REALIZED DEAL MARGIN VIEW
// ============================================================================

export async function getSalesOrderFulfillmentChain(salesOrderId: string) {
  const order = await prisma.salesOrder.findUnique({
    where: { id: salesOrderId },
    include: {
      client: true,
      warehouse: true,
      rfq: {
        include: {
          vendorBids: {
            include: {
              vendor: { select: { id: true, code: true, name: true } },
              material: { select: { id: true, code: true, name: true, unit: true } },
            },
            orderBy: [{ isSelected: "desc" }, { unitCost: "asc" }],
          },
        },
      },
      transaction: { include: { financialSummary: true } },
      proposal: true,
      contract: true,
      items: {
        include: {
          material: true,
          preferredVendor: { select: { id: true, code: true, name: true } },
          poItems: { include: { po: { select: { id: true, code: true, status: true, deliveryMode: true, supplierName: true } } } },
        },
      },
      purchaseOrders: {
        include: {
          vendor: { select: { id: true, code: true, name: true } },
          items: true,
          grns: true,
          vendorBills: true,
        },
        orderBy: { createdAt: "desc" },
      },
      stockTransfers: {
        include: {
          material: { select: { id: true, code: true, name: true, unit: true } },
          fromWarehouse: { select: { id: true, code: true, name: true } },
          toWarehouse: { select: { id: true, code: true, name: true } },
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
        include: { payments: true },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!order) throw httpError("Sales Order not found.", 404);

  const materialIds = Array.from(
    new Set(order.items.map((it) => it.materialId).filter((id): id is string => Boolean(id)))
  );
  const allWarehouseStocks = materialIds.length > 0
    ? await prisma.warehouseStock.findMany({
        where: { materialId: { in: materialIds } },
        include: { warehouse: { select: { id: true, code: true, name: true, isActive: true } } },
      })
    : [];

  const lineFulfillment = order.items.map((item) => {
    const stocks = item.materialId
      ? allWarehouseStocks.filter((ws) => ws.materialId === item.materialId && ws.warehouse.isActive)
      : [];
    const assignedWhStock = stocks.find((s) => s.warehouseId === order.warehouseId);
    const assignedWhAvailable = assignedWhStock
      ? roundHalala(Math.max(0, assignedWhStock.quantity - assignedWhStock.reservedQuantity))
      : 0;

    const openPoQty = item.poItems
      .filter((pi) => pi.po && !["CANCELLED", "REJECTED"].includes(pi.po.status))
      .reduce((sum, pi) => sum + Math.max(0, Number(pi.quantity || 0) - Number(pi.receivedQuantity || 0)), 0);

    const uncoveredShortageQty = roundHalala(
      Math.max(0, item.quantity - item.deliveredQuantity - item.reservedQuantity - openPoQty)
    );

    const transferSuggestions = uncoveredShortageQty > 0 && order.warehouseId
      ? stocks
          .filter((s) => s.warehouseId !== order.warehouseId && s.quantity - s.reservedQuantity > 0)
          .map((s) => {
            const availableQty = roundHalala(s.quantity - s.reservedQuantity);
            return {
              fromWarehouseId: s.warehouseId,
              fromWarehouseCode: s.warehouse.code,
              fromWarehouseName: s.warehouse.name,
              toWarehouseId: order.warehouseId,
              availableQty,
              suggestedTransferQty: roundHalala(Math.min(availableQty, uncoveredShortageQty)),
            };
          })
      : [];

    return {
      salesOrderItemId: item.id,
      materialId: item.materialId,
      materialCode: item.material?.code || null,
      description: item.description,
      orderedQty: item.quantity,
      reservedQty: item.reservedQuantity,
      procuredQty: item.procuredQuantity,
      openPoQty: roundHalala(openPoQty),
      deliveredQty: item.deliveredQuantity,
      invoicedQty: item.invoicedQuantity,
      uncoveredShortageQty,
      assignedWhAvailable,
      estimatedUnitCost: item.estimatedUnitCost,
      sellingUnitPrice: item.unitPrice,
      preferredVendor: item.preferredVendor,
      transferSuggestions,
    };
  });

  // Compute live Deal Economics & Realized Margin
  const orderRevenueExVat = roundHalala(order.subtotal);
  const quotedRevenueExVat = roundHalala(order.transaction?.financialSummary?.totalRevenueExVat ?? order.subtotal);
  const activeInvoices = order.invoices.filter((inv) => inv.status !== "CANCELLED");
  const invoicedRevenueExVat = roundHalala(activeInvoices.reduce((s, inv) => s + Number(inv.amount || 0), 0));
  const invoicedGrossIncVat = roundHalala(activeInvoices.reduce((s, inv) => s + Number(inv.grossAmount || 0), 0));
  const collectedCash = roundHalala(
    activeInvoices.reduce(
      (s, inv) => s + inv.payments.reduce((ps, p) => ps + Number(p.amount || 0), 0),
      0
    )
  );

  const estimatedCostExVat = roundHalala(
    order.items.reduce(
      (s, it) => s + Number(it.quantity) * Number(it.estimatedUnitCost || it.material?.unitCost || 0),
      0
    )
  );
  const activePos = order.purchaseOrders.filter((po) => !["CANCELLED", "REJECTED"].includes(po.status));
  const committedPoCostExVat = roundHalala(activePos.reduce((s, po) => s + Number(po.totalAmount || 0), 0));
  const approvedVendorBills = activePos.flatMap((po) =>
    po.vendorBills.filter((vb) => ["APPROVED", "PAID"].includes(vb.status))
  );
  const vendorBilledExVat = roundHalala(
    approvedVendorBills.reduce((s, vb) => s + Number(vb.subtotal ?? vb.totalAmount ?? 0), 0)
  );
  const actualCogsExVat = roundHalala(
    order.deliveryNotes
      .filter((dn) => ["DELIVERED", "INVOICED"].includes(dn.status))
      .reduce((s, dn) => s + Number(dn.totalCogs || 0), 0)
  );

  const expectedGrossProfit = roundHalala(orderRevenueExVat - estimatedCostExVat);
  const expectedMarginPct =
    orderRevenueExVat > 0 ? roundHalala((expectedGrossProfit / orderRevenueExVat) * 100) : 0;

  const realizedRevenueBase = invoicedRevenueExVat > 0 ? invoicedRevenueExVat : orderRevenueExVat;
  const realizedCostBase = actualCogsExVat > 0 ? actualCogsExVat : (vendorBilledExVat > 0 ? vendorBilledExVat : committedPoCostExVat);
  const realizedGrossProfit = roundHalala(realizedRevenueBase - realizedCostBase);
  const realizedMarginPct =
    realizedRevenueBase > 0 ? roundHalala((realizedGrossProfit / realizedRevenueBase) * 100) : 0;

  // 8-stage stepper status
  const totalGrns = activePos.reduce((s, po) => s + po.grns.length, 0);
  const allPosDelivered = activePos.length > 0 && activePos.every((po) => ["DELIVERED", "FULLY_RECEIVED"].includes(po.status));
  const deliveredDns = order.deliveryNotes.filter((dn) => ["DELIVERED", "INVOICED"].includes(dn.status));
  const issuedInvoices = activeInvoices.filter((inv) => inv.isIssued);

  const stages = [
    { key: "ENQUIRY", label: "Material RFQ", status: order.rfq ? "DONE" : "SKIPPED", ref: order.rfq?.code || null },
    {
      key: "VENDOR_BIDS",
      label: "Supplier Bids",
      status: order.rfq?.vendorBids?.some((b) => b.isSelected) ? "DONE" : order.rfq?.vendorBids?.length ? "IN_PROGRESS" : "SKIPPED",
      ref: order.rfq?.vendorBids?.length ? `${order.rfq.vendorBids.length} bids` : null,
    },
    { key: "QUOTATION", label: "BoQ Quote", status: order.transaction ? "DONE" : "SKIPPED", ref: order.transaction?.code || null },
    {
      key: "SALES_ORDER",
      label: "Sales Order",
      status: order.status === "DRAFT" ? "IN_PROGRESS" : order.status === "CANCELLED" ? "CANCELLED" : "DONE",
      ref: order.code,
    },
    {
      key: "PROCUREMENT_PO",
      label: "Back-to-Back PO",
      status:
        activePos.length > 0
          ? "DONE"
          : lineFulfillment.some((l) => l.uncoveredShortageQty > 0)
            ? "PENDING"
            : "SKIPPED",
      ref: activePos.map((p) => p.code).join(", ") || null,
    },
    {
      key: "GOODS_RECEIPT",
      label: "GRN & WAC",
      status:
        activePos.length === 0
          ? "SKIPPED"
          : allPosDelivered
            ? "DONE"
            : totalGrns > 0
              ? "IN_PROGRESS"
              : "PENDING",
      ref: totalGrns > 0 ? `${totalGrns} GRN(s)` : null,
    },
    {
      key: "CLIENT_DELIVERY",
      label: "Client Delivery",
      status:
        order.status === "DELIVERED" || order.status === "INVOICED"
          ? "DONE"
          : deliveredDns.length > 0
            ? "IN_PROGRESS"
            : "PENDING",
      ref: deliveredDns.map((d) => d.code).join(", ") || null,
    },
    {
      key: "BILLING_MARGIN",
      label: "ZATCA & Margin",
      status:
        issuedInvoices.length > 0
          ? "DONE"
          : activeInvoices.length > 0
            ? "IN_PROGRESS"
            : "PENDING",
      ref: activeInvoices.map((i) => i.code).join(", ") || null,
    },
  ];

  return {
    salesOrder: order,
    lineFulfillment,
    stages,
    economics: {
      quotedRevenueExVat,
      orderRevenueExVat,
      invoicedRevenueExVat,
      invoicedGrossIncVat,
      collectedCash,
      estimatedCostExVat,
      committedPoCostExVat,
      vendorBilledExVat,
      actualCogsExVat,
      expectedGrossProfit,
      expectedMarginPct,
      realizedGrossProfit,
      realizedMarginPct,
    },
  };
}
