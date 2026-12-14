export type AssignmentType = 'Project' | 'Rental';

export type FleetEquipmentStatus = 'Available' | 'Assigned' | 'Maintenance' | 'Out of Service';

export type NumericOrMasked = number | 'Restricted';

export type FleetComplianceStatus = 'COMPLIANT' | 'EXPIRING_SOON' | 'NON_COMPLIANT';

export interface FleetEquipment {
  id: string;
  name: string;
  code: string;
  category: string; // Raw type stored in DB (e.g., "Mobile Crane", "Excavator", "Dump Truck")
  normalizedCategory?: string; // Grouped category ("Lifting & Cranes", "Earthmoving", etc.)
  status: FleetEquipmentStatus;
  dailyCostRate: NumericOrMasked;
  dailyRentalRate: NumericOrMasked;
  internalCostRate?: NumericOrMasked;
  overtimeHourlyRate?: NumericOrMasked;
  standbyDailyRate?: NumericOrMasked;
  standardShiftHours?: number;
  plateNumber?: string | null;
  chassisVin?: string | null;
  ownershipType?: 'OWNED' | 'RENTED_IN';
  vendorId?: string | null;
  vendorName?: string | null;
  vendorDailyRate?: NumericOrMasked;
  acquisitionDate?: string | null;
  purchaseCost?: NumericOrMasked;
  salvageValue?: NumericOrMasked;
  usefulLifeMonths?: number;
  currentLocation?: string | null;
  meterHours?: number;
  istimaraExpiry?: string | null;
  fahasExpiry?: string | null;
  tuvCertExpiry?: string | null;
  insuranceExpiry?: string | null;
  complianceStatus?: FleetComplianceStatus;
  complianceBlockingReasons?: string[];
  complianceWarnings?: string[];
}

export interface FleetOperatorOption {
  id: string;
  code: string;
  full_name: string;
  trade?: string | null;
  status: string;
  isAssigned: boolean;
  activeEquipmentCode?: string | null;
  expiredCerts: string[];
  eligible: boolean;
}

export interface FleetInspectionInput {
  inspectionType?: 'PRE_DISPATCH' | 'TRANSFER' | 'DEMOBILIZATION';
  meterHours?: number;
  fuelLevelPct?: number;
  hydraulicsOk?: boolean;
  safetyCertsOk?: boolean;
  fireExtinguisherOk?: boolean;
  lightsAlarmOk?: boolean;
  passed?: boolean;
  damagesNoted?: string | null;
  clientSignedBy?: string | null;
  notes?: string | null;
}

export interface FleetInspection extends FleetInspectionInput {
  id: string;
  code: string;
  equipmentId: string;
  assignmentId?: string | null;
  inspectionDate: string;
  inspectedBy?: string | null;
}

export interface FleetComplianceAlert {
  equipmentId: string;
  equipmentCode: string;
  equipmentName: string;
  plateNumber?: string | null;
  docType: string;
  docLabel: string;
  expiryDate: string;
  daysRemaining: number;
  severity: 'EXPIRED' | 'EXPIRING_SOON' | 'VALID';
}

export interface FleetComplianceResponse {
  summary: {
    expiredCount: number;
    expiringSoonCount: number;
    assetsWithAlerts: number;
    totalActiveAssets: number;
  };
  alerts: FleetComplianceAlert[];
}

export interface FleetFuelLog {
  id: string;
  code: string;
  equipmentId: string;
  projectId?: string | null;
  logDate: string;
  liters: number;
  unitPrice: NumericOrMasked;
  totalCost: NumericOrMasked;
  meterReading?: number | null;
  operatorName?: string | null;
  stationRef?: string | null;
  notes?: string | null;
  sourceType?: string | null;
  journalEntryId?: string | null;
  equipment?: { id: string; code: string; name: string; type: string; plateNumber?: string | null; meterHours?: number };
  project?: { id: string; code: string; title: string } | null;
}

