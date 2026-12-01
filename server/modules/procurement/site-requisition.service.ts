import { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma, logAudit, withSerializableTransaction } from "../../utils";

export interface CreateRequisitionItemDto {
  materialId?: string;
  description: string;
  quantity: number;
  unit?: string;
  estimatedCost: number;
}

export interface CreateRequisitionDto {
  projectId: string;
  stageId?: string;
  requestedBy: string;
  requiredDate?: Date | string;
  notes?: string;
  status?: string;
  items: CreateRequisitionItemDto[];
}

export type RequisitionItemInput = CreateRequisitionItemDto;
export type CreateRequisitionInput = CreateRequisitionDto;

export interface BudgetValidationResult {
  isValid: boolean;
  estMaterialsBudget: number;
  currentlyCommitted: number;
  requestedAmount: number;
  availableBudget: number;
  errorMessage?: string;
}

export class SiteRequisitionService {
  constructor(private readonly prisma: PrismaClient = defaultPrisma) {}

  /**
   * Generates next code sequence for SMR
   */
  public async getNextRequisitionCode(): Promise<string> {
    const seq = await this.prisma.numberingSequence.upsert({
      where: { recordType: "SiteMaterialRequisition" },
      update: { sequence: { increment: 1 } },
      create: {
        recordType: "SiteMaterialRequisition",
        prefix: "SMR",
        year: new Date().getFullYear(),
        sequence: 1,
      },
    });

    const padded = String(seq.sequence).padStart(6, "0");
    return `${seq.prefix}-${seq.year}-${padded}`;
  }

  /**
   * Static alias for code generation
   */
  public static async generateSmrCode(): Promise<string> {
    return new SiteRequisitionService().getNextRequisitionCode();
  }

  /**
   * Creates an SMR with items
   */
  public async createRequisition(dto: CreateRequisitionDto & { code?: string }, autoSubmit: boolean = true) {
    if (!dto.items || dto.items.length === 0) {
      throw new Error("Requisition must include at least one material line item.");
    }

    const code = (dto as any).code || await this.getNextRequisitionCode();
    const requiredDate = dto.requiredDate ? new Date(dto.requiredDate) : new Date();
    const targetStatus = dto.status || (autoSubmit ? "PENDING_APPROVAL" : "DRAFT");

    return this.prisma.siteMaterialRequisition.create({
      data: {
        code,
        projectId: dto.projectId,
        stageId: dto.stageId || null,
        requestedBy: dto.requestedBy,
        requiredDate,
        notes: dto.notes || null,
        status: targetStatus,
        items: {
          create: dto.items.map((item) => ({
            materialId: item.materialId || null,
            description: item.description,
            quantity: item.quantity,
            unit: item.unit || "PCS",
            estimatedCost: Number((item.estimatedCost || 0).toFixed(2)),
          })),
        },
      },
      include: {
        items: true,
        project: true,
        stage: true,
      },
    });
  }

  /**
   * Static delegate for createRequisition
   */
  public static async createRequisition(
    dto: CreateRequisitionDto & { code?: string },
    autoSubmit: boolean = true
  ) {
    return new SiteRequisitionService().createRequisition(dto, autoSubmit);
  }

  /**
   * Validates whether the requisition amount falls within the Stage's estimated materials budget
   */
  public static async validateBudget(
    requisitionId: string
  ): Promise<BudgetValidationResult> {
    const requisition = await defaultPrisma.siteMaterialRequisition.findUnique({
      where: { id: requisitionId },
      include: { items: true, stage: true },
    });

    if (!requisition) {
      throw new Error(`Requisition with ID ${requisitionId} not found.`);
    }

    if (!requisition.stageId || !requisition.stage) {
      const requested = requisition.items.reduce(
        (sum, it) => sum + (it.quantity > 0 ? it.quantity * it.estimatedCost : it.estimatedCost || 0),
        0
      );
      return {
        isValid: true,
        estMaterialsBudget: 0,
        currentlyCommitted: 0,
        requestedAmount: requested,
        availableBudget: 0,
      };
    }

    const stage = requisition.stage;
    const estMaterialsBudget = Number(stage.estMaterials || 0);

    const existingCosts = await defaultPrisma.projectCost.aggregate({
      where: {
        projectId: requisition.projectId,
        stageId: stage.id,
        category: "Materials",
        NOT: { sourceModule: "SMR" },
      },
      _sum: { estimatedCost: true },
    });

    const currentCommitted = (existingCosts._sum.estimatedCost || 0) + Number(stage.actMaterials || 0);
    const availableBudget = estMaterialsBudget - currentCommitted;

    const requestedAmount = requisition.items.reduce(
      (sum, it) => sum + (it.quantity > 0 ? it.quantity * it.estimatedCost : it.estimatedCost || 0),
      0
    );

    const isValid = requestedAmount <= availableBudget + 0.001;
    let errorMessage: string | undefined;
    if (!isValid) {
      errorMessage = `Budget Exceeded: Budget overrun: Requested materials cost (SAR ${requestedAmount.toFixed(2)}) exceeds available stage material budget (SAR ${availableBudget.toFixed(2)}). Allocated: SAR ${estMaterialsBudget.toFixed(2)}, Committed: SAR ${currentCommitted.toFixed(2)}.`;
    }

    return {
      isValid,
      estMaterialsBudget,
      currentlyCommitted: currentCommitted,
      requestedAmount,
      availableBudget,
      errorMessage,
    };
  }

