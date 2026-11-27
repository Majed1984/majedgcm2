
Object.defineProperty(exports, "__esModule", { value: true });

const {
  Decimal,
  objectEnumValues,
  makeStrictEnum,
  Public,
  getRuntime,
  skip
} = require('./runtime/index-browser.js')


const Prisma = {}

exports.Prisma = Prisma
exports.$Enums = {}

/**
 * Prisma Client JS version: 5.22.0
 * Query Engine version: 605197351a3c8bdd595af2d2a9bc3025bca48ea2
 */
Prisma.prismaVersion = {
  client: "5.22.0",
  engine: "605197351a3c8bdd595af2d2a9bc3025bca48ea2"
}

Prisma.PrismaClientKnownRequestError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientKnownRequestError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)};
Prisma.PrismaClientUnknownRequestError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientUnknownRequestError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.PrismaClientRustPanicError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientRustPanicError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.PrismaClientInitializationError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientInitializationError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.PrismaClientValidationError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`PrismaClientValidationError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.NotFoundError = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`NotFoundError is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.Decimal = Decimal

/**
 * Re-export of sql-template-tag
 */
Prisma.sql = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`sqltag is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.empty = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`empty is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.join = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`join is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.raw = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`raw is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.validator = Public.validator

/**
* Extensions
*/
Prisma.getExtensionContext = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`Extensions.getExtensionContext is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}
Prisma.defineExtension = () => {
  const runtimeName = getRuntime().prettyName;
  throw new Error(`Extensions.defineExtension is unable to run in this browser environment, or has been bundled for the browser (running in ${runtimeName}).
In case this error is unexpected for you, please report it in https://pris.ly/prisma-prisma-bug-report`,
)}

/**
 * Shorthand utilities for JSON filtering
 */
Prisma.DbNull = objectEnumValues.instances.DbNull
Prisma.JsonNull = objectEnumValues.instances.JsonNull
Prisma.AnyNull = objectEnumValues.instances.AnyNull

Prisma.NullTypes = {
  DbNull: objectEnumValues.classes.DbNull,
  JsonNull: objectEnumValues.classes.JsonNull,
  AnyNull: objectEnumValues.classes.AnyNull
}



/**
 * Enums
 */

exports.Prisma.TransactionIsolationLevel = makeStrictEnum({
  ReadUncommitted: 'ReadUncommitted',
  ReadCommitted: 'ReadCommitted',
  RepeatableRead: 'RepeatableRead',
  Serializable: 'Serializable'
});

exports.Prisma.UserScalarFieldEnum = {
  id: 'id',
  email: 'email',
  passwordHash: 'passwordHash',
  name: 'name',
  role: 'role',
  isActive: 'isActive',
  createdAt: 'createdAt'
};

