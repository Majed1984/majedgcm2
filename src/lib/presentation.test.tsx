import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { StatusBadge, FormError, FormSuccess, ActionButton, DataTable, WorkflowStepper } from '../components/SharedComponents';
import { statusTone } from './statusPresentation';
describe('shared presentation semantics', () => {
  it('distinguishes pending, partial, approved and unknown statuses without declaring completion', () => {
    expect(statusTone('PARTIALLY_FULFILLED')).toBe('warning'); expect(statusTone('SUBMITTED')).toBe('info'); expect(statusTone('PAID')).toBe('success'); expect(statusTone('a new unrecognized state')).toBe('neutral');
    const badge = renderToStaticMarkup(<StatusBadge status="PENDING_APPROVAL" />); expect(badge).toContain('PENDING APPROVAL'); expect(badge).toContain('bg-amber-50');
    expect(renderToStaticMarkup(<StatusBadge status="PAID" variant="neutral" />)).toContain('bg-slate-100');
  });
  it('announces form outcomes and disables a busy action', () => {
    expect(renderToStaticMarkup(<FormError message="Approval failed" />)).toContain('role="alert"');
    expect(renderToStaticMarkup(<FormSuccess message="Request submitted" />)).toContain('role="status"');
    const button = renderToStaticMarkup(<ActionButton loading>Submit</ActionButton>); expect(button).toContain('aria-busy="true"'); expect(button).toContain('disabled');
  });
  it('marks table column headers and the current workflow step for assistive technology', () => {
    expect(renderToStaticMarkup(<DataTable headers={['Reference']} data={[]} renderRow={() => null} />)).toContain('scope="col"');
    const steps = renderToStaticMarkup(<MemoryRouter><WorkflowStepper steps={[{ id: 'submit', label: 'Submit', state: 'completed' }, { id: 'review', label: 'Review', state: 'current' }]} /></MemoryRouter>);
    expect(steps).toContain('aria-current="step"');
  });
});
