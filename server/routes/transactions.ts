import { sendRouteError, sendServerError } from "../lib/http-runtime";
import {catalogueError} from "../services/quotation-catalogue";
import crypto from "node:crypto";
import express from "express";
import { accountingYear } from "../lib/accounting-date";
import {
  prisma,
  hasPermission,
  maskEntity,
  generateCode,
  logAudit,
  roundHalala,
  getSystemSettings,
  sendNotification,
  notifyApproverRoles,
  validateApprover,
  isSameActor,
  withSerializableTransaction,
  parsePagination,
  paginationPrismaArgs,
  applyPaginationHeaders
} from "../utils";
import { withIdempotency, idempotentResult } from "../services/idempotency";
import { validateStrictBody, QuoteMarginApproveSchema } from "../validation/group4-schemas";
import {
  evaluateQuoteMargin,
  approveQuoteMarginTx,
  voidActiveMarginApprovalsTx,
} from "../modules/commercial/quote-margin.service";

const router = express.Router();

async function enrichTransactionsList(transactions: any[]) {
  if (!transactions || transactions.length === 0) return [];

  const rfqIds = Array.from(
    new Set(transactions.map((t) => t.rfqId).filter((id): id is string => Boolean(id)))
  );
  const proposalIds = Array.from(
    new Set(transactions.map((t) => t.proposalId).filter((id): id is string => Boolean(id)))
  );

  const [rfqs, proposals] = await Promise.all([
    rfqIds.length > 0
      ? prisma.rfq.findMany({
          where: { id: { in: rfqIds } },
          select: { id: true, code: true, title: true, status: true }
        })
      : Promise.resolve([]),
    proposalIds.length > 0
      ? prisma.proposal.findMany({
          where: { id: { in: proposalIds } },
          select: { id: true, code: true, title: true, status: true, value: true }
        })
      : Promise.resolve([])
  ]);

  const rfqMap = new Map(rfqs.map((r) => [r.id, r]));
  const proposalMap = new Map(proposals.map((p) => [p.id, p]));

  return transactions.map((tx) => {
    const lineItems = Array.isArray(tx.lineItems) ? tx.lineItems : [];
    const sumCost = roundHalala(
      lineItems.reduce((acc: number, li: any) => acc + (Number(li.totalCostExVat) || 0), 0)
    );
    const sumSell = roundHalala(
      lineItems.reduce((acc: number, li: any) => acc + (Number(li.totalSellingExVat) || 0), 0)
    );
    const sumVat = roundHalala(
      lineItems.reduce((acc: number, li: any) => acc + (Number(li.vatAmount) || 0), 0)
    );

    const totalCostExVat = roundHalala(tx.financialSummary?.totalCostExVat ?? sumCost);
    const totalSellingExVat = roundHalala(tx.financialSummary?.totalRevenueExVat ?? sumSell);
    const totalVatAmount = roundHalala(
      tx.financialSummary?.clientVatAmount ?? (sumVat > 0 ? sumVat : totalSellingExVat * 0.15)
    );
    const grandTotalInclVat = roundHalala(
      tx.financialSummary?.clientGrandTotalIncVat ?? totalSellingExVat + totalVatAmount
    );

    return {
      ...tx,
      totalCostExVat,
      totalSellingExVat,
      totalVatAmount,
      grandTotalInclVat,
      rfq: tx.rfqId ? rfqMap.get(tx.rfqId) || null : null,
      proposal: tx.proposalId ? proposalMap.get(tx.proposalId) || null : null
    };
  });
}

async function getEnrichedTransactionById(id: string) {
  const transaction = await prisma.transactionHeader.findUnique({
    where: { id },
    include: {
      parties: { orderBy: { createdAt: "asc" } },
      lineItems: {
        orderBy: { itemNumber: "asc" },
        include: {
          material: {
            select: {
              id: true,
              code: true,
              name: true,
              unit: true,
              unitCost: true,
              floorPrice: true,
              minMarginPct: true,
              quantity: true,
            },
          },
          preferredVendor: { select: { id: true, code: true, name: true } },
        },
      },
      financialSummary: true,
      terms: true,
      responsibilities: { orderBy: { createdAt: "asc" } },
      versions: { orderBy: { revisionNumber: "desc" } },
      marginApprovals: { orderBy: { approvedAt: "desc" } },
      salesOrders: {
        select: { id: true, code: true, status: true, procurementStatus: true, clientPoNumber: true, grossTotal: true },
        orderBy: { createdAt: "desc" },
      },
      client: true
    }
  });
  if (!transaction) return null;

  const [enriched] = await enrichTransactionsList([transaction]);
  const marginEvaluation = await evaluateQuoteMargin(id);
  return {
    ...enriched,
    marginEvaluation,
  };
}

export async function updateTransactionFinancialSummary(transactionId: string, db: any = prisma) {
  const lineItems = await db.transactionLineItem.findMany({
    where: { transactionId },
    orderBy: { itemNumber: "asc" }
  });

  const transaction = await db.transactionHeader.findUnique({
    where: { id: transactionId }
  });

  if (!transaction) return;

  const totalCostExVat = roundHalala(
    lineItems.reduce((sum, item) => sum + (Number(item.totalCostExVat) || 0), 0)
  );
  const totalRevenueExVat = roundHalala(
    lineItems.reduce((sum, item) => sum + (Number(item.totalSellingExVat) || 0), 0)
  );
  const netProfitExVat = roundHalala(totalRevenueExVat - totalCostExVat);

  const markupPercentage =
    totalCostExVat > 0 ? roundHalala((netProfitExVat / totalCostExVat) * 100) : 0;
  const grossMarginPercentage =
    totalRevenueExVat > 0 ? roundHalala((netProfitExVat / totalRevenueExVat) * 100) : 0;

  const clientVatAmount = roundHalala(
    lineItems.reduce((sum, item) => sum + (Number(item.vatAmount) || 0), 0)
  );
  const clientGrandTotalIncVat = roundHalala(totalRevenueExVat + clientVatAmount);

  const vatRatePercentage = lineItems.length > 0 ? lineItems[0].vatRatePercentage : 15;

  await db.transactionFinancialSummary.upsert({
    where: { transactionId },
    update: {
      totalCostExVat,
      totalRevenueExVat,
      netProfitExVat,
      markupPercentage,
      grossMarginPercentage,
      clientVatAmount,
      clientGrandTotalIncVat,
      vatRatePercentage
    },
    create: {
      transactionId,
      currency: transaction.currency || "SAR",
      vatRatePercentage,
      totalCostExVat,
      totalRevenueExVat,
      netProfitExVat,
      markupPercentage,
      grossMarginPercentage,
      clientVatAmount,
      clientGrandTotalIncVat
    }
  });

  if (transaction.proposalId) {
    try {
      const linkedProp = await db.proposal.findUnique({ where: { id: transaction.proposalId } });
      if (linkedProp && ["DRAFT", "COSTING", "REVISION", "REVISION_STAGE"].includes(linkedProp.status)) {
        await db.proposal.update({
          where: { id: transaction.proposalId },
          data: { value: totalRevenueExVat }
        });
      }
    } catch (e) {
      if(db !== prisma) throw e;
      console.warn(`Failed to sync proposal value for ${transaction.proposalId}`, e);
    }
  }
}

