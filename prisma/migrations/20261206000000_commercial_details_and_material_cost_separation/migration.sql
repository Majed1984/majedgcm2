-- Forward-only: preserve the applied M1-M22 SQL and all journal entries.
ALTER TABLE "Proposal" ADD COLUMN "targetMargin" DOUBLE PRECISION;
ALTER TABLE "Proposal" ADD COLUMN "deliverables" TEXT;
ALTER TABLE "Proposal" ADD COLUMN "notes" TEXT;
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_targetMargin_range" CHECK ("targetMargin" IS NULL OR ("targetMargin" >= 0 AND "targetMargin" <= 100));

-- SMR approvals reserve budget; they are not goods, invoices, or incurred expenses.
-- Preserve each corrected operational cost's preimage for review.
INSERT INTO "AuditLog" (id, code, action, entity, "entityId", details, "createdAt")
SELECT md5('M23-SMR-' || c.id), 'M23-SMR-' || c.id, 'COMMITMENT_RECLASSIFIED', 'ProjectCost', c.id,
       json_build_object('migration','M23','before',row_to_json(c),'actualCostAfter',0)::text, CURRENT_TIMESTAMP
FROM "ProjectCost" c JOIN "SiteMaterialRequisition" r ON r.code=c."sourceKey" AND r."projectId"=c."projectId"
WHERE c."sourceModule"='SMR' AND c.description LIKE 'Budget Commitment for SMR %' AND c."actualCost" <> 0
ON CONFLICT (code) DO NOTHING;
UPDATE "ProjectCost" c SET "actualCost"=0, "updatedAt"=CURRENT_TIMESTAMP
FROM "SiteMaterialRequisition" r WHERE r.code=c."sourceKey" AND r."projectId"=c."projectId"
AND c."sourceModule"='SMR' AND c.description LIKE 'Budget Commitment for SMR %' AND c."actualCost" <> 0;

-- Restore stage provenance for previously billed department-originated SMRs.
UPDATE "ProjectCost" c SET "stageId"=r."stageId", "updatedAt"=CURRENT_TIMESTAMP
FROM "VendorBill" b JOIN "PurchaseOrder" p ON p.id=b."poId"
JOIN "SiteMaterialRequisition" r ON r.id=p."requisitionId"
WHERE c."sourceModule"='PROCUREMENT' AND c."sourceKey"='PROC-VB-' || b.id
AND c."projectId"=r."projectId" AND c."stageId" IS NULL AND r."stageId" IS NOT NULL;

-- Rebuild operational caches from the cost ledger and actual cost lines, never journals.
UPDATE "Stage" s SET "actMaterials"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id AND UPPER(c.category) IN ('MATERIALS','MATERIAL')),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true AND UPPER(l.category)='MATERIALS'),0);
UPDATE "Stage" s SET "actManpower"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id AND UPPER(c.category) IN ('MANPOWER')),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true AND UPPER(l.category)='MANPOWER'),0);
UPDATE "Stage" s SET "actEquipment"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id AND UPPER(c.category) IN ('EQUIPMENT')),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true AND UPPER(l.category)='EQUIPMENT'),0);
UPDATE "Stage" s SET "actSubcontractor"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id AND UPPER(c.category) IN ('SUBCONTRACTOR')),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true AND UPPER(l.category)='SUBCONTRACTOR'),0);
UPDATE "Stage" s SET "actTransportation"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id AND UPPER(c.category) IN ('TRANSPORTATION')),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true AND UPPER(l.category)='TRANSPORTATION'),0);
UPDATE "Stage" s SET "actOverhead"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id AND UPPER(c.category) IN ('OVERHEAD')),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true AND UPPER(l.category)='OVERHEAD'),0);
UPDATE "Stage" s SET "actOtherCosts"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id AND UPPER(c.category) IN ('OTHER')),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true AND UPPER(l.category)='OTHER'),0);
UPDATE "Stage" s SET "actualCost"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."stageId"=s.id),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l WHERE l."stageId"=s.id AND l."isActual"=true),0);
UPDATE "Milestone" m SET "actualCost"=COALESCE((SELECT SUM(s."actualCost") FROM "Stage" s WHERE s."milestoneId"=m.id),0);
UPDATE "Project" p SET "actualCost"=COALESCE((SELECT SUM(c."actualCost") FROM "ProjectCost" c WHERE c."projectId"=p.id),0)+COALESCE((SELECT SUM(l.quantity*l."unitPrice") FROM "StageCostLineItem" l JOIN "Stage" s ON s.id=l."stageId" JOIN "Milestone" m ON m.id=s."milestoneId" WHERE m."projectId"=p.id AND l."isActual"=true),0);
