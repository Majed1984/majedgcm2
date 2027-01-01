-- M68: Customer Sales Returns & Vendor Purchase Returns (Group 5 / Gap D)
-- Adds SalesReturn, SalesReturnItem, PurchaseReturn, PurchaseReturnItem, and VendorCreditBalance tables
-- with indexed foreign keys and check constraints for quantity and status integrity.

CREATE TABLE IF NOT EXISTS "SalesReturn" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "deliveryNoteId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "totalReturnCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalRestockedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalDamagedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "creditNoteId" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedById" TEXT,
    "rejectedAt" TIMESTAMP(3),
    "approvalNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesReturn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SalesReturn_status_check" CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
    CONSTRAINT "SalesReturn_deliveryNoteId_fkey" FOREIGN KEY ("deliveryNoteId") REFERENCES "DeliveryNote"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "SalesOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SalesReturn_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "FinanceInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SalesReturn_code_key" ON "SalesReturn"("code");
CREATE INDEX IF NOT EXISTS "SalesReturn_deliveryNoteId_idx" ON "SalesReturn"("deliveryNoteId");
CREATE INDEX IF NOT EXISTS "SalesReturn_salesOrderId_idx" ON "SalesReturn"("salesOrderId");
CREATE INDEX IF NOT EXISTS "SalesReturn_clientId_idx" ON "SalesReturn"("clientId");
CREATE INDEX IF NOT EXISTS "SalesReturn_warehouseId_idx" ON "SalesReturn"("warehouseId");
CREATE INDEX IF NOT EXISTS "SalesReturn_creditNoteId_idx" ON "SalesReturn"("creditNoteId");
CREATE INDEX IF NOT EXISTS "SalesReturn_status_idx" ON "SalesReturn"("status");

