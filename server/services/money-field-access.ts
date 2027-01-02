import { shouldMask } from "../../src/lib/erp-engines";

// All numeric fields in these models must be declared. The schema regression test
// rejects unclassified additions. Public means visible only with record access.
export const numericFields = {
  User: {"public": ["sessionVersion", "failedLoginAttempts"]},
  Client: {"finance_totals": ["creditLimit", "defaultDiscountPct"]},
  Rfq: {"public": ["revisionCount", "followUpFrequencyDays"]},
  RfqLineSourcing: {"public": ["requestedQty", "stockQty", "transferQty", "buyQty"]},
  VendorQuoteBid: {"public": ["quantity", "leadTimeDays"], "procurement_costs": ["unitCost"]},
  Proposal: {"finance_totals": ["value", "targetMargin"]},
  Contract: {"finance_totals": ["value"]},
  Project: {"public": ["progress"], "procurement_costs": ["estimatedCost", "actualCost"], "projects": ["contractValue"]},
  Milestone: {"finance_totals": ["estimatedValue"], "procurement_costs": ["estimatedCost", "actualCost"], "public": ["weight", "progress", "approvedProgress"]},
  Stage: {"finance_totals": ["estimatedValue"], "procurement_costs": ["actualCost", "estMaterials", "actMaterials"], "public": ["progress", "weight", "approvedProgress"], "projects": ["estManpower", "estEquipment", "estSubcontractor", "estTransportation", "estOverhead", "estOtherCosts", "actManpower", "actEquipment", "actSubcontractor", "actTransportation", "actOverhead", "actOtherCosts"]},
  StageCostLineItem: {"public": ["quantity"], "trade": ["unitPrice"]},
  InvoiceRequest: {"finance_totals": ["amount", "cumulativeWorkVal", "previousWorkVal", "currentWorkVal", "retentionRate", "retentionDefaultRate", "retentionDeducted", "advanceDeducted", "netPayable"], "public": ["progressPercent", "quantity"]},
  FinanceInvoice: {"public": ["icv"], "finance_totals": ["amount", "vatAmount", "grossAmount"]},
  FinanceInvoiceLine: {"public": ["lineNumber", "quantity"], "trade": ["unitPrice"], "finance_totals": ["vatRate", "discountAmount", "lineExtensionAmount", "taxAmount", "roundingAmount"]},
  Payment: {"finance_totals": ["amount"]},
  PaymentIdempotencyRecord: {"public": ["responseStatus"]},
  Equipment: {"fleet_rates": ["dailyRate", "internalCostRate", "overtimeHourlyRate", "standbyDailyRate", "vendorDailyRate", "purchaseCost", "salvageValue"], "public": ["standardShiftHours", "usefulLifeMonths", "meterHours"]},
  EquipmentFuelLog: {"public": ["liters", "meterReading"], "trade": ["unitPrice"], "fleet_rates": ["totalCost"]},
  EquipmentInspection: {"public": ["meterHours", "fuelLevelPct"]},
  EquipmentMaintenance: {"public": ["meterHours"], "fleet_rates": ["partsCost", "laborCost", "totalCost"]},
  EquipmentUsage: {"public": ["hoursUsed", "overtimeHours", "standbyHours", "breakdownHours", "meterStart", "meterEnd"], "fleet_rates": ["cost", "internalCostAmount", "billableAmount"]},
  EquipmentTimesheet: {"public": ["totalWorkingHours", "totalOvertimeHours", "totalStandbyHours", "totalBreakdownHours"], "fleet_rates": ["mobFeeAmount", "demobFeeAmount", "internalCostTotal", "billableTotal"]},
  EquipmentPmPlan: {"public": ["intervalHours", "intervalDays"], "fleet_rates": ["estimatedPartsCost"]},
  MaintenancePartIssue: {"public": ["quantity"], "procurement_costs": ["wacUnitCost"], "fleet_rates": ["totalCost"]},
  EquipmentDepreciationRun: {"finance_totals": ["amount"], "fleet_rates": ["accumulatedAfter", "bookValueAfter"]},
  PurchaseOrder: {"finance_totals": ["totalAmount"]},
  PoItem: {"public": ["quantity", "receivedQuantity", "weightKg"], "trade": ["unitPrice"]},
  Grn: {"finance_totals": ["totalGoodsValue", "totalChargesValue"]},
  GrnItem: {"public": ["receivedQuantity"], "trade": ["unitPrice"], "procurement_costs": ["allocatedCharges", "landedUnitCost", "totalLandedValue"]},
  PurchaseOrderCharge: {"finance_totals": ["amount", "vatAmount"], "procurement_costs": ["allocatedAmount", "allocatedVatAmount"]},
  GrnCharge: {"finance_totals": ["amount", "vatAmount"], "procurement_costs": ["capitalizedAmount", "expensedCogsAmount"]},
  SiteMaterialRequisitionItem: {"public": ["quantity"], "procurement_costs": ["estimatedCost"]},
  VendorBill: {"trade": ["subtotal"], "finance_totals": ["vatAmount", "totalAmount"]},
  VendorBillItem: {"public": ["quantityBilled"], "trade": ["unitPrice"], "finance_totals": ["totalExVat"]},
  Document: {"public": ["fileSize"]},
  NumberingSequence: {"public": ["year", "sequence"]},
  PayrollBatch: {"finance_totals": ["totalAmount"], "payroll_salaries": ["totalGosiEmployee", "totalGosiEmployer", "totalEosbAccrual"]},
  PayrollBatchSource: {"public": ["totalRegularHours", "totalOvertimeHours", "workerCount"]},
  Payslip: {"public": ["regularHours", "overtimeHours", "holidayHours"], "payroll_salaries": ["basicSalary", "overtimeSalary", "holidaySalary", "allowances", "leaveSalary", "gosiBase", "gosiEmployee", "gosiEmployer", "eosbAccrual", "loanDeduction", "penaltyDeduction", "deductions", "netSalary"]},
  PayrollLoanRecovery: {"finance_totals": ["amount"]},
  Material: {"public": ["quantity", "minStock", "weightKg"], "procurement_costs": ["unitCost"], "finance_totals": ["sellingPrice", "floorPrice", "minMarginPct", "vatRate"]},
  MaterialMovement: {"public": ["quantity"], "procurement_costs": ["unitCost"]},
  ProposalVersion: {"public": ["revisionNumber"]},
  TransactionHeader: {"public": ["revisionCount"]},
  TransactionLineItem: {"public": ["itemNumber", "leadTimeDays", "quantity"], "finance_totals": ["costPricePerUnitExVat", "sellingPricePerUnitExVat", "totalCostExVat", "totalSellingExVat", "netProfitExVat", "markupPercentage", "grossMarginPercentage", "vatRatePercentage", "vatAmount", "totalIncVat", "unitCostSnapshot"]},
  TransactionFinancialSummary: {"finance_totals": ["vatRatePercentage", "totalCostExVat", "totalRevenueExVat", "netProfitExVat", "markupPercentage", "grossMarginPercentage", "clientVatAmount", "clientGrandTotalIncVat"]},
  TransactionTerms: {"public": ["quoteValidityDays", "deliveryWindowMinDays", "deliveryWindowMaxDays", "clientFacingDeliveryMinDays", "clientFacingDeliveryMaxDays"]},
  TransactionVersion: {"public": ["revisionNumber"]},
  QuoteMarginApproval: {"finance_totals": ["overallMarginPct", "requiredMinMarginPct"]},
  Worker: {"payroll_salaries": ["vendorHourlyCostRate", "vendorOvertimeCostRate", "vendorHolidayCostRate", "gosiRegisteredWage", "base_salary", "hourly_rate", "overtime_rate", "housing_allowance", "transportation_allowance", "other_allowances"], "finance_totals": ["annualLeaveBalance"]},
  ManpowerRequirement: {"public": ["standard_hours_per_day", "standard_days_per_week"]},
  ManpowerRequirementLine: {"public": ["required_quantity", "reserved_quantity", "assigned_quantity", "mobilized_quantity", "active_quantity", "released_quantity", "remaining_quantity", "fulfilment_percentage", "mobilization_percentage"], "finance_totals": ["client_regular_rate", "client_overtime_rate"], "payroll_salaries": ["default_worker_cost_rate"]},
  DeploymentGroup: {"public": ["standard_hours_per_day", "standard_days_per_week"]},
  DeploymentGroupWorker: {"finance_totals": ["client_regular_rate", "client_overtime_rate"], "payroll_salaries": ["worker_regular_cost_rate", "worker_overtime_cost_rate", "burdenMultiplier", "burdenedHourlyCost"]},
  MobilizationRecord: {"public": ["readinessPct"]},
  Attendance: {"public": ["regular_hours", "overtime_hours", "holiday_hours", "night_shift_hours"]},
  GroupTimesheet: {"public": ["worker_count", "total_regular_hours", "total_overtime_hours", "total_holiday_hours", "total_absence_hours", "total_leave_hours", "total_approved_regular_hours", "total_approved_overtime_hours"]},
  GroupTimesheetWorker: {"public": ["regular_hours", "overtime_hours", "holiday_hours", "absence_hours", "leave_hours", "approved_regular_hours", "approved_overtime_hours", "approved_holiday_hours"], "payroll_salaries": ["burdened_cost_total"]},
  PayrollReadyRecord: {"payroll_salaries": ["hourly_rate", "payroll_amount", "hourly_cost_rate", "overtime_cost_rate", "total_cost", "regular_cost_amount", "overtime_cost_amount", "allowances_amount", "deductions_amount", "gross_pay_amount"], "public": ["normal_hours", "overtime_hours", "approved_regular_hours", "approved_overtime_hours"]},
  InvoiceReadyRecord: {"finance_totals": ["billing_amount", "billing_rate", "total_billable_amount", "total_billing", "amount", "vatAmount", "totalAmount"], "public": ["total_billable_hours"]},
  EquipmentAssignment: {"fleet_rates": ["dailyRate", "internalCostRate", "overtimeHourlyRate", "standbyDailyRate", "mobFee", "demobFee"]},
  ContractScopeRoute: {"finance_totals": ["allocatedValue"]},
  ProjectScope: {"public": ["quantity"], "projects": ["contractValue"]},
  ProjectCost: {"public": ["quantity"], "procurement_costs": ["unitCost", "estimatedCost", "actualCost"]},
  ProjectAmendment: {"projects": ["valueChange", "budgetChange"], "public": ["timeExtensionDays"]},
  BoqItem: {"public": ["contractQty", "measuredQty", "certifiedQty", "approvedWeightPct"], "projects": ["unitRate", "contractAmount"], "finance_totals": ["estimatedUnitCost"]},
  BoqMeasurement: {"public": ["previousQty", "currentQty", "cumulativeQty"], "projects": ["measuredAmount"]},
  Subcontract: {"projects": ["contractValue"], "finance_totals": ["retentionPct", "advanceAmount", "advanceRecoveryPct"]},
  SubcontractIpc: {"finance_totals": ["cumulativeWorkVal", "previousWorkVal", "currentWorkVal", "retentionDeducted", "advanceDeducted", "backchargesDeducted", "netPayable", "vatAmount", "grossPayable"]},
  SubcontractBackcharge: {"finance_totals": ["amount"]},
  ProjectWipRun: {"projects": ["contractValue"], "public": ["certifiedProgressPct"], "finance_totals": ["earnedRevenueToDate", "billedRevenueToDate", "wipAmount"]},
  DailySiteReport: {"public": ["tempHighC", "manpowerCount", "equipmentCount"]},
  ProjectDlpRecord: {"public": ["dlpMonths"], "finance_totals": ["pacRetentionPct", "facRetentionPct"]},
  Account: {"finance_totals": ["balance"]},
  JournalEntry: {"finance_totals": ["totalDebit", "totalCredit"]},
  JournalEntryLine: {"finance_totals": ["debit", "credit"]},
  JournalBalanceException: {"finance_totals": ["totalDebit", "totalCredit"], "public": ["lineCount"]},
  WarehouseStock: {"public": ["quantity", "reservedQuantity"], "procurement_costs": ["avgUnitCost"]},
  StockTransfer: {"public": ["quantity", "receivedQuantity", "discrepancyQuantity"], "procurement_costs": ["unitCost"]},
  StockInTransit: {"public": ["dispatchedQuantity", "inTransitQuantity", "receivedQuantity"], "procurement_costs": ["unitCost"]},
  StockAdjustment: {"public": ["quantityDelta"], "procurement_costs": ["unitCost", "totalValue"]},
  CycleCountItem: {"public": ["systemQty", "countedQty", "varianceQty"], "procurement_costs": ["unitCost", "varianceValue"]},
  PriceListItem: {"trade": ["unitPrice"], "finance_totals": ["discountPct"]},
  ClientPriceOverride: {"trade": ["unitPrice"], "finance_totals": ["discountPct"]},
  SalesOrder: {"finance_totals": ["commissionRate", "commissionAmount", "discountTotal", "vatTotal", "grossTotal", "invoicedAmount"], "trade": ["subtotal"]},
  SalesOrderItem: {"finance_totals": ["estimatedUnitCost", "unitCostSnapshot", "discountPct", "discountAmount", "vatRate", "lineTotal", "vatAmount", "grossAmount"], "public": ["quantity", "reservedQuantity", "procuredQuantity", "deliveredQuantity", "returnedQuantity", "invoicedQuantity"], "trade": ["unitPrice"]},
  DeliveryNote: {"finance_totals": ["totalCogs"]},
  DeliveryNoteItem: {"public": ["quantity"], "procurement_costs": ["unitCost"], "fleet_rates": ["totalCost"]},
  SalesReturn: {"finance_totals": ["totalReturnCost", "totalRestockedCost", "totalDamagedCost"]},
  SalesReturnItem: {"public": ["quantity"], "procurement_costs": ["unitCost"], "fleet_rates": ["totalCost"], "trade": ["unitPrice"], "finance_totals": ["vatRate", "lineNetAmount", "lineVatAmount"]},
  PurchaseReturn: {"procurement_costs": ["totalLandedCost"], "finance_totals": ["totalGoodsAmount", "totalVatAmount", "vendorCreditAmount"]},
  PurchaseReturnItem: {"public": ["quantity"], "trade": ["unitPrice"], "procurement_costs": ["landedUnitCost", "totalLandedCost"]},
  VendorCreditBalance: {"finance_totals": ["originalAmount", "remainingAmount", "vatAmount"]},
  LeaveRequest: {"public": ["days"], "payroll_salaries": ["paidSalary"]},
  WorkerLoan: {"payroll_salaries": ["principalAmount", "monthlyInstallment", "recoveredAmount", "remainingBalance"]},
  PayrollAdjustment: {"finance_totals": ["amount"]},
  EmployeeContract: {"payroll_salaries": ["basicSalary", "housingAllowance", "transportAllowance"]},
  BankAccount: {"finance_totals": ["openingBalance", "currentBalance"]},
  BankReconciliation: {"finance_totals": ["statementBalance", "bookBalance", "difference"]},
  BankReconciliationLine: {"finance_totals": ["amount"]},
  PostDatedCheque: {"finance_totals": ["amount"]},
  CodShipment: {"finance_totals": ["codAmount", "collectedAmount", "courierFee","netSettlementAmount"]},
  FinancialAdjustment: {"finance_totals": ["amount"]},
  CurrencyRate: {"finance_totals": ["rateToSar"]},
  FxSettlement: {"finance_totals": ["foreignAmount", "bookingRate", "settlementRate", "bookedSar", "settledSar", "fxGainLossSar"]},
  AccountingPeriod: {"public": ["periodNumber"]},
  GlBudget: {"finance_totals": ["annualAmount"]},
  TaxCode: {"finance_totals": ["rate"]},
  ContractBillingLedger: {"finance_totals": ["amount", "vatAmount", "retentionPct", "retentionHeld"], "public": ["progressPct"]},
  ProjectEquipmentDispatch: {"public": ["itemIndex"]},
  ProjectTimeEntry: {"public": ["regularHours", "overtimeHours"]},
  MfaCredential: {"public": ["version", "lastCounter"]},
  MfaChallenge: {"public": ["attempts"]},
  PayrollPolicy: {"payroll_salaries": ["employeeRate", "employerRate", "monthlyCap"]},
  StatutoryPayrollClaim: {"payroll_salaries": ["wageBase","employeeAmount", "employerAmount"]},
  ProjectControlRecord: {"public":["version"],"finance_totals": ["amount"]},
  ManpowerVendorAccrual: {"public": ["workerCount", "totalRegularHours", "totalOvertimeHours"], "finance_totals": ["subtotalAmount", "vatAmount", "grossAmount"]},
  GosiRemittance: {"public": ["employeeCount"], "payroll_salaries":["employeeShare", "employerShare"], "finance_totals": ["totalAmount"]},
  FinalSettlement: {"public": ["yearsOfService", "unusedLeaveDays"], "payroll_salaries": ["eosbAward", "monthlyWageBase", "leaveEncashment", "pendingWages", "loanOffset", "otherDeductions", "netSettlement"]},
  AccommodationCamp: {"public": ["capacity"], "finance_totals": ["dailyRatePerBed", "cateringDailyRate"]},
  CampRoom: {"public": ["capacity"]},
  FiscalSequence: {"public": ["lastCounter"]},
  FiscalDocument: {"public": ["counter"]},
  ScheduleBaseline: {"public": ["versionNo"]},
  ProjectActivity: {"public": ["sortOrder", "durationDays", "remainingDurationDays", "earlyStartDay", "earlyFinishDay", "lateStartDay", "lateFinishDay", "totalFloatDays", "freeFloatDays", "progressPct", "approvedProgressPct"]},
  ActivityDependency: {"public": ["lagDays"]},
  ActivityBoqLink: {"public": ["weightPct", "plannedQty"]},
  BoqLocationAllocation: {"public": ["allocatedQty", "approvedWeightPct"]},
  ProjectReadinessGate: {"public": ["requiredQty", "receivedQty", "acceptedQty"]},
  ProgressMeasurementEntry: {"public": ["reportedQty", "approvedQty", "labourHours", "equipmentHours"]},
  ProjectDelayEvent: {"public": ["durationDays", "forecastImpactDays", "approvedExtensionDays"]},
  ClaimQuantityReservation: {"public": ["reservedQty"], "projects": ["unitRate", "reservedAmount"]},
  ProjectCloseoutChecklist: {"finance_totals": ["retentionReleaseAmount", "advancePaymentPct", "retentionPct"]},
  IdempotencyRecord: {"public": ["statusCode"]},
} as const;

