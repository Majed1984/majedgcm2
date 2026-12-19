-- Group 6 Data Model Hardening (M50)
-- 6a: Add missing foreign-key indexes across all Prisma models
-- 6b: Convert onDelete Cascade -> Restrict on 14 financial/audit/project models (reading real pg_constraint names)
-- 6c: Add CHECK constraints on status columns from docs/sql/status-vocabulary-audit.sql (skip with NOTICE if existing rows violate)

-- ============================================================================
-- 6a. Missing Foreign-Key Indexes (Idempotent)
-- ============================================================================
CREATE INDEX IF NOT EXISTS "Contact_clientId_idx" ON "Contact"("clientId");
CREATE INDEX IF NOT EXISTS "Rfq_clientId_idx" ON "Rfq"("clientId");
CREATE INDEX IF NOT EXISTS "Proposal_rfqId_idx" ON "Proposal"("rfqId");
CREATE INDEX IF NOT EXISTS "Proposal_clientId_idx" ON "Proposal"("clientId");
CREATE INDEX IF NOT EXISTS "Contract_clientId_idx" ON "Contract"("clientId");
CREATE INDEX IF NOT EXISTS "Project_contractId_idx" ON "Project"("contractId");
CREATE INDEX IF NOT EXISTS "Project_clientId_idx" ON "Project"("clientId");
CREATE INDEX IF NOT EXISTS "Stage_milestoneId_idx" ON "Stage"("milestoneId");
CREATE INDEX IF NOT EXISTS "FinanceInvoice_requestId_idx" ON "FinanceInvoice"("requestId");
CREATE INDEX IF NOT EXISTS "FinanceInvoice_salesOrderId_idx" ON "FinanceInvoice"("salesOrderId");
CREATE INDEX IF NOT EXISTS "FinanceInvoice_deliveryNoteId_idx" ON "FinanceInvoice"("deliveryNoteId");
CREATE INDEX IF NOT EXISTS "FinanceInvoice_originalInvoiceId_idx" ON "FinanceInvoice"("originalInvoiceId");
CREATE INDEX IF NOT EXISTS "FinanceInvoiceLine_invoiceId_idx" ON "FinanceInvoiceLine"("invoiceId");
CREATE INDEX IF NOT EXISTS "FinanceInvoiceLine_materialId_idx" ON "FinanceInvoiceLine"("materialId");
CREATE INDEX IF NOT EXISTS "EquipmentFuelLog_operatorWorkerId_idx" ON "EquipmentFuelLog"("operatorWorkerId");
CREATE INDEX IF NOT EXISTS "EquipmentMaintenance_equipmentId_idx" ON "EquipmentMaintenance"("equipmentId");
CREATE INDEX IF NOT EXISTS "EquipmentUsage_operatorWorkerId_idx" ON "EquipmentUsage"("operatorWorkerId");
CREATE INDEX IF NOT EXISTS "EquipmentTimesheet_projectId_idx" ON "EquipmentTimesheet"("projectId");
CREATE INDEX IF NOT EXISTS "EquipmentTimesheet_clientId_idx" ON "EquipmentTimesheet"("clientId");
CREATE INDEX IF NOT EXISTS "PurchaseOrder_requisitionId_idx" ON "PurchaseOrder"("requisitionId");
CREATE INDEX IF NOT EXISTS "PoItem_requisitionItemId_idx" ON "PoItem"("requisitionItemId");
CREATE INDEX IF NOT EXISTS "PoItem_materialId_idx" ON "PoItem"("materialId");
CREATE INDEX IF NOT EXISTS "Grn_poId_idx" ON "Grn"("poId");
CREATE INDEX IF NOT EXISTS "SiteMaterialRequisition_projectId_idx" ON "SiteMaterialRequisition"("projectId");
CREATE INDEX IF NOT EXISTS "SiteMaterialRequisition_stageId_idx" ON "SiteMaterialRequisition"("stageId");
CREATE INDEX IF NOT EXISTS "SiteMaterialRequisitionItem_requisitionId_idx" ON "SiteMaterialRequisitionItem"("requisitionId");
CREATE INDEX IF NOT EXISTS "SiteMaterialRequisitionItem_materialId_idx" ON "SiteMaterialRequisitionItem"("materialId");
CREATE INDEX IF NOT EXISTS "VendorBillItem_billId_idx" ON "VendorBillItem"("billId");
CREATE INDEX IF NOT EXISTS "MaterialMovement_materialId_idx" ON "MaterialMovement"("materialId");
CREATE INDEX IF NOT EXISTS "MaterialMovement_warehouseId_idx" ON "MaterialMovement"("warehouseId");
CREATE INDEX IF NOT EXISTS "RfqMessage_rfqId_idx" ON "RfqMessage"("rfqId");
CREATE INDEX IF NOT EXISTS "ProposalVersion_proposalId_idx" ON "ProposalVersion"("proposalId");
CREATE INDEX IF NOT EXISTS "ProposalApproval_proposalId_idx" ON "ProposalApproval"("proposalId");
CREATE INDEX IF NOT EXISTS "ProposalFollowUp_proposalId_idx" ON "ProposalFollowUp"("proposalId");
CREATE INDEX IF NOT EXISTS "TransactionHeader_clientId_idx" ON "TransactionHeader"("clientId");
CREATE INDEX IF NOT EXISTS "TransactionParty_transactionId_idx" ON "TransactionParty"("transactionId");
CREATE INDEX IF NOT EXISTS "TransactionLineItem_transactionId_idx" ON "TransactionLineItem"("transactionId");
CREATE INDEX IF NOT EXISTS "TransactionClientResponsibility_transactionId_idx" ON "TransactionClientResponsibility"("transactionId");
CREATE INDEX IF NOT EXISTS "TransactionVersion_transactionId_idx" ON "TransactionVersion"("transactionId");
CREATE INDEX IF NOT EXISTS "ManpowerRequirement_client_id_idx" ON "ManpowerRequirement"("client_id");
CREATE INDEX IF NOT EXISTS "ManpowerRequirement_contract_id_idx" ON "ManpowerRequirement"("contract_id");
CREATE INDEX IF NOT EXISTS "ManpowerRequirement_project_id_idx" ON "ManpowerRequirement"("project_id");
CREATE INDEX IF NOT EXISTS "DeploymentGroupWorker_manpower_requirement_id_idx" ON "DeploymentGroupWorker"("manpower_requirement_id");
CREATE INDEX IF NOT EXISTS "DeploymentGroupWorker_manpower_requirement_line_id_idx" ON "DeploymentGroupWorker"("manpower_requirement_line_id");
CREATE INDEX IF NOT EXISTS "DeploymentGroupWorker_worker_assignment_id_idx" ON "DeploymentGroupWorker"("worker_assignment_id");
CREATE INDEX IF NOT EXISTS "WorkerAssignment_manpower_requirement_id_idx" ON "WorkerAssignment"("manpower_requirement_id");
CREATE INDEX IF NOT EXISTS "WorkerAssignment_manpower_requirement_line_id_idx" ON "WorkerAssignment"("manpower_requirement_line_id");
CREATE INDEX IF NOT EXISTS "WorkerAssignment_clientId_idx" ON "WorkerAssignment"("clientId");
CREATE INDEX IF NOT EXISTS "WorkerAssignment_contractId_idx" ON "WorkerAssignment"("contractId");
CREATE INDEX IF NOT EXISTS "MobilizationRecord_manpower_requirement_id_idx" ON "MobilizationRecord"("manpower_requirement_id");
CREATE INDEX IF NOT EXISTS "MobilizationRecord_worker_assignment_id_idx" ON "MobilizationRecord"("worker_assignment_id");
CREATE INDEX IF NOT EXISTS "Attendance_manpower_requirement_id_idx" ON "Attendance"("manpower_requirement_id");
CREATE INDEX IF NOT EXISTS "Attendance_worker_assignment_id_idx" ON "Attendance"("worker_assignment_id");
CREATE INDEX IF NOT EXISTS "GroupTimesheetWorker_deployment_group_worker_id_idx" ON "GroupTimesheetWorker"("deployment_group_worker_id");
CREATE INDEX IF NOT EXISTS "GroupTimesheetWorker_worker_id_idx" ON "GroupTimesheetWorker"("worker_id");
CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_manpower_requirement_id_idx" ON "PayrollReadyRecord"("manpower_requirement_id");
CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_manpower_requirement_line_id_idx" ON "PayrollReadyRecord"("manpower_requirement_line_id");
CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_deployment_group_id_idx" ON "PayrollReadyRecord"("deployment_group_id");
CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_group_timesheet_id_idx" ON "PayrollReadyRecord"("group_timesheet_id");
CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_group_timesheet_worker_id_idx" ON "PayrollReadyRecord"("group_timesheet_worker_id");
CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_worker_id_idx" ON "PayrollReadyRecord"("worker_id");
CREATE INDEX IF NOT EXISTS "PayrollReadyRecord_workerAssignmentId_idx" ON "PayrollReadyRecord"("workerAssignmentId");
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_manpower_requirement_id_idx" ON "InvoiceReadyRecord"("manpower_requirement_id");
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_deployment_group_id_idx" ON "InvoiceReadyRecord"("deployment_group_id");
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_group_timesheet_id_idx" ON "InvoiceReadyRecord"("group_timesheet_id");
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_client_id_idx" ON "InvoiceReadyRecord"("client_id");
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_worker_id_idx" ON "InvoiceReadyRecord"("worker_id");
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_contractId_idx" ON "InvoiceReadyRecord"("contractId");
CREATE INDEX IF NOT EXISTS "InvoiceReadyRecord_projectId_idx" ON "InvoiceReadyRecord"("projectId");
CREATE INDEX IF NOT EXISTS "EquipmentAssignment_projectId_idx" ON "EquipmentAssignment"("projectId");
CREATE INDEX IF NOT EXISTS "EquipmentAssignment_clientId_idx" ON "EquipmentAssignment"("clientId");
CREATE INDEX IF NOT EXISTS "EquipmentAssignment_contractId_idx" ON "EquipmentAssignment"("contractId");
CREATE INDEX IF NOT EXISTS "ContractScopeRoute_contractId_idx" ON "ContractScopeRoute"("contractId");
CREATE INDEX IF NOT EXISTS "ProjectScope_projectId_idx" ON "ProjectScope"("projectId");
CREATE INDEX IF NOT EXISTS "ProjectRfi_stageId_idx" ON "ProjectRfi"("stageId");
CREATE INDEX IF NOT EXISTS "ProjectSnagItem_stageId_idx" ON "ProjectSnagItem"("stageId");
CREATE INDEX IF NOT EXISTS "ProjectDocument_projectId_idx" ON "ProjectDocument"("projectId");
CREATE INDEX IF NOT EXISTS "ProjectAudit_projectId_idx" ON "ProjectAudit"("projectId");
CREATE INDEX IF NOT EXISTS "WarehouseStock_materialId_idx" ON "WarehouseStock"("materialId");
CREATE INDEX IF NOT EXISTS "StockTransfer_materialId_idx" ON "StockTransfer"("materialId");
CREATE INDEX IF NOT EXISTS "StockTransfer_fromWarehouseId_idx" ON "StockTransfer"("fromWarehouseId");
CREATE INDEX IF NOT EXISTS "StockTransfer_toWarehouseId_idx" ON "StockTransfer"("toWarehouseId");
CREATE INDEX IF NOT EXISTS "StockAdjustment_materialId_idx" ON "StockAdjustment"("materialId");
CREATE INDEX IF NOT EXISTS "StockAdjustment_warehouseId_idx" ON "StockAdjustment"("warehouseId");
CREATE INDEX IF NOT EXISTS "CycleCount_warehouseId_idx" ON "CycleCount"("warehouseId");
CREATE INDEX IF NOT EXISTS "CycleCountItem_cycleCountId_idx" ON "CycleCountItem"("cycleCountId");
CREATE INDEX IF NOT EXISTS "CycleCountItem_materialId_idx" ON "CycleCountItem"("materialId");
CREATE INDEX IF NOT EXISTS "PriceListItem_materialId_idx" ON "PriceListItem"("materialId");
CREATE INDEX IF NOT EXISTS "ClientPriceOverride_materialId_idx" ON "ClientPriceOverride"("materialId");
CREATE INDEX IF NOT EXISTS "SalesOrder_clientId_idx" ON "SalesOrder"("clientId");
CREATE INDEX IF NOT EXISTS "SalesOrder_proposalId_idx" ON "SalesOrder"("proposalId");
CREATE INDEX IF NOT EXISTS "SalesOrder_priceListId_idx" ON "SalesOrder"("priceListId");
CREATE INDEX IF NOT EXISTS "SalesOrder_warehouseId_idx" ON "SalesOrder"("warehouseId");
CREATE INDEX IF NOT EXISTS "SalesOrderItem_materialId_idx" ON "SalesOrderItem"("materialId");
CREATE INDEX IF NOT EXISTS "DeliveryNote_salesOrderId_idx" ON "DeliveryNote"("salesOrderId");
CREATE INDEX IF NOT EXISTS "DeliveryNote_clientId_idx" ON "DeliveryNote"("clientId");
CREATE INDEX IF NOT EXISTS "DeliveryNote_warehouseId_idx" ON "DeliveryNote"("warehouseId");
CREATE INDEX IF NOT EXISTS "DeliveryNoteItem_materialId_idx" ON "DeliveryNoteItem"("materialId");
CREATE INDEX IF NOT EXISTS "PosSession_warehouseId_idx" ON "PosSession"("warehouseId");
CREATE INDEX IF NOT EXISTS "PosSale_sessionId_idx" ON "PosSale"("sessionId");
CREATE INDEX IF NOT EXISTS "PosSale_warehouseId_idx" ON "PosSale"("warehouseId");
CREATE INDEX IF NOT EXISTS "PosSale_clientId_idx" ON "PosSale"("clientId");
CREATE INDEX IF NOT EXISTS "PosSale_invoiceId_idx" ON "PosSale"("invoiceId");
CREATE INDEX IF NOT EXISTS "PosSale_refundCreditNoteId_idx" ON "PosSale"("refundCreditNoteId");
CREATE INDEX IF NOT EXISTS "PosSaleItem_posSaleId_idx" ON "PosSaleItem"("posSaleId");
CREATE INDEX IF NOT EXISTS "PosSaleItem_materialId_idx" ON "PosSaleItem"("materialId");
CREATE INDEX IF NOT EXISTS "PosPayment_posSaleId_idx" ON "PosPayment"("posSaleId");
CREATE INDEX IF NOT EXISTS "BankAccount_glAccountId_idx" ON "BankAccount"("glAccountId");
CREATE INDEX IF NOT EXISTS "BankReconciliation_bankAccountId_idx" ON "BankReconciliation"("bankAccountId");
CREATE INDEX IF NOT EXISTS "BankReconciliationLine_reconciliationId_idx" ON "BankReconciliationLine"("reconciliationId");
CREATE INDEX IF NOT EXISTS "PostDatedCheque_bankAccountId_idx" ON "PostDatedCheque"("bankAccountId");
CREATE INDEX IF NOT EXISTS "CodShipment_bankAccountId_idx" ON "CodShipment"("bankAccountId");
CREATE INDEX IF NOT EXISTS "GlBudget_accountId_idx" ON "GlBudget"("accountId");
CREATE INDEX IF NOT EXISTS "ProjectRequisition_stageId_idx" ON "ProjectRequisition"("stageId");
CREATE INDEX IF NOT EXISTS "ProjectRequisition_requesterId_idx" ON "ProjectRequisition"("requesterId");
CREATE INDEX IF NOT EXISTS "ProjectTimeEntry_assignmentId_idx" ON "ProjectTimeEntry"("assignmentId");
CREATE INDEX IF NOT EXISTS "ProjectTimeEntry_nativeTimesheetId_idx" ON "ProjectTimeEntry"("nativeTimesheetId");
CREATE INDEX IF NOT EXISTS "StatutoryPayrollClaim_payrollBatchId_idx" ON "StatutoryPayrollClaim"("payrollBatchId");
CREATE INDEX IF NOT EXISTS "StatutoryPayrollClaim_policyId_idx" ON "StatutoryPayrollClaim"("policyId");
CREATE INDEX IF NOT EXISTS "ScheduleBaseline_calendarId_idx" ON "ScheduleBaseline"("calendarId");
CREATE INDEX IF NOT EXISTS "ProjectActivity_locationId_idx" ON "ProjectActivity"("locationId");
CREATE INDEX IF NOT EXISTS "ProjectActivity_sectorId_idx" ON "ProjectActivity"("sectorId");
CREATE INDEX IF NOT EXISTS "ProjectActivity_calendarId_idx" ON "ProjectActivity"("calendarId");
CREATE INDEX IF NOT EXISTS "ActivityDependency_predecessorId_idx" ON "ActivityDependency"("predecessorId");
CREATE INDEX IF NOT EXISTS "ActivityDependency_successorId_idx" ON "ActivityDependency"("successorId");
CREATE INDEX IF NOT EXISTS "ActivityBoqLink_locationId_idx" ON "ActivityBoqLink"("locationId");
CREATE INDEX IF NOT EXISTS "ActivityBoqLink_sectorId_idx" ON "ActivityBoqLink"("sectorId");
CREATE INDEX IF NOT EXISTS "BoqLocationAllocation_boqItemId_idx" ON "BoqLocationAllocation"("boqItemId");
CREATE INDEX IF NOT EXISTS "BoqLocationAllocation_locationId_idx" ON "BoqLocationAllocation"("locationId");
CREATE INDEX IF NOT EXISTS "BoqLocationAllocation_sectorId_idx" ON "BoqLocationAllocation"("sectorId");
CREATE INDEX IF NOT EXISTS "ProjectReadinessGate_activityId_idx" ON "ProjectReadinessGate"("activityId");
CREATE INDEX IF NOT EXISTS "ProjectReadinessGate_locationId_idx" ON "ProjectReadinessGate"("locationId");
CREATE INDEX IF NOT EXISTS "ProjectReadinessGate_sectorId_idx" ON "ProjectReadinessGate"("sectorId");
CREATE INDEX IF NOT EXISTS "ProgressMeasurementEntry_locationId_idx" ON "ProgressMeasurementEntry"("locationId");
CREATE INDEX IF NOT EXISTS "ProgressMeasurementEntry_sectorId_idx" ON "ProgressMeasurementEntry"("sectorId");
CREATE INDEX IF NOT EXISTS "ProjectDelayEvent_sectorId_idx" ON "ProjectDelayEvent"("sectorId");
CREATE INDEX IF NOT EXISTS "ClaimQuantityReservation_boqItemId_idx" ON "ClaimQuantityReservation"("boqItemId");
CREATE INDEX IF NOT EXISTS "ClaimQuantityReservation_locationId_idx" ON "ClaimQuantityReservation"("locationId");
CREATE INDEX IF NOT EXISTS "ClaimQuantityReservation_sectorId_idx" ON "ClaimQuantityReservation"("sectorId");