CREATE TABLE IF NOT EXISTS "SalesReturnItem" (
    "id" TEXT NOT NULL,
    "salesReturnId" TEXT NOT NULL,
    "deliveryNoteItemId" TEXT NOT NULL,
    "salesOrderItemId" TEXT,
    "materialId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "condition" TEXT NOT NULL DEFAULT 'RESELLABLE',
    "reason" TEXT NOT NULL,
    "unitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "unitPrice" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatRate" DOUBLE PRECISION NOT NULL DEFAULT 0.15,
    "lineNetAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "lineVatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesReturnItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SalesReturnItem_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "SalesReturnItem_condition_check" CHECK ("condition" IN ('RESELLABLE', 'DAMAGED')),
    CONSTRAINT "SalesReturnItem_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "SalesReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SalesReturnItem_deliveryNoteItemId_fkey" FOREIGN KEY ("deliveryNoteItemId") REFERENCES "DeliveryNoteItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesReturnItem_salesOrderItemId_fkey" FOREIGN KEY ("salesOrderItemId") REFERENCES "SalesOrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SalesReturnItem_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SalesReturnItem_salesReturnId_idx" ON "SalesReturnItem"("salesReturnId");
CREATE INDEX IF NOT EXISTS "SalesReturnItem_deliveryNoteItemId_idx" ON "SalesReturnItem"("deliveryNoteItemId");
CREATE INDEX IF NOT EXISTS "SalesReturnItem_salesOrderItemId_idx" ON "SalesReturnItem"("salesOrderItemId");
CREATE INDEX IF NOT EXISTS "SalesReturnItem_materialId_idx" ON "SalesReturnItem"("materialId");

CREATE TABLE IF NOT EXISTS "PurchaseReturn" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "grnId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "supplierName" TEXT NOT NULL,
    "vendorBillId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "totalLandedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalGoodsAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalVatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "debitNoteCode" TEXT,
    "vendorCreditAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "settlementType" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedById" TEXT,
    "rejectedAt" TIMESTAMP(3),
    "approvalNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseReturn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PurchaseReturn_status_check" CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
    CONSTRAINT "PurchaseReturn_grnId_fkey" FOREIGN KEY ("grnId") REFERENCES "Grn"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturn_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturn_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturn_vendorBillId_fkey" FOREIGN KEY ("vendorBillId") REFERENCES "VendorBill"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseReturn_code_key" ON "PurchaseReturn"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseReturn_debitNoteCode_key" ON "PurchaseReturn"("debitNoteCode");
CREATE INDEX IF NOT EXISTS "PurchaseReturn_grnId_idx" ON "PurchaseReturn"("grnId");
CREATE INDEX IF NOT EXISTS "PurchaseReturn_purchaseOrderId_idx" ON "PurchaseReturn"("purchaseOrderId");
CREATE INDEX IF NOT EXISTS "PurchaseReturn_warehouseId_idx" ON "PurchaseReturn"("warehouseId");
CREATE INDEX IF NOT EXISTS "PurchaseReturn_vendorBillId_idx" ON "PurchaseReturn"("vendorBillId");
CREATE INDEX IF NOT EXISTS "PurchaseReturn_status_idx" ON "PurchaseReturn"("status");

CREATE TABLE IF NOT EXISTS "PurchaseReturnItem" (
    "id" TEXT NOT NULL,
    "purchaseReturnId" TEXT NOT NULL,
    "grnItemId" TEXT NOT NULL,
    "poItemId" TEXT NOT NULL,
    "materialId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "unitPrice" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "landedUnitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalLandedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PurchaseReturnItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PurchaseReturnItem_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "PurchaseReturnItem_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "PurchaseReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturnItem_grnItemId_fkey" FOREIGN KEY ("grnItemId") REFERENCES "GrnItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturnItem_poItemId_fkey" FOREIGN KEY ("poItemId") REFERENCES "PoItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseReturnItem_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "PurchaseReturnItem_purchaseReturnId_idx" ON "PurchaseReturnItem"("purchaseReturnId");
CREATE INDEX IF NOT EXISTS "PurchaseReturnItem_grnItemId_idx" ON "PurchaseReturnItem"("grnItemId");
CREATE INDEX IF NOT EXISTS "PurchaseReturnItem_poItemId_idx" ON "PurchaseReturnItem"("poItemId");
CREATE INDEX IF NOT EXISTS "PurchaseReturnItem_materialId_idx" ON "PurchaseReturnItem"("materialId");

CREATE TABLE IF NOT EXISTS "VendorCreditBalance" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "vendorBillId" TEXT NOT NULL,
    "purchaseReturnId" TEXT NOT NULL,
    "originalAmount" DOUBLE PRECISION NOT NULL,
    "remainingAmount" DOUBLE PRECISION NOT NULL,
    "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorCreditBalance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VendorCreditBalance_status_check" CHECK ("status" IN ('OPEN', 'PARTIALLY_APPLIED', 'APPLIED')),
    CONSTRAINT "VendorCreditBalance_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "VendorCreditBalance_vendorBillId_fkey" FOREIGN KEY ("vendorBillId") REFERENCES "VendorBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "VendorCreditBalance_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "PurchaseReturn"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "VendorCreditBalance_code_key" ON "VendorCreditBalance"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "VendorCreditBalance_purchaseReturnId_key" ON "VendorCreditBalance"("purchaseReturnId");
CREATE INDEX IF NOT EXISTS "VendorCreditBalance_purchaseOrderId_idx" ON "VendorCreditBalance"("purchaseOrderId");
CREATE INDEX IF NOT EXISTS "VendorCreditBalance_vendorBillId_idx" ON "VendorCreditBalance"("vendorBillId");
CREATE INDEX IF NOT EXISTS "VendorCreditBalance_supplierName_idx" ON "VendorCreditBalance"("supplierName");
CREATE INDEX IF NOT EXISTS "VendorCreditBalance_status_idx" ON "VendorCreditBalance"("status");
