/**
 * Fleet Asset Status Governance & Synchronization Service (Wave F3)
 *
 * Ensures Equipment.status cannot drift out of sync with active assignments or workshop work orders.
 */

export async function assertEquipmentStatusEditable(
  tx: any,
  equipmentId: string,
  nextStatus: string
): Promise<void> {
  if (nextStatus !== "AVAILABLE") return;

  const [activeAssignments, activeWorkOrders] = await Promise.all([
    tx.equipmentAssignment.count({
      where: { equipmentId, status: { in: ["ACTIVE", "Active"] } },
    }),
    tx.equipmentMaintenance.count({
      where: { equipmentId, status: { in: ["IN_PROGRESS", "WAITING_PARTS"] } },
    }),
  ]);

  if (activeAssignments > 0) {
    throw Object.assign(
      new Error(
        "Cannot manually set equipment to AVAILABLE while it has an ACTIVE assignment. Demobilize / return the assignment first."
      ),
      { statusCode: 409, code: "ASSET_STATUS_LOCKED_BY_ACTIVE_RECORD" }
    );
  }
  if (activeWorkOrders > 0) {
    throw Object.assign(
      new Error(
        "Cannot manually set equipment to AVAILABLE while it has an IN_PROGRESS or WAITING_PARTS maintenance work order. Complete or cancel the work order first."
      ),
      { statusCode: 409, code: "ASSET_STATUS_LOCKED_BY_ACTIVE_RECORD" }
    );
  }
}

export async function syncEquipmentDerivedStatus(
  tx: any,
  equipmentId: string
): Promise<string | null> {
  const currentEq = await tx.equipment.findUnique({
    where: { id: equipmentId },
    select: { status: true },
  });
  if (!currentEq || currentEq.status === "OUT_OF_SERVICE") {
    return currentEq?.status ?? null;
  }

  const [activeMaint, activeAssign] = await Promise.all([
    tx.equipmentMaintenance.count({
      where: { equipmentId, status: { in: ["IN_PROGRESS", "WAITING_PARTS"] } },
    }),
    tx.equipmentAssignment.count({
      where: { equipmentId, status: { in: ["ACTIVE", "Active"] } },
    }),
  ]);

  const nextStatus =
    activeMaint > 0 ? "MAINTENANCE" : activeAssign > 0 ? "ASSIGNED" : "AVAILABLE";

  if (nextStatus !== currentEq.status) {
    await tx.equipment.update({
      where: { id: equipmentId },
      data: { status: nextStatus },
    });
  }
  return nextStatus;
}
