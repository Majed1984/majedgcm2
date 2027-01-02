-- M69: Add returnedQuantity to SalesOrderItem so order status, pipeline progress,
-- and remaining deliverable quantity accurately reflect delivered minus returned units.

ALTER TABLE "SalesOrderItem"
  ADD COLUMN IF NOT EXISTS "returnedQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0;