-- ============================================================================
-- 6b. Convert onDelete Cascade -> Restrict (Additive, Real pg_constraint Lookup)
-- ============================================================================
DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'FinanceInvoiceLine'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'invoiceId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'FinanceInvoiceLine', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'FinanceInvoiceLine', v_conname, 'invoiceId', current_schema(), 'FinanceInvoice', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'FinanceInvoiceLine') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'FinanceInvoiceLine', 'FinanceInvoiceLine_invoiceId_fkey', 'invoiceId', current_schema(), 'FinanceInvoice', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'PayrollBatchSource'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'payrollBatchId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'PayrollBatchSource', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollBatchSource', v_conname, 'payrollBatchId', current_schema(), 'PayrollBatch', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'PayrollBatchSource') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollBatchSource', 'PayrollBatchSource_payrollBatchId_fkey', 'payrollBatchId', current_schema(), 'PayrollBatch', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'Payslip'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'batchId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'Payslip', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'Payslip', v_conname, 'batchId', current_schema(), 'PayrollBatch', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'Payslip') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'Payslip', 'Payslip_batchId_fkey', 'batchId', current_schema(), 'PayrollBatch', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'PayrollLoanRecovery'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'payrollBatchId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'PayrollLoanRecovery', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollLoanRecovery', v_conname, 'payrollBatchId', current_schema(), 'PayrollBatch', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'PayrollLoanRecovery') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollLoanRecovery', 'PayrollLoanRecovery_payrollBatchId_fkey', 'payrollBatchId', current_schema(), 'PayrollBatch', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'PayrollLoanRecovery'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'workerLoanId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'PayrollLoanRecovery', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollLoanRecovery', v_conname, 'workerLoanId', current_schema(), 'WorkerLoan', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'PayrollLoanRecovery') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollLoanRecovery', 'PayrollLoanRecovery_workerLoanId_fkey', 'workerLoanId', current_schema(), 'WorkerLoan', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'PayrollLoanRecovery'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'workerId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'PayrollLoanRecovery', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollLoanRecovery', v_conname, 'workerId', current_schema(), 'Worker', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'PayrollLoanRecovery') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'PayrollLoanRecovery', 'PayrollLoanRecovery_workerId_fkey', 'workerId', current_schema(), 'Worker', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'MaterialMovement'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'materialId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'MaterialMovement', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'MaterialMovement', v_conname, 'materialId', current_schema(), 'Material', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'MaterialMovement') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'MaterialMovement', 'MaterialMovement_materialId_fkey', 'materialId', current_schema(), 'Material', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'ProjectCost'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'projectId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'ProjectCost', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'ProjectCost', v_conname, 'projectId', current_schema(), 'Project', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ProjectCost') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'ProjectCost', 'ProjectCost_projectId_fkey', 'projectId', current_schema(), 'Project', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'BoqItem'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'projectId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'BoqItem', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'BoqItem', v_conname, 'projectId', current_schema(), 'Project', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'BoqItem') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'BoqItem', 'BoqItem_projectId_fkey', 'projectId', current_schema(), 'Project', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'SubcontractIpc'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'subcontractId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'SubcontractIpc', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractIpc', v_conname, 'subcontractId', current_schema(), 'Subcontract', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'SubcontractIpc') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractIpc', 'SubcontractIpc_subcontractId_fkey', 'subcontractId', current_schema(), 'Subcontract', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'SubcontractIpc'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'projectId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'SubcontractIpc', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractIpc', v_conname, 'projectId', current_schema(), 'Project', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'SubcontractIpc') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractIpc', 'SubcontractIpc_projectId_fkey', 'projectId', current_schema(), 'Project', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'SubcontractBackcharge'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'subcontractId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'SubcontractBackcharge', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractBackcharge', v_conname, 'subcontractId', current_schema(), 'Subcontract', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'SubcontractBackcharge') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractBackcharge', 'SubcontractBackcharge_subcontractId_fkey', 'subcontractId', current_schema(), 'Subcontract', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'SubcontractBackcharge'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'projectId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'SubcontractBackcharge', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractBackcharge', v_conname, 'projectId', current_schema(), 'Project', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'SubcontractBackcharge') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'SubcontractBackcharge', 'SubcontractBackcharge_projectId_fkey', 'projectId', current_schema(), 'Project', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'ProjectWipRun'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'projectId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'ProjectWipRun', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'ProjectWipRun', v_conname, 'projectId', current_schema(), 'Project', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ProjectWipRun') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'ProjectWipRun', 'ProjectWipRun_projectId_fkey', 'projectId', current_schema(), 'Project', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'ProjectAudit'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'projectId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'ProjectAudit', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'ProjectAudit', v_conname, 'projectId', current_schema(), 'Project', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ProjectAudit') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'ProjectAudit', 'ProjectAudit_projectId_fkey', 'projectId', current_schema(), 'Project', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'JournalEntryLine'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'journalEntryId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'JournalEntryLine', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'JournalEntryLine', v_conname, 'journalEntryId', current_schema(), 'JournalEntry', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'JournalEntryLine') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'JournalEntryLine', 'JournalEntryLine_journalEntryId_fkey', 'journalEntryId', current_schema(), 'JournalEntry', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'BankReconciliation'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'bankAccountId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'BankReconciliation', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'BankReconciliation', v_conname, 'bankAccountId', current_schema(), 'BankAccount', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'BankReconciliation') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'BankReconciliation', 'BankReconciliation_bankAccountId_fkey', 'bankAccountId', current_schema(), 'BankAccount', 'id');
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_conname text;
  v_deltype "char";