router.get("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "transactions", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const statusFilter =
      typeof req.query.status === "string" && req.query.status.trim() && req.query.status.trim().toUpperCase() !== "ALL"
        ? req.query.status.trim()
        : undefined;
    const whereClause = statusFilter ? { status: statusFilter } : undefined;
    const [rows, total] = await Promise.all([
      prisma.transactionHeader.findMany({
        ...(whereClause ? { where: whereClause } : {}),
        include: {
          client: true,
          lineItems: { orderBy: { itemNumber: "asc" } },
          financialSummary: true,
          terms: true,
          versions: { orderBy: { revisionNumber: "desc" } }
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.transactionHeader.count(whereClause ? { where: whereClause } : undefined),
    ]);
    const { items: transactions } = applyPaginationHeaders(res, rows, pagination.limit, total);
    const enriched = await enrichTransactionsList(transactions);
    res.json(maskEntity(enriched, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to fetch transactions");
  }
});

router.get("/:id", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "transactions", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const transaction = await getEnrichedTransactionById(req.params.id);
    if (!transaction) return res.status(404).json({ error: "Not found" });
    res.json(maskEntity(transaction, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to fetch transaction");
  }
});

router.post("/", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "create")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const {
    clientId,
    subject,
    transactionType,
    currency,
    rfqId,
    proposalId,
    projectId,
    quoteValidityDays,
    paymentTerms,
    deliveryWindowMinDays,
    deliveryWindowMaxDays,
    subVendorDeliveryType,
    cancellationPolicy,
    notes
  } = req.body;

  if (!clientId || !subject || !String(subject).trim()) {
    return res.status(400).json({ error: "clientId and subject are required" });
  }

  try {
    const year = accountingYear();
    const count = await prisma.transactionHeader.count();
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    let code = `TRN-${year}-${String(count + 1).padStart(4, "0")}`;
    const existingCode = await prisma.transactionHeader.findUnique({ where: { code } });
    if (existingCode) {
      code = `TRN-${year}-${String(count + 1).padStart(4, "0")}-${randomSuffix}`;
    }

    const clientRecord = await prisma.client.findUnique({ where: { id: clientId } });
    if (!clientRecord) {
      return res.status(404).json({ error: "Client not found" });
    }

    const sysSettings = await getSystemSettings();
    const createdByStr = user?.email || user?.name || role || "SYSTEM";

    const newTransaction = await prisma.transactionHeader.create({
      data: {
        clientId,
        rfqId: rfqId || null,
        proposalId: proposalId || null,
        projectId: projectId || null,
        subject: String(subject).trim(),
        transactionType: transactionType || "Proposal",
        currency: currency || "SAR",
        code,
        status: "Draft",
        revisionCount: 0,
        createdBy: createdByStr,
        financialSummary: {
          create: {
            currency: currency || "SAR",
            vatRatePercentage: 15,
            totalCostExVat: 0,
            totalRevenueExVat: 0,
            netProfitExVat: 0,
            markupPercentage: 0,
            grossMarginPercentage: 0,
            clientVatAmount: 0,
            clientGrandTotalIncVat: 0
          }
        },
        terms: {
          create: {
            quoteValidityDays: Number(quoteValidityDays) || 30,
            paymentTerms:
              paymentTerms || "30% Advance Mobilization, 70% Progress IPC within 30 Days of Invoice",
            deliveryWindowMinDays: Number(deliveryWindowMinDays) || 7,
            deliveryWindowMaxDays: Number(deliveryWindowMaxDays) || 14,
            subVendorDeliveryType: subVendorDeliveryType || "DIRECT_TO_SITE",
            clientFacingDeliveryMinDays: Number(deliveryWindowMinDays) || 7,
            clientFacingDeliveryMaxDays: Number(deliveryWindowMaxDays) || 14,
            cancellationPolicy:
              cancellationPolicy ||
              "15% restocking & demobilization fee if cancelled after equipment/crew dispatch.",
            notes:
              notes ||
              "All rates are exclusive of 15% ZATCA VAT unless explicitly stated. Subject to standard GCM terms."
          }
        },
        parties: {
          create: [
            {
              partyType: "CLIENT",
              name: clientRecord.name,
              contactName: (clientRecord as any).contactPerson || "Commercial Procurement Representative",
              email: clientRecord.email || null,
              phone: clientRecord.phone || null,
              crNumber: clientRecord.crNumber || null,
              vatNumber: clientRecord.vatNumber || null,
              address: clientRecord.street
                ? `${clientRecord.street}, ${clientRecord.city || "Riyadh"}`
                : clientRecord.city || "Riyadh, Kingdom of Saudi Arabia"
            },
            {
              partyType: "SELLER",
              name: sysSettings.companyName || "Gulf Contracting & Manpower Co.",
              contactName: user?.name || "Commercial Estimating Desk",
              email: user?.email || "commercial@gcm.com.sa",
              phone: "+966 11 400 0000",
              crNumber: sysSettings.crNumber || "1010123456",
              vatNumber: sysSettings.vatNumber || "300000000000003",
              address: `${sysSettings.street || "King Fahd Road"}, ${sysSettings.city || "Riyadh"}`
            }
          ]
        },
        responsibilities: {
          create: [
            {
              responsibilityText:
                "Provide unrestricted site access, security gate passes, and work permits prior to mobilization.",
              isRequired: true
            },
            {
              responsibilityText:
                "Provide level, compacted ground and crane outrigger pad bearing capacity at lifting zone.",
              isRequired: true
            }
          ]
        },
        versions: {
          create: [
            {
              versionCode: `${code}-REV0`,
              revisionNumber: 0,
              status: "Draft",
              isLocked: false,
              createdBy: createdByStr
            }
          ]
        }
      }
    });

    await logAudit(
      "create",
      "TransactionHeader",
      newTransaction.id,
      `Created Commercial Quotation ${code} (${newTransaction.subject})`,
      user || role
    );

    const enriched = await getEnrichedTransactionById(newTransaction.id);
    res.status(201).json(maskEntity(enriched || newTransaction, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to create transaction");
  }
});

router.put("/:id", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const existing = await prisma.transactionHeader.findUnique({
      where: { id: req.params.id }
    });
    if (!existing) return res.status(404).json({ error: "Quotation not found" });

    const { subject, transactionType, clientId, rfqId, proposalId, projectId, currency } = req.body;
    const updateData: any = {};
    if (subject !== undefined) updateData.subject = String(subject).trim();
    if (transactionType !== undefined) updateData.transactionType = String(transactionType);
    if (clientId !== undefined) updateData.clientId = clientId;
    if (rfqId !== undefined) updateData.rfqId = rfqId || null;
    if (proposalId !== undefined) updateData.proposalId = proposalId || null;
    if (projectId !== undefined) updateData.projectId = projectId || null;
    if (currency !== undefined) updateData.currency = currency;

    await prisma.transactionHeader.update({
      where: { id: req.params.id },
      data: updateData
    });

    if (proposalId) {
      await updateTransactionFinancialSummary(req.params.id);
    }

    await logAudit(
      "edit",
      "TransactionHeader",
      req.params.id,
      `Updated quotation header for ${existing.code}`,
      user || role
    );

    const enriched = await getEnrichedTransactionById(req.params.id);
    res.json(maskEntity(enriched, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to update quotation header");
  }
});

router.post("/:id/line-items", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const {
    description,
    quantity,
    unit,
    costPricePerUnitExVat,
    sellingPricePerUnitExVat,
    vatRatePercentage,
    itemNumber,
    materialId,
    preferredVendorId,
    leadTimeDays
  } = req.body;
  const transactionId = req.params.id;

  if (!description || !String(description).trim()) {
    return res.status(400).json({ error: "Line item description is required" });
  }

  try {
    const txHeader = await prisma.transactionHeader.findUnique({
      where: { id: transactionId },
      include: { lineItems: true }
    });
    if (!txHeader) return res.status(404).json({ error: "Quotation not found" });

    if (txHeader.status === "Approved" || txHeader.status === "Converted") {
      return res.status(400).json({
        error: `Quotation is locked in ${txHeader.status} status. Create a new revision to modify BoQ line items.`
      });
    }

    const qty = Math.max(0.01, Number(quantity) || 1);
    const costPrice = roundHalala(Math.max(0, Number(costPricePerUnitExVat) || 0));
    const sellingPrice = roundHalala(Math.max(0, Number(sellingPricePerUnitExVat) || 0));
    const vatRate = vatRatePercentage !== undefined ? Number(vatRatePercentage) : 15;

    const totalCostExVat = roundHalala(qty * costPrice);
    const totalSellingExVat = roundHalala(qty * sellingPrice);
    const netProfitExVat = roundHalala(totalSellingExVat - totalCostExVat);
    const markupPercentage =
      totalCostExVat > 0 ? roundHalala((netProfitExVat / totalCostExVat) * 100) : 0;
    const grossMarginPercentage =
      totalSellingExVat > 0 ? roundHalala((netProfitExVat / totalSellingExVat) * 100) : 0;
    const vatAmount = roundHalala(totalSellingExVat * (vatRate / 100));
    const totalIncVat = roundHalala(totalSellingExVat + vatAmount);

    const nextItemNum = Number(itemNumber) || (txHeader.lineItems?.length || 0) + 1;

    const lineItem = await prisma.transactionLineItem.create({
      data: {
        transactionId,
        itemNumber: nextItemNum,
        materialId: materialId || null,
        preferredVendorId: preferredVendorId || null,
        leadTimeDays: leadTimeDays !== undefined && leadTimeDays !== null && leadTimeDays !== "" ? Math.max(0, Math.round(Number(leadTimeDays))) : null,
        description: String(description).trim(),
        quantity: qty,
        unit: unit || "PCS",
        costPricePerUnitExVat: costPrice,
        sellingPricePerUnitExVat: sellingPrice,
        totalCostExVat,
        totalSellingExVat,
        netProfitExVat,
        markupPercentage,
        grossMarginPercentage,
        vatRatePercentage: vatRate,
        vatAmount,
        totalIncVat
      },
      include: {
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, quantity: true } },
        preferredVendor: { select: { id: true, code: true, name: true } },
      },
    });

    await updateTransactionFinancialSummary(transactionId);
    await voidActiveMarginApprovalsTx(
      prisma,
      transactionId,
      `BoQ line item added (#${nextItemNum}: ${lineItem.description})`,
      user || role
    );
    await logAudit(
      "add_line_item",
      "TransactionHeader",
      transactionId,
      `Added BoQ line #${nextItemNum}: ${lineItem.description} (SAR ${totalSellingExVat})`,
      user || role
    );

    res.status(201).json(maskEntity(lineItem, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to create line item");
  }
});

router.put("/:id/line-items/:lineItemId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const { id: transactionId, lineItemId } = req.params;
  const {
    description,
    quantity,
    unit,
    costPricePerUnitExVat,
    sellingPricePerUnitExVat,
    vatRatePercentage,
    itemNumber,
    materialId,
    preferredVendorId,
    leadTimeDays
  } = req.body;

  try {
    const txHeader = await prisma.transactionHeader.findUnique({ where: { id: transactionId } });
    if (!txHeader) return res.status(404).json({ error: "Quotation not found" });
    if (txHeader.status === "Approved" || txHeader.status === "Converted") {
      return res.status(400).json({
        error: `Quotation is locked in ${txHeader.status} status. Create a new revision to edit BoQ line items.`
      });
    }

    const existingItem = await prisma.transactionLineItem.findUnique({
      where: { id: lineItemId }
    });
    if (!existingItem || existingItem.transactionId !== transactionId) {
      return res.status(404).json({ error: "Line item not found" });
    }

    const qty =
      quantity !== undefined ? Math.max(0.01, Number(quantity) || 1) : existingItem.quantity;
    const costPrice =
      costPricePerUnitExVat !== undefined
        ? roundHalala(Math.max(0, Number(costPricePerUnitExVat) || 0))
        : existingItem.costPricePerUnitExVat;
    const sellingPrice =
      sellingPricePerUnitExVat !== undefined
        ? roundHalala(Math.max(0, Number(sellingPricePerUnitExVat) || 0))
        : existingItem.sellingPricePerUnitExVat;
    const vatRate =
      vatRatePercentage !== undefined
        ? Number(vatRatePercentage)
        : existingItem.vatRatePercentage;

    const totalCostExVat = roundHalala(qty * costPrice);
    const totalSellingExVat = roundHalala(qty * sellingPrice);
    const netProfitExVat = roundHalala(totalSellingExVat - totalCostExVat);
    const markupPercentage =
      totalCostExVat > 0 ? roundHalala((netProfitExVat / totalCostExVat) * 100) : 0;
    const grossMarginPercentage =
      totalSellingExVat > 0 ? roundHalala((netProfitExVat / totalSellingExVat) * 100) : 0;
    const vatAmount = roundHalala(totalSellingExVat * (vatRate / 100));
    const totalIncVat = roundHalala(totalSellingExVat + vatAmount);

    const updated = await prisma.transactionLineItem.update({
      where: { id: lineItemId },
      data: {
        itemNumber: itemNumber !== undefined ? Number(itemNumber) : existingItem.itemNumber,
        materialId: materialId !== undefined ? (materialId || null) : existingItem.materialId,
        preferredVendorId: preferredVendorId !== undefined ? (preferredVendorId || null) : existingItem.preferredVendorId,
        leadTimeDays: leadTimeDays !== undefined
          ? (leadTimeDays === null || leadTimeDays === "" ? null : Math.max(0, Math.round(Number(leadTimeDays))))
          : existingItem.leadTimeDays,
        description:
          description !== undefined ? String(description).trim() : existingItem.description,
        quantity: qty,
        unit: unit !== undefined ? String(unit) : existingItem.unit,
        costPricePerUnitExVat: costPrice,
        sellingPricePerUnitExVat: sellingPrice,
        totalCostExVat,
        totalSellingExVat,
        netProfitExVat,
        markupPercentage,
        grossMarginPercentage,
        vatRatePercentage: vatRate,
        vatAmount,
        totalIncVat
      },
      include: {
        material: { select: { id: true, code: true, name: true, unit: true, unitCost: true, quantity: true } },
        preferredVendor: { select: { id: true, code: true, name: true } },
      },
    });

    await updateTransactionFinancialSummary(transactionId);
    await voidActiveMarginApprovalsTx(
      prisma,
      transactionId,
      `BoQ line item updated (${updated.description})`,
      user || role
    );
    await logAudit(
      "edit_line_item",
      "TransactionHeader",
      transactionId,
      `Updated BoQ line item ${updated.description} (SAR ${totalSellingExVat})`,
      user || role
    );

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to update line item");
  }
});

router.delete("/:id/line-items/:lineItemId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const txHeader = await prisma.transactionHeader.findUnique({ where: { id: req.params.id } });
    if (!txHeader) return res.status(404).json({ error: "Quotation not found" });
    if (["Pending Approval", "Approved", "Converted"].includes(txHeader.status)) {
      return res.status(400).json({
        error: `Quotation is locked in ${txHeader.status} status. Create a new revision to delete BoQ line items.`
      });
    }

    const lineItem = await prisma.transactionLineItem.findUnique({ where: { id: req.params.lineItemId } });
    if (!lineItem || lineItem.transactionId !== req.params.id) {
      return res.status(404).json({ error: "Line item not found on this quotation." });
    }

    await prisma.transactionLineItem.delete({
      where: { id: req.params.lineItemId }
    });
    await updateTransactionFinancialSummary(req.params.id);
    await voidActiveMarginApprovalsTx(
      prisma,
      req.params.id,
      `BoQ line item removed (${req.params.lineItemId})`,
      user || role
    );
    await logAudit(
      "delete_line_item",
      "TransactionHeader",
      req.params.id,
      `Removed BoQ line item ${req.params.lineItemId}`,
      user || role
    );
    res.json({ success: true });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to delete line item");
  }
});