exports.Prisma.ClientScalarFieldEnum = {
  id: 'id',
  code: 'code',
  name: 'name',
  type: 'type',
  email: 'email',
  phone: 'phone',
  vatNumber: 'vatNumber',
  crNumber: 'crNumber',
  street: 'street',
  buildingNumber: 'buildingNumber',
  city: 'city',
  postalZone: 'postalZone',
  country: 'country',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ContactScalarFieldEnum = {
  id: 'id',
  clientId: 'clientId',
  name: 'name',
  role: 'role',
  email: 'email',
  phone: 'phone',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.RfqScalarFieldEnum = {
  id: 'id',
  code: 'code',
  clientId: 'clientId',
  type: 'type',
  title: 'title',
  description: 'description',
  requestedScope: 'requestedScope',
  priority: 'priority',
  submissionDeadline: 'submissionDeadline',
  status: 'status',
  declineReason: 'declineReason',
  declinedBy: 'declinedBy',
  declinedAt: 'declinedAt',
  assignedTeamId: 'assignedTeamId',
  assignedUserIds: 'assignedUserIds',
  assignmentNotes: 'assignmentNotes',
  assignedBy: 'assignedBy',
  assignedAt: 'assignedAt',
  sourcingDeadline: 'sourcingDeadline',
  aiAnalysis: 'aiAnalysis',
  revisionCount: 'revisionCount',
  followUpFrequencyDays: 'followUpFrequencyDays',
  adminApproved: 'adminApproved',
  teamLeadApproved: 'teamLeadApproved',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProposalScalarFieldEnum = {
  id: 'id',
  code: 'code',
  rfqId: 'rfqId',
  clientId: 'clientId',
  title: 'title',
  value: 'value',
  status: 'status',
  rejectReason: 'rejectReason',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ContractScalarFieldEnum = {
  id: 'id',
  code: 'code',
  proposalId: 'proposalId',
  clientId: 'clientId',
  title: 'title',
  value: 'value',
  type: 'type',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProjectScalarFieldEnum = {
  id: 'id',
  code: 'code',
  contractId: 'contractId',
  clientId: 'clientId',
  poReference: 'poReference',
  projectManager: 'projectManager',
  site: 'site',
  location: 'location',
  title: 'title',
  description: 'description',
  priority: 'priority',
  startDate: 'startDate',
  targetEndDate: 'targetEndDate',
  status: 'status',
  progress: 'progress',
  estimatedCost: 'estimatedCost',
  actualCost: 'actualCost',
  contractValue: 'contractValue',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.MilestoneScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  name: 'name',
  description: 'description',
  estimatedValue: 'estimatedValue',
  estimatedCost: 'estimatedCost',
  actualCost: 'actualCost',
  weight: 'weight',
  billingMethod: 'billingMethod',
  plannedStartDate: 'plannedStartDate',
  plannedEndDate: 'plannedEndDate',
  actualStartDate: 'actualStartDate',
  actualEndDate: 'actualEndDate',
  progress: 'progress',
  approvedProgress: 'approvedProgress',
  status: 'status',
  approvalStatus: 'approvalStatus',
  invoiceStatus: 'invoiceStatus',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.StageScalarFieldEnum = {
  id: 'id',
  code: 'code',
  milestoneId: 'milestoneId',
  name: 'name',
  description: 'description',
  estimatedValue: 'estimatedValue',
  actualCost: 'actualCost',
  progress: 'progress',
  weight: 'weight',
  approvedProgress: 'approvedProgress',
  status: 'status',
  billingEligibility: 'billingEligibility',
  approvalRequirement: 'approvalRequirement',
  plannedStartDate: 'plannedStartDate',
  plannedEndDate: 'plannedEndDate',
  actualStartDate: 'actualStartDate',
  actualEndDate: 'actualEndDate',
  invoiceRequestStatus: 'invoiceRequestStatus',
  estMaterials: 'estMaterials',
  estManpower: 'estManpower',
  estEquipment: 'estEquipment',
  estSubcontractor: 'estSubcontractor',
  estTransportation: 'estTransportation',
  estOverhead: 'estOverhead',
  estOtherCosts: 'estOtherCosts',
  actMaterials: 'actMaterials',
  actManpower: 'actManpower',
  actEquipment: 'actEquipment',
  actSubcontractor: 'actSubcontractor',
  actTransportation: 'actTransportation',
  actOverhead: 'actOverhead',
  actOtherCosts: 'actOtherCosts',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.StageCostLineItemScalarFieldEnum = {
  id: 'id',
  stageId: 'stageId',
  category: 'category',
  isActual: 'isActual',
  itemName: 'itemName',
  unit: 'unit',
  quantity: 'quantity',
  unitPrice: 'unitPrice',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.InvoiceRequestScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  amount: 'amount',
  status: 'status',
  milestoneId: 'milestoneId',
  stageId: 'stageId',
  requestType: 'requestType',
  description: 'description',
  progressPercent: 'progressPercent',
  quantity: 'quantity',
  cumulativeWorkVal: 'cumulativeWorkVal',
  previousWorkVal: 'previousWorkVal',
  currentWorkVal: 'currentWorkVal',
  retentionRate: 'retentionRate',
  retentionDeducted: 'retentionDeducted',
  advanceDeducted: 'advanceDeducted',
  netPayable: 'netPayable',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.FinanceInvoiceScalarFieldEnum = {
  id: 'id',
  code: 'code',
  clientId: 'clientId',
  requestId: 'requestId',
  invoiceReadyRecordId: 'invoiceReadyRecordId',
  amount: 'amount',
  vatAmount: 'vatAmount',
  grossAmount: 'grossAmount',
  status: 'status',
  isIssued: 'isIssued',
  issuanceStatus: 'issuanceStatus',
  issuanceClaimToken: 'issuanceClaimToken',
  issuanceClaimedAt: 'issuanceClaimedAt',
  cancelReason: 'cancelReason',
  zatcaUuid: 'zatcaUuid',
  zatcaInvoiceHash: 'zatcaInvoiceHash',
  zatcaPreviousInvoiceHash: 'zatcaPreviousInvoiceHash',
  zatcaQrCode: 'zatcaQrCode',
  zatcaClearanceStatus: 'zatcaClearanceStatus',
  zatcaSubmittedAt: 'zatcaSubmittedAt',
  zatcaXmlUrl: 'zatcaXmlUrl',
  zatcaSignedXml: 'zatcaSignedXml',
  zatcaSubmissionPayload: 'zatcaSubmissionPayload',
  zatcaGatewayResponse: 'zatcaGatewayResponse',
  zatcaComplianceStatus: 'zatcaComplianceStatus',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.FinanceInvoiceLineScalarFieldEnum = {
  id: 'id',
  invoiceId: 'invoiceId',
  lineNumber: 'lineNumber',
  name: 'name',
  description: 'description',
  quantity: 'quantity',
  unitCode: 'unitCode',
  unitPrice: 'unitPrice',
  vatRate: 'vatRate',
  discountAmount: 'discountAmount',
  lineExtensionAmount: 'lineExtensionAmount',
  taxAmount: 'taxAmount',
  roundingAmount: 'roundingAmount',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.PaymentScalarFieldEnum = {
  id: 'id',
  code: 'code',
  invoiceId: 'invoiceId',
  amount: 'amount',
  paymentDate: 'paymentDate',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.PaymentIdempotencyRecordScalarFieldEnum = {
  id: 'id',
  invoiceId: 'invoiceId',
  idempotencyKey: 'idempotencyKey',
  requestFingerprint: 'requestFingerprint',
  status: 'status',
  paymentId: 'paymentId',
  responseStatus: 'responseStatus',
  responsePayload: 'responsePayload',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.SystemSettingScalarFieldEnum = {
  key: 'key',
  value: 'value',
  updatedAt: 'updatedAt',
  updatedBy: 'updatedBy'
};

exports.Prisma.NotificationScalarFieldEnum = {
  id: 'id',
  code: 'code',
  userId: 'userId',
  role: 'role',
  title: 'title',
  message: 'message',
  isRead: 'isRead',
  createdAt: 'createdAt'
};

exports.Prisma.AuditLogScalarFieldEnum = {
  id: 'id',
  code: 'code',
  action: 'action',
  entity: 'entity',
  entityId: 'entityId',
  details: 'details',
  createdAt: 'createdAt'
};

exports.Prisma.EquipmentScalarFieldEnum = {
  id: 'id',
  code: 'code',
  name: 'name',
  type: 'type',
  dailyRate: 'dailyRate',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.EquipmentMaintenanceScalarFieldEnum = {
  id: 'id',
  code: 'code',
  equipmentId: 'equipmentId',
  serviceType: 'serviceType',
  priority: 'priority',
  status: 'status',
  title: 'title',
  description: 'description',
  scheduledDate: 'scheduledDate',
  completedDate: 'completedDate',
  meterHours: 'meterHours',
  technicianName: 'technicianName',
  workshopVendor: 'workshopVendor',
  partsCost: 'partsCost',
  laborCost: 'laborCost',
  totalCost: 'totalCost',
  sparePartsUsed: 'sparePartsUsed',
  notes: 'notes',
  vendorInvoiceNo: 'vendorInvoiceNo',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.EquipmentUsageScalarFieldEnum = {
  id: 'id',
  code: 'code',
  equipmentId: 'equipmentId',
  projectId: 'projectId',
  date: 'date',
  hoursUsed: 'hoursUsed',
  cost: 'cost',
  status: 'status',
  operatorName: 'operatorName',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.PurchaseOrderScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  requisitionId: 'requisitionId',
  supplierName: 'supplierName',
  status: 'status',
  totalAmount: 'totalAmount',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.PoItemScalarFieldEnum = {
  id: 'id',
  poId: 'poId',
  requisitionItemId: 'requisitionItemId',
  description: 'description',
  quantity: 'quantity',
  unitPrice: 'unitPrice',
  receivedQuantity: 'receivedQuantity'
};

exports.Prisma.GrnScalarFieldEnum = {
  id: 'id',
  code: 'code',
  poId: 'poId',
  receivedDate: 'receivedDate',
  receivedBy: 'receivedBy',
  createdAt: 'createdAt'
};

exports.Prisma.SiteMaterialRequisitionScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  stageId: 'stageId',
  status: 'status',
  requestedBy: 'requestedBy',
  requiredDate: 'requiredDate',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.SiteMaterialRequisitionItemScalarFieldEnum = {
  id: 'id',
  requisitionId: 'requisitionId',
  materialId: 'materialId',
  description: 'description',
  quantity: 'quantity',
  unit: 'unit',
  estimatedCost: 'estimatedCost'
};

exports.Prisma.VendorBillScalarFieldEnum = {
  id: 'id',
  code: 'code',
  vendorBillNo: 'vendorBillNo',
  supplierName: 'supplierName',
  poId: 'poId',
  projectId: 'projectId',
  subtotal: 'subtotal',
  vatAmount: 'vatAmount',
  totalAmount: 'totalAmount',
  status: 'status',
  matchingStatus: 'matchingStatus',
  matchNotes: 'matchNotes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.VendorBillItemScalarFieldEnum = {
  id: 'id',
  billId: 'billId',
  poItemId: 'poItemId',
  quantityBilled: 'quantityBilled',
  unitPrice: 'unitPrice',
  totalExVat: 'totalExVat'
};

exports.Prisma.DocumentScalarFieldEnum = {
  id: 'id',
  code: 'code',
  name: 'name',
  fileType: 'fileType',
  fileSize: 'fileSize',
  url: 'url',
  entityType: 'entityType',
  entityId: 'entityId',
  uploadMetadata: 'uploadMetadata',
  expiry: 'expiry',
  signedUrl: 'signedUrl',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.NumberingSequenceScalarFieldEnum = {
  id: 'id',
  recordType: 'recordType',
  prefix: 'prefix',
  year: 'year',
  sequence: 'sequence',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.PayrollBatchScalarFieldEnum = {
  id: 'id',
  code: 'code',
  name: 'name',
  status: 'status',
  totalAmount: 'totalAmount',
  createdBy: 'createdBy',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.PayrollBatchSourceScalarFieldEnum = {
  id: 'id',
  payrollBatchId: 'payrollBatchId',
  groupTimesheetId: 'groupTimesheetId',
  totalRegularHours: 'totalRegularHours',
  totalOvertimeHours: 'totalOvertimeHours',
  workerCount: 'workerCount',
  consumedBy: 'consumedBy',
  consumedAt: 'consumedAt'
};

exports.Prisma.PayslipScalarFieldEnum = {
  id: 'id',
  code: 'code',
  batchId: 'batchId',
  workerId: 'workerId',
  regularHours: 'regularHours',
  overtimeHours: 'overtimeHours',
  basicSalary: 'basicSalary',
  overtimeSalary: 'overtimeSalary',
  allowances: 'allowances',
  deductions: 'deductions',
  netSalary: 'netSalary',
  status: 'status',
  paymentMethod: 'paymentMethod',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.MaterialScalarFieldEnum = {
  id: 'id',
  code: 'code',
  name: 'name',
  description: 'description',
  quantity: 'quantity',
  minStock: 'minStock',
  unitCost: 'unitCost',
  unit: 'unit',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.MaterialMovementScalarFieldEnum = {
  id: 'id',
  code: 'code',
  materialId: 'materialId',
  type: 'type',
  quantity: 'quantity',
  reference: 'reference',
  notes: 'notes',
  createdBy: 'createdBy',
  createdAt: 'createdAt'
};

exports.Prisma.RfqMessageScalarFieldEnum = {
  id: 'id',
  rfqId: 'rfqId',
  senderId: 'senderId',
  senderRole: 'senderRole',
  message: 'message',
  attachmentId: 'attachmentId',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProposalVersionScalarFieldEnum = {
  id: 'id',
  proposalId: 'proposalId',
  versionNumber: 'versionNumber',
  revisionNumber: 'revisionNumber',
  fileDocumentId: 'fileDocumentId',
  uploadedBy: 'uploadedBy',
  isLocked: 'isLocked',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProposalApprovalScalarFieldEnum = {
  id: 'id',
  proposalId: 'proposalId',
  approvalRole: 'approvalRole',
  approvedBy: 'approvedBy',
  approvalStatus: 'approvalStatus',
  comments: 'comments',
  approvedAt: 'approvedAt',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProposalFollowUpScalarFieldEnum = {
  id: 'id',
  code: 'code',
  proposalId: 'proposalId',
  assignedUserId: 'assignedUserId',
  followUpDueDate: 'followUpDueDate',
  followUpStatus: 'followUpStatus',
  followUpNotes: 'followUpNotes',
  completedBy: 'completedBy',
  completedAt: 'completedAt',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TransactionHeaderScalarFieldEnum = {
  id: 'id',
  code: 'code',
  rfqId: 'rfqId',
  proposalId: 'proposalId',
  clientId: 'clientId',
  projectId: 'projectId',
  transactionType: 'transactionType',
  revisionCount: 'revisionCount',
  dateCreated: 'dateCreated',
  subject: 'subject',
  status: 'status',
  currency: 'currency',
  createdBy: 'createdBy',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TransactionPartyScalarFieldEnum = {
  id: 'id',
  transactionId: 'transactionId',
  partyType: 'partyType',
  name: 'name',
  contactName: 'contactName',
  email: 'email',
  phone: 'phone',
  crNumber: 'crNumber',
  vatNumber: 'vatNumber',
  address: 'address',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TransactionLineItemScalarFieldEnum = {
  id: 'id',
  transactionId: 'transactionId',
  itemNumber: 'itemNumber',
  description: 'description',
  quantity: 'quantity',
  unit: 'unit',
  costPricePerUnitExVat: 'costPricePerUnitExVat',
  sellingPricePerUnitExVat: 'sellingPricePerUnitExVat',
  totalCostExVat: 'totalCostExVat',
  totalSellingExVat: 'totalSellingExVat',
  netProfitExVat: 'netProfitExVat',
  markupPercentage: 'markupPercentage',
  grossMarginPercentage: 'grossMarginPercentage',
  vatRatePercentage: 'vatRatePercentage',
  vatAmount: 'vatAmount',
  totalIncVat: 'totalIncVat',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TransactionFinancialSummaryScalarFieldEnum = {
  id: 'id',
  transactionId: 'transactionId',
  currency: 'currency',
  vatRatePercentage: 'vatRatePercentage',
  totalCostExVat: 'totalCostExVat',
  totalRevenueExVat: 'totalRevenueExVat',
  netProfitExVat: 'netProfitExVat',
  markupPercentage: 'markupPercentage',
  grossMarginPercentage: 'grossMarginPercentage',
  clientVatAmount: 'clientVatAmount',
  clientGrandTotalIncVat: 'clientGrandTotalIncVat',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TransactionTermsScalarFieldEnum = {
  id: 'id',
  transactionId: 'transactionId',
  quoteValidityDays: 'quoteValidityDays',
  paymentTerms: 'paymentTerms',
  deliveryWindowMinDays: 'deliveryWindowMinDays',
  deliveryWindowMaxDays: 'deliveryWindowMaxDays',
  subVendorDeliveryType: 'subVendorDeliveryType',
  clientFacingDeliveryMinDays: 'clientFacingDeliveryMinDays',
  clientFacingDeliveryMaxDays: 'clientFacingDeliveryMaxDays',
  cancellationPolicy: 'cancellationPolicy',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TransactionClientResponsibilityScalarFieldEnum = {
  id: 'id',
  transactionId: 'transactionId',
  responsibilityText: 'responsibilityText',
  isRequired: 'isRequired',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.TransactionVersionScalarFieldEnum = {
  id: 'id',
  transactionId: 'transactionId',
  versionCode: 'versionCode',
  revisionNumber: 'revisionNumber',
  documentId: 'documentId',
  status: 'status',
  isLocked: 'isLocked',
  archivedAt: 'archivedAt',
  createdBy: 'createdBy',
  createdAt: 'createdAt'
};

exports.Prisma.WorkerScalarFieldEnum = {
  id: 'id',
  code: 'code',
  first_name: 'first_name',
  last_name: 'last_name',
  full_name: 'full_name',
  nationality: 'nationality',
  passport_number: 'passport_number',
  passport_expiry: 'passport_expiry',
  iqama_number: 'iqama_number',
  iqama_expiry: 'iqama_expiry',
  date_of_birth: 'date_of_birth',
  gender: 'gender',
  blood_group: 'blood_group',
  trade: 'trade',
  job_title: 'job_title',
  skill_level: 'skill_level',
  email: 'email',
  phone: 'phone',
  emergency_contact_name: 'emergency_contact_name',
  emergency_contact_phone: 'emergency_contact_phone',
  status: 'status',
  payroll_eligibility: 'payroll_eligibility',
  billing_eligibility: 'billing_eligibility',
  base_salary: 'base_salary',
  hourly_rate: 'hourly_rate',
  overtime_rate: 'overtime_rate',
  housing_allowance: 'housing_allowance',
  transportation_allowance: 'transportation_allowance',
  other_allowances: 'other_allowances',
  bank_name: 'bank_name',
  iban: 'iban',
  accommodation_location: 'accommodation_location',
  transport_route: 'transport_route',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ManpowerRequirementScalarFieldEnum = {
  id: 'id',
  code: 'code',
  client_id: 'client_id',
  contract_id: 'contract_id',
  contract_scope_id: 'contract_scope_id',
  project_id: 'project_id',
  site_location: 'site_location',
  request_title: 'request_title',
  request_description: 'request_description',
  request_date: 'request_date',
  required_start_date: 'required_start_date',
  expected_end_date: 'expected_end_date',
  shift_type: 'shift_type',
  standard_hours_per_day: 'standard_hours_per_day',
  standard_days_per_week: 'standard_days_per_week',
  billing_type: 'billing_type',
  priority: 'priority',
  status: 'status',
  requested_by: 'requested_by',
  submitted_by: 'submitted_by',
  submitted_at: 'submitted_at',
  approved_by: 'approved_by',
  approved_at: 'approved_at',
  rejected_by: 'rejected_by',
  rejected_at: 'rejected_at',
  rejection_reason: 'rejection_reason',
  cancelled_by: 'cancelled_by',
  cancelled_at: 'cancelled_at',
  cancellation_reason: 'cancellation_reason',
  notes: 'notes',
  created_at: 'created_at',
  updated_at: 'updated_at',
  archived_at: 'archived_at'
};

exports.Prisma.ManpowerRequirementLineScalarFieldEnum = {
  id: 'id',
  code: 'code',
  manpower_requirement_id: 'manpower_requirement_id',
  trade: 'trade',
  job_title: 'job_title',
  skill_category: 'skill_category',
  certificate_requirement: 'certificate_requirement',
  required_quantity: 'required_quantity',
  reserved_quantity: 'reserved_quantity',
  assigned_quantity: 'assigned_quantity',
  mobilized_quantity: 'mobilized_quantity',
  active_quantity: 'active_quantity',
  released_quantity: 'released_quantity',
  remaining_quantity: 'remaining_quantity',
  fulfilment_percentage: 'fulfilment_percentage',
  mobilization_percentage: 'mobilization_percentage',
  client_regular_rate: 'client_regular_rate',
  client_overtime_rate: 'client_overtime_rate',
  default_worker_cost_rate: 'default_worker_cost_rate',
  start_date: 'start_date',
  end_date: 'end_date',
  notes: 'notes',
  created_at: 'created_at',
  updated_at: 'updated_at'
};

exports.Prisma.DeploymentGroupScalarFieldEnum = {
  id: 'id',
  code: 'code',
  manpower_requirement_id: 'manpower_requirement_id',
  name: 'name',
  client_id: 'client_id',
  contract_id: 'contract_id',
  contract_scope_id: 'contract_scope_id',
  project_id: 'project_id',
  site_location: 'site_location',
  supervisor_id: 'supervisor_id',
  coordinator_id: 'coordinator_id',
  shift_type: 'shift_type',
  standard_hours_per_day: 'standard_hours_per_day',
  standard_days_per_week: 'standard_days_per_week',
  start_date: 'start_date',
  planned_end_date: 'planned_end_date',
  actual_end_date: 'actual_end_date',
  billing_aggregation_method: 'billing_aggregation_method',
  status: 'status',
  created_by: 'created_by',
  activated_by: 'activated_by',
  activated_at: 'activated_at',
  completed_by: 'completed_by',
  completed_at: 'completed_at',
  notes: 'notes',
  created_at: 'created_at',
  updated_at: 'updated_at'
};

exports.Prisma.DeploymentGroupWorkerScalarFieldEnum = {
  id: 'id',
  code: 'code',
  manpower_requirement_id: 'manpower_requirement_id',
  manpower_requirement_line_id: 'manpower_requirement_line_id',
  deployment_group_id: 'deployment_group_id',
  worker_id: 'worker_id',
  worker_assignment_id: 'worker_assignment_id',
  trade: 'trade',
  job_title: 'job_title',
  client_regular_rate: 'client_regular_rate',
  client_overtime_rate: 'client_overtime_rate',
  worker_regular_cost_rate: 'worker_regular_cost_rate',
  worker_overtime_cost_rate: 'worker_overtime_cost_rate',
  start_date: 'start_date',
  end_date: 'end_date',
  status: 'status',
  replacement_for_worker_id: 'replacement_for_worker_id',
  replaced_by_worker_id: 'replaced_by_worker_id',
  added_by: 'added_by',
  added_at: 'added_at',
  released_by: 'released_by',
  released_at: 'released_at',
  release_reason: 'release_reason'
};

exports.Prisma.WorkerAssignmentScalarFieldEnum = {
  id: 'id',
  code: 'code',
  manpower_requirement_id: 'manpower_requirement_id',
  manpower_requirement_line_id: 'manpower_requirement_line_id',
  deployment_group_id: 'deployment_group_id',
  worker_id: 'worker_id',
  client_id: 'client_id',
  contract_id: 'contract_id',
  project_id: 'project_id',
  status: 'status',
  start_date: 'start_date',
  end_date: 'end_date',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  clientId: 'clientId',
  contractId: 'contractId',
  projectId: 'projectId'
};

exports.Prisma.MobilizationRecordScalarFieldEnum = {
  id: 'id',
  code: 'code',
  manpower_requirement_id: 'manpower_requirement_id',
  deployment_group_id: 'deployment_group_id',
  worker_assignment_id: 'worker_assignment_id',
  worker_id: 'worker_id',
  transport_status: 'transport_status',
  accommodation_status: 'accommodation_status',
  site_access_status: 'site_access_status',
  gate_pass_status: 'gate_pass_status',
  safety_induction_status: 'safety_induction_status',
  medical_clearance_status: 'medical_clearance_status',
  ppe_issue_status: 'ppe_issue_status',
  planned_mobilization_date: 'planned_mobilization_date',
  actual_mobilization_date: 'actual_mobilization_date',
  status: 'status',
  completed_by: 'completed_by',
  completed_at: 'completed_at',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.AttendanceScalarFieldEnum = {
  id: 'id',
  code: 'code',
  manpower_requirement_id: 'manpower_requirement_id',
  deployment_group_id: 'deployment_group_id',
  worker_assignment_id: 'worker_assignment_id',
  worker_id: 'worker_id',
  work_date: 'work_date',
  shift: 'shift',
  attendance_status: 'attendance_status',
  check_in_time: 'check_in_time',
  check_out_time: 'check_out_time',
  regular_hours: 'regular_hours',
  overtime_hours: 'overtime_hours',
  holiday_hours: 'holiday_hours',
  night_shift_hours: 'night_shift_hours',
  absence_type: 'absence_type',
  site_location: 'site_location',
  supervisor_notes: 'supervisor_notes',
  created_by: 'created_by',
  created_at: 'created_at',
  updated_at: 'updated_at'
};

exports.Prisma.GroupTimesheetScalarFieldEnum = {
  id: 'id',
  code: 'code',
  manpower_requirement_id: 'manpower_requirement_id',
  deployment_group_id: 'deployment_group_id',
  client_id: 'client_id',
  contract_id: 'contract_id',
  project_id: 'project_id',
  period_type: 'period_type',
  period_start: 'period_start',
  period_end: 'period_end',
  worker_count: 'worker_count',
  total_regular_hours: 'total_regular_hours',
  total_overtime_hours: 'total_overtime_hours',
  total_holiday_hours: 'total_holiday_hours',
  total_absence_hours: 'total_absence_hours',
  total_leave_hours: 'total_leave_hours',
  total_approved_regular_hours: 'total_approved_regular_hours',
  total_approved_overtime_hours: 'total_approved_overtime_hours',
  status: 'status',
  client_signed_document_id: 'client_signed_document_id',
  submitted_by: 'submitted_by',
  submitted_at: 'submitted_at',
  reviewed_by: 'reviewed_by',
  reviewed_at: 'reviewed_at',
  approved_by: 'approved_by',
  approved_at: 'approved_at',
  rejection_reason: 'rejection_reason',
  send_back_comment: 'send_back_comment',
  created_at: 'created_at',
  updated_at: 'updated_at'
};

exports.Prisma.GroupTimesheetWorkerScalarFieldEnum = {
  id: 'id',
  group_timesheet_id: 'group_timesheet_id',
  deployment_group_worker_id: 'deployment_group_worker_id',
  worker_id: 'worker_id',
  regular_hours: 'regular_hours',
  overtime_hours: 'overtime_hours',
  holiday_hours: 'holiday_hours',
  absence_hours: 'absence_hours',
  leave_hours: 'leave_hours',
  approved_regular_hours: 'approved_regular_hours',
  approved_overtime_hours: 'approved_overtime_hours',
  notes: 'notes',
  created_at: 'created_at',
  updated_at: 'updated_at'
};

exports.Prisma.PayrollReadyRecordScalarFieldEnum = {
  manpower_requirement_id: 'manpower_requirement_id',
  manpower_requirement_line_id: 'manpower_requirement_line_id',
  deployment_group_id: 'deployment_group_id',
  group_timesheet_id: 'group_timesheet_id',
  group_timesheet_worker_id: 'group_timesheet_worker_id',
  hourly_rate: 'hourly_rate',
  id: 'id',
  code: 'code',
  payroll_period: 'payroll_period',
  worker_id: 'worker_id',
  payroll_amount: 'payroll_amount',
  source_module: 'source_module',
  source_type: 'source_type',
  source_key: 'source_key',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  period_start: 'period_start',
  period_end: 'period_end',
  assignment_id: 'assignment_id',
  normal_hours: 'normal_hours',
  overtime_hours: 'overtime_hours',
  hourly_cost_rate: 'hourly_cost_rate',
  overtime_cost_rate: 'overtime_cost_rate',
  total_cost: 'total_cost',
  processing_status: 'processing_status',
  pay_period_start: 'pay_period_start',
  pay_period_end: 'pay_period_end',
  approved_regular_hours: 'approved_regular_hours',
  approved_overtime_hours: 'approved_overtime_hours',
  regular_cost_amount: 'regular_cost_amount',
  overtime_cost_amount: 'overtime_cost_amount',
  allowances_amount: 'allowances_amount',
  deductions_amount: 'deductions_amount',
  gross_pay_amount: 'gross_pay_amount',
  workerAssignmentId: 'workerAssignmentId',
  payroll_batch_id: 'payroll_batch_id'
};

exports.Prisma.InvoiceReadyRecordScalarFieldEnum = {
  manpower_requirement_id: 'manpower_requirement_id',
  deployment_group_id: 'deployment_group_id',
  group_timesheet_id: 'group_timesheet_id',
  id: 'id',
  code: 'code',
  client_id: 'client_id',
  contract_id: 'contract_id',
  billing_amount: 'billing_amount',
  source_module: 'source_module',
  source_type: 'source_type',
  source_key: 'source_key',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  worker_id: 'worker_id',
  assignment_id: 'assignment_id',
  period_start: 'period_start',
  period_end: 'period_end',
  total_billable_hours: 'total_billable_hours',
  billing_rate: 'billing_rate',
  total_billable_amount: 'total_billable_amount',
  project_id: 'project_id',
  total_billing: 'total_billing',
  clientId: 'clientId',
  contractId: 'contractId',
  projectId: 'projectId',
  milestoneId: 'milestoneId',
  stageId: 'stageId',
  description: 'description',
  amount: 'amount',
  vatAmount: 'vatAmount',
  totalAmount: 'totalAmount',
  createdBy: 'createdBy',
  sourceModule: 'sourceModule',
  sourceType: 'sourceType'
};

exports.Prisma.EquipmentAssignmentScalarFieldEnum = {
  id: 'id',
  code: 'code',
  equipmentId: 'equipmentId',
  assignmentType: 'assignmentType',
  projectId: 'projectId',
  clientId: 'clientId',
  startDate: 'startDate',
  endDate: 'endDate',
  dailyRate: 'dailyRate',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ContractScopeRouteScalarFieldEnum = {
  id: 'id',
  contractId: 'contractId',
  category: 'category',
  allocatedValue: 'allocatedValue',
  department: 'department',
  notes: 'notes',
  createdBy: 'createdBy',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProjectScopeScalarFieldEnum = {
  id: 'id',
  projectId: 'projectId',
  title: 'title',
  description: 'description',
  quantity: 'quantity',
  unit: 'unit',
  contractValue: 'contractValue',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProjectCostScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  stageId: 'stageId',
  category: 'category',
  description: 'description',
  quantity: 'quantity',
  unit: 'unit',
  unitCost: 'unitCost',
  estimatedCost: 'estimatedCost',
  actualCost: 'actualCost',
  supplier: 'supplier',
  reference: 'reference',
  sourceModule: 'sourceModule',
  sourceKey: 'sourceKey',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProjectAmendmentScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  type: 'type',
  description: 'description',
  valueChange: 'valueChange',
  status: 'status',
  approvedBy: 'approvedBy',
  effectiveDate: 'effectiveDate',
  reason: 'reason',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProjectDocumentScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  category: 'category',
  title: 'title',
  fileUrl: 'fileUrl',
  notes: 'notes',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt'
};

exports.Prisma.ProjectAuditScalarFieldEnum = {
  id: 'id',
  code: 'code',
  projectId: 'projectId',
  action: 'action',
  description: 'description',
  performedBy: 'performedBy',
  createdAt: 'createdAt'
};

exports.Prisma.AccountScalarFieldEnum = {
  id: 'id',
  code: 'code',
  name: 'name',
  nameAr: 'nameAr',
  type: 'type',
  category: 'category',
  currency: 'currency',
  balance: 'balance',
  isActive: 'isActive',
  createdAt: 'createdAt'
};

exports.Prisma.JournalEntryScalarFieldEnum = {
  id: 'id',
  code: 'code',
  entryDate: 'entryDate',
  description: 'description',
  referenceType: 'referenceType',
  referenceId: 'referenceId',
  status: 'status',
  totalDebit: 'totalDebit',
  totalCredit: 'totalCredit',
  createdAt: 'createdAt'
};

exports.Prisma.JournalEntryLineScalarFieldEnum = {
  id: 'id',
  journalEntryId: 'journalEntryId',
  accountId: 'accountId',
  debit: 'debit',
  credit: 'credit',
  description: 'description'
};

exports.Prisma.ConsumedDownloadTokenScalarFieldEnum = {
  id: 'id',
  jti: 'jti',
  scope: 'scope',
  userId: 'userId',
  expiresAt: 'expiresAt',
  consumedAt: 'consumedAt'
};

exports.Prisma.SortOrder = {
  asc: 'asc',
  desc: 'desc'
};

exports.Prisma.QueryMode = {
  default: 'default',
  insensitive: 'insensitive'
};

exports.Prisma.NullsOrder = {
  first: 'first',
  last: 'last'
};


exports.Prisma.ModelName = {
  User: 'User',
  Client: 'Client',
  Contact: 'Contact',
  Rfq: 'Rfq',
  Proposal: 'Proposal',
  Contract: 'Contract',
  Project: 'Project',
  Milestone: 'Milestone',
  Stage: 'Stage',
  StageCostLineItem: 'StageCostLineItem',
  InvoiceRequest: 'InvoiceRequest',
  FinanceInvoice: 'FinanceInvoice',
  FinanceInvoiceLine: 'FinanceInvoiceLine',
  Payment: 'Payment',
  PaymentIdempotencyRecord: 'PaymentIdempotencyRecord',
  SystemSetting: 'SystemSetting',
  Notification: 'Notification',
  AuditLog: 'AuditLog',
  Equipment: 'Equipment',
  EquipmentMaintenance: 'EquipmentMaintenance',
  EquipmentUsage: 'EquipmentUsage',
  PurchaseOrder: 'PurchaseOrder',
  PoItem: 'PoItem',
  Grn: 'Grn',
  SiteMaterialRequisition: 'SiteMaterialRequisition',
  SiteMaterialRequisitionItem: 'SiteMaterialRequisitionItem',
  VendorBill: 'VendorBill',
  VendorBillItem: 'VendorBillItem',
  Document: 'Document',
  NumberingSequence: 'NumberingSequence',
  PayrollBatch: 'PayrollBatch',
  PayrollBatchSource: 'PayrollBatchSource',
  Payslip: 'Payslip',
  Material: 'Material',
  MaterialMovement: 'MaterialMovement',
  RfqMessage: 'RfqMessage',
  ProposalVersion: 'ProposalVersion',
  ProposalApproval: 'ProposalApproval',
  ProposalFollowUp: 'ProposalFollowUp',
  TransactionHeader: 'TransactionHeader',
  TransactionParty: 'TransactionParty',
  TransactionLineItem: 'TransactionLineItem',
  TransactionFinancialSummary: 'TransactionFinancialSummary',
  TransactionTerms: 'TransactionTerms',
  TransactionClientResponsibility: 'TransactionClientResponsibility',
  TransactionVersion: 'TransactionVersion',
  Worker: 'Worker',
  ManpowerRequirement: 'ManpowerRequirement',
  ManpowerRequirementLine: 'ManpowerRequirementLine',
  DeploymentGroup: 'DeploymentGroup',
  DeploymentGroupWorker: 'DeploymentGroupWorker',
  WorkerAssignment: 'WorkerAssignment',
  MobilizationRecord: 'MobilizationRecord',
  Attendance: 'Attendance',
  GroupTimesheet: 'GroupTimesheet',
  GroupTimesheetWorker: 'GroupTimesheetWorker',
  PayrollReadyRecord: 'PayrollReadyRecord',
  InvoiceReadyRecord: 'InvoiceReadyRecord',
  EquipmentAssignment: 'EquipmentAssignment',
  ContractScopeRoute: 'ContractScopeRoute',
  ProjectScope: 'ProjectScope',
  ProjectCost: 'ProjectCost',
  ProjectAmendment: 'ProjectAmendment',
  ProjectDocument: 'ProjectDocument',
  ProjectAudit: 'ProjectAudit',
  Account: 'Account',
  JournalEntry: 'JournalEntry',
  JournalEntryLine: 'JournalEntryLine',
  ConsumedDownloadToken: 'ConsumedDownloadToken'
};

/**
 * This is a stub Prisma Client that will error at runtime if called.
 */
class PrismaClient {
  constructor() {
    return new Proxy(this, {
      get(target, prop) {
        let message
        const runtime = getRuntime()
        if (runtime.isEdge) {
          message = `PrismaClient is not configured to run in ${runtime.prettyName}. In order to run Prisma Client on edge runtime, either:
- Use Prisma Accelerate: https://pris.ly/d/accelerate
- Use Driver Adapters: https://pris.ly/d/driver-adapters
`;
        } else {
          message = 'PrismaClient is unable to run in this browser environment, or has been bundled for the browser (running in `' + runtime.prettyName + '`).'
        }
        
        message += `
If this is unexpected, please open an issue: https://pris.ly/prisma-prisma-bug-report`

        throw new Error(message)
      }
    })
  }
}

exports.PrismaClient = PrismaClient

Object.assign(exports, Prisma)
