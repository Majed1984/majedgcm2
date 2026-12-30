import { roundHalala } from "../../utils";
import { calculateSaudiEosb, calculateSaudiGosi } from "../../services/saudi-payroll-engine";

export interface KsaWorkerRateProfile {
  regularRate: number;
  overtimeRate: number;
  holidayRate: number;
  burdenedHourlyCost: number;
  burdenMultiplier: number;
  monthlyAllowances: number;
  monthlyEmployerGosi: number;
  monthlyEosb: number;
}

/**
 * Wave M4/M5: Canonical KSA Labor Law Art. 107 Hourly, Overtime, Holiday & Burdened Cost Engine.
 * - Salaried regular hourly = base / 176 (standard 22 working days * 8h).
 * - KSA Labor Law Art. 107 OT: Actual Hourly Wage + 50% Basic Hourly Wage, floored at 1.5x regular rate
 *   (replaces the legacy base/240 * 1.5 bug which yielded only 1.10x regular!).
 * - Official KSA Holiday Hours: priced at 100% overtime rate (Art. 107).
 * - Burdened hourly cost adds pro-rata Allowances + Employer GOSI + EOSB accrual (via calculateSaudiEosb)
 *   for salaried EMPLOYEE workers, while keeping pure FREELANCER/CONTRACTOR hourly workers at 1.0x exact contract rate.
 */
export interface PayrollPolicyRuleSettings {
  payrollDeductionCapPct?: number; // default 50% (KSA Labor Law Art. 93)
  payrollProrateAllowancesWithHours?: boolean; // default true
  payrollProrateJoinersByDays?: boolean; // default true
  payrollTieredSickLeaveEnabled?: boolean; // default true (30d@100%, 60d@75%, 30d@0%)
  payrollRamadanReducedHoursPerDay?: number; // default 6h/day
  payrollOvertimeDivisorHours?: number; // default 240h (single canonical divisor)
}

export function computeTieredSickLeavePayFactor(cumulativeSickDays: number, tieredEnabled = true): number {
  if (!tieredEnabled) return 1.0;
  if (cumulativeSickDays <= 30) return 1.0;
  if (cumulativeSickDays <= 90) return 0.75;
  return 0.0;
}

export function computeJoinerProrationFactor(
  joinDate: Date | string | null | undefined,
  periodStart: Date,
  periodEnd: Date,
  enabled = true
): number {
  if (!enabled || !joinDate) return 1.0;
  const jd = new Date(joinDate);
  if (Number.isNaN(jd.getTime()) || jd <= periodStart) return 1.0;
  if (jd > periodEnd) return 0.0;
  const totalDays = Math.max(1, Math.round((periodEnd.getTime() - periodStart.getTime()) / 86400000) + 1);
  const activeDays = Math.max(0, Math.round((periodEnd.getTime() - jd.getTime()) / 86400000) + 1);
  return Math.min(1.0, activeDays / totalDays);
}

