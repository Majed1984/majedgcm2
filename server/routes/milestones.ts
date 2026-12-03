import { createWork, updateWork, projectError, lockProject, recalculateCosts, finiteNumber } from '../services/project-controls';
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS, sendNotification, ai, Type } from "../utils";

const router = express.Router();

router.put("/:id", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'projects', 'edit')) return res.status(403).json({ error: 'Access denied' });
  try { res.json(maskEntity(await updateWork('milestone', req.params.id, req.body, actor), actor.role)); } catch (error) { projectError(res, error); }
});

router.post("/", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'projects', 'edit')) return res.status(403).json({ error: 'Access denied' });
  try { res.status(201).json(maskEntity(await createWork('milestone', String(req.body.projectId || ''), req.body, actor), actor.role)); } catch (error) { projectError(res, error); }
});

router.post('/:id/stages', async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'projects', 'edit')) return res.status(403).json({ error: 'Access denied' });
  try { res.status(201).json(maskEntity(await createWork('stage', req.params.id, req.body, actor), actor.role)); } catch (error) { projectError(res, error); }
});
export default router;
