export type AssignmentType = 'Project' | 'Rental';

export type FleetEquipmentStatus = 'Available' | 'Assigned' | 'Maintenance' | 'Out of Service';

export type NumericOrMasked = number | 'Restricted';

export interface FleetEquipment {
  id: string;
  name: string;
  code: string;
  category: string; // Raw type stored in DB (e.g., "Mobile Crane", "Excavator", "Dump Truck")
  normalizedCategory?: string; // Grouped category ("Lifting & Cranes", "Earthmoving", etc.)
  status: FleetEquipmentStatus;
  dailyCostRate: NumericOrMasked;
  dailyRentalRate: NumericOrMasked;
  plateNumber?: string | null;
  chassisVin?: string | null;
  ownershipType?: 'OWNED' | 'RENTED_IN';
  meterHours?: number;
  istimaraExpiry?: string | null;
  fahasExpiry?: string | null;
  tuvCertExpiry?: string | null;
  insuranceExpiry?: string | null;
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
  startDate: string;
  endDate: string | null;
  dailyRate: NumericOrMasked;
  status: 'Active' | 'Returned' | 'Pending';
}

export interface FleetUsageLog {
  id: string;
  code?: string;
  equipmentId: string;
  assignmentId?: string;
  assignmentType?: AssignmentType;
  projectId?: string;
  projectName?: string;
  clientId?: string;
  clientName?: string;
  date: string;
  engineHours: number;
  cost?: NumericOrMasked;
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
  loggedHours: number;
  activeDays: number;
  utilizationPct: number;
  revenueEarned: NumericOrMasked;
  maintenanceSpend: NumericOrMasked;
  netContribution: NumericOrMasked;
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