router.put("/:id/terms", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const transactionId = req.params.id;
  const {
    quoteValidityDays,
    paymentTerms,
    deliveryWindowMinDays,
    deliveryWindowMaxDays,
    subVendorDeliveryType,
    clientFacingDeliveryMinDays,
    clientFacingDeliveryMaxDays,
    cancellationPolicy,
    notes
  } = req.body;

  try {
    const txHeader = await prisma.transactionHeader.findUnique({ where: { id: transactionId } });
    if (!txHeader) return res.status(404).json({ error: "Quotation not found" });

    const minDays = Math.max(1, Number(deliveryWindowMinDays) || 7);
    const maxDays = Math.max(minDays, Number(deliveryWindowMaxDays) || 14);
    const clientMinDays = Math.max(1, Number(clientFacingDeliveryMinDays ?? minDays) || minDays);
    const clientMaxDays = Math.max(
      clientMinDays,
      Number(clientFacingDeliveryMaxDays ?? maxDays) || maxDays
    );

    const terms = await prisma.transactionTerms.upsert({
      where: { transactionId },
      update: {
        quoteValidityDays: Math.max(1, Number(quoteValidityDays) || 30),
        paymentTerms:
          paymentTerms || "30% Advance Mobilization, 70% Progress IPC within 30 Days of Invoice",
        deliveryWindowMinDays: minDays,
        deliveryWindowMaxDays: maxDays,
        subVendorDeliveryType: subVendorDeliveryType || "DIRECT_TO_SITE",
        clientFacingDeliveryMinDays: clientMinDays,
        clientFacingDeliveryMaxDays: clientMaxDays,
        cancellationPolicy: cancellationPolicy ?? null,
        notes: notes ?? null
      },
      create: {
        transactionId,
        quoteValidityDays: Math.max(1, Number(quoteValidityDays) || 30),
        paymentTerms:
          paymentTerms || "30% Advance Mobilization, 70% Progress IPC within 30 Days of Invoice",
        deliveryWindowMinDays: minDays,
        deliveryWindowMaxDays: maxDays,
        subVendorDeliveryType: subVendorDeliveryType || "DIRECT_TO_SITE",
        clientFacingDeliveryMinDays: clientMinDays,
        clientFacingDeliveryMaxDays: clientMaxDays,
        cancellationPolicy: cancellationPolicy ?? null,
        notes: notes ?? null
      }
    });

    await logAudit(
      "update_terms",
      "TransactionHeader",
      transactionId,
      `Updated commercial terms & delivery windows for ${txHeader.code}`,
      user || role
    );

    res.json(terms);
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to save commercial terms");
  }
});