type Scope = "public" | "trade" | Parameters<typeof shouldMask>[1];
const scopes = new Map<string, Scope>();
for (const fields of Object.values(numericFields)) {
  for (const [scope, names] of Object.entries(fields)) {
    for (const name of names) {
      if (scopes.has(name) && scopes.get(name) !== scope) throw new Error("Conflicting numeric policy: "+name);
      scopes.set(name,scope as Scope);
    }
  }
}
const computedFinanceTotalFields = [
  // Trading pipeline liveMargin summary
  "quotedRevenueExVat",
  "orderRevenueExVat",
  "grossInvoicedRevenueExVat",
  "creditNotesExVat",
  "netInvoicedRevenueExVat",
  "activeRevenueExVat",
  "invoicedGrossIncVat",
  "collectedCash",
  "deliveryCogsExVat",
  "lateLandedCostCogsExVat",
  "totalLandedChargesExVat",
  "returnsRestockedCogsReversal",
  "returnsDamagedWriteOff",
  "landedCogsExVat",
  "liveGrossProfit",
  "liveMarginPct",
  // Inventory stock-to-ledger reconciliation totals & row valuations
  "glInventory1300",
  "glInTransit1310",
  "glCombinedTotal",
  "subledgerOnHandTotal",
  "subledgerInTransitTotal",
  "subledgerCombinedTotal",
  "onHandDifference",
  "inTransitDifference",
  "totalDifference",
  "account1300StoredBalance",
  "account1310StoredBalance",
  "onHandValue",
  "inTransitValue",
  "totalSubledgerValue",
  "movementImpliedValue",
  "valuation",
] as const;

for (const name of computedFinanceTotalFields) {
  if (!scopes.has(name)) {
    scopes.set(name, "finance_totals");
  }
}

export function applyNumericAccess(row: Record<string, unknown>, role: string) {
  // Serialized blobs have no reliable schema. Never pass them through as unclassified money.
  for (const key of ["details","uploadMetadata"]) {
    const value=row[key];
    if (typeof value==="string" && /^[\s]*[{"\[]/.test(value) &&
        (["finance_totals","payroll_salaries","procurement_costs","fleet_rates","projects"] as const)
          .some(category=>shouldMask(role,category))) row[key]="Restricted";
  }
  for (const key of Object.keys(row)) {
    const scope = scopes.get(key);
    if (scope === "trade") {
      const buying = ["poId","poItemId","vendorBillId","supplierName","requisitionId"].some(k=>k in row);
      if (shouldMask(role,"procurement_costs") && (buying || shouldMask(role,"finance_totals"))) row[key]="Restricted";
    } else if (scope && scope !== "public" && shouldMask(role, scope)) row[key] = "Restricted";
  }
}
