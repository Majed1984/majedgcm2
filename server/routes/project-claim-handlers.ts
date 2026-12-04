import type { Request, Response } from 'express';
import { hasPermission, maskEntity } from '../utils';
import { createProjectClaim } from '../services/project-claims';
import { projectError } from '../services/project-controls';

/** Both server-mounted IPC entry points use the same authorization and claim engine. */
export function projectIpcHandler(legacyEnvelope = false) {
  return async (req: Request, res: Response) => {
    const actor = (req as any).user;
    if (!hasPermission(actor?.role, 'projects', 'edit') && !hasPermission(actor?.role, 'finance', 'create')) return res.status(403).json({ error: 'Access denied.' });
    try {
      const claim = await createProjectClaim(req.params.id, req.body, actor, true, req.get('Idempotency-Key'));
      const safe = maskEntity(claim, actor.role);
      if (!legacyEnvelope) return res.status(201).json(safe);
      const calculation = Object.fromEntries(['cumulativeWorkVal', 'previousWorkVal', 'currentWorkVal', 'retentionRate', 'retentionDeducted', 'advanceDeducted', 'netPayable'].map(key => [key, claim[key]]));
      return res.status(201).json({ success: true, invoiceRequest: safe, ipcCalculation: maskEntity(calculation, actor.role) });
    } catch (error) { return projectError(res, error); }
  };
}