router.post("/:id/responsibilities", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const { responsibilityText, isRequired } = req.body;
  if (!responsibilityText || !String(responsibilityText).trim()) {
    return res.status(400).json({ error: "Responsibility text is required" });
  }

  try {
    const item = await prisma.transactionClientResponsibility.create({
      data: {
        transactionId: req.params.id,
        responsibilityText: String(responsibilityText).trim(),
        isRequired: isRequired !== undefined ? Boolean(isRequired) : true
      }
    });

    await logAudit(
      "add_responsibility",
      "TransactionHeader",
      req.params.id,
      `Added client responsibility: ${item.responsibilityText}`,
      user || role
    );

    res.status(201).json(item);
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendServerError(res, req, e, "Failed to add client responsibility");
  }
});

router.put("/:id/responsibilities/:respId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const existing = await prisma.transactionClientResponsibility.findUnique({
      where: { id: req.params.respId }
    });
    if (!existing || existing.transactionId !== req.params.id) {
      return res.status(404).json({ error: "Responsibility not found" });
    }

    const updated = await prisma.transactionClientResponsibility.update({
      where: { id: req.params.respId },
      data: {
        responsibilityText:
          req.body.responsibilityText !== undefined
            ? String(req.body.responsibilityText).trim()
            : existing.responsibilityText,
        isRequired:
          req.body.isRequired !== undefined ? Boolean(req.body.isRequired) : existing.isRequired
      }
    });

    res.json(updated);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to update client responsibility");
  }
});

