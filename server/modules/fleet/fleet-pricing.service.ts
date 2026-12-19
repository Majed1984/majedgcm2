import { roundHalala } from "../../utils";

/**
 * Fleet Pricing, Shift Classification, 24h Capacity & Asset Economics Service (Wave F3)
 *
 * Separates Internal Project Cost Rate from Commercial Client Billing Rate,
 * supports Working / Overtime / Standby / Breakdown (0-bill) hours,
 * enforces combined 24h/day asset capacity & meter telemetry monotonicity,
 * and computes True Asset TCO (including straight-line depreciation or RENTED_IN vendor hire cost).
 */

export interface ShiftPricingInput {
  workingHours: number;
  overtimeHours?: number;
  standbyHours?: number;
  breakdownHours?: number;
  standardShiftHours?: number;
  billingDailyRate: number;
  internalCostDailyRate?: number;
  overtimeHourlyRate?: number;
  standbyDailyRate?: number;
  explicitHourlyRate?: number | null;
}

export interface ShiftPricingResult {
  totalShiftHours: number;
  hourlyBillingRate: number;
  hourlyInternalCostRate: number;
  billableAmount: number;
  internalCostAmount: number;
  /** Backwards-compatible canonical cost column (equals billableAmount for rentals / external, or internalCostAmount when internal cost rate is explicitly set for internal projects) */
  canonicalCost: number;
}

export function computeShiftFinancials(
  input: ShiftPricingInput,
  isInternalProject: boolean
): ShiftPricingResult {
  const shiftDivisor =
    Number.isFinite(Number(input.standardShiftHours)) && Number(input.standardShiftHours) > 0
      ? Number(input.standardShiftHours)
      : 8;

  const working = Math.max(0, Number(input.workingHours || 0));
  const overtime = Math.max(0, Number(input.overtimeHours || 0));
  const standby = Math.max(0, Number(input.standbyHours || 0));
  const breakdown = Math.max(0, Number(input.breakdownHours || 0));
  const totalShiftHours = roundHalala(working + overtime + standby + breakdown);

  // Commercial / Billing Hourly Rate — 5a: no hardcoded 50 SAR/h fallback; reject when no rate resolves
  const hasExplicitRate =
    input.explicitHourlyRate !== undefined &&
    input.explicitHourlyRate !== null &&
    Number.isFinite(input.explicitHourlyRate) &&
    input.explicitHourlyRate > 0;
  const hasBillingDaily = Number(input.billingDailyRate || 0) > 0;
  const hasInternalDaily = Number(input.internalCostDailyRate || 0) > 0;

  if (!hasExplicitRate && !hasBillingDaily && !(isInternalProject && hasInternalDaily)) {
    throw Object.assign(
      new Error("No equipment rate resolved: configure a positive dailyRate, internalCostRate, or explicit hourly rate."),
      { httpStatus: 400, code: "EQUIPMENT_RATE_UNRESOLVED" }
    );
  }

  const billingHourly = hasExplicitRate
    ? input.explicitHourlyRate!
    : hasBillingDaily
      ? Number(input.billingDailyRate) / shiftDivisor
      : Number(input.internalCostDailyRate) / shiftDivisor;

  // Internal Cost Hourly Rate (falls back to billingHourly when internalCostDailyRate is 0/unset for 100% backwards compatibility)
  const hasDistinctInternalRate =
    Number.isFinite(Number(input.internalCostDailyRate)) && Number(input.internalCostDailyRate) > 0;
  const internalHourly = hasDistinctInternalRate
    ? Number(input.internalCostDailyRate) / shiftDivisor
    : billingHourly;

  const otHourly =
    Number.isFinite(Number(input.overtimeHourlyRate)) && Number(input.overtimeHourlyRate) > 0
      ? Number(input.overtimeHourlyRate)
      : billingHourly * 1.25;

  const standbyHourly =
    Number.isFinite(Number(input.standbyDailyRate)) && Number(input.standbyDailyRate) > 0
      ? Number(input.standbyDailyRate) / shiftDivisor
      : billingHourly * 0.5;

  // Breakdown hours ALWAYS bill 0.00 (mechanical downtime deduction)
  const billableAmount = roundHalala(
    working * billingHourly + overtime * otHourly + standby * standbyHourly
  );

  const internalOtHourly = hasDistinctInternalRate ? internalHourly * 1.25 : otHourly;
  const internalStandbyHourly = hasDistinctInternalRate ? internalHourly * 0.5 : standbyHourly;
  const internalCostAmount = roundHalala(
    working * internalHourly + overtime * internalOtHourly + standby * internalStandbyHourly
  );

  const canonicalCost = isInternalProject && hasDistinctInternalRate ? internalCostAmount : billableAmount;

  return {
    totalShiftHours,
    hourlyBillingRate: roundHalala(billingHourly),
    hourlyInternalCostRate: roundHalala(internalHourly),
    billableAmount,
    internalCostAmount,
    canonicalCost,
  };
}

/**
 * Strictly validates combined non-rejected daily asset hours <= 24h for the same UTC calendar day
 * and validates meterStart/meterEnd monotonicity when provided.
 */
