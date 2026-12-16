import { createHash } from 'node:crypto';
export const stageBudget = ['estMaterials', 'estManpower', 'estEquipment', 'estSubcontractor', 'estTransportation', 'estOverhead', 'estOtherCosts'];
/** Planning identity excludes live actuals/progress so ordinary execution cannot invalidate a submitted budget. */
export function projectPlanSignature(milestones: any[], scopes: any[]) {
  const fields = ['id', 'name', 'description', 'estimatedValue', 'estimatedCost', 'weight', 'billingMethod', 'plannedStartDate', 'plannedEndDate', 'approvalRequirement', ...stageBudget];
  const pick = (row: any) => Object.fromEntries(fields.filter(k => k in row).map(k => [k, row[k]]));
  return createHash('sha256').update(JSON.stringify({ milestones: [...milestones].sort((a, b) => a.id.localeCompare(b.id)).map(m => ({ ...pick(m), stages: [...(m.stages || [])].sort((a, b) => a.id.localeCompare(b.id)).map(pick) })), scopes: [...scopes].sort((a, b) => a.id.localeCompare(b.id)).map(s => ({ id: s.id, title: s.title, description: s.description, quantity: s.quantity, unit: s.unit, contractValue: s.contractValue, notes: s.notes })) })).digest('hex');
}