router.delete("/:id/responsibilities/:respId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const txHeader = await prisma.transactionHeader.findUnique({ where: { id: req.params.id } });
    if (!txHeader) return res.status(404).json({ error: "Quotation not found" });
    if (["Pending Approval", "Approved", "Converted"].includes(txHeader.status)) {
      return res.status(400).json({ error: `Quotation is locked in ${txHeader.status} status.` });
    }
    const existingResp = await prisma.transactionClientResponsibility.findUnique({ where: { id: req.params.respId } });
    if (!existingResp || existingResp.transactionId !== req.params.id) {
      return res.status(404).json({ error: "Client responsibility not found on this quotation." });
    }
    await prisma.transactionClientResponsibility.delete({
      where: { id: req.params.respId }
    });
    await logAudit(
      "delete_responsibility",
      "TransactionHeader",
      req.params.id,
      `Removed client responsibility ${req.params.respId}`,
      user || role
    );
    res.json({ success: true });
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to delete client responsibility");
  }
});

router.post("/:id/parties", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const { partyType, name, contactName, email, phone, crNumber, vatNumber, address } = req.body;
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: "Party name is required" });
  }

  try {
    const txHeader = await prisma.transactionHeader.findUnique({ where: { id: req.params.id } });
    if (!txHeader) return res.status(404).json({ error: "Quotation not found" });
    if (["Pending Approval", "Approved", "Converted"].includes(txHeader.status)) {
      return res.status(400).json({ error: `Quotation is locked in ${txHeader.status} status.` });
    }
    const party = await prisma.transactionParty.create({
      data: {
        transactionId: req.params.id,
        partyType: partyType || "SUB_VENDOR",
        name: String(name).trim(),
        contactName: contactName || null,
        email: email || null,
        phone: phone || null,
        crNumber: crNumber || null,
        vatNumber: vatNumber || null,
        address: address || null
      }
    });

    await logAudit(
      "add_party",
      "TransactionHeader",
      req.params.id,
      `Added party ${party.name} (${party.partyType})`,
      user || role
    );

    res.status(201).json(party);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to add transaction party");
  }
});

router.delete("/:id/parties/:partyId", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const txHeader = await prisma.transactionHeader.findUnique({ where: { id: req.params.id } });
    if (!txHeader) return res.status(404).json({ error: "Quotation not found" });
    if (["Pending Approval", "Approved", "Converted"].includes(txHeader.status)) {
      return res.status(400).json({ error: `Quotation is locked in ${txHeader.status} status.` });
    }
    const existingParty = await prisma.transactionParty.findUnique({ where: { id: req.params.partyId } });
    if (!existingParty || existingParty.transactionId !== req.params.id) {
      return res.status(404).json({ error: "Party not found on this quotation." });
    }
    await prisma.transactionParty.delete({
      where: { id: req.params.partyId }
    });
    res.json({ success: true });
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to delete transaction party");
  }
});