BEGIN
  SELECT c.conname, c.confdeltype INTO v_conname, v_deltype
  FROM pg_constraint c
  JOIN pg_class tbl ON tbl.oid = c.conrelid
  JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
  JOIN pg_attribute att ON att.attrelid = tbl.oid AND att.attnum = c.conkey[1]
  WHERE ns.nspname = current_schema()
    AND tbl.relname = 'FinalSettlement'
    AND c.contype = 'f'
    AND array_length(c.conkey, 1) = 1
    AND att.attname = 'workerId'
  LIMIT 1;
  IF v_conname IS NOT NULL AND v_deltype <> 'r' THEN
    EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', current_schema(), 'FinalSettlement', v_conname);
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'FinalSettlement', v_conname, 'workerId', current_schema(), 'Worker', 'id');
  ELSIF v_conname IS NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'FinalSettlement') THEN
      EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I.%I (%I) ON DELETE RESTRICT ON UPDATE CASCADE', current_schema(), 'FinalSettlement', 'FinalSettlement_workerId_fkey', 'workerId', current_schema(), 'Worker', 'id');
    END IF;
  END IF;
END $$;

-- ============================================================================
-- 6c. Status Column CHECK Constraints (from docs/sql/status-vocabulary-audit.sql)
-- Skips gracefully with RAISE NOTICE if existing rows violate the vocabulary.
-- ============================================================================
DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'Project') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'Project' AND c.conname = 'Project_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''DRAFT'', ''PLANNING'', ''ACTIVE'', ''IN_PROGRESS'', ''ON_HOLD'', ''SUSPENDED'', ''COMPLETED'', ''CLOSED'', ''CANCELLED'')', current_schema(), 'Project') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'Project_status_check', 'Project', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''DRAFT'', ''PLANNING'', ''ACTIVE'', ''IN_PROGRESS'', ''ON_HOLD'', ''SUSPENDED'', ''COMPLETED'', ''CLOSED'', ''CANCELLED''))', current_schema(), 'Project', 'Project_status_check');
  END IF;
