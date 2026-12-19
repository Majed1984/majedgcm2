import { shouldMask } from "../../src/lib/erp-engines";

// All numeric fields in these models must be declared. The schema regression test
// rejects unclassified additions. Public means visible only with record access.
export const numericFields = {
  FinanceInvoice: { public: ["icv"], finance_totals: ["amount","vatAmount","grossAmount"] },
  Payment: { finance_totals: ["amount"] },
  JournalEntry: { finance_totals: ["totalDebit","totalCredit"] },
  Payslip: {
    public: ["regularHours","overtimeHours","holidayHours"],
    payroll_salaries: ["basicSalary","overtimeSalary","holidaySalary","allowances","leaveSalary",
      "gosiBase","gosiEmployee","gosiEmployer","eosbAccrual","loanDeduction","penaltyDeduction","deductions","netSalary"]
  },
  Worker: {
    public: ["annualLeaveBalance"],
    payroll_salaries: ["vendorHourlyCostRate","vendorOvertimeCostRate","vendorHolidayCostRate","gosiRegisteredWage",
      "base_salary","hourly_rate","overtime_rate","housing_allowance","transportation_allowance","other_allowances"]
  },
  Contract: { finance_totals: ["value"] },
  Proposal: { finance_totals: ["value","targetMargin"] }
} as const;

type Scope = "public" | "finance_totals" | "payroll_salaries";
const scopes = new Map<string, Scope>();
for (const fields of Object.values(numericFields)) {
  for (const [scope, names] of Object.entries(fields)) {
    for (const name of names) {
      if (scopes.has(name) && scopes.get(name) !== scope) throw new Error("Conflicting numeric policy: "+name);
      scopes.set(name,scope as Scope);
    }
  }
}
export function applyNumericAccess(row: Record<string, unknown>, role: string) {
  for (const key of Object.keys(row)) {
    const scope = scopes.get(key);
    if (scope && scope !== "public" && shouldMask(role, scope)) row[key] = "Restricted";
  }
}
