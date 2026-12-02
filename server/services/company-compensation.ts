import { roundHalala } from '../../src/lib/money';

/** Contracts govern reviewed company pay. Conflicts require an explicit HR action. */
export async function companyCompensation(db: any, employee: any, start: Date, end: Date) {
  const contracts = await db.employeeContract.findMany({ where: { workerId: employee.id, status: { in: ['ACTIVE', 'EXPIRED'] }, startDate: { lt: end }, OR: [{ endDate: null }, { endDate: { gte: start } }] }, orderBy: { startDate: 'asc' } });
  const fail = (message: string) => Object.assign(new Error(`${employee.code}: ${message}`), { httpStatus: 409, code: 'COMPENSATION_REVIEW_REQUIRED' });
  if (contracts.some((c: any, i: number) => i > 0 && (!contracts[i - 1].endDate || contracts[i - 1].endDate >= c.startDate))) throw fail('overlapping employment contracts require HR review before payroll.');
  const contract = contracts.at(-1);
  const profile = [employee.base_salary, employee.housing_allowance, employee.transportation_allowance].map(Number);
  const values = contract ? [contract.basicSalary, contract.housingAllowance, contract.transportAllowance].map(Number) : profile;
  if (values.some(value => !Number.isFinite(value) || value < 0)) throw fail('invalid compensation amounts.');
  if (contract && values.some((value, index) => roundHalala(value) !== roundHalala(profile[index]))) throw fail(`contract ${contract.code} differs from the employee profile. HR must reconcile compensation in Employment Contracts.`);
  return { basicSalary: values[0], housing: values[1], transport: values[2], source: contract ? { type: 'EMPLOYMENT_CONTRACT', id: contract.id, code: contract.code, updatedAt: contract.updatedAt } : { type: 'HR_PROFILE', updatedAt: employee.updatedAt }, warnings: contract ? (contracts.length > 1 || contract.startDate > start || (contract.endDate && contract.endDate < new Date(end.getTime() - 1)) ? ["Contract changes within the month: review full-month salary and enter any required proration through HR adjustments."] : []) : ['No effective HR contract: review and acknowledge the employee profile compensation before compiling.'] };
}
