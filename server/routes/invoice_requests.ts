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
    
    const validation = InvoiceRequestUpdateSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
    }

    try {
      const settings = await getSystemSettings();
      const configuredVatRate = Number(settings.vatRate ?? 0.15);

      const safeUpdateData: Record<string, any> = {};
      if (validation.data.status !== undefined) safeUpdateData.status = validation.data.status;
      if (validation.data.description !== undefined) safeUpdateData.description = validation.data.description;

      const result = await withSerializableTransaction(async (tx) => {
        const current = await tx.invoiceRequest.findUnique({ where: { id: req.params.id } });
        if (!current) {
          const err: any = new Error("Not found");
          err.httpStatus = 404;
          throw err;
        }

        if (validation.data.status && !checkTransition("InvoiceRequest", current.status, validation.data.status)) {
          const err: any = new Error("Invalid status transition");
          err.httpStatus = 400;
          throw err;
        }

        if (validation.data.status === "APPROVED") {
          if (!hasPermission(role, "finance", "approve")) {
            const err: any = new Error("Access denied: Insufficient permissions to approve invoice request.");
            err.httpStatus = 403;
            throw err;
          }
          // Unconditional SOD check (including executives)
          const firstAudit = await tx.auditLog.findFirst({
            where: { entity: "InvoiceRequest", entityId: current.id, action: { in: ["create", "CREATE"] } },
            orderBy: { createdAt: "asc" }
          });
          if (firstAudit && isSameActor(firstAudit.details, user, role)) {
            const err: any = new Error("Separation of duties: Requester cannot approve their own billing request.");
            err.httpStatus = 403;
            throw err;
          }
        }

        const ir = await tx.invoiceRequest.update({
          where: { id: req.params.id },
          data: safeUpdateData
        });

        // If reverting an APPROVED request back to REJECTED or PENDING, cancel any uninvoiced paired InvoiceReadyRecord
        if (
          current.status === "APPROVED" &&
          validation.data.status &&
          ["REJECTED", "PENDING"].includes(validation.data.status)
        ) {
          await tx.invoiceReadyRecord.updateMany({
            where: { source_key: current.id, status: { in: ["PENDING", "READY"] } },
            data: { status: "CANCELLED" }
          });
        }

        if (validation.data.status === "APPROVED") {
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
      if (e?.httpStatus) {
        return res.status(e.httpStatus).json({ error: e.message });
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update IR" });
    }
  });

  router.post("/", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "projects", "edit") && !hasPermission(role, "finance", "create") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const {
        projectId, milestoneId, stageId, requestType, amount, description, progressPercent, quantity,
        cumulativeWorkVal, previousWorkVal, currentWorkVal, retentionRate, retentionDeducted, advanceDeducted, netPayable
      } = req.body;
      if (!projectId) {
        return res.status(400).json({ error: "projectId is required" });
      }

      const project = await prisma.project.findUnique({ where: { id: projectId } });
      if (!project) {
        return res.status(404).json({ error: "Project not found" });
      }

      const rawAmount = parseFloat(amount);
      if (isNaN(rawAmount) || rawAmount <= 0) {
        return res.status(400).json({ error: "Valid positive amount is required" });
      }
      const parsedAmount = Math.round(((rawAmount) + Number.EPSILON) * 100) / 100;

      if (progressPercent !== undefined && progressPercent !== null) {
        const pp = parseFloat(progressPercent);
        if (isNaN(pp) || pp < 0 || pp > 100) {
          return res.status(400).json({ error: "progressPercent must be between 0 and 100" });
        }
      }

      if (milestoneId) {
        const ms = await prisma.milestone.findFirst({ where: { id: milestoneId, projectId } });
        if (!ms) return res.status(400).json({ error: "Milestone does not belong to the specified project" });
      }

      if (stageId) {
        const stg = await prisma.stage.findFirst({ where: { id: stageId, milestone: { projectId } } });
        if (!stg) return res.status(400).json({ error: "Stage does not belong to the specified project" });
      }

      const generatedCode = await generateCode("BREQ", "BillingRequest");
      const irCode = req.body.code || generatedCode;
      const ir = await prisma.invoiceRequest.create({
        data: {
          code: irCode,
          projectId,
          milestoneId: milestoneId || null,
          stageId: stageId || null,
          requestType: requestType || "PROGRESS",
          amount: parsedAmount,
          description: description || "Progress Billing Request",
          progressPercent: progressPercent !== undefined && progressPercent !== null ? parseFloat(progressPercent) : null,
          quantity: quantity ? parseFloat(quantity) : null,
          ...(cumulativeWorkVal !== undefined ? { cumulativeWorkVal: parseFloat(cumulativeWorkVal) || 0 } : {}),
          ...(previousWorkVal !== undefined ? { previousWorkVal: parseFloat(previousWorkVal) || 0 } : {}),
          ...(currentWorkVal !== undefined ? { currentWorkVal: parseFloat(currentWorkVal) || 0 } : {}),
          ...(retentionRate !== undefined ? { retentionRate: parseFloat(retentionRate) || 0 } : {}),
          ...(retentionDeducted !== undefined ? { retentionDeducted: parseFloat(retentionDeducted) || 0 } : {}),
          ...(advanceDeducted !== undefined ? { advanceDeducted: parseFloat(advanceDeducted) || 0 } : {}),
          ...(netPayable !== undefined ? { netPayable: parseFloat(netPayable) || 0 } : {}),
          status: "PENDING"
        }
      });

      await logAudit(
        "create",
        "InvoiceRequest",
        ir.id,
        `Created Invoice Request ${ir.code} for SAR ${ir.amount}`,
        user || role
      );

      res.status(201).json(maskEntity(ir, role));
    } catch (e: any) {
      console.error("Failed to create invoice request:", e);
      res.status(500).json({ error: "Failed to create invoice request" });
    }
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
        const claim = await tx.invoiceRequest.updateMany({
          where: { id: req.params.id, status: "PENDING" },
          data: { status: "APPROVED" }
        });

        if (claim.count === 0) {
          const alreadyApproved = await tx.invoiceRequest.findUnique({ where: { id: req.params.id } });
          const existingReady = await tx.invoiceReadyRecord.findFirst({ where: { source_key: current.id } });
          return { updated: alreadyApproved, readyRecord: existingReady, idempotent: true };
        }

        const updatedIr = await tx.invoiceRequest.findUnique({ where: { id: req.params.id } });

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
      const reason = String(req.body?.reason || "Rejected during review").trim();
      const updated = await withSerializableTransaction(async (tx) => {
        const current = await tx.invoiceRequest.findUnique({ where: { id: req.params.id } });
        if (!current) {
          const err: any = new Error("Invoice request not found");
          err.httpStatus = 404;
          throw err;
        }
        if (current.status !== "PENDING") {
          const err: any = new Error(`Cannot reject invoice request in status '${current.status}'. Only PENDING requests may be rejected.`);
          err.httpStatus = 400;
          throw err;
        }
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
        await logAudit("reject", "InvoiceRequest", current.id, `Rejected Invoice Request ${current.code}: ${reason}`, user || role, tx);
        return rec;
      });
      res.json(maskEntity(updated, role));
    } catch (e: any) {
      if (e?.httpStatus) {
        return res.status(e.httpStatus).json({ error: e.message });
      }
      console.error("Failed to reject billing request:", e);
      res.status(500).json({ error: "Failed to reject billing request" });
    }
  });

export default router;