export function computeKsaWorkerRates(
  worker: any,
  policy?: PayrollPolicyRuleSettings,
  asOfDate?: Date
): KsaWorkerRateProfile {
  const hourly = Number(worker?.hourly_rate || 0);
  const explicitOt = Number(worker?.overtime_rate || 0);
  const baseSalary = Number(worker?.base_salary || 0);
  const housing = Number(worker?.housing_allowance || 0);
  const transport = Number(worker?.transportation_allowance || 0);
  const otherAllowances = Number(worker?.other_allowances || 0);
  const totalAllowances = roundHalala(housing + transport + otherAllowances);
  const eligibleAllowances = worker?.allowanceEligible === false ? 0 : totalAllowances;
  const employmentType = String(worker?.employmentType || "EMPLOYEE").toUpperCase();
  // Apply monthly salaried burden (Allowances + Employer GOSI + EOSB) only for salaried EMPLOYEEs without an explicit all-in hourly_rate
  const isSalariedEmployee = employmentType === "EMPLOYEE" && baseSalary > 0 && hourly === 0;
  const otDivisor = Number(policy?.payrollOvertimeDivisorHours) > 0 ? Number(policy!.payrollOvertimeDivisorHours) : 240;

  const regularRate =
    hourly > 0
      ? roundHalala(hourly)
      : baseSalary > 0
        ? roundHalala(baseSalary / 176)
        : 0;

  let overtimeRate = 0;
  if (explicitOt > 0) {
    overtimeRate = roundHalala(explicitOt);
  } else if (hourly > 0) {
    overtimeRate = roundHalala(hourly * 1.5);
  } else if (baseSalary > 0) {
    // 5d: Single canonical overtime divisor (default 240h per KSA Labor Law Art. 107: Actual hourly + 50% basic hourly)
    const actualHourly = (baseSalary + totalAllowances) / otDivisor;
    const basicHourly = baseSalary / otDivisor;
    overtimeRate = roundHalala(Math.max(1.5 * baseSalary / 176, actualHourly + 0.5 * basicHourly));
  }

  const holidayRate = overtimeRate;

  let monthlyEmployerGosi = 0;
  let monthlyEosb = 0;
  let burdenedHourlyCost = regularRate;
  let burdenMultiplier = 1.0;

  if (isSalariedEmployee) {
    const gosi = calculateSaudiGosi({
      employmentType,
      isSaudiNational: Boolean(worker?.isSaudiNational),
      nationality: worker?.nationality,
      basicSalary: baseSalary,
      housingAllowance: worker?.allowanceEligible === false ? 0 : housing,
    });
    monthlyEmployerGosi = roundHalala(gosi.gosiEmployer);
    // Single canonical EOSB accrual via Saudi Labor Law Art. 84/85 engine (0.5 month/yr < 5y, 1.0 month/yr >= 5y)
    const eosbWage = roundHalala(baseSalary + eligibleAllowances);
    const eosb = calculateSaudiEosb({
      employmentType,
      hireDate: worker?.hireDate || worker?.joinDate || worker?.createdAt,
      asOfDate,
      monthlyWageBase: eosbWage,
    });
    monthlyEosb = eosb.monthlyAccrualProvision;
    const totalMonthlyBurden = baseSalary + eligibleAllowances + monthlyEmployerGosi + monthlyEosb;
    burdenedHourlyCost = roundHalala(totalMonthlyBurden / 176);
    burdenMultiplier = regularRate > 0 ? Number((burdenedHourlyCost / regularRate).toFixed(4)) : 1.0;
  }

  return {
    regularRate,
    overtimeRate,
    holidayRate,
    burdenedHourlyCost,
    burdenMultiplier,
    monthlyAllowances: isSalariedEmployee ? eligibleAllowances : 0,
    monthlyEmployerGosi,
    monthlyEosb,
  };
}

/**
 * Computes the burdened direct project labor cost for a worker's approved timesheet hours.
 * - For FREELANCER / hourly-only workers: exact reg*regularRate + ot*overtimeRate + holiday*holidayRate.
 * - For salaried EMPLOYEE workers: includes pro-rata Allowances + Employer GOSI + EOSB accrual on regular hours,
 *   plus exact Art. 107 OT & Holiday pay.
 */
export function computeTimesheetWorkerBurdenedCost(
  worker: any,
  regularHours: number,
  overtimeHours: number,
  holidayHours: number = 0,
  asOfDate?: Date
): {
  wageCost: number;
  burdenCost: number;
  totalBurdenedCost: number;
  rates: KsaWorkerRateProfile;
} {
  const rates = computeKsaWorkerRates(worker, undefined, asOfDate);
  const reg = Math.max(0, Number(regularHours || 0));
  const ot = Math.max(0, Number(overtimeHours || 0));
  const hol = Math.max(0, Number(holidayHours || 0));

  const wageCost = roundHalala(reg * rates.regularRate + ot * rates.overtimeRate + hol * rates.holidayRate);
  const proRataRatio = Math.min(1, reg / 176);
  const burdenCost = roundHalala(
    proRataRatio * (rates.monthlyAllowances + rates.monthlyEmployerGosi + rates.monthlyEosb)
  );
  const totalBurdenedCost = roundHalala(wageCost + burdenCost);

  return { wageCost, burdenCost, totalBurdenedCost, rates };
}