END $$;

DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'InvoiceRequest') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'InvoiceRequest' AND c.conname = 'InvoiceRequest_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''DRAFT'', ''PENDING'', ''SUBMITTED'', ''APPROVED'', ''CERTIFIED'', ''REJECTED'', ''INVOICED'', ''CANCELLED'')', current_schema(), 'InvoiceRequest') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'InvoiceRequest_status_check', 'InvoiceRequest', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''DRAFT'', ''PENDING'', ''SUBMITTED'', ''APPROVED'', ''CERTIFIED'', ''REJECTED'', ''INVOICED'', ''CANCELLED''))', current_schema(), 'InvoiceRequest', 'InvoiceRequest_status_check');
  END IF;
END $$;

DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'Milestone') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'Milestone' AND c.conname = 'Milestone_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''NOT_STARTED'', ''PENDING'', ''IN_PROGRESS'', ''COMPLETED'', ''APPROVED'', ''ON_HOLD'', ''REJECTED'', ''CANCELLED'')', current_schema(), 'Milestone') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'Milestone_status_check', 'Milestone', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''NOT_STARTED'', ''PENDING'', ''IN_PROGRESS'', ''COMPLETED'', ''APPROVED'', ''ON_HOLD'', ''REJECTED'', ''CANCELLED''))', current_schema(), 'Milestone', 'Milestone_status_check');
  END IF;
