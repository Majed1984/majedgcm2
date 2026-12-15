import { roundHalala } from "../../src/lib/money";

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
  // A reviewed boolean is authoritative; nationality is only a legacy fallback.
  if (isSaudiNational !== null && isSaudiNational !== undefined) return isSaudiNational;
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

  const start = params.hireDate ? new Date(params.hireDate) : new Date();
  const end = params.asOfDate || new Date();
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    throw new Error("Invalid hire or calculation date for end-of-service benefit calculation.");
  }
  const diffMs = Math.max(0, end.getTime() - start.getTime());
  const yearsOfService = Number((diffMs / (365.25 * 24 * 60 * 60 * 1000)).toFixed(2));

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

export function calculateLeaveSalary(monthlyTotalSalary: number, days: number, leaveType: string): number {
  const norm = String(leaveType || "ANNUAL").toUpperCase();
  if (norm === "UNPAID" || days <= 0 || monthlyTotalSalary <= 0) return 0;
  const dailyRate = monthlyTotalSalary / 30;
  return roundHalala(dailyRate * days);
}
