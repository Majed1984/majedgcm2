import { roundHalala } from "../../utils";
import { calculateSaudiGosi } from "../../services/saudi-payroll-engine";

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
 * - Burdened hourly cost adds pro-rata Allowances + Employer GOSI + EOSB accrual for salaried EMPLOYEE workers,
 *   while keeping pure FREELANCER/CONTRACTOR hourly workers at 1.0x exact contract rate.
 */
export function computeKsaWorkerRates(worker: any): KsaWorkerRateProfile {
  const hourly = Number(worker?.hourly_rate || 0);
  const explicitOt = Number(worker?.overtime_rate || 0);
  const baseSalary = Number(worker?.base_salary || 0);
  const housing = Number(worker?.housing_allowance || 0);
  const transport = Number(worker?.transportation_allowance || 0);
  const otherAllowances = Number(worker?.other_allowances || 0);
  const totalAllowances = roundHalala(housing + transport + otherAllowances);
  const employmentType = String(worker?.employmentType || "EMPLOYEE").toUpperCase();
  // Apply monthly salaried burden (Allowances + Employer GOSI + EOSB) only for salaried EMPLOYEEs without an explicit all-in hourly_rate
  const isSalariedEmployee = employmentType === "EMPLOYEE" && baseSalary > 0 && hourly === 0;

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
    // KSA Labor Law Art. 107: Actual hourly wage + 50% of basic hourly wage, floored at 1.5x basic regular hourly
    const actualHourly = (baseSalary + totalAllowances) / 240;
    const basicHourly = baseSalary / 240;
    const art107Rate = actualHourly + 0.5 * basicHourly;
    const min150Rate = (baseSalary / 176) * 1.5;
    overtimeRate = roundHalala(Math.max(min150Rate, art107Rate));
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
    // Monthly baseline EOSB accrual (0.5 month/yr = 1/24th of monthly total wage per month)
    const eosbWage = baseSalary + (worker?.allowanceEligible === false ? 0 : totalAllowances);
    monthlyEosb = roundHalala(eosbWage / 24);
    const totalMonthlyBurden = baseSalary + (worker?.allowanceEligible === false ? 0 : totalAllowances) + monthlyEmployerGosi + monthlyEosb;
    burdenedHourlyCost = roundHalala(totalMonthlyBurden / 176);
    burdenMultiplier = regularRate > 0 ? Number((burdenedHourlyCost / regularRate).toFixed(4)) : 1.0;
  }

  return {
    regularRate,
    overtimeRate,
    holidayRate,
    burdenedHourlyCost,
    burdenMultiplier,
    monthlyAllowances: isSalariedEmployee ? totalAllowances : 0,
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
  holidayHours: number = 0
): {
  wageCost: number;
  burdenCost: number;
  totalBurdenedCost: number;
  rates: KsaWorkerRateProfile;
} {
  const rates = computeKsaWorkerRates(worker);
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