  /**
   * Approves SMR after verifying Separation of Duties (SoD), valid transition, and remaining stage material budget.
   * Commits budget by logging a ProjectCost commitment entry and updating stage actuals.
   */
  public async approveRequisition(
    requisitionId: string,
    approverActor: string | { id?: string; email?: string; name?: string; role?: string } = "Procurement Manager"
  ) {
    let approvedCode = "";
    const approverName =
      typeof approverActor === "string"
        ? approverActor
        : approverActor.email || approverActor.name || approverActor.id || approverActor.role || "Procurement Manager";

    const updated = await this.prisma.$transaction(
      async (tx) => {
        await tx.siteMaterialRequisition.updateMany({ where: { id: requisitionId }, data: { updatedAt: new Date() } });
        const requisition = await tx.siteMaterialRequisition.findUnique({
          where: { id: requisitionId },
          include: { items: true, stage: true },
        });

        if (!requisition) {
          throw new Error(`SiteMaterialRequisition with ID '${requisitionId}' not found.`);
        }

        if (requisition.status === "REJECTED" || requisition.status === "CANCELLED") {
          throw new Error(
            `INVALID_TRANSITION: Cannot approve requisition '${requisition.code}' from terminal status '${requisition.status}'.`
          );
        }

        // Separation of Duties (SoD): Requester cannot approve their own requisition
        if (requisition.requestedBy) {
          const reqBy = requisition.requestedBy.trim().toLowerCase();
          const candidateIdentifiers: string[] = [];
          if (typeof approverActor === "string") {
            candidateIdentifiers.push(approverActor.trim().toLowerCase());
          } else if (approverActor && typeof approverActor === "object") {
            if (approverActor.id) candidateIdentifiers.push(String(approverActor.id).trim().toLowerCase());
            if (approverActor.email) candidateIdentifiers.push(String(approverActor.email).trim().toLowerCase());
            if (approverActor.name) candidateIdentifiers.push(String(approverActor.name).trim().toLowerCase());
          }
          if (
            reqBy &&
            reqBy !== "system" &&
            candidateIdentifiers.some((idStr) => idStr && (idStr === reqBy || reqBy.includes(`<${idStr}>`) || reqBy.includes(`[id:${idStr}]`)))
          ) {
            throw new Error(
              `SOD_VIOLATION: Separation of Duties prohibits user '${approverName}' from approving their own Site Material Requisition (${requisition.code}).`
            );
          }
        }

        if (requisition.status === "APPROVED" || requisition.status === "PO_CREATED") {
          return requisition;
        }

        approvedCode = requisition.code;

        const totalRequestedCost = requisition.items.reduce(
          (sum, item) => sum + (item.quantity > 0 ? item.quantity * item.estimatedCost : item.estimatedCost || 0),
          0
        );

        // Verify stage budget allocation if linked to a stage
        if (requisition.stageId && requisition.stage) {
          const stage = requisition.stage;
          const allocatedMaterialsBudget = stage.estMaterials || 0;

          // Sum existing material costs/commitments for this stage
          const existingCosts = await tx.projectCost.aggregate({
            where: {
              projectId: requisition.projectId,
              stageId: stage.id,
              category: "Materials",
              NOT: { sourceModule: "SMR" },
            },
            _sum: { estimatedCost: true },
          });

          const currentCommitted = (existingCosts._sum.estimatedCost || 0) + Number(stage.actMaterials || 0);
          const availableBudget = allocatedMaterialsBudget - currentCommitted;

          if (totalRequestedCost > availableBudget + 0.001) {
            throw new Error(
              `Budget Exceeded: Budget overrun: Requested materials cost (SAR ${totalRequestedCost.toFixed(2)}) ` +
              `exceeds available stage material budget (SAR ${availableBudget.toFixed(2)}). ` +
              `Allocated: SAR ${allocatedMaterialsBudget.toFixed(2)}, Committed: SAR ${currentCommitted.toFixed(2)}.`
            );
          }

          // Keep stage actual material commitment updated
          await tx.stage.update({
            where: { id: requisition.stageId },
            data: {
              actMaterials: { increment: totalRequestedCost },
            },
          });
        }

        const projectOrigin = await tx.projectRequisition.findUnique({ where: { materialId: requisition.id }, select: { id: true } });
        // Record commitment in ProjectCost
        await tx.projectCost.create({
          data: {
            code: `COST-SMR-${requisition.code}`,
            projectId: requisition.projectId,
            stageId: requisition.stageId,
            category: "Materials",
            description: `Budget Commitment for SMR ${requisition.code}`,
            quantity: 1,
            unit: "LOT",
            unitCost: totalRequestedCost,
            estimatedCost: totalRequestedCost,
            actualCost: projectOrigin ? 0 : totalRequestedCost,
            sourceModule: "SMR",
            sourceKey: requisition.code,
            notes: `Approved by user ${approverName} on ${new Date().toISOString()}`,
          },
        });

        // Update SMR status
        return tx.siteMaterialRequisition.update({
          where: { id: requisitionId },
          data: {
            status: "APPROVED",
            updatedAt: new Date(),
          },
          include: { items: true, stage: true, project: true },
        });
      },
      { timeout: 15000 }
    );

    if (approvedCode) {
      try {
        await logAudit(
          "APPROVE",
          "SiteMaterialRequisition",
          requisitionId,
          `Approved Site Material Requisition ${approvedCode} within authorized stage material budget.`,
          approverActor
        );
      } catch (err) {
        console.warn("[SiteRequisitionService] Non-critical audit log error:", err);
      }
    }

    return updated;
  }

