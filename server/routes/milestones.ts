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
      const {
        name, description, estimatedValue, estimatedCost, actualCost, weight,
        billingMethod, plannedStartDate, plannedEndDate, actualStartDate, actualEndDate,
        progress, approvedProgress, status, approvalStatus, invoiceStatus
      } = req.body;
      
      const ms = await prisma.milestone.findUnique({
        where: { id: req.params.id }
      });
      if (!ms) return res.status(404).json({ error: "Milestone not found" });

      if (approvedProgress !== undefined || (approvalStatus !== undefined && approvalStatus === "APPROVED")) {
        if (!hasPermission(role, "projects", "approve")) {
          return res.status(403).json({ error: "Access denied. Project approval permission required to approve milestone progress." });
        }
      }

      if (weight !== undefined) {
        const parsedWeight = parseFloat(weight);
        if (isNaN(parsedWeight) || parsedWeight < 0 || parsedWeight > 100) {
          return res.status(400).json({ error: "Validation Blocked: Milestone weight must be between 0% and 100%." });
        }
        const otherMs = await prisma.milestone.findMany({
          where: { projectId: ms.projectId, NOT: { id: req.params.id } }
        });
        const totalWeight = otherMs.reduce((sum, m) => sum + m.weight, 0) + parsedWeight;
        if (totalWeight > 100) {
          return res.status(400).json({ error: `Validation Blocked: The sum of milestone weights (${totalWeight.toFixed(1)}%) cannot exceed 100% per project.` });
        }
      }

      if (progress !== undefined) {
        const parsedProg = parseFloat(progress);
        if (isNaN(parsedProg) || parsedProg < 0 || parsedProg > 100) {
          return res.status(400).json({ error: "Validation Blocked: Progress must be between 0% and 100%." });
        }
      }
      if (approvedProgress !== undefined) {
        const parsedApp = parseFloat(approvedProgress);
        if (isNaN(parsedApp) || parsedApp < 0 || parsedApp > 100) {
          return res.status(400).json({ error: "Validation Blocked: Approved progress must be between 0% and 100%." });
        }
      }
      for (const [fieldName, rawVal] of [
        ["estimatedValue", estimatedValue],
        ["estimatedCost", estimatedCost],
        ["actualCost", actualCost],
      ] as const) {
        if (rawVal !== undefined && rawVal !== null && rawVal !== "") {
          const parsed = parseFloat(rawVal);
          if (isNaN(parsed) || parsed < 0) {
            return res.status(400).json({ error: `Validation Blocked: Milestone ${fieldName} cannot be negative.` });
          }
        }
      }

      const updated = await prisma.milestone.update({
        where: { id: req.params.id },
        data: {
          ...(name !== undefined && { name }),
          ...(description !== undefined && { description }),
          ...(estimatedValue !== undefined && { estimatedValue: parseFloat(estimatedValue) }),
          ...(estimatedCost !== undefined && { estimatedCost: parseFloat(estimatedCost) }),
          ...(actualCost !== undefined && { actualCost: parseFloat(actualCost) }),
          ...(weight !== undefined && { weight: parseFloat(weight) }),
          ...(billingMethod !== undefined && { billingMethod }),
          ...(plannedStartDate !== undefined && { plannedStartDate }),
          ...(plannedEndDate !== undefined && { plannedEndDate }),
          ...(actualStartDate !== undefined && { actualStartDate }),
          ...(actualEndDate !== undefined && { actualEndDate }),
          ...(progress !== undefined && { progress: parseFloat(progress) }),
          ...(approvedProgress !== undefined && { approvedProgress: parseFloat(approvedProgress) }),
          ...(status !== undefined && { status }),
          ...(approvalStatus !== undefined && { approvalStatus }),
          ...(invoiceStatus !== undefined && { invoiceStatus })
        }
      });

      // Roll up updated milestone progress to parent project
      if (ms.projectId && (progress !== undefined || weight !== undefined)) {
        const allMs = await prisma.milestone.findMany({ where: { projectId: ms.projectId } });
        if (allMs.length > 0) {
          const totalMsWeight = allMs.reduce((s, m) => s + (m.weight || 0), 0);
          const projProgress = totalMsWeight > 0
            ? allMs.reduce((s, m) => s + ((m.progress || 0) * ((m.weight || 0) / 100)), 0)
            : allMs.reduce((s, m) => s + (m.progress || 0), 0) / allMs.length;
          await prisma.project.update({
            where: { id: ms.projectId },
            data: { progress: parseFloat(projProgress.toFixed(2)) }
          }).catch(() => {});
        }
      }

      await logAudit(
        "edit",
        "Milestone",
        updated.id,
        `Updated Milestone ${updated.name} (Code: ${updated.code}, Progress: ${updated.progress}%, Approved Progress: ${updated.approvedProgress}%)`,
        (req as any).user || role
      );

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
      if (isNaN(newWeight) || newWeight < 0 || currentTotalWeight + newWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: Milestone weight must be non-negative and total (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per project.` });
      }
      const parsedEstVal = estimatedValue !== undefined && estimatedValue !== null && estimatedValue !== "" ? parseFloat(estimatedValue) : 0;
      const parsedEstCost = estimatedCost !== undefined && estimatedCost !== null && estimatedCost !== "" ? parseFloat(estimatedCost) : 0;
      if (isNaN(parsedEstVal) || parsedEstVal < 0 || isNaN(parsedEstCost) || parsedEstCost < 0) {
        return res.status(400).json({ error: "Validation Blocked: Milestone estimatedValue and estimatedCost cannot be negative." });
      }

      const code = await generateCode("MS", "Milestone");
      const ms = await prisma.milestone.create({
        data: {
          projectId,
          code,
          name: name || "New Milestone",
          description,
          weight: newWeight,
          estimatedValue: parsedEstVal,
          estimatedCost: parsedEstCost,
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
        (req as any).user || role
      );

      res.status(201).json(maskEntity(ms, role));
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
      const code = await generateCode("STG", "Stage");
      const { 
        name, estimatedValue, actualCost, weight,
        estMaterials, estManpower, estEquipment, estSubcontractor, estTransportation, estOverhead, estOtherCosts
      } = req.body;

      // Validate weight limit (total stage weights <= 100)
      const otherStages = await prisma.stage.findMany({
        where: { milestoneId: req.params.id }
      });
      const currentTotalWeight = otherStages.reduce((sum, s) => sum + s.weight, 0);
      const newWeight = parseFloat(weight || 0);
      if (isNaN(newWeight) || newWeight < 0 || currentTotalWeight + newWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: Stage weight must be non-negative and total (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per milestone.` });
      }
      const stageCostFields = [
        ["estimatedValue", estimatedValue],
        ["actualCost", actualCost],
        ["estMaterials", estMaterials],
        ["estManpower", estManpower],
        ["estEquipment", estEquipment],
        ["estSubcontractor", estSubcontractor],
        ["estTransportation", estTransportation],
        ["estOverhead", estOverhead],
        ["estOtherCosts", estOtherCosts],
      ] as const;
      for (const [k, v] of stageCostFields) {
        if (v !== undefined && v !== null && v !== "") {
          const parsed = parseFloat(v);
          if (isNaN(parsed) || parsed < 0) {
            return res.status(400).json({ error: `Validation Blocked: Stage ${k} cannot be negative.` });
          }
        }
      }
      
      const stage = await prisma.stage.create({
        data: {
          code,
          milestoneId: req.params.id,
          name: name || "New Stage",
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
        `Created Stage ${stage.name} (Code: ${code}, Weight: ${stage.weight}%, Value: SAR ${stage.estimatedValue})`,
        (req as any).user || role
      );
      
      res.json(maskEntity(stage, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create stage" });
    }
  });

  // Update progress for a stage

export default router;
