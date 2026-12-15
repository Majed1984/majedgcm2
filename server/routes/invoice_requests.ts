import {assertProjectClaimApproval, createProjectClaim} from '../services/project-claims';
import {lockProject, projectFault, projectError} from '../services/project-controls';
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, InvoiceRequestUpdateSchema, ROLES, PERMISSIONS, sendNotification, ai, Type, isSameActor, withSerializableTransaction, getSystemSettings } from "../utils";

const router = express.Router();

  async function generateUniqueInvoiceReadyCode(tx: any): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = await generateCode("IR", "InvoiceReady", undefined, tx);
      const exists = await tx.invoiceReadyRecord.findUnique({
        where: { code: candidate },
        select: { id: true }
      });
      if (!exists) return candidate;
    }
    const year = new Date().getFullYear();
    const suffix = `${Date.now().toString().slice(-6)}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    return `IR-${year}-${suffix}`;
  }

  router.get("/", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const items = await prisma.invoiceRequest.findMany({
      include: { project: { include: { contract: { include: { client: true } } } } },
      orderBy: { createdAt: 'desc' }
    });

    const pendingIds = items.filter((item) => item.status === "PENDING").map((item) => item.id);
    const creatorAuditMap = new Map<string, string>();
    if (pendingIds.length > 0) {
      const createAudits = await prisma.auditLog.findMany({
        where: {
          entity: "InvoiceRequest",
          entityId: { in: pendingIds },
          action: { in: ["create", "CREATE"] }
        },
        orderBy: { createdAt: "asc" },
        select: { entityId: true, details: true }
      });
      for (const audit of createAudits) {
        if (!creatorAuditMap.has(audit.entityId) && audit.details) {
          creatorAuditMap.set(audit.entityId, audit.details);
        }
      }
    }

    const enriched = items.map((item) => {
      const creatorDetails = creatorAuditMap.get(item.id);
      return {
        ...item,
        createdBySelf: item.status === "PENDING" && Boolean(creatorDetails && isSameActor(creatorDetails, user, role))
      };
    });

    res.json(maskEntity(enriched, role));
  });


  router.put("/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied" });
    }
    
    if(req.body.status==='INVOICED')return res.status(400).json({error:'Invoice state is controlled by Finance issuance.'});
    const validation = InvoiceRequestUpdateSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
    }

    try {
      const current = await prisma.invoiceRequest.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "Not found" });
      
      if (validation.data.status && !checkTransition("InvoiceRequest", current.status, validation.data.status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }

      if (validation.data.status === "APPROVED") {
        if (!hasPermission(role, "finance", "approve")) {
          return res.status(403).json({ error: "Access denied: Insufficient permissions to approve invoice request." });
        }
        // Unconditional SOD check (including executives)
        const firstAudit = await prisma.auditLog.findFirst({
          where: { entity: "InvoiceRequest", entityId: current.id, action: { in: ["create", "CREATE"] } },
          orderBy: { createdAt: "asc" }
        });
        if (firstAudit && isSameActor(firstAudit.details, user, role)) {
          return res.status(403).json({ error: "Separation of duties: Requester cannot approve their own billing request." });
        }
      }

      const settings = await getSystemSettings();
      const configuredVatRate = Number(settings.vatRate ?? 0.15);

      const safeUpdateData: Record<string, any> = {};
      if (validation.data.status !== undefined) safeUpdateData.status = validation.data.status;
      if(validation.data.status === "APPROVED")safeUpdateData.approvedById=user.id;
      if (validation.data.description !== undefined) safeUpdateData.description = validation.data.description;

      const result = await withSerializableTransaction(async (tx) => {
        if(current.projectId) {
          const lockedProj = await lockProject(tx, current.projectId, false);
          if (lockedProj.status === "ARCHIVED" && current.requestType !== "RETENTION_RELEASE") {
            throw Object.assign(new Error("Archived projects only allow retention release claim decisions."), { httpStatus: 409 });
          }
        }
        const live=await tx.invoiceRequest.findUnique({where:{id:current.id}});
        if(live.status!==current.status)throw projectFault('Claim changed during review.',409);
        if(['REJECTED','PENDING'].includes(validation.data.status||'')&&current.status==='APPROVED'){
          if(await tx.financeInvoice.findFirst({where:{requestId:current.id,status:{not:'CANCELLED'}}}))throw projectFault('Reverse the issued source invoice through Finance before changing this claim.',409);
          if(Number(current.cumulativeWorkVal)>0&&await tx.invoiceRequest.findFirst({where:{projectId:current.projectId,status:{not:'REJECTED'},cumulativeWorkVal:{gt:current.cumulativeWorkVal}}}))throw projectFault('A successor claim depends on this valuation. Reconcile the sequence first.',409);
        }
        if(validation.data.status==='APPROVED')await assertProjectClaimApproval(tx,req.params.id,user);
        const ir = await tx.invoiceRequest.update({
          where: { id: req.params.id },
          data: safeUpdateData
        });

        // If reverting an APPROVED request back to REJECTED or PENDING, cancel any uninvoiced paired InvoiceReadyRecord & release quantity reservations
        if (
          current.status === "APPROVED" &&
          validation.data.status &&
          ["REJECTED", "PENDING"].includes(validation.data.status)
        ) {
          await tx.invoiceReadyRecord.updateMany({
            where: { source_key: current.id, status: { in: ["PENDING", "READY"] } },
            data: { status: "CANCELLED" }
          });
          await tx.claimQuantityReservation.updateMany({
            where: { invoiceRequestId: current.id, status: { in: ["DRAFT_RESERVED", "SUBMITTED", "CERTIFIED"] } },
            data: { status: "RELEASED", releasedAt: new Date(), releasedBy: user?.name || user?.role || "Reviewer" }
          });
        }

        if (validation.data.status === "APPROVED") {
          await tx.claimQuantityReservation.updateMany({
            where: { invoiceRequestId: current.id, status: { in: ["DRAFT_RESERVED", "SUBMITTED"] } },
            data: { status: "CERTIFIED" },
          });
          const existingReady = await tx.invoiceReadyRecord.findFirst({
            where: {
              OR: [
                { source_key: current.id },
                { source_key: current.code }
              ]
            }
          });
          if (!existingReady) {
            const project = current.projectId ? await tx.project.findUnique({
              where: { id: current.projectId },
              include: { client: { select: { id: true } }, contract: { select: { id: true, client: { select: { id: true } } } } }
            }) : null;

            const clientId = project?.client?.id || project?.contract?.client?.id || null;
            const contractId = project?.contract?.id || null;
            const irCode = await generateUniqueInvoiceReadyCode(tx);
            const baseAmount = Math.round(((Number(current.amount) || 0) + Number.EPSILON) * 100) / 100;
            const vatAmount = Math.round(((baseAmount * configuredVatRate) + Number.EPSILON) * 100) / 100;
            const totalAmount = Math.round(((baseAmount + vatAmount) + Number.EPSILON) * 100) / 100;

            await tx.invoiceReadyRecord.create({
              data: {
                code: irCode,
                project_id: current.projectId,
                projectId: current.projectId,
                milestoneId: current.milestoneId || null,
                stageId: current.stageId || null,
                contract_id: contractId,
                contractId: contractId,
                client_id: clientId,
                clientId: clientId,
                amount: baseAmount,
                billing_amount: baseAmount,
                total_billable_amount: baseAmount,
                total_billing: baseAmount,
                vatAmount,
                totalAmount,
                status: "READY",
                source_module: "PROJECT",
                sourceModule: "projects",
                source_type: "BILLING_REQUEST",
                sourceType: "milestone_completed",
                source_key: current.id,
                description: current.description || `Billing Approval for ${current.code}`
              }
            });
          } else if (existingReady.status === "CANCELLED") {
            await tx.invoiceReadyRecord.update({
              where: { id: existingReady.id },
              data: { status: "READY" }
            });
          }

          if (current.milestoneId) {
            await tx.milestone.updateMany({
              where: { id: current.milestoneId, projectId: current.projectId },
              data: { invoiceStatus: "INVOICE_READY" },
            });
          }
          if (current.stageId) {
            await tx.stage.updateMany({
              where: { id: current.stageId, milestone: { projectId: current.projectId } },
              data: { invoiceRequestStatus: "APPROVED" },
            });
          }
        }
        return ir;
      });
      
      await logAudit(
        "UPDATE",
        "InvoiceRequest",
        result.id,
        `Updated Invoice Request ${result.code}`,
        user || role
      );
      
      res.json(maskEntity(result, role));
    } catch(e: any) {
      if (e?.httpStatus || e?.statusCode) return projectError(res, e);
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update IR" });
    }
  });

  router.post('/',async(req,res)=>{
    const actor=(req as any).user;
    if((!hasPermission(actor?.role,'projects','edit')&&!hasPermission(actor?.role,'finance','create')&&!hasPermission(actor?.role,'finance','edit'))||shouldMask(actor?.role,'projects'))return res.status(403).json({error:'Access denied'});
    try{res.status(201).json(maskEntity(await createProjectClaim(String(req.body.projectId||''),req.body,actor,false,req.get('Idempotency-Key')),actor.role));}catch(error){projectError(res,error);}
  });

  router.post("/:id/approve", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: Role cannot approve billing requests." });
    }
    try {
      const current = await prisma.invoiceRequest.findUnique({
        where: { id: req.params.id },
        include: { project: true }
      });
      if (!current) return res.status(404).json({ error: "Invoice request not found" });

      if (current.status === "APPROVED") {
        const existingReady = await prisma.invoiceReadyRecord.findFirst({
          where: { source_key: current.id }
        });
        return res.json(maskEntity({ invoiceRequest: current, invoiceReadyRecord: existingReady, idempotent: true }, role));
      }

      if (current.status !== "PENDING") {
        return res.status(400).json({ error: `Cannot approve invoice request in status '${current.status}'.` });
      }

      // Unconditional SOD check: Creator cannot approve own request (even if executive)
      const firstAudit = await prisma.auditLog.findFirst({
        where: { entity: "InvoiceRequest", entityId: current.id, action: { in: ["create", "CREATE"] } },
        orderBy: { createdAt: "asc" }
      });
      if (firstAudit && isSameActor(firstAudit.details, user, role)) {
        return res.status(403).json({ error: "Separation of duties: Requester cannot approve their own billing request." });
      }

      const settings = await getSystemSettings();
      const vatRate = Number(settings.vatRate ?? 0.15);

      const { updated, readyRecord, idempotent } = await withSerializableTransaction(async (tx) => {
        await assertProjectClaimApproval(tx,req.params.id,user);
      const claim = await tx.invoiceRequest.updateMany({
          where: { id: req.params.id, status: "PENDING" },
          data: { status: "APPROVED", approvedById: user.id }
        });

        if (claim.count === 0) {
          const alreadyApproved = await tx.invoiceRequest.findUnique({ where: { id: req.params.id } });
          const existingReady = await tx.invoiceReadyRecord.findFirst({ where: { source_key: current.id } });
          return { updated: alreadyApproved, readyRecord: existingReady, idempotent: true };
        }

        const updatedIr = await tx.invoiceRequest.findUnique({ where: { id: req.params.id } });
        await tx.claimQuantityReservation.updateMany({
          where: { invoiceRequestId: current.id, status: { in: ["DRAFT_RESERVED", "SUBMITTED"] } },
          data: { status: "CERTIFIED" },
        });

        // Reuse or reactivate existing InvoiceReadyRecord if previously created (avoids unique source_key crash on re-approval)
        const existingReady = await tx.invoiceReadyRecord.findFirst({
          where: { OR: [{ source_key: current.id }, { source_key: current.code }] }
        });

        let newReadyRecord = existingReady;
        if (existingReady) {
          if (existingReady.status === "CANCELLED" || existingReady.status === "REJECTED") {
            newReadyRecord = await tx.invoiceReadyRecord.update({
              where: { id: existingReady.id },
              data: { status: "READY" }
            });
          }
        } else {
          const irCode = await generateUniqueInvoiceReadyCode(tx);
          const project = current.projectId ? await tx.project.findUnique({
            where: { id: current.projectId },
            include: { client: { select: { id: true } }, contract: { select: { id: true, client: { select: { id: true } } } } }
          }) : null;
          const clientId = project?.client?.id || project?.contract?.client?.id || null;
          const contractId = project?.contract?.id || null;
          const baseAmount = Math.round(((Number(current.amount) || 0) + Number.EPSILON) * 100) / 100;
          const vatAmount = Math.round(((baseAmount * vatRate) + Number.EPSILON) * 100) / 100;
          const totalAmount = Math.round(((baseAmount + vatAmount) + Number.EPSILON) * 100) / 100;

          newReadyRecord = await tx.invoiceReadyRecord.create({
            data: {
              code: irCode,
              project_id: current.projectId,
              projectId: current.projectId,
              milestoneId: current.milestoneId || null,
              stageId: current.stageId || null,
              contract_id: contractId,
              contractId: contractId,
              client_id: clientId,
              clientId: clientId,
              amount: baseAmount,
              billing_amount: baseAmount,
              total_billable_amount: baseAmount,
              total_billing: baseAmount,
              vatAmount,
              totalAmount,
              status: "READY",
              source_module: "PROJECT",
              sourceModule: "projects",
              source_type: "BILLING_REQUEST",
              sourceType: "milestone_completed",
              source_key: current.id,
              description: current.description || `Billing Approval for ${current.code}`
            }
          });
        }

        if (current.milestoneId) {
          await tx.milestone.updateMany({
            where: { id: current.milestoneId },
            data: { invoiceStatus: "INVOICE_READY" }
          });
        }
        if (current.stageId) {
          await tx.stage.updateMany({
            where: { id: current.stageId },
            data: { invoiceRequestStatus: "APPROVED" }
          });
        }

        await logAudit(
          "approve",
          "InvoiceRequest",
          current.id,
          `Approved Invoice Request ${current.code}. Generated Invoice Ready ${newReadyRecord.code}.`,
          user || role,
          tx
        );

        return { updated: updatedIr, readyRecord: newReadyRecord, idempotent: false };
      });

      res.json(maskEntity({ invoiceRequest: updated, invoiceReadyRecord: readyRecord, ...(idempotent ? { idempotent: true } : {}) }, role));
    } catch (e: any) {
    if(e?.httpStatus)return projectError(res,e);
      console.error("Failed to approve billing request:", e);
      res.status(500).json({ error: "Failed to approve billing request" });
    }
  });

  router.post("/:id/reject", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "approve") && !hasPermission(role, "projects", "approve")) {
      return res.status(403).json({ error: "Access denied: Insufficient permissions to reject billing requests." });
    }
    try {
      const current = await prisma.invoiceRequest.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "Invoice request not found" });
      if (current.status !== "PENDING") {
        return res.status(400).json({ error: `Cannot reject invoice request in status '${current.status}'. Only PENDING requests may be rejected.` });
      }
      const reason = String(req.body?.reason || "Rejected during review").trim();
      const updated = await withSerializableTransaction(async (tx) => {
        if(current.projectId) {
          const lockedProj = await lockProject(tx, current.projectId, false);
          if (lockedProj.status === "ARCHIVED" && current.requestType !== "RETENTION_RELEASE") {
            throw Object.assign(new Error("Archived projects only allow retention release claim decisions."), { httpStatus: 409 });
          }
        }
        const currentState=await tx.invoiceRequest.findUnique({where:{id:current.id}});
        if(currentState.status!=='PENDING')throw Object.assign(new Error('Claim was reviewed concurrently.'),{httpStatus:409});
        const rec = await tx.invoiceRequest.update({
          where: { id: current.id },
          data: {
            status: "REJECTED",
            description: reason && !String(current.description || "").includes(reason)
              ? `${current.description || "Billing Claim"} [Rejected: ${reason}]`
              : current.description
          }
        });
        await tx.invoiceReadyRecord.updateMany({
          where: { source_key: current.id, status: { in: ["PENDING", "READY"] } },
          data: { status: "CANCELLED" }
        });
        await tx.boqMeasurement.updateMany({
          where: { invoiceRequestId: current.id },
          data: { status: "CERTIFIED", invoiceRequestId: null }
        });
        await tx.claimQuantityReservation.updateMany({
          where: { invoiceRequestId: current.id, status: { in: ["DRAFT_RESERVED", "SUBMITTED"] } },
          data: { status: "RELEASED", releasedAt: new Date(), releasedBy: user?.name || user?.email || role },
        });
        await logAudit("reject", "InvoiceRequest", current.id, `Rejected Invoice Request ${current.code}: ${reason}`, user || role, tx);
        return rec;
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
    if(e?.httpStatus)return projectError(res,e);
      console.error("Failed to reject billing request:", e);
      res.status(500).json({ error: "Failed to reject billing request" });
    }
  });

export default router;