export interface FleetAssignment {
  id: string;
  code?: string;
  equipmentId: string;
  assignmentType: AssignmentType;
  projectId?: string;
  projectName?: string;
  clientId?: string;
  clientName?: string;
  contractId?: string | null;
  operatorWorkerId?: string | null;
  operatorName?: string | null;
  hireMode?: 'WITH_OPERATOR' | 'DRY_HIRE';
  billingBasis?: 'HOURLY' | 'DAILY' | 'MONTHLY';
  startDate: string;
  endDate: string | null;
  dailyRate: NumericOrMasked;
  internalCostRate?: NumericOrMasked;
  overtimeHourlyRate?: NumericOrMasked;
  standbyDailyRate?: NumericOrMasked;
  mobFee?: NumericOrMasked;
  demobFee?: NumericOrMasked;
  previousAssignmentId?: string | null;
  complianceOverrideReason?: string | null;
  status: 'Active' | 'Returned' | 'Pending' | 'Transferred' | 'Cancelled';
}

export interface FleetUsageLog {
  id: string;
  code?: string;
  equipmentId: string;
  assignmentId?: string;
  assignmentCode?: string | null;
  assignmentType?: AssignmentType;
  projectId?: string;
  projectName?: string;
  clientId?: string;
  clientName?: string;
  operatorWorkerId?: string | null;
  date: string;
  engineHours: number;
  overtimeHours?: number;
  standbyHours?: number;
  breakdownHours?: number;
  meterStart?: number | null;
  meterEnd?: number | null;
  cost?: NumericOrMasked;
  internalCostAmount?: NumericOrMasked;
  billableAmount?: NumericOrMasked;
  operatorName?: string;
  status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected' | 'Invoiced';
}

export interface LongRunningAssignment {
  id: string;
  code: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCode: string;
  equipmentType: string;
  assignmentType: AssignmentType;
  projectName?: string | null;
  clientName?: string | null;
  startDate: string;
  endDate?: string | null;
  dailyRate: NumericOrMasked;
  daysActive: number;
}

export interface PendingUsageLog {
  id: string;
  code: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCode: string;
  date: string;
  hoursUsed: number;
  cost: NumericOrMasked;
  status: string;
  operatorName?: string | null;
  assignmentType?: AssignmentType;
  targetName?: string | null;
}

export interface UnavailableEquipment {
  id: string;
  code: string;
  name: string;
  type: string;
  category?: string;
  status: FleetEquipmentStatus;
  dailyRate: NumericOrMasked;
  assignmentInfo?: {
    id: string;
    type: AssignmentType;
    target: string;
    startDate: string;
    daysActive?: number;
  } | null;
}

export interface FleetActionItems {
  longRunningAssignments: LongRunningAssignment[];
  pendingUsageLogs: PendingUsageLog[];
  unavailableEquipment: UnavailableEquipment[];
}

export type MaintenanceServiceType =
  | 'PREVENTATIVE'
  | 'BREAKDOWN'
  | 'INSPECTION_SAFETY'
  | 'OIL_SERVICE'
  | 'TIRE_TRACK'
  | 'HYDRAULIC'
  | 'GENERAL_OVERHAUL';

export type MaintenancePriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type MaintenanceStatus =
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'WAITING_PARTS'
  | 'COMPLETED'
  | 'CANCELLED';

