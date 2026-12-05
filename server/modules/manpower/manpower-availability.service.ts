export interface WorkerAvailabilityConflict {
  available: boolean;
  source?: "DEPLOYMENT_GROUP" | "FLEET_OPERATOR" | "PROJECT_ASSIGNMENT" | "APPROVED_LEAVE";
  code?: string;
  details?: string;
}

/**
 * Wave M5: Unified 4-Source Cross-Module Worker Availability Guard.
 * Checks atomically inside a Prisma client or transaction whether a worker is already committed to:
 *  1. Another active Manpower DeploymentGroup (`DeploymentGroupWorker`)
 *  2. An active Fleet Equipment assignment as certified operator (`EquipmentAssignment`)
 *  3. An active non-crew direct Project assignment (`WorkerAssignment` on a different project)
 *  4. An overlapping APPROVED LeaveRequest (`LeaveRequest`)
 */
export async function checkWorkerCrossModuleAvailability(
  db: any,
  workerId: string,
  options: {
    excludeDeploymentGroupId?: string | null;
    targetProjectId?: string | null;
    startDate?: Date | null;
    endDate?: Date | null;
  } = {}
): Promise<WorkerAvailabilityConflict> {
  // 1. Active Manpower DeploymentGroup membership
  const activeCrew = await db.deploymentGroupWorker.findFirst({
    where: {
      worker_id: workerId,
      status: "ACTIVE",
      ...(options.excludeDeploymentGroupId ? { deployment_group_id: { not: options.excludeDeploymentGroupId } } : {}),
    },
    include: {
      deployment_group: { select: { id: true, code: true, name: true, status: true } },
    },
  });
  if (activeCrew) {
    return {
      available: false,
      source: "DEPLOYMENT_GROUP",
      code: activeCrew.deployment_group?.code || activeCrew.deployment_group_id,
      details: `Worker is already actively assigned to Deployment Crew ${activeCrew.deployment_group?.code || ""} (${activeCrew.deployment_group?.name || ""}). Use Transfer or Release first.`,
    };
  }

  // 2. Active Fleet Equipment Operator assignment
  const activeFleetOp = await db.equipmentAssignment.findFirst({
    where: {
      operatorWorkerId: workerId,
      status: { in: ["ACTIVE", "Active"] },
    },
    include: {
      equipment: { select: { code: true, name: true } },
      project: { select: { id: true, code: true, title: true } },
    },
  });
  if (activeFleetOp) {
    return {
      available: false,
      source: "FLEET_OPERATOR",
      code: activeFleetOp.equipment?.code || activeFleetOp.id,
      details: `Worker is currently dispatched as active Fleet Operator on ${activeFleetOp.equipment?.code || "equipment"} (${activeFleetOp.equipment?.name || ""})${activeFleetOp.project?.title ? ` at ${activeFleetOp.project.title}` : ""}. Demobilize fleet assignment first.`,
    };
  }

  // 3. Active direct Project WorkerAssignment (different project & no deployment group)
  const activeDirectProj = await db.workerAssignment.findFirst({
    where: {
      worker_id: workerId,
      deployment_group_id: null,
      status: { in: ["ACTIVE", "MOBILIZED"] },
      ...(options.targetProjectId
        ? {
            AND: [
              { OR: [{ projectId: { not: options.targetProjectId } }, { projectId: null }] },
              { OR: [{ project_id: { not: options.targetProjectId } }, { project_id: null }] },
            ],
          }
        : {}),
    },
    include: {
      Project: { select: { code: true, title: true } },
    },
  });
  if (activeDirectProj) {
    return {
      available: false,
      source: "PROJECT_ASSIGNMENT",
      code: activeDirectProj.Project?.code || activeDirectProj.code,
      details: `Worker holds an active direct project placement (${activeDirectProj.Project?.code || activeDirectProj.code}). Release that placement first.`,
    };
  }

  // 4. Overlapping APPROVED LeaveRequest
  const refStart = options.startDate || new Date();
  const refEnd = options.endDate || refStart;
  const overlappingLeave = await db.leaveRequest.findFirst({
    where: {
      workerId,
      status: "APPROVED",
      startDate: { lte: refEnd },
      endDate: { gte: refStart },
    },
    select: { id: true, code: true, leaveType: true, startDate: true, endDate: true },
  });
  if (overlappingLeave) {
    return {
      available: false,
      source: "APPROVED_LEAVE",
      code: overlappingLeave.code,
      details: `Worker is on approved ${overlappingLeave.leaveType} leave (${overlappingLeave.code}: ${new Date(overlappingLeave.startDate).toISOString().slice(0, 10)} to ${new Date(overlappingLeave.endDate).toISOString().slice(0, 10)}).`,
    };
  }

  return { available: true };
}
