-- Forward-only: preserve the applied M1-M22 SQL and all journal entries.
-- Fail before schema/data writes when legacy manual actuals have no ledger provenance.
DO $$ BEGIN
  IF EXISTS (
    WITH costs AS (SELECT "stageId", SUM(CASE WHEN UPPER(category) IN ('MATERIALS','MATERIAL') THEN "actualCost" ELSE 0 END) AS "MATERIALS", SUM(CASE WHEN UPPER(category) IN ('MATERIALS','MATERIAL') THEN CASE WHEN "sourceModule"='SMR' AND description LIKE 'Budget Commitment for SMR %' THEN "estimatedCost" ELSE "actualCost" END ELSE 0 END) AS "MATERIALS_legacy", SUM(CASE WHEN UPPER(category) IN ('MANPOWER') THEN "actualCost" ELSE 0 END) AS "MANPOWER", SUM(CASE WHEN UPPER(category) IN ('MANPOWER') THEN CASE WHEN "sourceModule"='SMR' AND description LIKE 'Budget Commitment for SMR %' THEN "estimatedCost" ELSE "actualCost" END ELSE 0 END) AS "MANPOWER_legacy", SUM(CASE WHEN UPPER(category) IN ('EQUIPMENT') THEN "actualCost" ELSE 0 END) AS "EQUIPMENT", SUM(CASE WHEN UPPER(category) IN ('EQUIPMENT') THEN CASE WHEN "sourceModule"='SMR' AND description LIKE 'Budget Commitment for SMR %' THEN "estimatedCost" ELSE "actualCost" END ELSE 0 END) AS "EQUIPMENT_legacy", SUM(CASE WHEN UPPER(category) IN ('SUBCONTRACTOR') THEN "actualCost" ELSE 0 END) AS "SUBCONTRACTOR", SUM(CASE WHEN UPPER(category) IN ('SUBCONTRACTOR') THEN CASE WHEN "sourceModule"='SMR' AND description LIKE 'Budget Commitment for SMR %' THEN "estimatedCost" ELSE "actualCost" END ELSE 0 END) AS "SUBCONTRACTOR_legacy", SUM(CASE WHEN UPPER(category) IN ('TRANSPORTATION') THEN "actualCost" ELSE 0 END) AS "TRANSPORTATION", SUM(CASE WHEN UPPER(category) IN ('TRANSPORTATION') THEN CASE WHEN "sourceModule"='SMR' AND description LIKE 'Budget Commitment for SMR %' THEN "estimatedCost" ELSE "actualCost" END ELSE 0 END) AS "TRANSPORTATION_legacy", SUM(CASE WHEN UPPER(category) IN ('OVERHEAD') THEN "actualCost" ELSE 0 END) AS "OVERHEAD", SUM(CASE WHEN UPPER(category) IN ('OVERHEAD') THEN CASE WHEN "sourceModule"='SMR' AND description LIKE 'Budget Commitment for SMR %' THEN "estimatedCost" ELSE "actualCost" END ELSE 0 END) AS "OVERHEAD_legacy", SUM(CASE WHEN UPPER(category) IN ('OTHER') THEN "actualCost" ELSE 0 END) AS "OTHER", SUM(CASE WHEN UPPER(category) IN ('OTHER') THEN CASE WHEN "sourceModule"='SMR' AND description LIKE 'Budget Commitment for SMR %' THEN "estimatedCost" ELSE "actualCost" END ELSE 0 END) AS "OTHER_legacy" FROM "ProjectCost" WHERE "stageId" IS NOT NULL GROUP BY "stageId"),
    lines AS (SELECT "stageId", SUM(CASE WHEN UPPER(category) IN ('MATERIALS','MATERIAL') THEN quantity*"unitPrice" ELSE 0 END) AS "MATERIALS", SUM(CASE WHEN UPPER(category) IN ('MANPOWER') THEN quantity*"unitPrice" ELSE 0 END) AS "MANPOWER", SUM(CASE WHEN UPPER(category) IN ('EQUIPMENT') THEN quantity*"unitPrice" ELSE 0 END) AS "EQUIPMENT", SUM(CASE WHEN UPPER(category) IN ('SUBCONTRACTOR') THEN quantity*"unitPrice" ELSE 0 END) AS "SUBCONTRACTOR", SUM(CASE WHEN UPPER(category) IN ('TRANSPORTATION') THEN quantity*"unitPrice" ELSE 0 END) AS "TRANSPORTATION", SUM(CASE WHEN UPPER(category) IN ('OVERHEAD') THEN quantity*"unitPrice" ELSE 0 END) AS "OVERHEAD", SUM(CASE WHEN UPPER(category) IN ('OTHER') THEN quantity*"unitPrice" ELSE 0 END) AS "OTHER" FROM "StageCostLineItem" WHERE "isActual"=true GROUP BY "stageId")
    SELECT 1 FROM "Stage" s LEFT JOIN costs c ON c."stageId"=s.id LEFT JOIN lines l ON l."stageId"=s.id WHERE
    (s."actMaterials" <> 0 AND ABS(s."actMaterials"-(COALESCE(c."MATERIALS",0)+COALESCE(l."MATERIALS",0)))>0.005 AND ABS(s."actMaterials"-(COALESCE(c."MATERIALS_legacy",0)+COALESCE(l."MATERIALS",0)))>0.005)
    OR (s."actManpower" <> 0 AND ABS(s."actManpower"-(COALESCE(c."MANPOWER",0)+COALESCE(l."MANPOWER",0)))>0.005 AND ABS(s."actManpower"-(COALESCE(c."MANPOWER_legacy",0)+COALESCE(l."MANPOWER",0)))>0.005)
    OR (s."actEquipment" <> 0 AND ABS(s."actEquipment"-(COALESCE(c."EQUIPMENT",0)+COALESCE(l."EQUIPMENT",0)))>0.005 AND ABS(s."actEquipment"-(COALESCE(c."EQUIPMENT_legacy",0)+COALESCE(l."EQUIPMENT",0)))>0.005)
    OR (s."actSubcontractor" <> 0 AND ABS(s."actSubcontractor"-(COALESCE(c."SUBCONTRACTOR",0)+COALESCE(l."SUBCONTRACTOR",0)))>0.005 AND ABS(s."actSubcontractor"-(COALESCE(c."SUBCONTRACTOR_legacy",0)+COALESCE(l."SUBCONTRACTOR",0)))>0.005)
    OR (s."actTransportation" <> 0 AND ABS(s."actTransportation"-(COALESCE(c."TRANSPORTATION",0)+COALESCE(l."TRANSPORTATION",0)))>0.005 AND ABS(s."actTransportation"-(COALESCE(c."TRANSPORTATION_legacy",0)+COALESCE(l."TRANSPORTATION",0)))>0.005)
    OR (s."actOverhead" <> 0 AND ABS(s."actOverhead"-(COALESCE(c."OVERHEAD",0)+COALESCE(l."OVERHEAD",0)))>0.005 AND ABS(s."actOverhead"-(COALESCE(c."OVERHEAD_legacy",0)+COALESCE(l."OVERHEAD",0)))>0.005)
    OR (s."actOtherCosts" <> 0 AND ABS(s."actOtherCosts"-(COALESCE(c."OTHER",0)+COALESCE(l."OTHER",0)))>0.005 AND ABS(s."actOtherCosts"-(COALESCE(c."OTHER_legacy",0)+COALESCE(l."OTHER",0)))>0.005)
  ) THEN
    RAISE EXCEPTION 'M23 requires reconciliation: register/review legacy stage actual costs in the project cost ledger before migration';
  END IF;
