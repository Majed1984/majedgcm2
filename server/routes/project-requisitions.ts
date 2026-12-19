import {projectOperation} from '../services/project-operation';
import { recordReceipt, proposeResourceChange, reviewResourceChange, resolveSiteIssue, closeResourceRequest } from "../services/resource-governance";
import { pagedList } from "../lib/paged-list";
import express from "express";
import crypto from "node:crypto";
import { projectRequestProgress } from "../services/project-request-progress";
import { prisma, hasPermission, maskEntity, shouldMask, withSerializableTransaction, generateCode, logAudit, formatAuditUser, isSameActor, isUniqueConstraintViolation, roundHalala } from "../utils";
import { SiteRequisitionService } from "../modules/procurement/site-requisition.service";
import { evaluateDispatchComplianceGate } from "../modules/fleet/fleet-compliance.service";
export const projectRequisitionsRouter = express.Router();
export const fleetRequisitionsRouter = express.Router();
const err = (message: string, httpStatus = 400) => Object.assign(new Error(message), { httpStatus });
const fail = (res: express.Response, e: any) => res.status(e.httpStatus || (isUniqueConstraintViolation(e) ? 409 : 500)).json({ error: e.httpStatus ? e.message : isUniqueConstraintViolation(e) ? "Request or asset was claimed concurrently; refresh and retry." : "Unable to process project requisition" });
const include = { manpower: { include: { lines: true } }, material: { include: { items: true, purchaseOrders: { select: { id: true, code: true, status: true, items: { select: { requisitionItemId: true, receivedQuantity: true } } } } } }, dispatches: { include: { assignment: { include: { equipment: true, usages: { select: { id: true, status: true, cost: true, hoursUsed: true, date: true } } } }, commitment: true } } };
function parseDetails(raw: unknown) {
  try { const parsed = JSON.parse(String(raw)); if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) throw new Error('bad'); return parsed; }
  catch { throw err('Request data is corrupt and needs administrative review.', 409); }
}
function display(record: any, role: string) {
  let details:any;
  try{details=JSON.parse(record.details);if(!Array.isArray(details.items))throw Error();}catch{return maskEntity({...record,details:{items:[],notes:'Request data needs administrative review.'},requiresDataReview:true,workflow:{phase:'DATA_REVIEW_REQUIRED',owner:'System Admin',nextAction:'Ask an administrator to review this request before further actions.',overdue:false,lines:[]}},role);}
  if(shouldMask(role,'projects')&&details.closure)details.closure={closedAt:details.closure.closedAt,closedBy:details.closure.closedBy,financialReviewCompleted:true};
  const result = maskEntity({ ...record, details, status: ["CLOSED","CANCELLED"].includes(record.status) ? record.status : record.manpower?.status || record.material?.status || record.status, destination: record.fulfilmentMode === "PROJECT" ? "Project Manager" : record.kind === "MANPOWER" ? "Manpower" : record.kind === "MATERIAL" ? "Procurement" : "Fleet" }, role);
  const permitted = !shouldMask(role, "projects") || !shouldMask(role, "fleet_rates");
  result.dispatches = result.dispatches.map((dispatch: any, index: number) => ({ ...dispatch, projectDailyRate: permitted ? record.dispatches[index].assignment.dailyRate : "Restricted", estimatedCommitment: permitted ? record.dispatches[index].commitment.estimatedCost : "Restricted", approvedActualCost: permitted ? roundHalala(record.dispatches[index].assignment.usages.filter((usage: any) => ["APPROVED", "INVOICE_READY", "INVOICED"].includes(usage.status)).reduce((sum: number, usage: any) => sum + usage.cost, 0)) : "Restricted" }));
  if (record.material) result.procurementEstimate = !shouldMask(role, "procurement_costs") || !shouldMask(role, "projects") ? roundHalala(record.material.items.reduce((sum: number, item: any) => sum + item.quantity * item.estimatedCost, 0)) : "Restricted";
  result.workflow = projectRequestProgress(record);
  return result;
}
async function notification(tx: any, data: any) {
  await tx.notification.create({ data: { code: await generateCode("ProjectRequisitionNotification", "projects", undefined, tx), ...data } });
}
projectRequisitionsRouter.get('/resource-reviews',async(req,res)=>{
 const actor=(req as any).user,conditions:any[]=[];
 if(actor?.role==='Project Manager'||hasPermission(actor?.role,'projects','approve'))conditions.push({fulfilmentMode:'PROJECT'});
 for(const [kind,module]of[['EQUIPMENT','fleet'],['MANPOWER','manpower'],['MATERIAL','procurement']])if(hasPermission(actor?.role,module,'approve'))conditions.push({kind,fulfilmentMode:'DEPARTMENT'});
 if(!conditions.length)return res.status(403).json({error:'Responsible request review authority required.'});
 try{const records=await pagedList(req,res,prisma.projectRequisition,{where:{AND:[{OR:conditions},{OR:[{details:{contains:'"pendingChange"'}},{details:{contains:'"siteIssues"'}}]}]},include:{...include,project:{select:{id:true,code:true,title:true}}}});res.json(records.map(r=>display(r,actor.role)));}catch(e){fail(res,e);}
});
for(const [path,action]of Object.entries({receipts:recordReceipt,changes:proposeResourceChange,'change-review':reviewResourceChange,'resolve-site-issue':resolveSiteIssue,close:closeResourceRequest})){
 projectRequisitionsRouter.post(`/:projectId/requisitions/:id/${path}`,async(req,res)=>{
  const actor=(req as any).user;if(!actor?.id)return res.status(401).json({error:'Authentication required.'});
  try{await withSerializableTransaction(tx=>(action as any)(tx,actor,req.params.projectId,req.params.id,req.body,req.get('Idempotency-Key')||''));const record=await prisma.projectRequisition.findUnique({where:{id:req.params.id},include});if(!record)return res.status(404).json({error:'Request unavailable.'});res.json(display(record,actor.role));}catch(e){fail(res,e);}
 });
}
function date(raw: unknown, label: string) {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw err(`Valid ${label} is required (YYYY-MM-DD).`);
  const value = new Date(raw + "T00:00:00.000Z");
  if (!Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== raw) throw err(`Valid ${label} is required.`);
  return value;
}
function input(body: any) {
  const fulfilmentMode = body.fulfilmentMode || "DEPARTMENT";
  if (!["DEPARTMENT", "PROJECT"].includes(fulfilmentMode)) throw err("Choose department-linked or project-managed fulfilment.");
  const kind = String(body.kind || "").toUpperCase();
  if (!["MANPOWER", "EQUIPMENT", "MATERIAL"].includes(kind)) throw err("Choose manpower, equipment or material.");
  const title = String(body.title || "").trim(); if (!title || title.length > 200) throw err("Request title is required (up to 200 characters).");
  const startDate = date(body.startDate, "required/start date");
  const endDate = body.endDate ? date(body.endDate, "end date") : null;
  if (kind === "EQUIPMENT" && !endDate) throw err("Equipment needs a planned end date for its estimated commitment.");
  if (endDate && (endDate < startDate || endDate.getTime() - startDate.getTime() > 3660 * 86400000)) throw err("Invalid request date range.");
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) throw err("Provide 1–50 request lines.");
  const items = body.items.map((line: any) => {
    if (!line || typeof line !== "object" || Array.isArray(line)) throw err("Each request line must be an object.");
    const description = String(line.description || "").trim(); const quantity = Number(line.quantity); const estimatedCost = line.estimatedCost === undefined || line.estimatedCost === "" ? 0 : Number(line.estimatedCost);
    const clientRate = line.clientRate === undefined || line.clientRate === "" || line.clientRate === null ? undefined : Number(line.clientRate);
    if (!description || description.length > 500 || !Number.isFinite(quantity) || quantity <= 0 || quantity > 100000 || (kind !== "MATERIAL" && !Number.isInteger(quantity)) || !Number.isFinite(estimatedCost) || estimatedCost < 0 || !Number.isSafeInteger(Math.round(quantity * estimatedCost * 100)) || (clientRate !== undefined && (!Number.isFinite(clientRate) || clientRate < 0))) throw err("Each line needs a description, valid positive quantity and non-negative estimate. Worker/equipment quantities are whole numbers.");
    return { description, quantity, unit: String(line.unit || (kind === "MANPOWER" ? "PERSON" : kind === "EQUIPMENT" ? "UNIT" : "PCS")).trim().slice(0, 30), estimatedCost: roundHalala(estimatedCost), ...(clientRate !== undefined ? { clientRate: roundHalala(clientRate) } : {}), materialId: typeof line.materialId === "string" && line.materialId ? line.materialId : undefined };
  });
  return { fulfilmentMode, kind, title, startDate, endDate, stageId: typeof body.stageId === "string" && body.stageId ? body.stageId : null, notes: String(body.notes || "").trim().slice(0, 4000), items };
}
projectRequisitionsRouter.get("/:projectId/requisitions", async (req, res) => {
  const actor = (req as any).user;
  if (!actor?.id || !hasPermission(actor.role, "projects", "view")) return res.status(403).json({ error: "Project access required" });
  try {
    if (!await prisma.project.findUnique({ where: { id: req.params.projectId }, select: { id: true } })) return res.status(404).json({ error: "Project not found" });
    const records = await pagedList(req,res,prisma.projectRequisition,{ where: { projectId: req.params.projectId }, include, orderBy: { createdAt: "desc" } });
    res.json(records.map(record => display(record, actor.role)));
  } catch (e) { fail(res, e); }
});
projectRequisitionsRouter.post("/:projectId/requisitions", async (req, res) => {
  const actor = (req as any).user;
  if (!actor?.id || !hasPermission(actor.role, "projects", "edit")) return res.status(403).json({ error: "Project requisition submission permission required" });
  try {
    const data = input(req.body);
    const key = String(req.get("Idempotency-Key") || ""); if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw err("A stable Idempotency-Key is required for safe submission.");
    if (req.body.projectId && req.body.projectId !== req.params.projectId) throw err("Request project does not match this project.");
    const idempotencyKey = crypto.createHash("sha256").update(JSON.stringify([req.params.projectId, actor.id, key])).digest("hex");
    const payloadHash = crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const result = await withSerializableTransaction(async tx => {
      const existing = await tx.projectRequisition.findUnique({ where: { idempotencyKey }, include });
      if (existing) { if (existing.payloadHash !== payloadHash) throw err("Submission key already belongs to a different request.", 409); return { record: existing, replay: true }; }
      const project = await tx.project.findUnique({ where: { id: req.params.projectId }, include: { contract: true } });
      if (!project) throw err("Project not found", 404);
      if (["COMPLETED", "CLOSED", "CANCELLED", "ARCHIVED"].includes(project.status)) throw err("Closed projects cannot request new resources.", 409);
      if (data.stageId && !await tx.stage.findFirst({ where: { id: data.stageId, milestone: { projectId: project.id } } })) throw err("Stage does not belong to this project.");
      const requester = formatAuditUser(actor);
      let manpowerId: string | null = null, materialId: string | null = null;
      if (data.fulfilmentMode === "DEPARTMENT" && data.kind === "MANPOWER") {
        if (!project.contract || project.contract.status !== "ACTIVE") throw err("Link an active contract before requesting manpower.", 409);
        const code = await generateCode("ProjectManpowerRequirement", "manpower", undefined, tx);
        const native = await projectOperation(tx,'manpowerRequirement','create',{ data: { code, project_id: project.id, client_id: project.contract.clientId, contract_id: project.contract.id, request_title: data.title, request_description: data.notes, site_location: project.site || project.location, request_date: new Date(), required_start_date: data.startDate, expected_end_date: data.endDate, requested_by: requester, submitted_by: requester, submitted_at: new Date(), status: "PENDING_APPROVAL", billing_type: "HOURLY", standard_hours_per_day: 8, lines: { create: data.items.map((line: any, index: number) => { const workerCostRate = Number(line.estimatedCost || 0); const clientRegRate = Number(line.clientRate || line.estimatedCost || 0); return { code: `${code}-L${index + 1}`, trade: line.description, job_title: line.description, required_quantity: line.quantity, remaining_quantity: line.quantity, ...(workerCostRate > 0 ? { default_worker_cost_rate: workerCostRate } : {}), ...(clientRegRate > 0 ? { client_regular_rate: clientRegRate } : {}), ...(data.stageId ? { stageId: data.stageId } : {}), start_date: data.startDate }; }) } } });
        manpowerId = native.id;
      } else if (data.fulfilmentMode === "DEPARTMENT" && data.kind === "MATERIAL") {
        for (const line of data.items) if (line.materialId && !await tx.material.findUnique({ where: { id: line.materialId }, select: { id: true } })) throw err("Selected material does not exist.");
        const native = await new SiteRequisitionService(tx as any).createRequisition({ projectId: project.id, stageId: data.stageId || undefined, requestedBy: requester, requiredDate: data.startDate, notes: `${data.title}\n${data.notes}`, items: data.items }, true);
        materialId = native.id;
      }
      const record = await tx.projectRequisition.create({ data: { code: await generateCode("ProjectRequisition", "projects", undefined, tx), projectId: project.id, stageId: data.stageId, fulfilmentMode: data.fulfilmentMode, kind: data.kind, title: data.title, details: JSON.stringify({ notes: data.notes, items: data.items }), startDate: data.startDate, endDate: data.endDate, requesterId: actor.id, requestedBy: requester, idempotencyKey, payloadHash, manpowerId, materialId }, include });
      const destination = data.fulfilmentMode === "PROJECT" ? "Project Manager" : data.kind === "EQUIPMENT" ? "Fleet Manager" : data.kind === "MANPOWER" ? "Manpower Manager" : "Procurement Manager";
      await notification(tx, { role: destination, projectId: project.id, title: `New project ${data.kind.toLowerCase()} requisition`, message: `${record.code}: ${data.title} — project ${project.code}. Review in your departmental request queue.` });
      await logAudit("CREATE", "ProjectRequisition", record.id, `Submitted ${data.kind} request ${record.code} from project ${project.code} to ${destination}`, actor, tx);
      return { record, replay: false };
    });
    res.status(result.replay ? 200 : 201).json(display(result.record, actor.role));
  } catch (e) { fail(res, e); }
});
const canManageIndependent = (role: string) => role === 'Project Manager' || hasPermission(role, 'projects', 'approve');
projectRequisitionsRouter.post('/:projectId/requisitions/:id/review', async (req, res) => {
  const actor = (req as any).user;
  if (!actor?.id || !canManageIndependent(actor.role)) return res.status(403).json({ error: 'Project manager approval required' });
  try {
    const decision = req.body.decision, note = String(req.body.note || '').trim().slice(0, 4000);
    if (!['APPROVED', 'REJECTED', 'CANCELLED'].includes(decision) || !note) throw err('Decision and review note are required.');
    const record = await withSerializableTransaction(async tx => {
      await tx.projectRequisition.updateMany({ where: { id: req.params.id, projectId: req.params.projectId, fulfilmentMode: 'PROJECT' }, data: { updatedAt: new Date() } });
      const current = await tx.projectRequisition.findFirst({ where: { id: req.params.id, projectId: req.params.projectId, fulfilmentMode: 'PROJECT' }, include: { project: true } });
      if (!current) throw err('Independent project requisition not found', 404);
      if (['CLOSED', 'COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(current.project.status)) throw err('Closed projects cannot change requisitions.', 409);
      // Business decision 2026-12-18: a Project Manager may approve their own project-fulfilled requisition; every other role may not. Self-review is recorded in the audit text.
      const isSelfReview = (current.requesterId && current.requesterId === actor.id) || (!current.requesterId && isSameActor(current.requestedBy, actor, String(actor.role || '')));
      if (isSelfReview && actor.role !== 'Project Manager') throw err('A requester cannot review their own project request.', 403);
      if (current.status === decision) return tx.projectRequisition.findUniqueOrThrow({ where: { id: current.id }, include });
      if (!(current.status === 'SUBMITTED' || (current.status === 'APPROVED' && decision === 'CANCELLED'))) throw err('This request cannot make that transition.', 409);
      const result = await tx.projectRequisition.update({ where: { id: current.id }, data: { status: decision, reviewedBy: formatAuditUser(actor), reviewedAt: new Date(), reviewNote: note }, include });
      await logAudit('UPDATE', 'ProjectRequisition', current.id, `${decision} independent request ${current.code}${isSelfReview ? ' (self-review by Project Manager)' : ''}: ${note}`, actor, tx);
      return result;
    });
    res.json(display(record, actor.role));
  } catch (e) { fail(res, e); }
});
projectRequisitionsRouter.post('/:projectId/requisitions/:id/fulfil', async (req, res) => {
  const actor = (req as any).user;
  if (!actor?.id || !canManageIndependent(actor.role)) return res.status(403).json({ error: 'Project manager fulfilment authority required' });
  try {
    const key = String(req.get('Idempotency-Key') || '');
    const note = String(req.body.note || '').trim().slice(0, 4000), reference = String(req.body.reference || '').trim().slice(0, 200);
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(key) || !note || !reference || !Array.isArray(req.body.lines) || !req.body.lines.length) throw err('Provide a submission key, fulfilment lines, reference and note.');
    const lines = req.body.lines.map((line: any) => ({ itemIndex: line.itemIndex, quantity: line.quantity }));
    const hash = crypto.createHash('sha256').update(JSON.stringify({ lines, note, reference })).digest('hex');
    const record = await withSerializableTransaction(async tx => {
      await tx.projectRequisition.updateMany({ where: { id: req.params.id, projectId: req.params.projectId, fulfilmentMode: 'PROJECT' }, data: { updatedAt: new Date() } });
      const current = await tx.projectRequisition.findFirst({ where: { id: req.params.id, projectId: req.params.projectId, fulfilmentMode: 'PROJECT' }, include: { project: true } });
      if (!current) throw err('Independent project requisition not found', 404);
      const details = parseDetails(current.details); const history = details.fulfilments || [];
      const prior = history.find((item: any) => item.key === key);
      if (prior) { if (prior.hash !== hash) throw err('Submission key already used with different fulfilment details.', 409); return tx.projectRequisition.findUniqueOrThrow({ where: { id: current.id }, include }); }
      if (['CLOSED', 'COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(current.project.status)) throw err('Closed projects cannot fulfil requisitions.', 409);
      if (!['APPROVED', 'PARTIALLY_FULFILLED'].includes(current.status)) throw err('Approve the request before recording fulfilment.', 409);
      if (lines.length > details.items.length || history.length >= 500 || new Set(lines.map((line: any) => line.itemIndex)).size !== lines.length) throw err('Invalid fulfilment lines.');
      for (const line of lines) {
        if (!Number.isInteger(line.itemIndex) || !details.items[line.itemIndex] || typeof line.quantity !== 'number' || !Number.isFinite(line.quantity) || line.quantity <= 0 || (current.kind !== 'MATERIAL' && !Number.isInteger(line.quantity))) throw err('Provide valid positive fulfilment quantities.');
        const item = details.items[line.itemIndex]; const fulfilled = Math.round(((item.fulfilledQuantity || 0) + line.quantity) * 1e6) / 1e6;
        if (fulfilled > item.quantity) throw err('Fulfilment exceeds the outstanding requested quantity.', 409);
        item.fulfilledQuantity = fulfilled;
      }
      details.fulfilments = [...history, { key, hash, lines, note, reference, by: formatAuditUser(actor), at: new Date().toISOString() }];
      const status = details.items.every((item: any) => item.fulfilledQuantity >= item.quantity) ? 'FULFILLED' : 'PARTIALLY_FULFILLED';
      const result = await tx.projectRequisition.update({ where: { id: current.id }, data: { details: JSON.stringify(details), status }, include });
      await logAudit('UPDATE', 'ProjectRequisition', current.id, `Recorded independent fulfilment for ${current.code}, reference ${reference}: ${note}. No automatic financial posting.`, actor, tx);
      return result;
    });
    res.json(display(record, actor.role));
  } catch (e) { fail(res, e); }
});
fleetRequisitionsRouter.use("/requisitions", (req, res, next) => {
  const actor = (req as any).user;
  if (!actor?.id || !hasPermission(actor.role, "fleet", "view") || (!hasPermission(actor.role, "fleet", "create") && !hasPermission(actor.role, "fleet", "approve"))) return res.status(403).json({ error: "Fleet requisition authority required" });
  next();
});
fleetRequisitionsRouter.get("/requisitions", async (req, res) => {
  try { const records = await pagedList(req,res,prisma.projectRequisition,{ where: { kind: "EQUIPMENT", fulfilmentMode: "DEPARTMENT" }, include: { ...include, project: { select: { id: true, code: true, title: true } } }, orderBy: { createdAt: "desc" } }); res.json(records.map(record => display(record, (req as any).user.role))); } catch (e) { fail(res, e); }
});
fleetRequisitionsRouter.post("/requisitions/:id/review", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor.role, "fleet", "approve")) return res.status(403).json({ error: "Fleet approval authority required" });
  try {
    const decision = req.body.decision; const note = String(req.body.note || "").trim();
    if (!["ACCEPTED", "REJECTED"].includes(decision) || !note) throw err("Choose accepted/rejected and supply the review note.");
    const record = await withSerializableTransaction(async tx => {
      const request = await tx.projectRequisition.findFirst({ where: { id: req.params.id, kind: "EQUIPMENT", fulfilmentMode: "DEPARTMENT" } });
      if (!request) throw err("Equipment requisition not found", 404);
      if (isSameActor(request.requestedBy, actor, actor.role)) throw err("A different Fleet approver must review the project request.", 403);
      if (request.status === decision) return tx.projectRequisition.findUniqueOrThrow({ where: { id: request.id }, include });
      if (request.status !== "SUBMITTED") throw err("Only submitted requests can be reviewed.", 409);
      const claim = await tx.projectRequisition.updateMany({ where: { id: request.id, status: "SUBMITTED" }, data: { status: decision, reviewedBy: formatAuditUser(actor), reviewedAt: new Date(), reviewNote: note } });
      if (claim.count !== 1) throw err("Request was reviewed concurrently.", 409);
      await notification(tx, { userId: request.requesterId, projectId: request.projectId, title: `Equipment request ${decision.toLowerCase()}`, message: `${request.code}: ${note}` });
      await logAudit("UPDATE", "ProjectRequisition", request.id, `${decision}: ${note}`, actor, tx);
      return tx.projectRequisition.findUniqueOrThrow({ where: { id: request.id }, include });
    }); res.json(display(record, actor.role));
  } catch (e) { fail(res, e); }
});
fleetRequisitionsRouter.post("/requisitions/:id/dispatch", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor.role, "fleet", "create")) return res.status(403).json({ error: "Fleet dispatch authority required" });
  try {
    const { equipmentId } = req.body; const itemIndex = Number(req.body.itemIndex), dailyRate = Number(req.body.dailyRate);
    if (req.body.dailyRate === "" || req.body.dailyRate === null || req.body.dailyRate === undefined || typeof equipmentId !== "string" || !Number.isInteger(itemIndex) || itemIndex < 0 || !Number.isFinite(dailyRate) || dailyRate < 0) throw err("Choose an asset, request line and valid daily rate.");
    const record = await withSerializableTransaction(async tx => {
      const request = await tx.projectRequisition.findFirst({ where: { id: req.params.id, kind: "EQUIPMENT", fulfilmentMode: "DEPARTMENT" }, include });
      if (!request) throw err("Equipment requisition not found", 404);
      const replay = request.dispatches.find(d => d.assignment.equipmentId === equipmentId);
      if (replay) { if (replay.itemIndex !== itemIndex || roundHalala(replay.assignment.dailyRate) !== roundHalala(dailyRate)) throw err("Asset already dispatched with different terms.", 409); return request; }
      if (!["ACCEPTED", "PARTIALLY_DISPATCHED"].includes(request.status)) throw err("Fleet must accept the request before dispatch.", 409);
      const project = await tx.project.findUniqueOrThrow({ where: { id: request.projectId } });
      if (["COMPLETED", "CLOSED", "CANCELLED", "ARCHIVED"].includes(project.status)) throw err("The project is closed.", 409);
      const line = parseDetails(request.details).items[itemIndex];
      if (!line || request.dispatches.filter(d => d.itemIndex === itemIndex).length >= line.quantity) throw err("Request line is already fulfilled or invalid.", 409);
      const equipment = await tx.equipment.findUnique({ where: { id: equipmentId } });
      if (!equipment || !["AVAILABLE", "READY", "STANDBY"].includes(equipment.status)) throw err("Equipment is not available for dispatch.", 409);
      const overrideRequested = req.body?.complianceOverride === true || Boolean(String(req.body?.complianceOverrideReason || req.body?.complianceReason || "").trim());
      const overrideReason = String(req.body?.complianceReason || req.body?.complianceOverrideReason || "").trim();
      if (overrideRequested && overrideReason.length < 10) throw err("A compliance override requires complianceReason of at least 10 characters.");
      const allowOverride = overrideRequested && hasPermission(actor.role, "fleet", "approve");
      if (!allowOverride) {
        const complianceGate = evaluateDispatchComplianceGate(equipment, new Date(), { requireExpiryDates: true });
        if (!complianceGate.allowed) {
          throw Object.assign(new Error(complianceGate.blockingReasons.join("; ")), { httpStatus: 409, code: "FLEET_COMPLIANCE_BLOCKED" });
        }
      }
      if (await tx.equipmentAssignment.count({ where: { equipmentId, status: { in: ["ACTIVE", "Active"] } } })) throw err("Equipment already has an active assignment.", 409);
      const claimed = await tx.equipment.updateMany({ where: { id: equipment.id, status: equipment.status }, data: { status: "ASSIGNED" } });
      if (claimed.count !== 1) throw err("Equipment was allocated concurrently.", 409);
      const assignment = await projectOperation(tx,'equipmentAssignment','create',{ data: { code: await generateCode("ProjectEquipmentAssignment", "fleet", undefined, tx), equipmentId, assignmentType: "PROJECT", projectId: request.projectId, startDate: request.startDate, endDate: request.endDate, dailyRate: roundHalala(dailyRate), status: "ACTIVE" } });
      const days = Math.ceil((request.endDate!.getTime() - request.startDate.getTime()) / 86400000) + 1;
      if (!Number.isSafeInteger(Math.round(days * roundHalala(dailyRate) * 100))) throw err("Commitment is outside the supported currency range.");
      const commitment = await projectOperation(tx,'projectCost','create',{ data: { code: await generateCode("EquipmentCommitment", "projects", undefined, tx), projectId: request.projectId, stageId: request.stageId, category: "Equipment", description: `Equipment commitment: ${equipment.name} (${equipment.code}) — ${request.code}`, quantity: days, unit: "day", unitCost: roundHalala(dailyRate), estimatedCost: roundHalala(days * roundHalala(dailyRate)), actualCost: 0, sourceModule: "FLEET_COMMITMENT", sourceKey: `REQ-${request.id}-${equipment.id}`, reference: assignment.code, notes: "Estimate only. Actual expense is posted from approved equipment usage; do not add this estimate to actual expenses." } });
      await tx.projectEquipmentDispatch.create({ data: { requisitionId: request.id, itemIndex, assignmentId: assignment.id, commitmentCostId: commitment.id } });
      const required = parseDetails(request.details).items.reduce((sum: number, item: any) => sum + item.quantity, 0);
      await tx.projectRequisition.update({ where: { id: request.id }, data: { status: request.dispatches.length + 1 >= required ? "DISPATCHED" : "PARTIALLY_DISPATCHED" } });
      await notification(tx, { userId: request.requesterId, projectId: request.projectId, title: "Equipment dispatched to project", message: `${request.code}: ${equipment.code} dispatched at SAR ${roundHalala(dailyRate)}/day. Commitment recorded; actual cost follows approved usage.` });
      await logAudit("CREATE", "EquipmentAssignment", assignment.id, `Project requisition ${request.code}: dispatched ${equipment.code} at ${dailyRate}/day; estimated commitment ${commitment.estimatedCost}${allowOverride ? ` [COMPLIANCE OVERRIDE: true; reason: ${overrideReason}]` : ""}`, actor, tx);
      return tx.projectRequisition.findUniqueOrThrow({ where: { id: request.id }, include });
    }); res.json(display(record, actor.role));
  } catch (e) { fail(res, e); }
});
