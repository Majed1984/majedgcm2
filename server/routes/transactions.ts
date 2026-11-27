import express from "express";
import { prisma, hasPermission, maskEntity, generateCode } from "../utils";

const router = express.Router();

router.get("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "transactions", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  
  try {
    const transactions = await prisma.transactionHeader.findMany({
      include: {
        client: true,
        lineItems: true,
        financialSummary: true
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(maskEntity(transactions, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(500).json({ error: "Failed to fetch transactions" });
  }
});

router.get("/:id", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "transactions", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    const transaction = await prisma.transactionHeader.findUnique({
      where: { id: req.params.id },
      include: {
        parties: true,
        lineItems: true,
        financialSummary: true,
        terms: true,
        responsibilities: true,
        versions: true,
        client: true
      }
    });
    if (!transaction) return res.status(404).json({ error: "Not found" });
    res.json(maskEntity(transaction, role));
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(500).json({ error: "Failed to fetch transaction" });
  }
});

router.post("/", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "transactions", "create")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const { clientId, subject, transactionType, currency } = req.body;
  try {
    const year = new Date().getFullYear();
    const count = await prisma.transactionHeader.count();
    const code = `TRN-${year}-${String(count + 1).padStart(4, '0')}`;
    
    const newTransaction = await prisma.transactionHeader.create({
      data: {
        clientId,
        subject,
        transactionType,
        currency: currency || "SR",
        code,
        status: "Draft",
        createdBy: role
      }
    });
    res.status(201).json(newTransaction);
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(500).json({ error: "Failed to create transaction" });
  }
});

async function updateTransactionFinancialSummary(transactionId: string) {
  const lineItems = await prisma.transactionLineItem.findMany({
    where: { transactionId }
  });

  const transaction = await prisma.transactionHeader.findUnique({
    where: { id: transactionId }
  });
  
  if (!transaction) return;

  const totalCostExVat = lineItems.reduce((sum, item) => sum + item.totalCostExVat, 0);
  const totalRevenueExVat = lineItems.reduce((sum, item) => sum + item.totalSellingExVat, 0);
  const netProfitExVat = totalRevenueExVat - totalCostExVat;
  
  const markupPercentage = totalCostExVat > 0 ? (netProfitExVat / totalCostExVat) * 100 : 0;
  const grossMarginPercentage = totalRevenueExVat > 0 ? (netProfitExVat / totalRevenueExVat) * 100 : 0;
  
  const clientVatAmount = lineItems.reduce((sum, item) => sum + item.vatAmount, 0);
  const clientGrandTotalIncVat = totalRevenueExVat + clientVatAmount;

  // Assuming vatRatePercentage can just be taken from the first item or 15 if empty
  const vatRatePercentage = lineItems.length > 0 ? lineItems[0].vatRatePercentage : 15;

  await prisma.transactionFinancialSummary.upsert({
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
      currency: transaction.currency,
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
      await prisma.proposal.update({
        where: { id: transaction.proposalId },
        data: { value: totalRevenueExVat }
      });
    } catch (e) {
      console.warn(`Failed to sync proposal value for ${transaction.proposalId}`, e);
    }
  }
}

router.post("/:id/line-items", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  const { description, quantity, unit, costPricePerUnitExVat, sellingPricePerUnitExVat, vatRatePercentage, itemNumber } = req.body;
  const transactionId = req.params.id;

  try {
    const qty = Number(quantity);
    const costPrice = Number(costPricePerUnitExVat);
    const sellingPrice = Number(sellingPricePerUnitExVat);
    const vatRate = Number(vatRatePercentage);

    const totalCostExVat = qty * costPrice;
    const totalSellingExVat = qty * sellingPrice;
    const netProfitExVat = totalSellingExVat - totalCostExVat;
    const markupPercentage = totalCostExVat > 0 ? (netProfitExVat / totalCostExVat) * 100 : 0;
    const grossMarginPercentage = totalSellingExVat > 0 ? (netProfitExVat / totalSellingExVat) * 100 : 0;
    const vatAmount = totalSellingExVat * (vatRate / 100);
    const totalIncVat = totalSellingExVat + vatAmount;

    const lineItem = await prisma.transactionLineItem.create({
      data: {
        transactionId,
        itemNumber: Number(itemNumber),
        description,
        quantity: qty,
        unit,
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
      }
    });

    await updateTransactionFinancialSummary(transactionId);
    res.status(201).json(lineItem);
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(500).json({ error: "Failed to create line item" });
  }
});

router.delete("/:id/line-items/:lineItemId", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "transactions", "edit")) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    await prisma.transactionLineItem.delete({
      where: { id: req.params.lineItemId }
    });
    await updateTransactionFinancialSummary(req.params.id);
    res.json({ success: true });
  } catch (e: any) {
    if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
    res.status(500).json({ error: "Failed to delete line item" });
  }
});

export default router;