router.post("/:id/workflow", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  const transactionId = req.params.id;
  const { action, comments } = req.body;

  try {
    let postCommitNotify: {
      roles: string[];
      title: string;
      message: string;
    } | null = null;

    let txOutcome: { marginBlocked?: boolean; marginPayload?: any } = {};

    await withSerializableTransaction(async db => {
    const prisma = db;
    await prisma.transactionHeader.updateMany({where:{id:transactionId},data:{id:transactionId}});
    const txHeader = await prisma.transactionHeader.findUnique({
      where: { id: transactionId },
      include: {
        lineItems: {
          orderBy: { itemNumber: "asc" },
          include: {
            material: {
              select: { id: true, code: true, name: true, floorPrice: true, minMarginPct: true, unitCost: true },
            },
          },
        },
        financialSummary: true,
        versions: { orderBy: { revisionNumber: "desc" } }
      }
    });

    if (!txHeader) {
      throw Object.assign(new Error("Quotation not found"),{httpStatus:404});
    }

    const actorStr = user?.email || user?.name || role || "SYSTEM";
    const normalizedAction = String(action || "").toUpperCase();

    if (normalizedAction === "SUBMIT") {
      if (!hasPermission(role, "transactions", "edit")) {
        throw Object.assign(new Error("Access denied"),{httpStatus:403});
      }
      if (!["Draft", "Revision", "Rejected", "NEEDS_MARGIN_APPROVAL"].includes(txHeader.status)) {
        throw Object.assign(new Error(`Cannot submit quotation from '${txHeader.status}' status.`),{httpStatus:400});
      }
      if (!txHeader.lineItems || txHeader.lineItems.length === 0) {
        throw Object.assign(new Error("Cannot submit quotation for approval without at least one BoQ line item."),{httpStatus:400});
      }

      // Preserve floor-price enforcement on catalogue lines (margin guard is additional)
      for (const li of txHeader.lineItems) {
        if (li.material && li.material.floorPrice != null && Number(li.sellingPricePerUnitExVat) < Number(li.material.floorPrice)) {
          throw Object.assign(
            new Error(`Quotation line ${li.itemNumber} is below the catalogue floor price.`),
            { httpStatus: 400, code: "BELOW_FLOOR_PRICE" }
          );
        }
      }

      await updateTransactionFinancialSummary(transactionId, prisma);

      // Group 3: Quote Margin Guard
      const marginEvaluation = await evaluateQuoteMargin(transactionId, prisma);
      if (marginEvaluation.requiresMarginApproval && !marginEvaluation.hasValidApproval) {
        const latestVer = txHeader.versions?.[0];
        if (latestVer) {
          await prisma.transactionVersion.update({
            where: { id: latestVer.id },
            data: { status: "NEEDS_MARGIN_APPROVAL", isLocked: false }
          });
        } else {
          await prisma.transactionVersion.create({
            data: {
              transactionId,
              versionCode: `${txHeader.code}-REV${txHeader.revisionCount}`,
              revisionNumber: txHeader.revisionCount,
              status: "NEEDS_MARGIN_APPROVAL",
              isLocked: false,
              createdBy: actorStr
            }
          });
        }

        await prisma.transactionHeader.update({
          where: { id: transactionId },
          data: { status: "NEEDS_MARGIN_APPROVAL" }
        });

        await logAudit(
          "margin_approval_required",
          "TransactionHeader",
          transactionId,
          `Quotation ${txHeader.code} routed to NEEDS_MARGIN_APPROVAL (overall ${marginEvaluation.overallMarginPct}% vs min ${marginEvaluation.requiredMinMarginPct}%, ${marginEvaluation.failingLines.length} failing line(s)).`,
          user || role,
          prisma
        );

        postCommitNotify = {
          roles: ["Sales Manager", "MD / Executive Director", "Admin", "System Admin"],
          title: "Quotation Needs Margin Approval",
          message: `Commercial quote ${txHeader.code} (${txHeader.subject}) is below minimum margin (${marginEvaluation.overallMarginPct}%) and requires independent margin approval.`,
        };

        txOutcome = {
          marginBlocked: true,
          marginPayload: {
            code: "MARGIN_APPROVAL_REQUIRED",
            error: `Quotation margin (${marginEvaluation.overallMarginPct}%) or one or more line items are below the required minimum margin and require independent margin approval.`,
            status: "NEEDS_MARGIN_APPROVAL",
            overallMarginPct: marginEvaluation.overallMarginPct,
            requiredMinMarginPct: marginEvaluation.requiredMinMarginPct,
            overallBelowMinimum: marginEvaluation.overallBelowMinimum,
            failingLines: marginEvaluation.failingLines,
            lines: marginEvaluation.lines,
          },
        };
        return;
      }

      const latestVer = txHeader.versions?.[0];
      if (latestVer) {
        await prisma.transactionVersion.update({
          where: { id: latestVer.id },
          data: { status: "Pending Approval", isLocked: true }
        });
      } else {
        await prisma.transactionVersion.create({
          data: {
            transactionId,
            versionCode: `${txHeader.code}-REV${txHeader.revisionCount}`,
            revisionNumber: txHeader.revisionCount,
            status: "Pending Approval",
            isLocked: true,
            createdBy: actorStr
          }
        });
      }

      await prisma.transactionHeader.update({
        where: { id: transactionId },
        data: { status: "Pending Approval" }
      });

      await logAudit(
        "submit_for_approval",
        "TransactionHeader",
        transactionId,
        `Submitted quotation ${txHeader.code} (Rev ${txHeader.revisionCount}) for commercial approval. ${comments ? `Notes: ${comments}` : ""}`,
        user || role, prisma
      );
      postCommitNotify = {
        roles: ["Sales Manager", "MD / Executive Director", "Admin", "System Admin"],
        title: "Quotation Pending Approval",
        message: `Commercial quote ${txHeader.code} (${txHeader.subject}) requires Sales Manager / Executive approval.`,
      };
    } else if (normalizedAction === "APPROVE") {
      if (!hasPermission(role, "transactions", "approve")) {
        throw Object.assign(new Error("Access denied: approval authority required"),{httpStatus:403});
      }
      if (!["Pending Approval", "Submitted"].includes(txHeader.status)) {
        throw Object.assign(new Error(`Quotation must be in 'Pending Approval' status before approval (current status: '${txHeader.status}').`),{httpStatus:400});
      }
      if (!txHeader.lineItems || txHeader.lineItems.length === 0) {
        throw Object.assign(new Error("Cannot approve quotation with zero BoQ line items."),{httpStatus:400});
      }

      // Defense-in-depth: ensure any below-margin quote has an active matching margin approval
      const approveMarginEval = await evaluateQuoteMargin(transactionId, prisma);
      if (approveMarginEval.requiresMarginApproval && !approveMarginEval.hasValidApproval) {
        throw Object.assign(
          new Error("Quotation margin is below minimum threshold and lacks a valid active margin approval."),
          { httpStatus: 409, code: "MARGIN_APPROVAL_REQUIRED", failingLines: approveMarginEval.failingLines }
        );
      }

      const isExecutiveOverride =
        role === "Admin" || role === "System Admin" || role === "MD / Executive Director";
      if (!isExecutiveOverride && (!validateApprover(txHeader.createdBy, user?.email || role) || isSameActor(txHeader.createdBy, user, role))) {
        throw Object.assign(new Error("Separation of Duties violation: Creator cannot approve their own quotation."),{httpStatus:403});
      }

      await updateTransactionFinancialSummary(transactionId, prisma);

      const latestVer = txHeader.versions?.[0];
      if (latestVer) {
        await prisma.transactionVersion.update({
          where: { id: latestVer.id },
          data: { status: "Approved", isLocked: true }
        });
      } else {
        await prisma.transactionVersion.create({
          data: {
            transactionId,
            versionCode: `${txHeader.code}-REV${txHeader.revisionCount}`,
            revisionNumber: txHeader.revisionCount,
            status: "Approved",
            isLocked: true,
            createdBy: actorStr
          }
        });
      }

      await prisma.transactionHeader.update({
        where: { id: transactionId },
        data: { status: "Approved" }
      });

      await logAudit(
        "approve",
        "TransactionHeader",
        transactionId,
        `Approved Commercial Quotation ${txHeader.code} (Rev ${txHeader.revisionCount}). ${comments ? `Comments: ${comments}` : ""}`,
        user || role, prisma
      );
      postCommitNotify = {
        roles: ["Salesperson", "Sales Manager"],
        title: "Quotation Approved",
        message: `Commercial quote ${txHeader.code} (${txHeader.subject}) has been approved.`,
      };
    } else if (normalizedAction === "REJECT") {
      if (!hasPermission(role, "transactions", "approve")) {
        throw Object.assign(new Error("Access denied: approval authority required"),{httpStatus:403});
      }

      if (!["Pending Approval", "Submitted", "NEEDS_MARGIN_APPROVAL"].includes(txHeader.status)) throw Object.assign(new Error("Only a pending quotation can be rejected."), {httpStatus:409});
      const latestVer = txHeader.versions?.[0];
      if (latestVer) {
        await prisma.transactionVersion.update({
          where: { id: latestVer.id },
          data: { status: "Rejected", isLocked: false }
        });
      }

      await prisma.transactionHeader.update({
        where: { id: transactionId },
        data: { status: "Rejected" }
      });

      await logAudit(
        "reject",
        "TransactionHeader",
        transactionId,
        `Rejected Commercial Quotation ${txHeader.code}. Reason: ${comments || "Cost/margin adjustment required"}`,
        user || role, prisma
      );
      postCommitNotify = {
        roles: ["Salesperson", "Sales Manager"],
        title: "Quotation Rejected",
        message: `Commercial quote ${txHeader.code} (${txHeader.subject}) was rejected: ${comments || "Cost/margin adjustment required"}`,
      };
    } else if (normalizedAction === "REVISE") {
      if (!hasPermission(role, "transactions", "edit")) {
        throw Object.assign(new Error("Access denied"),{httpStatus:403});
      }

      if (["Converted", "Pending Approval"].includes(txHeader.status)) throw Object.assign(new Error("Complete or return the active approval before revising; converted quotations are immutable."), {httpStatus:409});
      const nextRev = (txHeader.revisionCount || 0) + 1;

      await prisma.transactionVersion.updateMany({
        where: { transactionId, archivedAt: null },
        data: { isLocked: true, archivedAt: new Date() }
      });

      await prisma.transactionVersion.create({
        data: {
          transactionId,
          versionCode: `${txHeader.code}-REV${nextRev}`,
          revisionNumber: nextRev,
          status: "Draft",
          isLocked: false,
          createdBy: actorStr
        }
      });

      await prisma.transactionHeader.update({
        where: { id: transactionId },
        data: {
          status: "Draft",
          revisionCount: nextRev
        }
      });

      await prisma.quoteMarginApproval.updateMany({
        where: { transactionId, status: "ACTIVE" },
        data: {
          status: "VOIDED",
          voidedAt: new Date(),
          voidReason: `Quotation revised to Rev ${nextRev}`,
        },
      });

      await logAudit(
        "revise",
        "TransactionHeader",
        transactionId,
        `Opened Revision ${nextRev} (${txHeader.code}-REV${nextRev}) for commercial re-estimation. ${comments ? `Reason: ${comments}` : ""}`,
        user || role, prisma
      );
    } else if (normalizedAction === "EXPIRE") {
      if (["Converted", "Expired"].includes(txHeader.status)) throw Object.assign(new Error("Quotation cannot expire from its current state."), {httpStatus:409});
      if (!hasPermission(role, "transactions", "edit")) {
        throw Object.assign(new Error("Access denied"),{httpStatus:403});
      }

      await prisma.transactionHeader.update({
        where: { id: transactionId },
        data: { status: "Expired" }
      });

      await logAudit(
        "expire",
        "TransactionHeader",
        transactionId,
        `Marked Commercial Quotation ${txHeader.code} as Expired`,
        user || role, prisma
      );
    } else {
      throw Object.assign(new Error(`Unsupported workflow action: ${action}`),{httpStatus:400});
    }

    });

    if (postCommitNotify) {
      await notifyApproverRoles(
        postCommitNotify.roles,
        postCommitNotify.title,
        postCommitNotify.message,
        { excludeUserId: user?.id }
      ).catch(() => {});
    }

    if (txOutcome.marginBlocked) {
      return res.status(409).json(txOutcome.marginPayload);
    }

    const updated = await getEnrichedTransactionById(transactionId);
    res.json(maskEntity(updated, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    sendRouteError(res, req, e, e?.httpStatus, "Failed to execute quotation workflow transition", () => ({
      error: e.httpStatus ? e.message : "Failed to execute quotation workflow transition",
      ...(e.code ? { code: e.code } : {}),
      ...(e.failingLines ? { failingLines: e.failingLines } : {}),
    }));
  }
});

// Group 3: Independent margin override approval for quotes in NEEDS_MARGIN_APPROVAL
router.post("/:id/approve-margin", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "rfqs", "approve")) {
    return res.status(403).json({
      error: "Access denied. rfqs:approve permission is required to approve below-margin quotations.",
    });
  }

  const body = validateStrictBody(QuoteMarginApproveSchema, req, res);
  if (!body) return;

  const transactionId = req.params.id;
  try {
    const outcome = await withIdempotency(
      "POST /api/transactions/:id/approve-margin",
      req,
      async (tx) => {
        const result = await approveQuoteMarginTx(tx, {
          transactionId,
          reason: body.reason,
          actor: user,
          role,
        });
        return idempotentResult(200, {
          approval: result.approval,
          marginEvaluation: result.evaluation,
          status: "Pending Approval",
          quoteCode: result.quoteCode,
          quoteSubject: result.quoteSubject,
        });
      },
      {
        required: true,
        requiredMessage: "Idempotency-Key header is required for margin approval.",
      }
    );

    if (!outcome.replayed && outcome.body?.quoteCode) {
      await notifyApproverRoles(
        ["Sales Manager", "MD / Executive Director", "Admin", "System Admin"],
        "Quotation Margin Approved — Pending Commercial Approval",
        `Margin override approved on ${outcome.body.quoteCode} (${outcome.body.quoteSubject}); quote is now Pending Approval.`,
        { excludeUserId: user?.id }
      ).catch(() => {});
    }

    const enriched = await getEnrichedTransactionById(transactionId);
    if (outcome.replayed) {
      res.setHeader("Idempotency-Replayed", "true");
    }
    res.status(outcome.statusCode).json({
      approval: maskEntity(outcome.body.approval, role),
      marginEvaluation: outcome.body.marginEvaluation,
      status: outcome.body.status,
      transaction: maskEntity(enriched, role),
    });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    const status = e?.httpStatus || e?.statusCode;
    sendRouteError(res, req, e, status, "Failed to approve quotation margin", () => ({
      error: status ? e.message : "Failed to approve quotation margin",
      ...(e?.code ? { code: e.code } : {}),
    }));
  }
});

