import { sendServerError } from "../lib/http-runtime";
import { createWork, updateWork, projectError, lockProject, recalculateCosts, finiteNumber } from '../services/project-controls';
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, withSerializableTransaction, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS, sendNotification, ai, Type, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";

const router = express.Router();

router.put("/:id", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'projects', 'edit')) return res.status(403).json({ error: 'Access denied' });
  try { res.json(maskEntity(await updateWork('stage', req.params.id, req.body, actor), actor.role)); } catch (error) { projectError(res, error); }
});

// Create Stage directly via POST /api/stages
router.post("/", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'projects', 'edit')) return res.status(403).json({ error: 'Access denied' });
  try { res.status(201).json(maskEntity(await createWork('stage', String(req.body.milestoneId || ''), req.body, actor), actor.role)); } catch (error) { projectError(res, error); }
});

// Stage Cost Line Items Endpoints
router.get("/:id/line-items", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "projects", "view")) {
    return res.status(403).json({ error: "Access denied" });
  }
  try {
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const rows = await prisma.stageCostLineItem.findMany({
      where: { stageId: req.params.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...paginationPrismaArgs(pagination),
    });
    const { items } = applyPaginationHeaders(res, rows, pagination.limit);
    res.json(maskEntity(items, role));
  } catch (e) {
    sendServerError(res, req, e, "Failed to fetch stage line items");
  }
});

router.post('/:id/line-items', async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'projects', 'edit') || shouldMask(actor?.role, 'projects')) return res.status(403).json({ error: 'Access denied' });
  try {
    const { itemName, category = 'OTHER', unit = 'unit', isActual = false } = req.body;
    if (typeof itemName !== 'string' || !itemName.trim() || typeof isActual !== 'boolean' || typeof unit !== 'string' || typeof category !== 'string' || !['MATERIALS', 'MANPOWER', 'EQUIPMENT', 'SUBCONTRACTOR', 'TRANSPORTATION', 'OVERHEAD', 'OTHER'].includes(category.toUpperCase())) throw Object.assign(new Error('Item name and boolean cost basis are required.'), { httpStatus: 400 });
    const quantity = finiteNumber(req.body.quantity ?? 1, 'quantity'), unitPrice = finiteNumber(req.body.unitPrice ?? 0, 'unitPrice');
    if (quantity <= 0 || !Number.isSafeInteger(Math.round(quantity * unitPrice * 100))) throw Object.assign(new Error('Positive quantity and supported currency amount required.'), { httpStatus: 400 });
    const row = await withSerializableTransaction(async db => {
      const stage = await db.stage.findUnique({ where: { id: req.params.id }, include: { milestone: true } });
      if (!stage) throw Object.assign(new Error('Stage not found.'), { httpStatus: 404 });
      await lockProject(db, stage.milestone.projectId);
      const row = await db.stageCostLineItem.create({ data: { stageId: stage.id, itemName: itemName.trim(), category: String(category).toUpperCase(), unit, quantity, unitPrice, isActual } });
      await recalculateCosts(db, stage.milestone.projectId);
      await logAudit('CREATE', 'StageCostLineItem', row.id, `Recorded ${isActual ? 'actual' : 'estimated'} manual cost line.`, actor, db); return row;
    }); res.status(201).json(maskEntity(row, actor.role));
  } catch (error) { projectError(res, error); }
});
router.delete('/:stageId/line-items/:itemId', async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, 'projects', 'edit') || shouldMask(actor?.role, 'projects')) return res.status(403).json({ error: 'Access denied' });
  try {
await withSerializableTransaction(async db => {
      const row = await db.stageCostLineItem.findUnique({ where: { id: req.params.itemId }, include: { stage: { include: { milestone: true } } } });
      if (!row || row.stageId !== req.params.stageId) throw Object.assign(new Error('Stage line not found.'), { httpStatus: 404 });
      await lockProject(db, row.stage.milestone.projectId);
      await db.stageCostLineItem.delete({ where: { id: row.id } }); await recalculateCosts(db, row.stage.milestone.projectId);
      await logAudit('DELETE', 'StageCostLineItem', row.id, 'Removed manual stage cost line and reconciled actuals.', actor, db);
    }); res.json({ success: true });
} catch (error) { projectError(res, error); }
});
export default router;
