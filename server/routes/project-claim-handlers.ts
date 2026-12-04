import type { Request, Response } from 'express';
import { hasPermission, maskEntity, shouldMask } from '../utils';
import { createProjectClaim } from '../services/project-claims';
import { projectError } from '../services/project-controls';

/** Canonical IPC handler; the root API router must not shadow this route. */
export function projectIpcHandler() {
  return async (req: Request, res: Response) => {
    const actor = (req as any).user;
    if ((!hasPermission(actor?.role, 'projects', 'edit') && !hasPermission(actor?.role, 'finance', 'create')) || shouldMask(actor?.role, 'projects')) return res.status(403).json({ error: 'Access denied.' });
    try {
      const claim = await createProjectClaim(req.params.id, req.body, actor, true, req.get('Idempotency-Key'));
      const safe = maskEntity(claim, actor.role);
      return res.status(201).json(safe);
    } catch (error) { return projectError(res, error); }
  };
}