export interface FleetMaintenanceRecord {
  id: string;
  code: string;
  equipmentId: string;
  equipmentName?: string;
  equipmentCode?: string;
  equipmentType?: string;
  serviceType: MaintenanceServiceType;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  title: string;
  description?: string | null;
  scheduledDate: string;
  completedDate?: string | null;
  meterHours?: number | null;
  technicianName?: string | null;
  workshopVendor?: string | null;
  partsCost: NumericOrMasked;
  laborCost: NumericOrMasked;
  totalCost: NumericOrMasked;
  sparePartsUsed?: string | null;
  notes?: string | null;
  vendorInvoiceNo?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface PMScheduleItem {
  id: string;
  equipmentId: string;
  equipmentName: string;
  equipmentCode: string;
  equipmentType: string;
  taskTitle: string;
  intervalType: 'HOURS' | 'CALENDAR' | 'SAFETY_CERT';
  intervalValue: number;
  hoursSinceLastService?: number;
  openWorkOrderCode?: string | null;
  lastServiceDate?: string | null;
  nextDueDate: string;
  status: 'DUE_SOON' | 'OVERDUE' | 'GOOD';
  daysUntilDue: number;
}

export interface MaintenanceStats {
  activeWorkOrders: number;
  inWorkshopCount: number;
  overduePMSchedules: number;
  totalMaintenanceSpend: NumericOrMasked;
  criticalBreakdowns: number;
  completedThisMonth: number;
}

export interface FleetAnalyticsAsset {
  id: string;
  code: string;
  name: string;
  type: string;
  category: string;
  status: string;
  dailyRate: NumericOrMasked;
  internalCostRate?: NumericOrMasked;
  vendorDailyRate?: NumericOrMasked;
  loggedHours: number;
  activeDays: number;
  utilizationPct: number;
  revenueEarned: NumericOrMasked;
  maintenanceSpend: NumericOrMasked;
  fuelSpend?: NumericOrMasked;
  depreciationCost?: NumericOrMasked;
  hireInCost?: NumericOrMasked;
  netContribution: NumericOrMasked;
  trueNetContribution?: NumericOrMasked;
  fuelBurnRateLph?: number | null;
  complianceStatus?: FleetComplianceStatus;
  roiPct: number | null;
  openWorkOrders: number;
  activeAssignmentType?: string | null;
  activeAssignmentTarget?: string | null;
}

export interface FleetAnalyticsCategory {
  category: string;
  total: number;
  available: number;
  assigned: number;
  maintenance: number;
  outOfService: number;
  loggedHours: number;
  utilizationPct: number;
  revenueEarned: NumericOrMasked;
  maintenanceSpend: NumericOrMasked;
}

export interface FleetAnalyticsResponse {
  summary: {
    totalAssets: number;
    availableCount: number;
    assignedCount: number;
    maintenanceCount: number;
    outOfServiceCount: number;
    utilizationRatePct: number;
    totalLoggedHours: number;
    totalRevenueEarned: NumericOrMasked;
    totalMaintenanceSpend: NumericOrMasked;
    netFleetContribution: NumericOrMasked;
    fleetRoiPct: number | null;
  };
  categoryBreakdown: FleetAnalyticsCategory[];
  assetProfitability: FleetAnalyticsAsset[];
}

export interface FleetPlantTimesheet {
  id: string;
  code: string;
  assignmentId: string;
  equipmentId: string;
  projectId?: string | null;
  clientId?: string | null;
  periodStart: string;
  periodEnd: string;
  totalWorkingHours: number;
  totalOvertimeHours: number;
  totalStandbyHours: number;
  totalBreakdownHours: number;
  mobFeeAmount: NumericOrMasked;
  demobFeeAmount: NumericOrMasked;
  internalCostTotal: NumericOrMasked;
  billableTotal: NumericOrMasked;
  clientSignedRef?: string | null;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'INVOICED';
  createdBy: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  projectCostId?: string | null;
  invoiceReadyRecordId?: string | null;
  journalEntryId?: string | null;
  notes?: string | null;
  equipment?: { id: string; code: string; name: string; type: string };
  assignment?: { id: string; code: string; assignmentType: string };
  project?: { id: string; code: string; title: string } | null;
  client?: { id: string; code: string; name: string } | null;
  _count?: { usages: number };
}

export interface FleetPmPlan {
  id: string;
  code: string;
  name: string;
  equipmentId?: string | null;
  equipmentCategory?: string | null;
  intervalHours?: number | null;
  intervalDays?: number | null;
  serviceType: string;
  estimatedPartsCost: NumericOrMasked;
  isActive: boolean;
  notes?: string | null;
  equipment?: { id: string; code: string; name: string; type: string } | null;
}

export interface FleetPartIssue {
  id: string;
  code: string;
  maintenanceId: string;
  materialId: string;
  warehouseId: string;
  quantity: number;
  wacUnitCost: NumericOrMasked;
  totalCost: NumericOrMasked;
  materialMovementId?: string | null;
  journalEntryId?: string | null;
  issuedBy: string;
  issuedAt: string;
  notes?: string | null;
  material?: { id: string; code: string; name: string; unit?: string | null };
  warehouse?: { id: string; code: string; name: string };
}

export interface FleetDepreciationRun {
  id: string;
  code: string;
  equipmentId: string;
  periodMonth: string;
  amount: NumericOrMasked;
  accumulatedAfter: NumericOrMasked;
  bookValueAfter: NumericOrMasked;
  journalEntryId?: string | null;
  postedBy: string;
  postedAt: string;
  equipment?: { id: string; code: string; name: string; type: string };
}

export interface FleetDepreciationBatchSummary {
  periodMonth: string;
  postedCount: number;
  skippedCount: number;
  totalPostedAmount: NumericOrMasked;
  runs: FleetDepreciationRun[];
  skipped: Array<{ equipmentId: string; code: string; reason: string }>;
}
