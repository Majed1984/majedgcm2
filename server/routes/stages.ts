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
      const original = await prisma.stage.findUnique({
        where: { id: req.params.id }
      });
      if (!original) return res.status(404).json({ error: "Stage not found" });

      const data = { ...req.body };
      
      if (data.weight !== undefined) {
        const otherStages = await prisma.stage.findMany({
          where: { milestoneId: original.milestoneId, NOT: { id: req.params.id } }
        });
        const totalWeight = otherStages.reduce((sum, s) => sum + s.weight, 0) + parseFloat(data.weight || 0);
        if (totalWeight > 100) {
          return res.status(400).json({ error: `Validation Blocked: The sum of stage weights (${totalWeight.toFixed(1)}%) cannot exceed 100% per milestone.` });
        }
      }

      if (data.progress !== undefined && parseFloat(data.progress) > 100) {
        return res.status(400).json({ error: "Validation Blocked: Progress cannot exceed 100%." });
      }
      if (data.approvedProgress !== undefined && parseFloat(data.approvedProgress) > 100) {
        return res.status(400).json({ error: "Validation Blocked: Approved progress cannot exceed 100%." });
      }

      // Roll up actual costs if any of them are modified
      const actM = data.actMaterials !== undefined ? parseFloat(data.actMaterials) : original.actMaterials;
      const actH = data.actManpower !== undefined ? parseFloat(data.actManpower) : original.actManpower;
      const actE = data.actEquipment !== undefined ? parseFloat(data.actEquipment) : original.actEquipment;
      const actS = data.actSubcontractor !== undefined ? parseFloat(data.actSubcontractor) : original.actSubcontractor;
      const actT = data.actTransportation !== undefined ? parseFloat(data.actTransportation) : original.actTransportation;
      const actO = data.actOverhead !== undefined ? parseFloat(data.actOverhead) : original.actOverhead;
      const actD = data.actOtherCosts !== undefined ? parseFloat(data.actOtherCosts) : original.actOtherCosts;
      
      const totalActualCost = actM + actH + actE + actS + actT + actO + actD;
      data.actualCost = totalActualCost;

      // Convert other numeric values
      if (data.progress !== undefined) data.progress = parseFloat(data.progress);
      if (data.approvedProgress !== undefined) data.approvedProgress = parseFloat(data.approvedProgress);
      if (data.estimatedValue !== undefined) data.estimatedValue = parseFloat(data.estimatedValue);
      if (data.weight !== undefined) data.weight = parseFloat(data.weight);
      
      if (data.estMaterials !== undefined) data.estMaterials = parseFloat(data.estMaterials);
      if (data.estManpower !== undefined) data.estManpower = parseFloat(data.estManpower);
      if (data.estEquipment !== undefined) data.estEquipment = parseFloat(data.estEquipment);
      if (data.estSubcontractor !== undefined) data.estSubcontractor = parseFloat(data.estSubcontractor);
      if (data.estTransportation !== undefined) data.estTransportation = parseFloat(data.estTransportation);
      if (data.estOverhead !== undefined) data.estOverhead = parseFloat(data.estOverhead);
      if (data.estOtherCosts !== undefined) data.estOtherCosts = parseFloat(data.estOtherCosts);
      
      if (data.actMaterials !== undefined) data.actMaterials = parseFloat(data.actMaterials);
      if (data.actManpower !== undefined) data.actManpower = parseFloat(data.actManpower);
      if (data.actEquipment !== undefined) data.actEquipment = parseFloat(data.actEquipment);
      if (data.actSubcontractor !== undefined) data.actSubcontractor = parseFloat(data.actSubcontractor);
      if (data.actTransportation !== undefined) data.actTransportation = parseFloat(data.actTransportation);
      if (data.actOverhead !== undefined) data.actOverhead = parseFloat(data.actOverhead);
      if (data.actOtherCosts !== undefined) data.actOtherCosts = parseFloat(data.actOtherCosts);

      const stage = await prisma.stage.update({
        where: { id: req.params.id },
        data
      });
      
      await logAudit(
        "edit",
        "Stage",
        stage.id,
        `Updated Stage ${stage.name} - Progress: ${stage.progress}%, Approved Progress: ${stage.approvedProgress}%, Actual Cost: $${stage.actualCost}`,
        role
      );

      // Trigger automatic rollup to Milestone progress if weights are used
      const milestone = await prisma.milestone.findUnique({
        where: { id: stage.milestoneId },
        include: { stages: true }
      });
      if (milestone) {
        const totalStageWeight = milestone.stages.reduce((sum, s) => sum + s.weight, 0);
        let newMsProgress = 0;
        let newMsApprovedProgress = 0;
        
        if (totalStageWeight > 0) {
          newMsProgress = milestone.stages.reduce((sum, s) => sum + (s.progress * (s.weight / 100)), 0);
          newMsApprovedProgress = milestone.stages.reduce((sum, s) => sum + (s.approvedProgress * (s.weight / 100)), 0);
        } else if (milestone.stages.length > 0) {
          newMsProgress = milestone.stages.reduce((sum, s) => sum + s.progress, 0) / milestone.stages.length;
          newMsApprovedProgress = milestone.stages.reduce((sum, s) => sum + s.approvedProgress, 0) / milestone.stages.length;
        }

        await prisma.milestone.update({
          where: { id: milestone.id },
          data: {
            progress: parseFloat(newMsProgress.toFixed(2)),
            approvedProgress: parseFloat(newMsApprovedProgress.toFixed(2))
          }
        });

        // Also recalculate and update parent Project.progress
        const allMilestones = await prisma.milestone.findMany({
          where: { projectId: milestone.projectId }
        });
        const totalMsWeight = allMilestones.reduce((sum, m) => sum + (m.weight || 0), 0);
        let newProjectProgress = 0;
        if (totalMsWeight > 0) {
          newProjectProgress = allMilestones.reduce((sum, m) => sum + ((m.progress || 0) * ((m.weight || 0) / 100)), 0);
        } else if (allMilestones.length > 0) {
          newProjectProgress = allMilestones.reduce((sum, m) => sum + (m.progress || 0), 0) / allMilestones.length;
        }
        await prisma.project.update({
          where: { id: milestone.projectId },
          data: { progress: parseFloat(newProjectProgress.toFixed(2)) }
        });
      }
      
      res.json(maskEntity(stage, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update stage" });
    }
  });

  // Update stage progress via PUT /:id/progress
  router.put("/:id/progress", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const progressVal = parseFloat(req.body.progress ?? 0);
      if (progressVal > 100 || progressVal < 0) {
        return res.status(400).json({ error: "Validation Blocked: Progress must be between 0% and 100%." });
      }
      const stage = await prisma.stage.update({
        where: { id: req.params.id },
        data: {
          progress: progressVal,
          status: progressVal >= 100 ? "COMPLETED" : progressVal > 0 ? "IN_PROGRESS" : "NOT_STARTED"
        }
      });

      const milestone = await prisma.milestone.findUnique({
        where: { id: stage.milestoneId },
        include: { stages: true }
      });
      if (milestone) {
        const totalStageWeight = milestone.stages.reduce((sum, s) => sum + s.weight, 0);
        const newMsProgress = totalStageWeight > 0
          ? milestone.stages.reduce((sum, s) => sum + (s.progress * (s.weight / 100)), 0)
          : milestone.stages.length > 0
          ? milestone.stages.reduce((sum, s) => sum + s.progress, 0) / milestone.stages.length
          : 0;
        await prisma.milestone.update({
          where: { id: milestone.id },
          data: { progress: parseFloat(newMsProgress.toFixed(2)) }
        });

        const allMilestones = await prisma.milestone.findMany({ where: { projectId: milestone.projectId } });
        const totalMsWeight = allMilestones.reduce((sum, m) => sum + (m.weight || 0), 0);
        const newProjectProgress = totalMsWeight > 0
          ? allMilestones.reduce((sum, m) => sum + ((m.progress || 0) * ((m.weight || 0) / 100)), 0)
          : allMilestones.length > 0
          ? allMilestones.reduce((sum, m) => sum + (m.progress || 0), 0) / allMilestones.length
          : 0;
        await prisma.project.update({
          where: { id: milestone.projectId },
          data: { progress: parseFloat(newProjectProgress.toFixed(2)) }
        });
      }

      res.json(maskEntity(stage, role));
    } catch (e) {
      res.status(500).json({ error: "Failed to update stage progress" });
    }
  });

  // Approve stage progress via PUT /:id/approve
  router.put("/:id/approve", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "approve") && !hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const existing = await prisma.stage.findUnique({ where: { id: req.params.id } });
      if (!existing) return res.status(404).json({ error: "Stage not found" });
      const approvedVal = req.body.approvedProgress !== undefined ? parseFloat(req.body.approvedProgress) : existing.progress;
      const stage = await prisma.stage.update({
        where: { id: req.params.id },
        data: { approvedProgress: approvedVal }
      });

      const milestone = await prisma.milestone.findUnique({
        where: { id: stage.milestoneId },
        include: { stages: true }
      });
      if (milestone) {
        const totalStageWeight = milestone.stages.reduce((sum, s) => sum + s.weight, 0);
        const newMsProgress = totalStageWeight > 0
          ? milestone.stages.reduce((sum, s) => sum + (s.progress * (s.weight / 100)), 0)
          : milestone.stages.length > 0
          ? milestone.stages.reduce((sum, s) => sum + s.progress, 0) / milestone.stages.length
          : 0;
        const newMsApprovedProgress = totalStageWeight > 0
          ? milestone.stages.reduce((sum, s) => sum + (s.approvedProgress * (s.weight / 100)), 0)
          : milestone.stages.length > 0
          ? milestone.stages.reduce((sum, s) => sum + s.approvedProgress, 0) / milestone.stages.length
          : 0;
        await prisma.milestone.update({
          where: { id: milestone.id },
          data: {
            progress: parseFloat(newMsProgress.toFixed(2)),
            approvedProgress: parseFloat(newMsApprovedProgress.toFixed(2))
          }
        });

        const allMilestones = await prisma.milestone.findMany({ where: { projectId: milestone.projectId } });
        const totalMsWeight = allMilestones.reduce((sum, m) => sum + (m.weight || 0), 0);
        const newProjectProgress = totalMsWeight > 0
          ? allMilestones.reduce((sum, m) => sum + ((m.progress || 0) * ((m.weight || 0) / 100)), 0)
          : allMilestones.length > 0
          ? allMilestones.reduce((sum, m) => sum + (m.progress || 0), 0) / allMilestones.length
          : 0;
        await prisma.project.update({
          where: { id: milestone.projectId },
          data: { progress: parseFloat(newProjectProgress.toFixed(2)) }
        });
      }

      res.json(maskEntity(stage, role));
    } catch (e) {
      res.status(500).json({ error: "Failed to approve stage progress" });
    }
  });

  // Helper to recalculate stage and project costs from StageCostLineItem entries
  async function recalculateStageCosts(stageId: string) {
    const lineItems = await prisma.stageCostLineItem.findMany({ where: { stageId } });
    
    const estByCategory: Record<string, number> = {
      MATERIALS: 0, MANPOWER: 0, EQUIPMENT: 0, SUBCONTRACTOR: 0, TRANSPORTATION: 0, OVERHEAD: 0, OTHER: 0
    };
    const actByCategory: Record<string, number> = {
      MATERIALS: 0, MANPOWER: 0, EQUIPMENT: 0, SUBCONTRACTOR: 0, TRANSPORTATION: 0, OVERHEAD: 0, OTHER: 0
    };

    lineItems.forEach(item => {
      const cat = (item.category || "OTHER").toUpperCase();
      const amount = (item.quantity || 0) * (item.unitPrice || 0);
      const targetCat = estByCategory.hasOwnProperty(cat) ? cat : "OTHER";
      if (item.isActual) {
        actByCategory[targetCat] += amount;
      } else {
        estByCategory[targetCat] += amount;
      }
    });

    const totalAct = Object.values(actByCategory).reduce((a, b) => a + b, 0);
    const totalEst = Object.values(estByCategory).reduce((a, b) => a + b, 0);

    const updatedStage = await prisma.stage.update({
      where: { id: stageId },
      data: {
        estMaterials: estByCategory.MATERIALS,
        estManpower: estByCategory.MANPOWER,
        estEquipment: estByCategory.EQUIPMENT,
        estSubcontractor: estByCategory.SUBCONTRACTOR,
        estTransportation: estByCategory.TRANSPORTATION,
        estOverhead: estByCategory.OVERHEAD,
        estOtherCosts: estByCategory.OTHER,

        actMaterials: actByCategory.MATERIALS,
        actManpower: actByCategory.MANPOWER,
        actEquipment: actByCategory.EQUIPMENT,
        actSubcontractor: actByCategory.SUBCONTRACTOR,
        actTransportation: actByCategory.TRANSPORTATION,
        actOverhead: actByCategory.OVERHEAD,
        actOtherCosts: actByCategory.OTHER,

        actualCost: totalAct,
        ...(totalEst > 0 ? { estimatedValue: totalEst } : {})
      },
      include: {
        milestone: true
      }
    });

    // Roll up to Milestone & Project
    if (updatedStage.milestone) {
      const projectId = updatedStage.milestone.projectId;
      const allStages = await prisma.stage.findMany({
        where: { milestone: { projectId } }
      });
      const projAct = allStages.reduce((sum, s) => sum + (s.actualCost || 0), 0);
      const projEst = allStages.reduce((sum, s) => sum + (s.estimatedValue || 0), 0);

      await prisma.project.update({
        where: { id: projectId },
        data: {
          actualCost: projAct,
          ...(projEst > 0 ? { estimatedCost: projEst } : {})
        }
      });

      const msStages = allStages.filter(s => s.milestoneId === updatedStage.milestoneId);
      const msAct = msStages.reduce((sum, s) => sum + (s.actualCost || 0), 0);
      const msEst = msStages.reduce((sum, s) => sum + (s.estimatedValue || 0), 0);
      await prisma.milestone.update({
        where: { id: updatedStage.milestoneId },
        data: {
          actualCost: msAct,
          ...(msEst > 0 ? { estimatedCost: msEst } : {})
        }
      });
    }

    return updatedStage;
  }

  // Create Stage directly via POST /api/stages
  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { 
        milestoneId, name, description, plannedStartDate, plannedEndDate,
        estimatedValue, actualCost, weight,
        estMaterials, estManpower, estEquipment, estSubcontractor, estTransportation, estOverhead, estOtherCosts
      } = req.body;

      if (!milestoneId) {
        return res.status(400).json({ error: "milestoneId is required" });
      }

      const otherStages = await prisma.stage.findMany({
        where: { milestoneId }
      });
      const currentTotalWeight = otherStages.reduce((sum, s) => sum + s.weight, 0);
      const newWeight = parseFloat(weight || 0);
      if (currentTotalWeight + newWeight > 100) {
        return res.status(400).json({ error: `Validation Blocked: The sum of stage weights (${(currentTotalWeight + newWeight).toFixed(1)}%) cannot exceed 100% per milestone.` });
      }

      const code = await generateCode("STG", "Stage");
      const stage = await prisma.stage.create({
        data: {
          code,
          milestoneId,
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
        `Created Stage ${stage.name} (Code: ${code}, Weight: ${stage.weight}%, Value: SAR ${stage.estimatedValue})`,
        role
      );

      res.status(201).json(stage);
    } catch (e: any) {
      console.error("Failed to create stage:", e);
      res.status(500).json({ error: "Failed to create stage" });
    }
  });

  // Stage Cost Line Items Endpoints
  router.get("/:id/line-items", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const items = await prisma.stageCostLineItem.findMany({
        where: { stageId: req.params.id },
        orderBy: { createdAt: "desc" }
      });
      res.json(maskEntity(items, role));
    } catch (e) {
      res.status(500).json({ error: "Failed to fetch stage line items" });
    }
  });

  router.post("/:id/line-items", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { category, isActual, itemName, unit, quantity, unitPrice } = req.body;
      if (!itemName) {
        return res.status(400).json({ error: "Item name is required" });
      }

      const validCategories = ["MATERIALS", "MANPOWER", "EQUIPMENT", "SUBCONTRACTOR", "TRANSPORTATION", "OVERHEAD", "OTHER"];
      const upperCat = (category || "OTHER").toUpperCase();
      const finalCategory = validCategories.includes(upperCat) ? upperCat : "OTHER";

      const lineItem = await prisma.stageCostLineItem.create({
        data: {
          stageId: req.params.id,
          category: finalCategory,
          isActual: Boolean(isActual),
          itemName,
          unit: unit || "unit",
          quantity: parseFloat(quantity) || 1,
          unitPrice: parseFloat(unitPrice) || 0
        }
      });

      // Recalculate parent stage and project costs automatically
      await recalculateStageCosts(req.params.id);

      res.status(201).json(lineItem);
    } catch (e: any) {
      console.error("Failed to add line item:", e);
      res.status(500).json({ error: "Failed to add stage cost line item" });
    }
  });

  router.delete("/:stageId/line-items/:itemId", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "projects", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      await prisma.stageCostLineItem.delete({
        where: { id: req.params.itemId }
      });

      await recalculateStageCosts(req.params.stageId);

      res.json({ success: true });
    } catch (e: any) {
      console.error("Failed to delete line item:", e);
      res.status(500).json({ error: "Failed to delete stage cost line item" });
    }
  });

export default router;
