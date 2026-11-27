-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Client" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'CLIENT',
    "email" TEXT,
    "phone" TEXT,
    "vatNumber" TEXT,
    "crNumber" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contact" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rfq" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'INBOUND',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "requestedScope" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'Medium',
    "submissionDeadline" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'Pending Review',
    "declineReason" TEXT,
    "declinedBy" TEXT,
    "declinedAt" TIMESTAMP(3),
    "assignedTeamId" TEXT,
    "assignedUserIds" TEXT,
    "assignmentNotes" TEXT,
    "assignedBy" TEXT,
    "assignedAt" TIMESTAMP(3),
    "sourcingDeadline" TIMESTAMP(3),
    "aiAnalysis" TEXT,
    "revisionCount" INTEGER NOT NULL DEFAULT 0,
    "followUpFrequencyDays" INTEGER NOT NULL DEFAULT 7,
    "adminApproved" BOOLEAN NOT NULL DEFAULT false,
    "teamLeadApproved" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Rfq_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Proposal" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "rejectReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contract" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "proposalId" TEXT,
    "clientId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'Project',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "contractId" TEXT,
    "clientId" TEXT,
    "poReference" TEXT,
    "projectManager" TEXT,
    "site" TEXT,
    "location" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "startDate" TEXT,
    "targetEndDate" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estimatedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actualCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "contractValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Milestone" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "estimatedValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estimatedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actualCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "billingMethod" TEXT NOT NULL DEFAULT 'MILESTONE_BASED',
    "plannedStartDate" TEXT,
    "plannedEndDate" TEXT,
    "actualStartDate" TEXT,
    "actualEndDate" TEXT,
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "approvedProgress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "invoiceStatus" TEXT NOT NULL DEFAULT 'UNINVOICED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Milestone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Stage" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "milestoneId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "plannedStartDate" TEXT,
    "plannedEndDate" TEXT,
    "estimatedValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actualCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "approvedProgress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "billingEligibility" BOOLEAN NOT NULL DEFAULT true,
    "invoiceRequestStatus" TEXT NOT NULL DEFAULT 'UNINVOICED',
    "estMaterials" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estManpower" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estEquipment" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estSubcontractor" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estTransportation" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estOverhead" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estOtherCosts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actMaterials" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actManpower" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actEquipment" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actSubcontractor" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actTransportation" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actOverhead" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actOtherCosts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Stage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceRequest" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "milestoneId" TEXT,
    "stageId" TEXT,
    "requestType" TEXT NOT NULL DEFAULT 'MANUAL',
    "description" TEXT,
    "progressPercent" DOUBLE PRECISION,
    "quantity" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceInvoice" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "requestId" TEXT,
    "invoiceReadyRecordId" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "isIssued" BOOLEAN NOT NULL DEFAULT false,
    "cancelReason" TEXT,
    "zatcaStatus" TEXT NOT NULL DEFAULT 'NOT_REPORTED',
    "zatcaClearanceStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "zatcaQrCode" TEXT,
    "zatcaSubmittedAt" TIMESTAMP(3),
    "zatcaXmlUrl" TEXT,
    "zatcaUuid" TEXT,
    "zatcaInvoiceHash" TEXT,
    "zatcaPreviousInvoiceHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "userId" TEXT,
    "role" TEXT,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "details" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Equipment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "dailyRate" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentUsage" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "projectId" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "hoursUsed" DOUBLE PRECISION NOT NULL,
    "cost" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "operatorName" TEXT,
    "fuelCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EquipmentUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT,
    "supplierName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PoItem" (
    "id" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unitPrice" DOUBLE PRECISION NOT NULL,
    "receivedQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "PoItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Grn" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "receivedDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Grn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fileType" TEXT,
    "fileSize" INTEGER,
    "url" TEXT NOT NULL DEFAULT 'https://example.com/mock-file.pdf',
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "uploadMetadata" TEXT,
    "expiry" TIMESTAMP(3),
    "signedUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NumberingSequence" (
    "id" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NumberingSequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollBatch" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "totalAmount" DOUBLE PRECISION NOT NULL,
    "createdBy" TEXT NOT NULL DEFAULT 'SYSTEM',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayrollBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payslip" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "regularHours" DOUBLE PRECISION NOT NULL,
    "overtimeHours" DOUBLE PRECISION NOT NULL,
    "basicSalary" DOUBLE PRECISION NOT NULL,
    "overtimeSalary" DOUBLE PRECISION NOT NULL,
    "allowances" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "deductions" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "netSalary" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "paymentMethod" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payslip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Material" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "minStock" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "unitCost" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialMovement" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "materialId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL DEFAULT 'SYSTEM',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaterialMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RfqMessage" (
    "id" TEXT NOT NULL,
    "rfqId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderRole" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "attachmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RfqMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProposalVersion" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "versionNumber" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "fileDocumentId" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProposalVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProposalApproval" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "approvalRole" TEXT NOT NULL,
    "approvedBy" TEXT,
    "approvalStatus" TEXT NOT NULL DEFAULT 'Pending',
    "comments" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProposalApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProposalFollowUp" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "assignedUserId" TEXT,
    "followUpDueDate" TIMESTAMP(3) NOT NULL,
    "followUpStatus" TEXT NOT NULL DEFAULT 'Pending',
    "followUpNotes" TEXT,
    "completedBy" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProposalFollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionHeader" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "rfqId" TEXT,
    "proposalId" TEXT,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT,
    "transactionType" TEXT NOT NULL,
    "revisionCount" INTEGER NOT NULL DEFAULT 0,
    "dateCreated" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Draft',
    "currency" TEXT NOT NULL DEFAULT 'SR',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionHeader_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionParty" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "partyType" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "crNumber" TEXT,
    "vatNumber" TEXT,
    "address" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionParty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionLineItem" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "itemNumber" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "unit" TEXT NOT NULL,
    "costPricePerUnitExVat" DOUBLE PRECISION NOT NULL,
    "sellingPricePerUnitExVat" DOUBLE PRECISION NOT NULL,
    "totalCostExVat" DOUBLE PRECISION NOT NULL,
    "totalSellingExVat" DOUBLE PRECISION NOT NULL,
    "netProfitExVat" DOUBLE PRECISION NOT NULL,
    "markupPercentage" DOUBLE PRECISION NOT NULL,
    "grossMarginPercentage" DOUBLE PRECISION NOT NULL,
    "vatRatePercentage" DOUBLE PRECISION NOT NULL,
    "vatAmount" DOUBLE PRECISION NOT NULL,
    "totalIncVat" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionLineItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionFinancialSummary" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "vatRatePercentage" DOUBLE PRECISION NOT NULL,
    "totalCostExVat" DOUBLE PRECISION NOT NULL,
    "totalRevenueExVat" DOUBLE PRECISION NOT NULL,
    "netProfitExVat" DOUBLE PRECISION NOT NULL,
    "markupPercentage" DOUBLE PRECISION NOT NULL,
    "grossMarginPercentage" DOUBLE PRECISION NOT NULL,
    "clientVatAmount" DOUBLE PRECISION NOT NULL,
    "clientGrandTotalIncVat" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionFinancialSummary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionTerms" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "quoteValidityDays" INTEGER NOT NULL,
    "paymentTerms" TEXT NOT NULL,
    "deliveryWindowMinDays" INTEGER NOT NULL,
    "deliveryWindowMaxDays" INTEGER NOT NULL,
    "subVendorDeliveryType" TEXT NOT NULL,
    "clientFacingDeliveryMinDays" INTEGER NOT NULL,
    "clientFacingDeliveryMaxDays" INTEGER NOT NULL,
    "cancellationPolicy" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionTerms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionClientResponsibility" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "responsibilityText" TEXT NOT NULL,
    "isRequired" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionClientResponsibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransactionVersion" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "versionCode" TEXT NOT NULL,
    "revisionNumber" INTEGER NOT NULL,
    "documentId" TEXT,
    "status" TEXT NOT NULL,
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransactionVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Worker" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "first_name" TEXT NOT NULL,
    "last_name" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "nationality" TEXT,
    "passport_number" TEXT,
    "passport_expiry" TIMESTAMP(3),
    "iqama_number" TEXT,
    "iqama_expiry" TIMESTAMP(3),
    "date_of_birth" TIMESTAMP(3),
    "gender" TEXT,
    "blood_group" TEXT,
    "trade" TEXT,
    "job_title" TEXT,
    "skill_level" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "emergency_contact_name" TEXT,
    "emergency_contact_phone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "payroll_eligibility" BOOLEAN NOT NULL DEFAULT true,
    "billing_eligibility" BOOLEAN NOT NULL DEFAULT true,
    "base_salary" DECIMAL(65,30) DEFAULT 0,
    "hourly_rate" DECIMAL(65,30) DEFAULT 0,
    "overtime_rate" DECIMAL(65,30) DEFAULT 0,
    "housing_allowance" DECIMAL(65,30) DEFAULT 0,
    "transportation_allowance" DECIMAL(65,30) DEFAULT 0,
    "other_allowances" DECIMAL(65,30) DEFAULT 0,
    "bank_name" TEXT,
    "iban" TEXT,
    "accommodation_location" TEXT,
    "transport_route" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Worker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManpowerRequirement" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "contract_id" TEXT NOT NULL,
    "contract_scope_id" TEXT,
    "project_id" TEXT,
    "site_location" TEXT,
    "request_title" TEXT NOT NULL,
    "request_description" TEXT,
    "request_date" TIMESTAMP(3) NOT NULL,
    "required_start_date" TIMESTAMP(3) NOT NULL,
    "expected_end_date" TIMESTAMP(3),
    "shift_type" TEXT,
    "standard_hours_per_day" DOUBLE PRECISION,
    "standard_days_per_week" INTEGER,
    "billing_type" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "requested_by" TEXT NOT NULL,
    "submitted_by" TEXT,
    "submitted_at" TIMESTAMP(3),
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),
    "rejected_by" TEXT,
    "rejected_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "cancelled_by" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "cancellation_reason" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "ManpowerRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManpowerRequirementLine" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "manpower_requirement_id" TEXT NOT NULL,
    "trade" TEXT NOT NULL,
    "job_title" TEXT,
    "skill_category" TEXT,
    "certificate_requirement" TEXT,
    "required_quantity" INTEGER NOT NULL,
    "reserved_quantity" INTEGER NOT NULL DEFAULT 0,
    "assigned_quantity" INTEGER NOT NULL DEFAULT 0,
    "mobilized_quantity" INTEGER NOT NULL DEFAULT 0,
    "active_quantity" INTEGER NOT NULL DEFAULT 0,
    "released_quantity" INTEGER NOT NULL DEFAULT 0,
    "remaining_quantity" INTEGER NOT NULL DEFAULT 0,
    "fulfilment_percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "mobilization_percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "client_regular_rate" DECIMAL(65,30),
    "client_overtime_rate" DECIMAL(65,30),
    "default_worker_cost_rate" DECIMAL(65,30),
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ManpowerRequirementLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeploymentGroup" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "manpower_requirement_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "contract_id" TEXT NOT NULL,
    "contract_scope_id" TEXT,
    "project_id" TEXT,
    "site_location" TEXT,
    "supervisor_id" TEXT,
    "coordinator_id" TEXT,
    "shift_type" TEXT,
    "standard_hours_per_day" DOUBLE PRECISION,
    "standard_days_per_week" INTEGER,
    "start_date" TIMESTAMP(3) NOT NULL,
    "planned_end_date" TIMESTAMP(3),
    "actual_end_date" TIMESTAMP(3),
    "billing_aggregation_method" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_by" TEXT NOT NULL,
    "activated_by" TEXT,
    "activated_at" TIMESTAMP(3),
    "completed_by" TEXT,
    "completed_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeploymentGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeploymentGroupWorker" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "manpower_requirement_id" TEXT NOT NULL,
    "manpower_requirement_line_id" TEXT NOT NULL,
    "deployment_group_id" TEXT NOT NULL,
    "worker_id" TEXT NOT NULL,
    "worker_assignment_id" TEXT,
    "trade" TEXT NOT NULL,
    "job_title" TEXT,
    "client_regular_rate" DECIMAL(65,30),
    "client_overtime_rate" DECIMAL(65,30),
    "worker_regular_cost_rate" DECIMAL(65,30),
    "worker_overtime_cost_rate" DECIMAL(65,30),
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "replacement_for_worker_id" TEXT,
    "replaced_by_worker_id" TEXT,
    "added_by" TEXT NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_by" TEXT,
    "released_at" TIMESTAMP(3),
    "release_reason" TEXT,

    CONSTRAINT "DeploymentGroupWorker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkerAssignment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "manpower_requirement_id" TEXT,
    "manpower_requirement_line_id" TEXT,
    "deployment_group_id" TEXT,
    "worker_id" TEXT NOT NULL,
    "client_id" TEXT,
    "contract_id" TEXT,
    "project_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "clientId" TEXT,
    "contractId" TEXT,
    "projectId" TEXT,

    CONSTRAINT "WorkerAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MobilizationRecord" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "manpower_requirement_id" TEXT NOT NULL,
    "deployment_group_id" TEXT NOT NULL,
    "worker_assignment_id" TEXT NOT NULL,
    "worker_id" TEXT NOT NULL,
    "transport_status" TEXT NOT NULL DEFAULT 'PENDING',
    "accommodation_status" TEXT,
    "site_access_status" TEXT NOT NULL DEFAULT 'PENDING',
    "gate_pass_status" TEXT,
    "safety_induction_status" TEXT NOT NULL DEFAULT 'PENDING',
    "medical_clearance_status" TEXT NOT NULL DEFAULT 'PENDING',
    "ppe_issue_status" TEXT,
    "planned_mobilization_date" TIMESTAMP(3) NOT NULL,
    "actual_mobilization_date" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "completed_by" TEXT,
    "completed_at" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MobilizationRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attendance" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "manpower_requirement_id" TEXT NOT NULL,
    "deployment_group_id" TEXT NOT NULL,
    "worker_assignment_id" TEXT NOT NULL,
    "worker_id" TEXT NOT NULL,
    "work_date" TIMESTAMP(3) NOT NULL,
    "shift" TEXT,
    "attendance_status" TEXT NOT NULL DEFAULT 'PRESENT',
    "check_in_time" TIMESTAMP(3),
    "check_out_time" TIMESTAMP(3),
    "regular_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overtime_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "holiday_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "night_shift_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "absence_type" TEXT,
    "site_location" TEXT,
    "supervisor_notes" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupTimesheet" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "manpower_requirement_id" TEXT,
    "deployment_group_id" TEXT NOT NULL,
    "client_id" TEXT,
    "contract_id" TEXT,
    "project_id" TEXT,
    "period_type" TEXT NOT NULL DEFAULT 'MONTHLY',
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "worker_count" INTEGER NOT NULL DEFAULT 0,
    "total_regular_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_overtime_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_holiday_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_absence_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_leave_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_approved_regular_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "total_approved_overtime_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "client_signed_document_id" TEXT,
    "submitted_by" TEXT,
    "submitted_at" TIMESTAMP(3),
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "send_back_comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GroupTimesheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupTimesheetWorker" (
    "id" TEXT NOT NULL,
    "group_timesheet_id" TEXT NOT NULL,
    "deployment_group_worker_id" TEXT NOT NULL,
    "worker_id" TEXT NOT NULL,
    "regular_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "overtime_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "holiday_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "absence_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "leave_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "approved_regular_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "approved_overtime_hours" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GroupTimesheetWorker_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollReadyRecord" (
    "manpower_requirement_id" TEXT,
    "manpower_requirement_line_id" TEXT,
    "deployment_group_id" TEXT,
    "group_timesheet_id" TEXT,
    "group_timesheet_worker_id" TEXT,
    "hourly_rate" DOUBLE PRECISION DEFAULT 0,
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "payroll_period" TEXT,
    "worker_id" TEXT NOT NULL,
    "payroll_amount" DOUBLE PRECISION DEFAULT 0,
    "source_module" TEXT NOT NULL DEFAULT 'MANPOWER',
    "source_type" TEXT NOT NULL DEFAULT 'TIMESHEET',
    "source_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "assignment_id" TEXT,
    "normal_hours" DOUBLE PRECISION DEFAULT 0,
    "overtime_hours" DOUBLE PRECISION DEFAULT 0,
    "hourly_cost_rate" DOUBLE PRECISION DEFAULT 0,
    "overtime_cost_rate" DOUBLE PRECISION DEFAULT 0,
    "total_cost" DOUBLE PRECISION DEFAULT 0,
    "processing_status" TEXT DEFAULT 'PENDING',
    "pay_period_start" TEXT,
    "pay_period_end" TEXT,
    "approved_regular_hours" DOUBLE PRECISION DEFAULT 0,
    "approved_overtime_hours" DOUBLE PRECISION DEFAULT 0,
    "regular_cost_amount" DOUBLE PRECISION DEFAULT 0,
    "overtime_cost_amount" DOUBLE PRECISION DEFAULT 0,
    "allowances_amount" DOUBLE PRECISION DEFAULT 0,
    "deductions_amount" DOUBLE PRECISION DEFAULT 0,
    "gross_pay_amount" DOUBLE PRECISION DEFAULT 0,
    "workerAssignmentId" TEXT,

    CONSTRAINT "PayrollReadyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceReadyRecord" (
    "manpower_requirement_id" TEXT,
    "deployment_group_id" TEXT,
    "group_timesheet_id" TEXT,
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "client_id" TEXT,
    "contract_id" TEXT,
    "billing_amount" DOUBLE PRECISION DEFAULT 0,
    "source_module" TEXT NOT NULL DEFAULT 'MANPOWER',
    "source_type" TEXT NOT NULL DEFAULT 'TIMESHEET',
    "source_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "worker_id" TEXT,
    "assignment_id" TEXT,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "total_billable_hours" DOUBLE PRECISION DEFAULT 0,
    "billing_rate" DOUBLE PRECISION DEFAULT 0,
    "total_billable_amount" DOUBLE PRECISION DEFAULT 0,
    "project_id" TEXT,
    "total_billing" DOUBLE PRECISION DEFAULT 0,
    "clientId" TEXT,
    "contractId" TEXT,
    "projectId" TEXT,
    "milestoneId" TEXT,
    "stageId" TEXT,
    "description" TEXT DEFAULT '',
    "amount" DOUBLE PRECISION DEFAULT 0,
    "vatAmount" DOUBLE PRECISION DEFAULT 0,
    "totalAmount" DOUBLE PRECISION DEFAULT 0,
    "createdBy" TEXT DEFAULT 'SYSTEM',
    "sourceModule" TEXT DEFAULT 'manpower',
    "sourceType" TEXT DEFAULT 'timesheet',

    CONSTRAINT "InvoiceReadyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractScopeRoute" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "allocatedValue" DOUBLE PRECISION NOT NULL,
    "department" TEXT NOT NULL,
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractScopeRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentAssignment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "assignmentType" TEXT NOT NULL,
    "projectId" TEXT,
    "clientId" TEXT,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "dailyRate" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EquipmentAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EquipmentMaintenance" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "serviceType" TEXT NOT NULL DEFAULT 'PREVENTATIVE',
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "scheduledDate" TIMESTAMP(3) NOT NULL,
    "completedDate" TIMESTAMP(3),
    "meterHours" DOUBLE PRECISION,
    "technicianName" TEXT,
    "workshopVendor" TEXT,
    "partsCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "laborCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sparePartsUsed" TEXT,
    "notes" TEXT,
    "vendorInvoiceNo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EquipmentMaintenance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectScope" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "unit" TEXT,
    "contractValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectScope_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectCost" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "stageId" TEXT,
    "category" TEXT NOT NULL DEFAULT 'Other',
    "description" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "unit" TEXT,
    "unitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estimatedCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "actualCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "supplier" TEXT,
    "reference" TEXT,
    "sourceModule" TEXT NOT NULL DEFAULT 'MANUAL',
    "sourceKey" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectCost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectAmendment" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "valueChange" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "approvedBy" TEXT,
    "effectiveDate" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectAmendment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectDocument" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectAudit" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "performedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Client_code_key" ON "Client"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Rfq_code_key" ON "Rfq"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Proposal_code_key" ON "Proposal"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_code_key" ON "Contract"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_proposalId_key" ON "Contract"("proposalId");

-- CreateIndex
CREATE UNIQUE INDEX "Project_code_key" ON "Project"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Milestone_code_key" ON "Milestone"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Stage_code_key" ON "Stage"("code");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceRequest_code_key" ON "InvoiceRequest"("code");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceInvoice_code_key" ON "FinanceInvoice"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_code_key" ON "Payment"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_code_key" ON "Notification"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AuditLog_code_key" ON "AuditLog"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Equipment_code_key" ON "Equipment"("code");

-- CreateIndex
CREATE UNIQUE INDEX "EquipmentUsage_code_key" ON "EquipmentUsage"("code");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_code_key" ON "PurchaseOrder"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Grn_code_key" ON "Grn"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Document_code_key" ON "Document"("code");

-- CreateIndex
CREATE UNIQUE INDEX "NumberingSequence_recordType_key" ON "NumberingSequence"("recordType");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollBatch_code_key" ON "PayrollBatch"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Payslip_code_key" ON "Payslip"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Material_code_key" ON "Material"("code");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialMovement_code_key" ON "MaterialMovement"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProposalFollowUp_code_key" ON "ProposalFollowUp"("code");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionHeader_code_key" ON "TransactionHeader"("code");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionFinancialSummary_transactionId_key" ON "TransactionFinancialSummary"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionTerms_transactionId_key" ON "TransactionTerms"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "Worker_code_key" ON "Worker"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ManpowerRequirement_code_key" ON "ManpowerRequirement"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ManpowerRequirementLine_code_key" ON "ManpowerRequirementLine"("code");

-- CreateIndex
CREATE UNIQUE INDEX "DeploymentGroup_code_key" ON "DeploymentGroup"("code");

-- CreateIndex
CREATE UNIQUE INDEX "DeploymentGroupWorker_code_key" ON "DeploymentGroupWorker"("code");

-- CreateIndex
CREATE UNIQUE INDEX "WorkerAssignment_code_key" ON "WorkerAssignment"("code");

-- CreateIndex
CREATE UNIQUE INDEX "MobilizationRecord_code_key" ON "MobilizationRecord"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Attendance_code_key" ON "Attendance"("code");

-- CreateIndex
CREATE UNIQUE INDEX "GroupTimesheet_code_key" ON "GroupTimesheet"("code");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollReadyRecord_code_key" ON "PayrollReadyRecord"("code");

-- CreateIndex
CREATE UNIQUE INDEX "PayrollReadyRecord_source_key_key" ON "PayrollReadyRecord"("source_key");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceReadyRecord_code_key" ON "InvoiceReadyRecord"("code");

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceReadyRecord_source_key_key" ON "InvoiceReadyRecord"("source_key");

-- CreateIndex
CREATE UNIQUE INDEX "EquipmentAssignment_code_key" ON "EquipmentAssignment"("code");

-- CreateIndex
CREATE UNIQUE INDEX "EquipmentMaintenance_code_key" ON "EquipmentMaintenance"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectCost_code_key" ON "ProjectCost"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectAmendment_code_key" ON "ProjectAmendment"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectDocument_code_key" ON "ProjectDocument"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectAudit_code_key" ON "ProjectAudit"("code");

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rfq" ADD CONSTRAINT "Rfq_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "Rfq"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Stage" ADD CONSTRAINT "Stage_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "Milestone"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceRequest" ADD CONSTRAINT "InvoiceRequest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceInvoice" ADD CONSTRAINT "FinanceInvoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceInvoice" ADD CONSTRAINT "FinanceInvoice_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "InvoiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "FinanceInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentUsage" ADD CONSTRAINT "EquipmentUsage_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PoItem" ADD CONSTRAINT "PoItem_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Grn" ADD CONSTRAINT "Grn_poId_fkey" FOREIGN KEY ("poId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PayrollBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialMovement" ADD CONSTRAINT "MaterialMovement_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RfqMessage" ADD CONSTRAINT "RfqMessage_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "Rfq"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProposalVersion" ADD CONSTRAINT "ProposalVersion_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProposalApproval" ADD CONSTRAINT "ProposalApproval_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProposalFollowUp" ADD CONSTRAINT "ProposalFollowUp_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionHeader" ADD CONSTRAINT "TransactionHeader_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionParty" ADD CONSTRAINT "TransactionParty_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionLineItem" ADD CONSTRAINT "TransactionLineItem_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionFinancialSummary" ADD CONSTRAINT "TransactionFinancialSummary_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionTerms" ADD CONSTRAINT "TransactionTerms_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionClientResponsibility" ADD CONSTRAINT "TransactionClientResponsibility_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionVersion" ADD CONSTRAINT "TransactionVersion_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "TransactionHeader"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManpowerRequirement" ADD CONSTRAINT "ManpowerRequirement_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManpowerRequirement" ADD CONSTRAINT "ManpowerRequirement_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManpowerRequirement" ADD CONSTRAINT "ManpowerRequirement_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManpowerRequirementLine" ADD CONSTRAINT "ManpowerRequirementLine_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploymentGroup" ADD CONSTRAINT "DeploymentGroup_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploymentGroupWorker" ADD CONSTRAINT "DeploymentGroupWorker_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploymentGroupWorker" ADD CONSTRAINT "DeploymentGroupWorker_manpower_requirement_line_id_fkey" FOREIGN KEY ("manpower_requirement_line_id") REFERENCES "ManpowerRequirementLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploymentGroupWorker" ADD CONSTRAINT "DeploymentGroupWorker_deployment_group_id_fkey" FOREIGN KEY ("deployment_group_id") REFERENCES "DeploymentGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploymentGroupWorker" ADD CONSTRAINT "DeploymentGroupWorker_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeploymentGroupWorker" ADD CONSTRAINT "DeploymentGroupWorker_worker_assignment_id_fkey" FOREIGN KEY ("worker_assignment_id") REFERENCES "WorkerAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerAssignment" ADD CONSTRAINT "WorkerAssignment_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerAssignment" ADD CONSTRAINT "WorkerAssignment_manpower_requirement_line_id_fkey" FOREIGN KEY ("manpower_requirement_line_id") REFERENCES "ManpowerRequirementLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerAssignment" ADD CONSTRAINT "WorkerAssignment_deployment_group_id_fkey" FOREIGN KEY ("deployment_group_id") REFERENCES "DeploymentGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerAssignment" ADD CONSTRAINT "WorkerAssignment_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerAssignment" ADD CONSTRAINT "WorkerAssignment_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerAssignment" ADD CONSTRAINT "WorkerAssignment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkerAssignment" ADD CONSTRAINT "WorkerAssignment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilizationRecord" ADD CONSTRAINT "MobilizationRecord_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilizationRecord" ADD CONSTRAINT "MobilizationRecord_deployment_group_id_fkey" FOREIGN KEY ("deployment_group_id") REFERENCES "DeploymentGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilizationRecord" ADD CONSTRAINT "MobilizationRecord_worker_assignment_id_fkey" FOREIGN KEY ("worker_assignment_id") REFERENCES "WorkerAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobilizationRecord" ADD CONSTRAINT "MobilizationRecord_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_deployment_group_id_fkey" FOREIGN KEY ("deployment_group_id") REFERENCES "DeploymentGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_worker_assignment_id_fkey" FOREIGN KEY ("worker_assignment_id") REFERENCES "WorkerAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attendance" ADD CONSTRAINT "Attendance_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupTimesheet" ADD CONSTRAINT "GroupTimesheet_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupTimesheet" ADD CONSTRAINT "GroupTimesheet_deployment_group_id_fkey" FOREIGN KEY ("deployment_group_id") REFERENCES "DeploymentGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupTimesheetWorker" ADD CONSTRAINT "GroupTimesheetWorker_group_timesheet_id_fkey" FOREIGN KEY ("group_timesheet_id") REFERENCES "GroupTimesheet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupTimesheetWorker" ADD CONSTRAINT "GroupTimesheetWorker_deployment_group_worker_id_fkey" FOREIGN KEY ("deployment_group_worker_id") REFERENCES "DeploymentGroupWorker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupTimesheetWorker" ADD CONSTRAINT "GroupTimesheetWorker_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollReadyRecord" ADD CONSTRAINT "PayrollReadyRecord_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollReadyRecord" ADD CONSTRAINT "PayrollReadyRecord_manpower_requirement_line_id_fkey" FOREIGN KEY ("manpower_requirement_line_id") REFERENCES "ManpowerRequirementLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollReadyRecord" ADD CONSTRAINT "PayrollReadyRecord_deployment_group_id_fkey" FOREIGN KEY ("deployment_group_id") REFERENCES "DeploymentGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollReadyRecord" ADD CONSTRAINT "PayrollReadyRecord_group_timesheet_id_fkey" FOREIGN KEY ("group_timesheet_id") REFERENCES "GroupTimesheet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollReadyRecord" ADD CONSTRAINT "PayrollReadyRecord_group_timesheet_worker_id_fkey" FOREIGN KEY ("group_timesheet_worker_id") REFERENCES "GroupTimesheetWorker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollReadyRecord" ADD CONSTRAINT "PayrollReadyRecord_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollReadyRecord" ADD CONSTRAINT "PayrollReadyRecord_workerAssignmentId_fkey" FOREIGN KEY ("workerAssignmentId") REFERENCES "WorkerAssignment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReadyRecord" ADD CONSTRAINT "InvoiceReadyRecord_manpower_requirement_id_fkey" FOREIGN KEY ("manpower_requirement_id") REFERENCES "ManpowerRequirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReadyRecord" ADD CONSTRAINT "InvoiceReadyRecord_deployment_group_id_fkey" FOREIGN KEY ("deployment_group_id") REFERENCES "DeploymentGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReadyRecord" ADD CONSTRAINT "InvoiceReadyRecord_group_timesheet_id_fkey" FOREIGN KEY ("group_timesheet_id") REFERENCES "GroupTimesheet"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReadyRecord" ADD CONSTRAINT "InvoiceReadyRecord_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReadyRecord" ADD CONSTRAINT "InvoiceReadyRecord_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "Worker"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReadyRecord" ADD CONSTRAINT "InvoiceReadyRecord_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvoiceReadyRecord" ADD CONSTRAINT "InvoiceReadyRecord_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractScopeRoute" ADD CONSTRAINT "ContractScopeRoute_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentAssignment" ADD CONSTRAINT "EquipmentAssignment_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EquipmentMaintenance" ADD CONSTRAINT "EquipmentMaintenance_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "Equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectScope" ADD CONSTRAINT "ProjectScope_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCost" ADD CONSTRAINT "ProjectCost_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectCost" ADD CONSTRAINT "ProjectCost_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectAmendment" ADD CONSTRAINT "ProjectAmendment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectAudit" ADD CONSTRAINT "ProjectAudit_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'SAR',
    "balance" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "entryDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "description" TEXT NOT NULL,
    "referenceType" TEXT NOT NULL,
    "referenceId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "totalDebit" DOUBLE PRECISION NOT NULL,
    "totalCredit" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntryLine" (
    "id" TEXT NOT NULL,
    "journalEntryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "debit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "credit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "description" TEXT,

    CONSTRAINT "JournalEntryLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_code_key" ON "Account"("code");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_code_key" ON "JournalEntry"("code");

-- AddForeignKey
ALTER TABLE "JournalEntryLine" ADD CONSTRAINT "JournalEntryLine_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntryLine" ADD CONSTRAINT "JournalEntryLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