END $$;

DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ProjectAmendment') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'ProjectAmendment' AND c.conname = 'ProjectAmendment_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''DRAFT'', ''PENDING'', ''SUBMITTED'', ''APPROVED'', ''REJECTED'', ''CANCELLED'')', current_schema(), 'ProjectAmendment') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'ProjectAmendment_status_check', 'ProjectAmendment', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''DRAFT'', ''PENDING'', ''SUBMITTED'', ''APPROVED'', ''REJECTED'', ''CANCELLED''))', current_schema(), 'ProjectAmendment', 'ProjectAmendment_status_check');
  END IF;
END $$;

DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'Subcontract') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'Subcontract' AND c.conname = 'Subcontract_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''DRAFT'', ''ACTIVE'', ''ON_HOLD'', ''COMPLETED'', ''TERMINATED'', ''CLOSED'', ''CANCELLED'')', current_schema(), 'Subcontract') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'Subcontract_status_check', 'Subcontract', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''DRAFT'', ''ACTIVE'', ''ON_HOLD'', ''COMPLETED'', ''TERMINATED'', ''CLOSED'', ''CANCELLED''))', current_schema(), 'Subcontract', 'Subcontract_status_check');
  END IF;
END $$;

DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'SubcontractIpc') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'SubcontractIpc' AND c.conname = 'SubcontractIpc_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''DRAFT'', ''PENDING'', ''SUBMITTED'', ''APPROVED'', ''CERTIFIED'', ''REJECTED'', ''PAID'', ''CANCELLED'')', current_schema(), 'SubcontractIpc') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'SubcontractIpc_status_check', 'SubcontractIpc', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''DRAFT'', ''PENDING'', ''SUBMITTED'', ''APPROVED'', ''CERTIFIED'', ''REJECTED'', ''PAID'', ''CANCELLED''))', current_schema(), 'SubcontractIpc', 'SubcontractIpc_status_check');
  END IF;
