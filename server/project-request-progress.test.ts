import { describe, expect, it } from 'vitest';
import { projectRequestProgress } from './services/project-request-progress';
const now = new Date('2026-12-05T12:00:00Z');
const base = { kind: 'EQUIPMENT', status: 'ACCEPTED', startDate: '2026-12-01', details: JSON.stringify({ items: [{ description: 'Crane', quantity: 2, unit: 'UNIT' }] }), dispatches: [] };
describe('project request operational progress', () => {
  it('keeps partial dispatch overdue and distinguishes complete supply from cost approval', () => {
    const partial = projectRequestProgress({ ...base, dispatches: [{ itemIndex: 0 }] }, now);
    expect(partial.phase).toBe('PARTIALLY_FULFILLED'); expect(partial.overdue).toBe(true); expect(partial.lines[0].remaining).toBe(1);
    const full = projectRequestProgress({ ...base, dispatches: [{ itemIndex: 0 }, { itemIndex: 0 }] }, now);
    expect(full.phase).toBe('AWAITING_SITE_ACCEPTANCE'); expect(full.fulfilmentPhase).toBe('FULFILLED'); expect(full.overdue).toBe(true); expect(full.nextAction).toContain('site acceptance');
  });
  it('does not call a PO delivered and ignores cancelled PO receipts', () => {
    const material = { ...base, kind: 'MATERIAL', material: { status: 'PO_CREATED', items: [{ id: 'a', description: 'Steel', unit: 'kg', quantity: 10 }], purchaseOrders: [{ status: 'APPROVED', items: [{ requisitionItemId: 'a', receivedQuantity: 3 }] }, { status: 'CANCELLED', items: [{ requisitionItemId: 'a', receivedQuantity: 7 }] }] } };
    const result = projectRequestProgress(material, now);
    expect(result.lines[0]).toMatchObject({ requested: 10, fulfilled: 3, remaining: 7 }); expect(result.phase).toBe('PARTIALLY_FULFILLED'); expect(result.nextAction).toContain('goods receipts');
  });
  it('counts mobilized workers by native line code rather than assignment or return ordering', () => {
    const result = projectRequestProgress({ ...base, kind: 'MANPOWER', manpower: { code: 'MP1', status: 'APPROVED', lines: [{ code: 'MP1-L2', mobilized_quantity: 7 }, { code: 'MP1-L1', assigned_quantity: 2, mobilized_quantity: 1 }] } }, now);
    expect(result.lines[0].fulfilled).toBe(1); expect(result.lines[0].remaining).toBe(1);
  });
  it('treats decimal receipt totals as complete without floating point shortages', () => {
    const result = projectRequestProgress({ ...base, kind: 'MATERIAL', material: { status: 'PO_CREATED', items: [{ id: 'a', quantity: 0.3 }], purchaseOrders: [{ status: 'APPROVED', items: [{ requisitionItemId: 'a', receivedQuantity: 0.1 }, { requisitionItemId: 'a', receivedQuantity: 0.2 }] }] } }, now);
    expect(result.phase).toBe('AWAITING_SITE_ACCEPTANCE'); expect(result.lines[0].fulfilled).toBe(0.3);
  });
  it('does not mark rejected requests overdue or future requests late', () => {
    expect(projectRequestProgress({ ...base, status: 'REJECTED' }, now)).toMatchObject({ phase: 'REJECTED', overdue: false });
    expect(projectRequestProgress({ ...base, startDate: '2026-12-05' }, now).overdue).toBe(false);
  });
});