export async function validateUsageCapacityAndMeter(
  tx: any,
  params: {
    equipmentId: string;
    equipmentCode: string;
    currentMeterHours: number;
    date: Date;
    workingHours: number;
    overtimeHours: number;
    standbyHours: number;
    breakdownHours: number;
    meterStart?: number | null;
    meterEnd?: number | null;
    excludeUsageId?: string;
  }
): Promise<{ nextEquipmentMeterHours: number | null }> {
  const combinedThisLog = roundHalala(
    params.workingHours + params.overtimeHours + params.standbyHours + params.breakdownHours
  );
  if (!Number.isFinite(combinedThisLog) || combinedThisLog <= 0 || combinedThisLog > 24) {
    throw Object.assign(
      new Error("Total shift hours (working + overtime + standby + breakdown) must be > 0 and <= 24."),
      { statusCode: 400, code: "INVALID_SHIFT_HOURS" }
    );
  }

  // Enforce combined asset/day capacity across all non-rejected usage logs on the same UTC date
  const dayStart = new Date(
    Date.UTC(params.date.getUTCFullYear(), params.date.getUTCMonth(), params.date.getUTCDate(), 0, 0, 0, 0)
  );
  const dayEnd = new Date(
    Date.UTC(params.date.getUTCFullYear(), params.date.getUTCMonth(), params.date.getUTCDate(), 23, 59, 59, 999)
  );

  const sameDayLogs = await tx.equipmentUsage.findMany({
    where: {
      equipmentId: params.equipmentId,
      status: { not: "REJECTED" },
      date: { gte: dayStart, lte: dayEnd },
      ...(params.excludeUsageId ? { id: { not: params.excludeUsageId } } : {}),
    },
    select: { hoursUsed: true, overtimeHours: true, standbyHours: true, breakdownHours: true },
  });

  const alreadyLoggedHours = roundHalala(
    sameDayLogs.reduce(
      (sum: number, l: any) =>
        sum +
        Number(l.hoursUsed || 0) +
        Number(l.overtimeHours || 0) +
        Number(l.standbyHours || 0) +
        Number(l.breakdownHours || 0),
      0
    )
  );

  if (alreadyLoggedHours + combinedThisLog > 24.0001) {
    throw Object.assign(
      new Error(
        `Daily asset capacity exceeded for ${params.equipmentCode} on ${dayStart.toISOString().split("T")[0]}: ${alreadyLoggedHours}h already logged + ${combinedThisLog}h exceeds 24h/day limit.`
      ),
      { statusCode: 409, code: "DAILY_CAPACITY_EXCEEDED" }
    );
  }

  // Validate meter telemetry monotonicity when meterStart / meterEnd provided
  let nextEquipmentMeterHours: number | null = null;
  const recordedMeter = Number(params.currentMeterHours || 0);
  if (params.meterStart !== undefined && params.meterStart !== null) {
    if (!Number.isFinite(params.meterStart) || params.meterStart < 0) {
      throw Object.assign(new Error("meterStart must be a non-negative number."), { statusCode: 400 });
    }
    if (recordedMeter > 0 && params.meterStart < recordedMeter) {
      throw Object.assign(
        new Error(
          `meterStart (${params.meterStart}) cannot roll back below current asset meter reading (${recordedMeter}h) for ${params.equipmentCode}.`
        ),
        { statusCode: 400, code: "INVALID_METER_READING" }
      );
    }
  }
  if (params.meterEnd !== undefined && params.meterEnd !== null) {
    if (!Number.isFinite(params.meterEnd) || params.meterEnd < 0) {
      throw Object.assign(new Error("meterEnd must be a non-negative number."), { statusCode: 400 });
    }
    if (
      params.meterStart !== undefined &&
      params.meterStart !== null &&
      params.meterEnd < params.meterStart
    ) {
      throw Object.assign(
        new Error(`meterEnd (${params.meterEnd}) cannot be less than meterStart (${params.meterStart}).`),
        { statusCode: 400, code: "INVALID_METER_READING" }
      );
    }
    if (recordedMeter > 0 && params.meterEnd < recordedMeter) {
      throw Object.assign(
        new Error(
          `meterEnd (${params.meterEnd}) cannot roll back below current asset meter reading (${recordedMeter}h) for ${params.equipmentCode}.`
        ),
        { statusCode: 400, code: "INVALID_METER_READING" }
      );
    }
    if (params.meterEnd > recordedMeter) {
      nextEquipmentMeterHours = roundHalala(params.meterEnd);
    }
  }

  return { nextEquipmentMeterHours };
}

/**
 * Computes monthly straight-line depreciation (OWNED) or hire-in supplier cost (RENTED_IN)
 * and fuel burn rate (L/hr) for True Asset P&L analytics.
 */
export function computeAssetCapexAndEfficiency(params: {
  ownershipType: string;
  purchaseCost: number;
  salvageValue: number;
  usefulLifeMonths: number;
  vendorDailyRate: number;
  activeDays: number;
  loggedHours: number;
  fuelLiters: number;
}) {
  const isRentedIn = String(params.ownershipType || "OWNED").toUpperCase() === "RENTED_IN";
  let depreciationCost = 0;
  let hireInCost = 0;

  if (isRentedIn) {
    hireInCost = roundHalala(Math.max(0, params.activeDays) * Math.max(0, Number(params.vendorDailyRate || 0)));
  } else if (Number(params.purchaseCost || 0) > 0 && Number(params.usefulLifeMonths || 0) > 0) {
    const depreciableBase = Math.max(0, Number(params.purchaseCost) - Number(params.salvageValue || 0));
    const monthlyDepr = depreciableBase / Number(params.usefulLifeMonths);
    const activeMonths = Math.max(1, params.activeDays / 30);
    depreciationCost = roundHalala(Math.min(depreciableBase, monthlyDepr * activeMonths));
  }

  const fuelBurnRateLph =
    params.loggedHours > 0 && params.fuelLiters > 0
      ? roundHalala(params.fuelLiters / params.loggedHours)
      : 0;

  return {
    depreciationCost,
    hireInCost,
    fuelBurnRateLph,
  };
}
