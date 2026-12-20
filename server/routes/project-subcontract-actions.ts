import { sendRouteError } from "../lib/http-runtime";
import express from "express";
import { hasPermission, maskEntity } from "../utils";
import { projectError } from "../services/project-controls";
import { rejectSubcontractIpc, waiveSubcontractBackcharge } from "../modules/projects/project-subcontract-wip.service";

export const projectSubcontractActionsRouter = express.Router();

projectSubcontractActionsRouter.post("/:id/subcontract-ipcs/:ipcId/reject", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "finance", "approve") && !hasPermission(actor?.role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied: Approval authority required." });
  }
  try {
    res.json(maskEntity(await rejectSubcontractIpc(req.params.id, req.params.ipcId, req.body?.reason, actor), actor.role));
  } catch (error: any) {
    if (error?.statusCode || error?.httpStatus) {
      return sendRouteError(res, req, error, error?.statusCode || error?.httpStatus, "Unable to complete the request.", () => ({ error: error.message, ...(error.code ? { code: error.code } : {}) }));
    }
    projectError(res, error);
  }
});

projectSubcontractActionsRouter.post("/:id/subcontracts/:subId/backcharges/:bcId/waive", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "finance", "approve") && !hasPermission(actor?.role, "projects", "approve")) {
    return res.status(403).json({ error: "Access denied: Approval authority required to waive backcharges." });
  }
  try {
    res.json(
      maskEntity(
        await waiveSubcontractBackcharge(req.params.id, req.params.subId, req.params.bcId, req.body?.reason, actor),
        actor.role
      )
    );
  } catch (error: any) {
    if (error?.statusCode || error?.httpStatus) {
      return sendRouteError(res, req, error, error?.statusCode || error?.httpStatus, "Unable to complete the request.", () => ({ error: error.message, ...(error.code ? { code: error.code } : {}) }));
    }
    projectError(res, error);
  }
});
