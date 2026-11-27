let _prisma: any = null;
async function getDb() {
  if (!_prisma && typeof window === "undefined") {
    const dbMod = await import("../../server/db");
    _prisma = dbMod.prisma;
  }
  return _prisma;
}

export function calculateTransactionLineItem(lineItem: any) {
  const quantity = parseFloat(lineItem.quantity) || 0;
  const costPrice = parseFloat(lineItem.costPricePerUnitExVat) || 0;
  const sellingPrice = parseFloat(lineItem.sellingPricePerUnitExVat) || 0;
  const parsedVat = lineItem.vatRatePercentage !== undefined && lineItem.vatRatePercentage !== null && lineItem.vatRatePercentage !== ""
    ? parseFloat(lineItem.vatRatePercentage)
    : 15;
  const vatRatePercentage = Number.isNaN(parsedVat) ? 15 : parsedVat;

  const totalCostExVat = quantity * costPrice;
  const totalSellingExVat = quantity * sellingPrice;
  const netProfitExVat = totalSellingExVat - totalCostExVat;
  
  let markupPercentage = 0;
  if (totalCostExVat > 0) {
    markupPercentage = (netProfitExVat / totalCostExVat) * 100;
  } else if (totalSellingExVat > 0 && totalCostExVat === 0) {
    markupPercentage = 100;
  }

  let grossMarginPercentage = 0;
  if (totalSellingExVat > 0) {
    grossMarginPercentage = (netProfitExVat / totalSellingExVat) * 100;
  }

  const vatAmount = (totalSellingExVat * vatRatePercentage) / 100;
  const totalIncVat = totalSellingExVat + vatAmount;

  return {
    ...lineItem,
    vatRatePercentage,
    totalCostExVat,
    totalSellingExVat,
    netProfitExVat,
    markupPercentage,
    grossMarginPercentage,
    vatAmount,
    totalIncVat
  };
}

export async function calculateTransactionSummary(transactionId: string) {
  const prisma = await getDb();
  if (!prisma) return;
  const lineItems = await prisma.transactionLineItem.findMany({
    where: { transactionId }
  });

  let totalCostExVat = 0;
  let totalRevenueExVat = 0;
  let totalLineVatAmount = 0;

  lineItems.forEach((line: any) => {
    totalCostExVat += line.totalCostExVat;
    totalRevenueExVat += line.totalSellingExVat;
    totalLineVatAmount += line.vatAmount ?? ((line.totalSellingExVat * (line.vatRatePercentage ?? 15)) / 100);
  });

  const netProfitExVat = totalRevenueExVat - totalCostExVat;
  
  let markupPercentage = 0;
  if (totalCostExVat > 0) {
    markupPercentage = (netProfitExVat / totalCostExVat) * 100;
  } else if (totalRevenueExVat > 0 && totalCostExVat === 0) {
    markupPercentage = 100;
  }

  let grossMarginPercentage = 0;
  if (totalRevenueExVat > 0) {
    grossMarginPercentage = (netProfitExVat / totalRevenueExVat) * 100;
  }

  // Find summary to get vat rate or default
  const existingSummary = await prisma.transactionFinancialSummary.findUnique({
    where: { transactionId }
  });
  const vatRatePercentage = existingSummary ? existingSummary.vatRatePercentage : 15;

  const clientVatAmount = lineItems.length > 0 ? totalLineVatAmount : (totalRevenueExVat * vatRatePercentage) / 100;
  const clientGrandTotalIncVat = totalRevenueExVat + clientVatAmount;

  if (existingSummary) {
    await prisma.transactionFinancialSummary.update({
      where: { id: existingSummary.id },
      data: {
        totalCostExVat,
        totalRevenueExVat,
        netProfitExVat,
        markupPercentage,
        grossMarginPercentage,
        clientVatAmount,
        clientGrandTotalIncVat
      }
    });
  } else {
    // create if doesn't exist
    await prisma.transactionFinancialSummary.create({
      data: {
        transactionId,
        currency: "SR",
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
  }
}
