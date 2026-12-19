import { computeTieredSickLeavePayFactor } from "../modules/manpower/manpower-economics.service";
import type { PersistedSystemSettings } from "../utils";

// HR supplies inclusive dates. Never infer a calendar or worker eligibility from a name or nationality.
export function attendanceHours(date: Date, regular: number, overtime: number, policy: Partial<PersistedSystemSettings>) {
  const day = date.toISOString().slice(0, 10);
  const start = policy.payrollRamadanStart, end = policy.payrollRamadanEnd;
  if (start && end && day >= start && day <= end) {
    const excess = Math.max(0, regular - Number(policy.payrollRamadanReducedHoursPerDay ?? 6));
    return { regular: regular - excess, overtime: overtime + excess };
  }
  return { regular, overtime };
}

const dayMs = 86400000;
const money = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

// Calculate month segments so that a deduction can be independently reviewed in its payroll month.
export async function sickPay(tx: any, workerId: string, start: Date, days: number, monthly: number,
  policy: Partial<PersistedSystemSettings>, approving: boolean) {
  if (!policy.payrollTieredSickLeaveEnabled) return null;
  const first = policy.payrollSickPeriodStart, last = policy.payrollSickPeriodEnd;
  if (!first || !last || start.getTime() < Date.parse(first) || start.getTime() + (days - 1) * dayMs > Date.parse(last)) {
    if (approving) throw Object.assign(new Error("HR must configure a sick-pay period covering the request or split it at the period boundary."), {httpStatus:409});
    return null;
  }
  const prior = await tx.leaveRequest.findMany({
    where: { workerId, status: "APPROVED", leaveType: "SICK", endDate: {gte:new Date(first)}, startDate: {lte:new Date(last)} },
    select: { startDate:true, endDate:true }
  });
  let used = 0;
  for (const row of prior) {
    if (row.startDate >= start) {
      if (approving) throw Object.assign(new Error("Review the later approved sick leave before posting an earlier period."), {httpStatus:409});
      continue;
    }
    used += 1 + Math.floor((row.endDate.getTime() - Math.max(Date.parse(first), row.startDate.getTime())) / dayMs);
  }
  const segments = new Map<string, { date:Date; unpaidDays:number }>();
  for (let i = 0; i < days; i++) {
    const date = new Date(start.getTime()+i*dayMs);
    const key = date.toISOString().slice(0,7);
    const segment = segments.get(key) ?? {date, unpaidDays:0};
    segment.unpaidDays += 1 - computeTieredSickLeavePayFactor(used + i + 1);
    segments.set(key,segment);
  }
  const deductions = [...segments.values()].map(s => ({date:s.date, amount:money(monthly*s.unpaidDays/30)})).filter(s=>s.amount>0);
  return { paid: Math.max(0, money(money(monthly*days/30) - deductions.reduce((sum,d)=>sum+d.amount,0))), deductions };
}
