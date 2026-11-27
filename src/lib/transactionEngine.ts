import { prisma } from "../../server/db";
import { roundHalala } from "../../server/utils";

export function calculateTransactionLineItem(lineItem: any) {
  const quantity = parseFloat(lineItem.quantity) || 0;
  const costPrice = parseFloat(lineItem.costPricePerUnitExVat) || 0;
  const sellingPrice = parseFloat(lineItem.sellingPricePerUnitExVat) || 0;
  const vatRatePercentage = lineItem.vatRatePercentage !== undefined && lineItem.vatRatePercentage !== null
    ? parseFloat(lineItem.vatRatePercentage)
    : 15;

  const totalCostExVat = roundHalala(quantity * costPrice);
  const totalSellingExVat = roundHalala(quantity * sellingPrice);
  const netProfitExVat = roundHalala(totalSellingExVat - totalCostExVat);
  
  let markupPercentage = 0;
  if (totalCostExVat > 0) {
    markupPercentage = roundHalala((netProfitExVat / totalCostExVat) * 100);
  } else if (totalSellingExVat > 0 && totalCostExVat === 0) {
    markupPercentage = 100; // or infinity
  }

  let grossMarginPercentage = 0;
  if (totalSellingExVat > 0) {
    grossMarginPercentage = roundHalala((netProfitExVat / totalSellingExVat) * 100);
  }

  const vatAmount = roundHalala((totalSellingExVat * vatRatePercentage) / 100);
  const totalIncVat = roundHalala(totalSellingExVat + vatAmount);

  return {
    ...lineItem,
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
  const lineItems = await prisma.transactionLineItem.findMany({
    where: { transactionId }
  });

  let totalCostExVat = 0;
  let totalRevenueExVat = 0;

  lineItems.forEach(line => {
    totalCostExVat = roundHalala(totalCostExVat + roundHalala(line.totalCostExVat));
    totalRevenueExVat = roundHalala(totalRevenueExVat + roundHalala(line.totalSellingExVat));
  });

  const netProfitExVat = roundHalala(totalRevenueExVat - totalCostExVat);
  
  let markupPercentage = 0;
  if (totalCostExVat > 0) {
    markupPercentage = roundHalala((netProfitExVat / totalCostExVat) * 100);
  }

  let grossMarginPercentage = 0;
  if (totalRevenueExVat > 0) {
    grossMarginPercentage = roundHalala((netProfitExVat / totalRevenueExVat) * 100);
  }

  // Find summary to get vat rate or default
  const existingSummary = await prisma.transactionFinancialSummary.findUnique({
    where: { transactionId }
  });
  const vatRatePercentage = existingSummary ? existingSummary.vatRatePercentage : 15;

  const clientVatAmount = roundHalala((totalRevenueExVat * vatRatePercentage) / 100);
  const clientGrandTotalIncVat = roundHalala(totalRevenueExVat + clientVatAmount);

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