  /**
   * Static delegate for approveRequisition
   */
  public static async approveRequisition(
    requisitionId: string,
    approverActor: string | { id?: string; email?: string; name?: string; role?: string } = "Procurement Manager"
  ) {
    return new SiteRequisitionService().approveRequisition(requisitionId, approverActor);
  }

  /**
   * Locks and commits stage budget upon Purchase Order creation from an approved SMR
   */
  public static async createPurchaseOrderFromRequisition(params: {
    requisitionId: string;
    supplierName: string;
    role?: string;
  }) {
    const { requisitionId, supplierName, role = "Procurement Manager" } = params;

    return withSerializableTransaction(async (tx) => {
      // Serialize issuance on this request; a retry must return the original PO.
      await tx.siteMaterialRequisition.updateMany({ where: { id: requisitionId }, data: { updatedAt: new Date() } });
      const requisition = await tx.siteMaterialRequisition.findUnique({
        where: { id: requisitionId },
        include: { items: true, purchaseOrders: { include: { items: true } } },
      });
      if (!requisition) throw new Error(`Requisition ${requisitionId} not found.`);
      const activeOrders = requisition.purchaseOrders.filter((order: any) => !["CANCELLED", "REJECTED"].includes(order.status));
      if (activeOrders.length) {
        if (activeOrders.length === 1 && activeOrders[0].supplierName === supplierName) return activeOrders[0];
        throw new Error("Cannot create Purchase Order: this requisition already has an active order with different terms.");
      }
      if (requisition.status !== "APPROVED") {
        throw new Error(`Cannot create Purchase Order: Requisition is in '${requisition.status}' status (must be 'APPROVED').`);
      }
      const totalAmount = requisition.items.reduce((sum: number, item: any) => sum + (item.quantity > 0 ? item.quantity * item.estimatedCost : item.estimatedCost || 0), 0);
      const year = new Date().getFullYear();
      let poCode: string;
      do {
        const sequence = await tx.numberingSequence.upsert({
          where: { recordType: "PurchaseOrder" },
          update: { sequence: { increment: 1 } },
          create: { recordType: "PurchaseOrder", prefix: "PO", year, sequence: 1 },
        });
        poCode = `PO-${year}-${String(sequence.sequence).padStart(6, "0")}`;
      } while (await tx.purchaseOrder.findUnique({ where: { code: poCode }, select: { id: true } }));
      const po = await tx.purchaseOrder.create({
        data: {
          code: poCode,
          projectId: requisition.projectId, requisitionId: requisition.id, supplierName,
          status: "APPROVED", totalAmount,
          items: { create: requisition.items.map((item: any) => ({ requisitionItemId: item.id, description: item.description, quantity: item.quantity, unitPrice: item.estimatedCost, receivedQuantity: 0 })) },
        },
        include: { items: true },
      });
      await tx.siteMaterialRequisition.update({ where: { id: requisitionId }, data: { status: "PO_CREATED" } });
      await logAudit("CREATE", "PurchaseOrder", po.id, `Issued PO ${po.code} from approved SMR ${requisition.code} for SAR ${totalAmount.toLocaleString()} to ${supplierName}.`, role, tx);
      return po;
    });
  }

