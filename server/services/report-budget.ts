import { Prisma } from '@prisma/client';
import { prisma } from '../utils';
const models = new Map(Prisma.dmmf.datamodel.models.map(model => [model.name.charAt(0).toLowerCase()+model.name.slice(1), model]));
const budgetError = (message: string, status=413) => Object.assign(new Error(message), {httpStatus:status, code:'REPORT_QUERY_BUDGET'});
/** Complete results within a fixed budget; oversized reports fail, never return partial totals. */
export function createReportReader(filters: Record<string, any> = {}) {
  const date: any = {};
  for (const [key, op] of [['startDate','gte'],['endDate','lte']]) if (filters[key]) {
    const value = new Date(filters[key]);
    if (!Number.isFinite(value.getTime())) throw budgetError('Invalid report date range.',400);
    if (key==='endDate' && /^\d{4}-\d{2}-\d{2}$/.test(filters[key])) value.setUTCHours(23,59,59,999);
    date[op] = value;
  }
  if (date.gte && date.lte && date.gte>date.lte) throw budgetError('Report start date must precede its end date.',400);
  return async (modelName: string, args: any = {}): Promise<any[]> => {
    const model = models.get(modelName);
    if (!model) throw budgetError('Unknown report model.',500);
    const field = ['entryDate','createdAt','created_at'].find(name=>model.fields.some(field=>field.name===name));
    const where = Object.keys(date).length && field ? {AND:[args.where || {}, {[field]:date}]} : args.where;
    const limit = Math.min(2000, args.take ?? 2000);
    const rows = await (prisma as any)[modelName].findMany({...args,where,take:limit+1});
    if (rows.length>limit && (args.take===undefined || args.take>2000)) throw budgetError('Report exceeds 2,000 records. Narrow the record-date range or use the paginated module workspace. No partial totals were returned.');
    return rows.slice(0,limit);
  };
}