END $$;

ALTER TABLE "Proposal" ADD COLUMN "targetMargin" DOUBLE PRECISION;
ALTER TABLE "Proposal" ADD COLUMN "deliverables" TEXT;
ALTER TABLE "Proposal" ADD COLUMN "notes" TEXT;
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_targetMargin_range" CHECK ("targetMargin" IS NULL OR ("targetMargin" >= 0 AND "targetMargin" <= 100));

-- SMR approvals reserve budget; they are not goods, invoices, or incurred expenses.
-- Preserve each corrected operational cost's preimage for review.
INSERT INTO "AuditLog" (id, code, action, entity, "entityId", details, "createdAt")
SELECT md5('M23-SMR-' || c.id), 'M23-SMR-' || c.id, 'COMMITMENT_RECLASSIFIED', 'MigrationCostSnapshot', 'M23-' || c.id,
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

CREATE INDEX IF NOT EXISTS "ProjectCost_stageId_idx" ON "ProjectCost"("stageId");
CREATE INDEX IF NOT EXISTS "ProjectCost_projectId_idx" ON "ProjectCost"("projectId");
CREATE INDEX IF NOT EXISTS "StageCostLineItem_stageId_idx" ON "StageCostLineItem"("stageId");

-- Rebuild operational caches from the cost ledger and actual cost lines, never journals.
INSERT INTO "AuditLog" (id,code,action,entity,"entityId",details,"createdAt")
SELECT md5('M23-Stage-'||r.id), 'M23-Stage-'||r.id, 'CACHE_PREIMAGE', 'MigrationCacheSnapshot', 'M23-Stage-'||r.id,
json_build_object('migration','M23','table','Stage','before',row_to_json(r))::text, CURRENT_TIMESTAMP FROM "Stage" r ON CONFLICT (code) DO NOTHING;
INSERT INTO "AuditLog" (id,code,action,entity,"entityId",details,"createdAt")
SELECT md5('M23-Milestone-'||r.id), 'M23-Milestone-'||r.id, 'CACHE_PREIMAGE', 'MigrationCacheSnapshot', 'M23-Milestone-'||r.id,
json_build_object('migration','M23','table','Milestone','before',row_to_json(r))::text, CURRENT_TIMESTAMP FROM "Milestone" r ON CONFLICT (code) DO NOTHING;
INSERT INTO "AuditLog" (id,code,action,entity,"entityId",details,"createdAt")
SELECT md5('M23-Project-'||r.id), 'M23-Project-'||r.id, 'CACHE_PREIMAGE', 'MigrationCacheSnapshot', 'M23-Project-'||r.id,
json_build_object('migration','M23','table','Project','before',row_to_json(r))::text, CURRENT_TIMESTAMP FROM "Project" r ON CONFLICT (code) DO NOTHING;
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
