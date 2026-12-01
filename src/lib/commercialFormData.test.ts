import { describe, it, expect, vi } from 'vitest';
import { commercialEnquiryPayload, loadCommercialOptions } from './commercialFormData';

const form = {
  title: 'Corrected enquiry', clientId: 'old-client', type: 'INBOUND', enquiryCategory: 'PROJECT', projectDiscipline: 'CIVIL',
  priority: 'High', status: 'Accepted', description: 'Specifications', requestedScope: '  الموقع: ينبع\r\n6 welders\nClient formatting:  x  y\n',
  notes: 'Existing note', submissionDeadline: '2026-12-17'
};
describe('commercial edit fidelity and historical selections', () => {
  it('preserves arbitrary technical scope and existing deadline time during unrelated edits', () => {
    const payload = commercialEnquiryPayload(form, '2026-12-17T16:30:00.000Z');
    expect(payload.requestedScope).toBe(form.requestedScope);
    expect(payload.submissionDeadline).toBe('2026-12-17T16:30:00.000Z');
    expect(payload.requestedScope).not.toContain('10 Skilled Technicians');
  });
  it('can intentionally clear notes, scope and deadline and change a date', () => {
    const cleared = commercialEnquiryPayload({ ...form, notes: '', requestedScope: '', submissionDeadline: '' }, '2026-12-17T16:30:00.000Z');
    expect(cleared).toMatchObject({ notes: null, requestedScope: null, submissionDeadline: null });
    expect(commercialEnquiryPayload({ ...form, submissionDeadline: '2026-12-18' }, '2026-12-17T16:30:00.000Z').submissionDeadline).toBe('2026-12-18T00:00:00.000Z');
  });
  it.each(['/api/rfqs', '/api/clients'] as const)('loads an old preselected record outside the first page from %s', async collection => {
    const old = { id: 'old', clientId: 'correct-client', title: 'Historical enquiry', type: 'SUBCONTRACTOR' };
    const get = vi.fn(async (url: string) => ({ data: url === collection ? (collection === '/api/rfqs' ? { items: [{ id: 'new' }], total: 200 } : [{ id: 'new' }]) : old }));
    expect(await loadCommercialOptions(get, collection, 'old')).toEqual([old, { id: 'new' }]);
    expect(get).toHaveBeenCalledWith(`${collection}/old`);
  });
  it('uses an existing first-page selection without an unnecessary request', async () => {
    const get = vi.fn(async () => ({ data: { items: [{ id: 'selected' }] } }));
    expect(await loadCommercialOptions(get, '/api/rfqs', 'selected')).toEqual([{ id: 'selected' }]); expect(get).toHaveBeenCalledTimes(1);
  });
  it.each([403, 404])('fails closed on selected-record HTTP %s', async status => {
    const get = vi.fn(async (url: string) => { if (url.endsWith('/old')) throw new Error(`HTTP ${status}`); return { data: { items: [{ id: 'unrelated' }] } }; });
    await expect(loadCommercialOptions(get, '/api/rfqs', 'old')).rejects.toThrow(`HTTP ${status}`);
  });
  it('rejects a mismatched record identity and malformed directory', async () => {
    await expect(loadCommercialOptions(async url => ({ data: url === '/api/rfqs' ? [] : { id: 'other' } }), '/api/rfqs', 'old')).rejects.toThrow('verified');
    await expect(loadCommercialOptions(async () => ({ data: { error: 'wrong response' } }), '/api/clients', 'old')).rejects.toThrow('directory');
  });
});
