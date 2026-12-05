-- M39: Material Supply & Back-to-Back Trading End-to-End Chain
-- Links Commercial Enquiries (RFQ) -> Vendor Bids Matrix -> Quotes & BoQ Costing
-- -> Sales Orders -> Inter-Warehouse Transfers / Back-to-Back POs -> GRN (WAC) -> Delivery Notes -> ZATCA Invoices

CREATE TABLE "VendorQuoteBid" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "materialId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "vendorId" TEXT NOT NULL,
    "unitCost" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'SAR',
    "leadTimeDays" INTEGER,
    "validUntil" TIMESTAMP(3),
    "isSelected" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorQuoteBid_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "VendorQuoteBid_code_key" ON "VendorQuoteBid"("code");
CREATE INDEX "VendorQuoteBid_rfqId_idx" ON "VendorQuoteBid"("rfqId");
CREATE INDEX "VendorQuoteBid_vendorId_idx" ON "VendorQuoteBid"("vendorId");
CREATE INDEX "VendorQuoteBid_materialId_idx" ON "VendorQuoteBid"("materialId");

ALTER TABLE "VendorQuoteBid"
    ADD CONSTRAINT "VendorQuoteBid_rfqId_fkey"
    FOREIGN KEY ("rfqId") REFERENCES "Rfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "VendorQuoteBid"
    ADD CONSTRAINT "VendorQuoteBid_materialId_fkey"
    FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "VendorQuoteBid"
    ADD CONSTRAINT "VendorQuoteBid_vendorId_fkey"
    FOREIGN KEY ("vendorId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- TransactionLineItem SKU & preferred supplier linkage
ALTER TABLE "TransactionLineItem"
    ADD COLUMN "materialId" TEXT,
    ADD COLUMN "preferredVendorId" TEXT,
    ADD COLUMN "leadTimeDays" INTEGER;

CREATE INDEX "TransactionLineItem_materialId_idx" ON "TransactionLineItem"("materialId");
CREATE INDEX "TransactionLineItem_preferredVendorId_idx" ON "TransactionLineItem"("preferredVendorId");

ALTER TABLE "TransactionLineItem"
    ADD CONSTRAINT "TransactionLineItem_materialId_fkey"
    FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TransactionLineItem"
    ADD CONSTRAINT "TransactionLineItem_preferredVendorId_fkey"
    FOREIGN KEY ("preferredVendorId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- SalesOrder upstream & back-to-back fulfillment linkage
ALTER TABLE "SalesOrder"
    ADD COLUMN "rfqId" TEXT,
    ADD COLUMN "transactionId" TEXT,
    ADD COLUMN "contractId" TEXT,
    ADD COLUMN "clientPoNumber" TEXT,
    ADD COLUMN "fulfillmentMode" TEXT NOT NULL DEFAULT 'STOCK_ONLY',
    ADD COLUMN "procurementStatus" TEXT NOT NULL DEFAULT 'NONE';

CREATE INDEX "SalesOrder_rfqId_idx" ON "SalesOrder"("rfqId");
CREATE INDEX "SalesOrder_transactionId_idx" ON "SalesOrder"("transactionId");
CREATE INDEX "SalesOrder_contractId_idx" ON "SalesOrder"("contractId");

ALTER TABLE "SalesOrder"
    ADD CONSTRAINT "SalesOrder_rfqId_fkey"
    FOREIGN KEY ("rfqId") REFERENCES "Rfq"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SalesOrder"
    ADD CONSTRAINT "SalesOrder_transactionId_fkey"
    FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SalesOrder"
    ADD CONSTRAINT "SalesOrder_contractId_fkey"
    FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- SalesOrderItem costing, preferred vendor, reservation & back-to-back procurement counters
ALTER TABLE "SalesOrderItem"
    ADD COLUMN "sourceLineItemId" TEXT,
    ADD COLUMN "preferredVendorId" TEXT,
    ADD COLUMN "estimatedUnitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    ADD COLUMN "reservedQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    ADD COLUMN "procuredQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE INDEX "SalesOrderItem_preferredVendorId_idx" ON "SalesOrderItem"("preferredVendorId");

ALTER TABLE "SalesOrderItem"
    ADD CONSTRAINT "SalesOrderItem_preferredVendorId_fkey"
    FOREIGN KEY ("preferredVendorId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- PurchaseOrder & PoItem back-to-back SalesOrder linkage
ALTER TABLE "PurchaseOrder"
    ADD COLUMN "salesOrderId" TEXT,
    ADD COLUMN "rfqId" TEXT;

CREATE INDEX "PurchaseOrder_salesOrderId_idx" ON "PurchaseOrder"("salesOrderId");
CREATE INDEX "PurchaseOrder_rfqId_idx" ON "PurchaseOrder"("rfqId");

ALTER TABLE "PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_salesOrderId_fkey"
    FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PurchaseOrder"
    ADD CONSTRAINT "PurchaseOrder_rfqId_fkey"
    FOREIGN KEY ("rfqId") REFERENCES "Rfq"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PoItem"
    ADD COLUMN "salesOrderItemId" TEXT;

CREATE INDEX "PoItem_salesOrderItemId_idx" ON "PoItem"("salesOrderItemId");

ALTER TABLE "PoItem"
    ADD CONSTRAINT "PoItem_salesOrderItemId_fkey"
    FOREIGN KEY ("salesOrderItemId") REFERENCES "SalesOrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- StockTransfer optional SalesOrder reservation linkage
ALTER TABLE "StockTransfer"
    ADD COLUMN "salesOrderId" TEXT;

CREATE INDEX "StockTransfer_salesOrderId_idx" ON "StockTransfer"("salesOrderId");

ALTER TABLE "StockTransfer"
    ADD CONSTRAINT "StockTransfer_salesOrderId_fkey"
    FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;