router.post("/:id/convert-to-proposal", async (req, res) => {
  const user = (req as any).user;
  const role = user?.role as string;
  if (!hasPermission(role, "proposals", "create")) {
    return res.status(403).json({ error: "Access denied. Proposal creation permission required." });
  }

  const transactionId = req.params.id;
  const { proposalId: targetProposalId, title: customTitle } = req.body || {};

  try {
    await updateTransactionFinancialSummary(transactionId);

    const txHeader = await prisma.transactionHeader.findUnique({
      where: { id: transactionId },
      include: {
        lineItems: {include:{material:true}},
        financialSummary: true
      }
    });

    if (!txHeader) {
      return res.status(404).json({ error: "Quotation not found" });
    }
    if (["Rejected", "Expired"].includes(txHeader.status)) {
      return res.status(400).json({ error: `Cannot convert a quotation in '${txHeader.status}' status to a proposal.` });
    }
    if (!txHeader.lineItems || txHeader.lineItems.length === 0) {
      return res.status(400).json({ error: "Cannot convert an empty quotation (0 line items) to a proposal." });
    }

    const issue=catalogueError(txHeader.lineItems);
    if(issue) return res.status(400).json(issue);
    const totalRevenueExVat = roundHalala(
      txHeader.financialSummary?.totalRevenueExVat ??
        txHeader.lineItems.reduce((sum, li) => sum + (Number(li.totalSellingExVat) || 0), 0)
    );

    let proposal: any = null;

    if (targetProposalId) {
      const existingProposal = await prisma.proposal.findUnique({
        where: { id: String(targetProposalId) }
      });
      if (!existingProposal) {
        return res.status(404).json({ error: "Target Proposal not found" });
      }
      if (existingProposal.clientId !== txHeader.clientId) {
        return res.status(400).json({ error: "Target proposal belongs to a different client." });
      }
      if (!["DRAFT", "COSTING", "REVISION", "REVISION_STAGE"].includes(existingProposal.status)) {
        return res.status(400).json({
          error: `Cannot overwrite commercial value of target proposal in '${existingProposal.status}' status.`
        });
      }

      proposal = await prisma.proposal.update({
        where: { id: existingProposal.id },
        data: {
          value: totalRevenueExVat,
          rfqId: existingProposal.rfqId || txHeader.rfqId || null
        }
      });
    } else if (txHeader.proposalId) {
      const linkedProposal = await prisma.proposal.findUnique({
        where: { id: txHeader.proposalId }
      });
      if (linkedProposal) {
        if (["DRAFT", "COSTING", "REVISION", "REVISION_STAGE"].includes(linkedProposal.status)) {
          proposal = await prisma.proposal.update({
            where: { id: linkedProposal.id },
            data: { value: totalRevenueExVat }
          });
        } else {
          proposal = linkedProposal;
        }
      }
    }

    if (!proposal) {
      proposal = await withSerializableTransaction(async tx => {
        // Lock the source quotation. Never infer a link from another enquiry for this client.
        const source = await tx.transactionHeader.update({
          where: { id: transactionId, status: txHeader.status }, data: { id: transactionId }
        });
        let resolvedRfqId = source.rfqId;
        if (!resolvedRfqId) {
          const rfq = await tx.rfq.create({ data: {
            code: await generateCode("Rfq", "rfqs", undefined, tx), clientId: source.clientId,
            title: source.subject, type: "Project", status: "Proposal Preparation", priority: "Medium"
          } });
          resolvedRfqId = rfq.id;
          await tx.transactionHeader.update({where:{id:transactionId}, data:{rfqId:resolvedRfqId}});
        }
        const existing = await tx.proposal.findFirst({ where: { rfqId: resolvedRfqId } });
        if (existing) {
          if (existing.clientId !== source.clientId) throw Object.assign(new Error("RFQ client mismatch"), {httpStatus:409});
          return existing;
        }
        const code = await generateCode("Proposal", "proposals", undefined, tx);
        const targetStatus = txHeader.status === "Approved" ? "PENDING_APPROVAL" : "DRAFT";
        const proposal = await tx.proposal.create({
          data: {
            code,
            title: customTitle ? String(customTitle).trim() : txHeader.subject,
            clientId: txHeader.clientId,
            rfqId: resolvedRfqId,
            value: totalRevenueExVat,
            status: targetStatus
          }
        });
        await tx.proposalVersion.create({
          data: {
            proposalId: proposal.id,
            versionNumber: `PROP-${proposal.code}-REV0`,
            revisionNumber: 0,
            fileDocumentId: `BOQ-${txHeader.code}-REV${txHeader.revisionCount}`,
            uploadedBy: user?.email || role || "SYSTEM",
            isLocked: false,
            status: "ACTIVE"
          }
        });
        if (targetStatus === "PENDING_APPROVAL") {
          await tx.proposalApproval.createMany({
            data: [
              { proposalId: proposal.id, approvalRole: "Admin", approvalStatus: "Pending" },
              { proposalId: proposal.id, approvalRole: "Team Lead", approvalStatus: "Pending" }
            ]
          });
        }
        await logAudit(
          "create",
          "Proposal",
          proposal.id,
          `Generated Proposal ${proposal.code} from Enterprise Quotation ${txHeader.code} (SAR ${totalRevenueExVat})`,
          user || role, tx
        );
        await tx.transactionHeader.update({where:{id:transactionId}, data:{proposalId:proposal.id}});
        return proposal;
      });
    }

    const nextStatus =
      txHeader.status === "Approved" || txHeader.status === "Converted"
        ? "Converted"
        : txHeader.status;

    await prisma.transactionHeader.update({
      where: { id: transactionId },
      data: {
        proposalId: proposal.id,
        status: nextStatus
      }
    });

    if (txHeader.rfqId) {
      try {
        const rfq = await prisma.rfq.findUnique({ where: { id: txHeader.rfqId } });
        if (rfq && (rfq.status === "Accepted" || rfq.status === "On Sourcing" || rfq.status === "Assigned")) {
          await prisma.rfq.update({
            where: { id: rfq.id },
            data: { status: "Proposal Preparation" }
          });
        }
      } catch (_e) {
        // ignore non-critical RFQ status sync error
      }
    }

    await logAudit(
      "convert_to_proposal",
      "TransactionHeader",
      transactionId,
      `Bound Quotation ${txHeader.code} to Proposal ${proposal.code} with value SAR ${totalRevenueExVat}`,
      user || role
    );

    const enriched = await getEnrichedTransactionById(transactionId);
    res.json({
      transaction: maskEntity(enriched, role),
      proposal: maskEntity(proposal, role)
    });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) {
      console.error(e);
    }
    if (e.httpStatus === 409 || ["P2002","P2025"].includes(e.code)) return res.status(409).json({error:"Quotation changed. Refresh to load the current proposal."});
    sendServerError(res, req, e, "Failed to convert or link quotation to proposal");
  }
});

export default router;
