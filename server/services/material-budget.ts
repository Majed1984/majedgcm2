import { roundHalala } from '../../src/lib/money';

/** Actuals and outstanding purchase commitments consume budget once, separately. */
async function inputs(db: any, ids: string[]) {
  return Promise.all([
    db.projectCost.findMany({ where: { stageId: { in: ids } } }),
    db.stageCostLineItem.findMany({ where: { stageId: { in: ids }, isActual: true } }),
    db.siteMaterialRequisition.findMany({ where: { stageId: { in: ids }, status: { in: ['APPROVED', 'PO_CREATED'] } }, include: { items: true, purchaseOrders: { include: { vendorBills: { where: { status: { in: ['APPROVED', 'PAID'] }, matchingStatus: 'MATCHED' }, include: { billItems: { include: { poItem: true } } } } } } } }),
  ]);
}
function calculate(costs: any[], lines: any[], requests: any[], excludeSmrCode?: string) {
  const material = (category: string) => ['MATERIAL', 'MATERIALS'].includes(category.toUpperCase());
  const relevant = costs.filter((c: any) => material(c.category));
  const actual = roundHalala(relevant.filter((c: any) => c.sourceModule !== 'SMR' || !c.description.startsWith('Budget Commitment for SMR ')).reduce((sum: number, c: any) => sum + c.actualCost, 0) + lines.filter((c: any) => material(c.category)).reduce((sum: number, c: any) => sum + c.quantity * c.unitPrice, 0));
  // Exclude SMR and MANUAL budget estimates so manual planning costs do not double-count against stage.estMaterials as live PO commitments.
  let commitment = relevant.filter((c: any) => !['SMR', 'MANUAL'].includes(String(c.sourceModule || '').toUpperCase())).reduce((sum: number, c: any) => sum + Math.max(0, c.estimatedCost - c.actualCost), 0);
  for (const request of requests) {
    if (request.code === excludeSmrCode) continue;
    const billed = request.purchaseOrders.flatMap((po: any) => po.vendorBills).flatMap((bill: any) => bill.billItems);
    for (const item of request.items) {
      const quantity = billed.filter((line: any) => line.poItem.requisitionItemId === item.id).reduce((sum: number, line: any) => sum + line.quantityBilled, 0);
      commitment += Math.max(0, item.quantity - quantity) * item.estimatedCost;
    }
  }
  return { materialActualCost: actual, materialCommitment: roundHalala(commitment), materialBudgetExposure: roundHalala(actual + commitment) };
}

export async function materialBudget(db: any, stageId: string, excludeSmrCode?: string) {
  const [costs, lines, requests] = await inputs(db, [stageId]);
  return calculate(costs, lines, requests, excludeSmrCode);
}

export async function projectMaterialBudget(db: any, projectId: string, excludeSmrCode?: string) {
  const [costs, lines, requests] = await Promise.all([
    db.projectCost.findMany({ where: { projectId } }),
    db.stageCostLineItem.findMany({ where: { stage: { milestone: { projectId } }, isActual: true } }),
    db.siteMaterialRequisition.findMany({
      where: { projectId, status: { in: ['APPROVED', 'PO_CREATED'] } },
      include: {
        items: true,
        purchaseOrders: {
          include: {
            vendorBills: {
              where: { status: { in: ['APPROVED', 'PAID'] }, matchingStatus: 'MATCHED' },
              include: { billItems: { include: { poItem: true } } },
            },
          },
        },
      },
    }),
  ]);
  return calculate(costs, lines, requests, excludeSmrCode);
}

export async function enrichMaterialBudgets(db: any, projects: any[]) {
  const stages = projects.flatMap(project => (project.milestones || []).flatMap((m: any) => m.stages || []));
  if (!stages.length) return;
  const [costs, lines, requests] = await inputs(db, stages.map(stage => stage.id));
  for (const stage of stages) {
    Object.assign(stage, calculate(costs.filter((c: any) => c.stageId === stage.id), lines.filter((c: any) => c.stageId === stage.id), requests.filter((r: any) => r.stageId === stage.id)));
    stage.actMaterials = stage.materialActualCost;
  }
}
