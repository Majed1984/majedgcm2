import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.put("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { name, estimatedValue, estimatedCost, weight, billingMethod, plannedStartDate, plannedEndDate, actualStartDate, actualEndDate, progress, approvedProgress, invoiceStatus } = req.body;
      
      const ms = await prisma.milestone.findUnique({
        where: { id: req.params.id }
      });
      if (!ms) return res.status(404).json({ error: "Milestone not found" });

      if (weight !== undefined) {
        const otherMs = await prisma.milestone.findMany({
          where: { projectId: ms.projectId, NOT: { id: req.params.id } }
        });
        const totalWeight = otherMs.reduce((sum, m) => sum + m.weight, 0) + parseFloat(weight || 0);
        if (totalWeight > 100) {
          return res.status(400).json({ error: `Validation Blocked: The sum of milestone weights (${totalWeight.toFixed(1)}%) cannot exceed 100% per project.` });
        }
      }

      if (progress !== undefined && parseFloat(progress) > 100) {
        return res.status(400).json({ error: "Validation Blocked: Progress cannot exceed 100%." });
      }
      if (approvedProgress !== undefined && parseFloat(approvedProgress) > 100) {
        return res.status(400).json({ error: "Validation Blocked: Approved progress cannot exceed 100%." });
      }

      const updated = await prisma.milestone.update({
        where: { id: req.params.id },
        data: {
          ...(name !== undefined && { name }),
          ...(estimatedValue !== undefined && { estimatedValue: parseFloat(estimatedValue) }),
          ...(estimatedCost !== undefined && { estimatedCost: parseFloat(estimatedCost) }),
          ...(weight !== undefined && { weight: parseFloat(weight) }),
          ...(billingMethod !== undefined && { billingMethod }),
          ...(plannedStartDate !== undefined && { plannedStartDate }),
          ...(plannedEndDate !== undefined && { plannedEndDate }),
          ...(actualStartDate !== undefined && { actualStartDate }),
          ...(actualEndDate !== undefined && { actualEndDate }),
          ...(progress !== undefined && { progress: parseFloat(progress) }),
          ...(approvedProgress !== undefined && { approvedProgress: parseFloat(approvedProgress) }),
          ...(invoiceStatus !== undefined && { invoiceStatus })
        }
      });

      await logAudit(
        "edit",
        "Milestone",
        updated.id,
        `Updated Milestone ${updated.name} (Code: ${updated.code}, Progress: ${updated.progress}%, Approved Progress: ${updated.approvedProgress}%)`,
        role
      );

      // Recalculate and update parent Project.progress
      const allMilestones = await prisma.milestone.findMany({ where: { projectId: updated.projectId } });
      const totalMsWeight = allMilestones.reduce((sum, m) => sum + (m.weight || 0), 0);
      const newProjectProgress = totalMsWeight > 0
        ? allMilestones.reduce((sum, m) => sum + ((m.progress || 0) * ((m.weight || 0) / 100)), 0)
        : allMilestones.length > 0
        ? allMilestones.reduce((sum, m) => sum + (m.progress || 0), 0) / allMilestones.length
        : 0;
      await prisma.project.update({
        where: { id: updated.projectId },
        data: { progress: parseFloat(newProjectProgress.toFixed(2)) }
      });

      res.json(maskEntity(updated, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update milestone" });
    }
  });

  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { projectId, name, description, weight, estimatedValue, estimatedCost, plannedStartDate, plannedEndDate } = req.body;
      if (!projectId) {
        return res.status(400).json({ error: "projectId is required" });
      }

      // Check weight total
      const otherMs = await prisma.milestone.findMany({
        where: { projectId }
      });
      const currentTotalWeight = otherMs.reduce((sum, m) => sum + m.weight, 0);
      const newWeight = parseFloat(weight || 0);
      if (currentTotalWeight + newWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: The sum of milestone weights (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per project.` });
      }

      const code = await generateCode("MS", "Milestone");
      const ms = await prisma.milestone.create({
        data: {
          projectId,
          code,
          name: name || "New Milestone",
          description,
          weight: newWeight,
          estimatedValue: parseFloat(estimatedValue || 0),
          estimatedCost: parseFloat(estimatedCost || 0),
          plannedStartDate,
          plannedEndDate,
          status: "NOT_STARTED",
          approvalStatus: "PENDING",
          invoiceStatus: "UNINVOICED"
        }
      });

      await logAudit(
        "create",
        "Milestone",
        ms.id,
        `Created Milestone ${ms.name} (Code: ${code}, Weight: ${ms.weight}%)`,
        role
      );

      res.status(201).json(ms);
    } catch (e: any) {
      console.error("Failed to create milestone:", e);
      res.status(500).json({ error: "Failed to create milestone" });
    }
  });

  // Stages

  router.post("/:id/stages", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const code = await generateCode("Stage", "projects");
      const { 
        name, description, plannedStartDate, plannedEndDate,
        estimatedValue, actualCost, weight,
        estMaterials, estManpower, estEquipment, estSubcontractor, estTransportation, estOverhead, estOtherCosts
      } = req.body;

      // Validate weight limit (total stage weights <= 100)
      const otherStages = await prisma.stage.findMany({
        where: { milestoneId: req.params.id }
      });
      const currentTotalWeight = otherStages.reduce((sum, s) => sum + s.weight, 0);
      const newWeight = parseFloat(weight || 0);
      if (currentTotalWeight + newWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: The sum of stage weights (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per milestone.` });
      }
      
      const stage = await prisma.stage.create({
        data: {
          code,
          milestoneId: req.params.id,
          name: name || "New Stage",
          description: description || null,
          plannedStartDate: plannedStartDate || null,
          plannedEndDate: plannedEndDate || null,
          estimatedValue: parseFloat(estimatedValue || 0),
          actualCost: parseFloat(actualCost || 0),
          weight: newWeight,
          progress: 0,
          approvedProgress: 0,
          invoiceRequestStatus: "UNINVOICED",
          
          estMaterials: parseFloat(estMaterials || 0),
          estManpower: parseFloat(estManpower || 0),
          estEquipment: parseFloat(estEquipment || 0),
          estSubcontractor: parseFloat(estSubcontractor || 0),
          estTransportation: parseFloat(estTransportation || 0),
          estOverhead: parseFloat(estOverhead || 0),
          estOtherCosts: parseFloat(estOtherCosts || 0),
          
          actMaterials: 0,
          actManpower: 0,
          actEquipment: 0,
          actSubcontractor: 0,
          actTransportation: 0,
          actOverhead: 0,
          actOtherCosts: 0
        }
      });
      
      await logAudit(
        "create",
        "Stage",
        stage.id,
        `Created Stage ${stage.name} (Code: ${code}, Weight: ${stage.weight}%, Value: $${stage.estimatedValue})`,
        role
      );
      
      res.json(maskEntity(stage, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create stage" });
    }
  });

  // Update progress for a stage

export default router;
