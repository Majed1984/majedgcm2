import {roundHalala} from "../utils";
export async function checkCustomerCreditLimit(
  db: any,
  client: { id: string; creditLimit?: number | null; creditUnlimited?: boolean | null },
  additionalOrderGross: number,
  excludeOrderId?: string
): Promise<{ ok: boolean; creditLimit: number; currentExposure: number; projectedExposure: number; unlimited?: boolean }> {
  if (client.creditUnlimited === true) {
    return { ok: true, creditLimit: 0, currentExposure: 0, projectedExposure: additionalOrderGross, unlimited: true };
  }
  const limit = Number(client.creditLimit || 0);

  const [unpaidInvoices, openOrders] = await Promise.all([
    db.financeInvoice.findMany({
      where: { clientId: client.id, isIssued: true, status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] } },
      include: { payments: { where:{status:{not:"VOIDED"}} } },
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
    if (inv.invoiceTypeCode === "381") {
      openAr = roundHalala(openAr - remaining);
    } else {
      openAr = roundHalala(openAr + remaining);
    }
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
