DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM "PurchaseOrder" WHERE "requisitionId" IS NOT NULL AND status NOT IN ('CANCELLED','REJECTED') GROUP BY "requisitionId" HAVING count(*)>1) THEN
   RAISE EXCEPTION 'Resolve duplicate active requisition purchase orders before migration';
 END IF;
 CREATE UNIQUE INDEX IF NOT EXISTS active_requisition_po ON "PurchaseOrder"("requisitionId")
 WHERE "requisitionId" IS NOT NULL AND status NOT IN ('CANCELLED','REJECTED');
END $$;