  /**
   * Rejects or Cancels an SMR and performs an atomic rollback of any
   * committed ProjectCost records and Stage actual materials to prevent phantom budget locking.
   */
  public async rejectOrCancelRequisition(
    requisitionId: string,
    action: "REJECT" | "CANCEL" | "REJECTED" | "CANCELLED",
    reason: string = "No reason provided"
  ) {
    const normAction = (action === "REJECTED" || action === "REJECT") ? "REJECT" : "CANCEL";
    let smrCode = "";
    let totalReleased = 0;

    const result = await this.prisma.$transaction(
      async (tx) => {
        const requisition = await tx.siteMaterialRequisition.findUnique({
          where: { id: requisitionId },
          include: { items: true, stage: true, purchaseOrders: true },
        });

        if (!requisition) {
          throw new Error(`SiteMaterialRequisition '${requisitionId}' not found.`);
        }

        // If PO has already been created, prevent direct SMR cancellation
        const activePOs = (requisition.purchaseOrders || []).filter(
          (po) => po.status !== "CANCELLED" && po.status !== "REJECTED"
        );
        if (activePOs.length > 0) {
          throw new Error(
            `Cannot ${normAction.toLowerCase()} requisition '${requisition.code}' because active Purchase Order(s) exist: ` +
            activePOs.map((p) => p.code).join(", ")
          );
        }

        smrCode = requisition.code;
        const wasCommitted = requisition.status === "APPROVED" || requisition.status === "PO_CREATED";
        totalReleased = requisition.items.reduce(
          (sum, item) => sum + (item.quantity > 0 ? item.quantity * item.estimatedCost : item.estimatedCost || 0),
          0
        );

        // 1. Rollback and delete any linked ProjectCost commitments
        const deletedCosts = await tx.projectCost.deleteMany({
          where: {
            projectId: requisition.projectId,
            sourceModule: "SMR",
            sourceKey: requisition.code,
          },
        });

        // 2. Rollback stage.actMaterials if committed
        if (wasCommitted && requisition.stageId && requisition.stage) {
          const currentAct = Number(requisition.stage.actMaterials || 0);
          const newAct = Math.max(0, Number((currentAct - totalReleased).toFixed(2)));
          await tx.stage.update({
            where: { id: requisition.stageId },
            data: { actMaterials: newAct },
          });
        }

        // 3. Transition status
        const newStatus = normAction === "CANCEL" ? "CANCELLED" : "REJECTED";
        const updatedNotes = requisition.notes
          ? `${requisition.notes}\n[${normAction}ED]: ${reason}`
          : `[${normAction}ED]: ${reason}`;

        const updated = await tx.siteMaterialRequisition.update({
          where: { id: requisitionId },
          data: {
            status: newStatus,
            notes: updatedNotes,
            updatedAt: new Date(),
          },
          include: { items: true, stage: true, project: true },
        });

        return {
          requisition: updated,
          releasedCommitmentCount: deletedCosts.count,
        };
      },
      { timeout: 15000 }
    );

    // Audit log outside transaction
    if (smrCode) {
      try {
        await logAudit(
          "UPDATE",
          "SiteMaterialRequisition",
          requisitionId,
          `${normAction}ED SMR ${smrCode}. Budget committed of SAR ${totalReleased.toLocaleString()} released back to stage allocation. Reason: ${reason}`,
          "Procurement Manager"
        );
      } catch (e) {
        console.warn("[SiteRequisitionService] Non-critical audit log error:", e);
      }
    }

    return result;
  }

  /**
   * Static overload for rejectOrCancelRequisition supporting both argument conventions
   */
  public static async rejectOrCancelRequisition(
    paramsOrId:
      | {
          requisitionId: string;
          action: "REJECT" | "CANCEL" | "REJECTED" | "CANCELLED";
          reason?: string;
          role?: string;
        }
      | string,
    action?: "REJECT" | "CANCEL" | "REJECTED" | "CANCELLED",
    reason?: string
  ) {
    const service = new SiteRequisitionService();
    if (typeof paramsOrId === "object") {
      const res = await service.rejectOrCancelRequisition(
        paramsOrId.requisitionId,
        paramsOrId.action,
        paramsOrId.reason || "No reason provided"
      );
      return res.requisition;
    } else {
      return service.rejectOrCancelRequisition(paramsOrId, action || "REJECT", reason || "No reason provided");
    }
  }
}
