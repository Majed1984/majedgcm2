import { roundHalala } from "../utils";

export const GOSI_MONTHLY_CAP_SAR = 45000;
export const SAUDI_GOSI_EMPLOYEE_RATE = 0.0975; // 9% Annuities + 0.75% SANED
export const SAUDI_GOSI_EMPLOYER_RATE = 0.1175; // 9% Annuities + 0.75% SANED + 2% Occupational Hazards
export const EXPAT_GOSI_EMPLOYER_HAZARD_RATE = 0.02; // 2% Occupational Hazards only

export interface GosiCalculationInput {
  employmentType?: string | null; // EMPLOYEE, FREELANCER, CONTRACTOR
  isSaudiNational?: boolean | null;
  nationality?: string | null;
  basicSalary: number;
  housingAllowance: number;
}

export interface GosiCalculationResult {
  gosiBase: number;
  gosiEmployee: number;
  gosiEmployer: number;
  totalGosi: number;
  scheme: "SAUDI_FULL_GOSI" | "EXPAT_HAZARD_2PCT" | "EXEMPT_FREELANCER";
}

export function isSaudiWorker(isSaudiNational?: boolean | null, nationality?: string | null): boolean {
  if (isSaudiNational === true) return true;
  if (isSaudiNational === false) return false;
  if (!nationality) return false;
  const norm = nationality.trim().toLowerCase();
  return norm === "saudi" || norm === "saudi arabia" || norm === "saudi arabian" || norm === "ksa" || norm === "sa";
}

export function calculateSaudiGosi(input: GosiCalculationInput): GosiCalculationResult {
  const empType = String(input.employmentType || "EMPLOYEE").trim().toUpperCase();
  if (empType === "FREELANCER" || empType === "CONTRACTOR") {
    return {
      gosiBase: 0,
      gosiEmployee: 0,
      gosiEmployer: 0,
      totalGosi: 0,
      scheme: "EXEMPT_FREELANCER",
    };
  }

  const rawBase = Math.max(0, Number(input.basicSalary || 0) + Number(input.housingAllowance || 0));
  const gosiBase = roundHalala(Math.min(GOSI_MONTHLY_CAP_SAR, rawBase));
  const saudi = isSaudiWorker(input.isSaudiNational, input.nationality);

  if (saudi) {
    const gosiEmployee = roundHalala(gosiBase * SAUDI_GOSI_EMPLOYEE_RATE);
    const gosiEmployer = roundHalala(gosiBase * SAUDI_GOSI_EMPLOYER_RATE);
    return {
      gosiBase,
      gosiEmployee,
      gosiEmployer,
      totalGosi: roundHalala(gosiEmployee + gosiEmployer),
      scheme: "SAUDI_FULL_GOSI",
    };
  }

  const gosiEmployer = roundHalala(gosiBase * EXPAT_GOSI_EMPLOYER_HAZARD_RATE);
  return {
    gosiBase,
    gosiEmployee: 0,
    gosiEmployer,
    totalGosi: gosiEmployer,
    scheme: "EXPAT_HAZARD_2PCT",
  };
}

export interface EosbCalculationResult {
  yearsOfService: number;
  monthlyWageBase: number;
  fullTerminationAward: number;
  resignationAward: number;
  resignationMultiplier: number;
  monthlyAccrualProvision: number;
  eligible: boolean;
}

/**
 * Saudi Labor Law Article 84 & Article 85 End of Service Benefits (EOSB) Calculator
 * - First 5 years: 0.5 month wage per year
 * - Years > 5: 1.0 month wage per year
 * - Resignation: < 2 yrs = 0, 2-5 yrs = 1/3, 5-10 yrs = 2/3, >= 10 yrs = 100%
 */
export function calculateSaudiEosb(params: {
  employmentType?: string | null;
  hireDate?: Date | string | null;
  asOfDate?: Date;
  monthlyWageBase: number;
}): EosbCalculationResult {
  const empType = String(params.employmentType || "EMPLOYEE").trim().toUpperCase();
  const wage = roundHalala(Math.max(0, Number(params.monthlyWageBase || 0)));

  if (empType === "FREELANCER" || empType === "CONTRACTOR" || wage <= 0) {
    return {
      yearsOfService: 0,
      monthlyWageBase: wage,
      fullTerminationAward: 0,
      resignationAward: 0,
      resignationMultiplier: 0,
      monthlyAccrualProvision: 0,
      eligible: false,
    };
  }

  const parsedStart = params.hireDate ? new Date(params.hireDate) : new Date();
  const parsedEnd = params.asOfDate ? new Date(params.asOfDate) : new Date();
  const endMs = Number.isFinite(parsedEnd.getTime()) ? parsedEnd.getTime() : Date.now();
  const startMs = Number.isFinite(parsedStart.getTime()) ? parsedStart.getTime() : endMs;
  const diffMs = Math.max(0, endMs - startMs);
  const yearsOfService = Number.isFinite(diffMs)
    ? Number((diffMs / (365.25 * 24 * 60 * 60 * 1000)).toFixed(2))
    : 0;

  const firstFiveYears = Math.min(5, yearsOfService);
  const beyondFiveYears = Math.max(0, yearsOfService - 5);
  const fullTerminationAward = roundHalala(firstFiveYears * (wage * 0.5) + beyondFiveYears * wage);

  let resignationMultiplier = 0;
  if (yearsOfService >= 10) resignationMultiplier = 1;
  else if (yearsOfService >= 5) resignationMultiplier = 2 / 3;
  else if (yearsOfService >= 2) resignationMultiplier = 1 / 3;

  const resignationAward = roundHalala(fullTerminationAward * resignationMultiplier);
  const monthlyAccrualProvision = roundHalala(yearsOfService >= 5 ? wage / 12 : wage / 24);

  return {
    yearsOfService,
    monthlyWageBase: wage,
    fullTerminationAward,
    resignationAward,
    resignationMultiplier: Number(resignationMultiplier.toFixed(4)),
    monthlyAccrualProvision,
    eligible: true,
  };
}

/**
 * Saudi Labor Law Leave Salary Calculator
 * - ANNUAL / EMERGENCY / PAID: 100% daily wage (monthlyTotalSalary / 30)
 * - SICK (Article 117): First 30 days at 100%, days 31-90 at 75%, days 91+ at 0% (unpaid)
 * - UNPAID: 0%
 */
export function calculateLeaveSalary(
  monthlyTotalSalary: number,
  days: number,
  leaveType: string,
  priorSickDaysUsed = 0
): number {
  const norm = String(leaveType || "ANNUAL").toUpperCase();
  if (norm === "UNPAID" || days <= 0 || monthlyTotalSalary <= 0) return 0;
  const dailyRate = monthlyTotalSalary / 30;
  if (norm === "SICK") {
    const startDay = Math.max(0, Number(priorSickDaysUsed || 0));
    const endDay = startDay + days;
    const fullPayDays = Math.max(0, Math.min(endDay, 30) - Math.min(startDay, 30));
    const threeQuarterPayDays = Math.max(0, Math.min(endDay, 90) - Math.max(startDay, 30));
    return roundHalala(dailyRate * fullPayDays + dailyRate * 0.75 * threeQuarterPayDays);
  }
  return roundHalala(dailyRate * days);
}