END $$;

DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'SubcontractBackcharge') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'SubcontractBackcharge' AND c.conname = 'SubcontractBackcharge_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''OPEN'', ''PENDING'', ''APPROVED'', ''DEDUCTED'', ''WAIVED'', ''CANCELLED'')', current_schema(), 'SubcontractBackcharge') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'SubcontractBackcharge_status_check', 'SubcontractBackcharge', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''OPEN'', ''PENDING'', ''APPROVED'', ''DEDUCTED'', ''WAIVED'', ''CANCELLED''))', current_schema(), 'SubcontractBackcharge', 'SubcontractBackcharge_status_check');
  END IF;
END $$;

DO $$
DECLARE
  v_bad_count bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ProjectRequisition') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class tbl ON tbl.oid = c.conrelid JOIN pg_namespace ns ON ns.oid = tbl.relnamespace WHERE ns.nspname = current_schema() AND tbl.relname = 'ProjectRequisition' AND c.conname = 'ProjectRequisition_status_check') THEN
    RETURN;
  END IF;
  EXECUTE format('SELECT COUNT(*) FROM %I.%I WHERE "status" IS NOT NULL AND "status" NOT IN (''DRAFT'', ''SUBMITTED'', ''APPROVED'', ''REJECTED'', ''PARTIALLY_DISPATCHED'', ''DISPATCHED'', ''PARTIALLY_FULFILLED'', ''FULFILLED'', ''CLOSED'', ''CANCELLED'')', current_schema(), 'ProjectRequisition') INTO v_bad_count;
  IF v_bad_count > 0 THEN
    RAISE NOTICE 'Skipping CHECK constraint % on %: % existing row(s) have status outside allowed vocabulary', 'ProjectRequisition_status_check', 'ProjectRequisition', v_bad_count;
  ELSE
    EXECUTE format('ALTER TABLE %I.%I ADD CONSTRAINT %I CHECK ("status" IN (''DRAFT'', ''SUBMITTED'', ''APPROVED'', ''REJECTED'', ''PARTIALLY_DISPATCHED'', ''DISPATCHED'', ''PARTIALLY_FULFILLED'', ''FULFILLED'', ''CLOSED'', ''CANCELLED''))', current_schema(), 'ProjectRequisition', 'ProjectRequisition_status_check');
  END IF;
END $$;

