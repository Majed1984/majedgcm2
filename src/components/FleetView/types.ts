export type AssignmentType = 'Project' | 'Rental';

export interface FleetEquipment {
  id: string;
  name: string;
  code: string;
  category: string; // e.g., Earthmoving, Lifting, Transport
  status: 'Available' | 'Assigned' | 'Maintenance';
  dailyCostRate: number;
  dailyRentalRate: number; // default client billing rate
}

export interface FleetAssignment {
  id: string;
  equipmentId: string;
  assignmentType: AssignmentType;
  projectId?: string; // If Project
  projectName?: string; // For display
  clientId?: string; // If Rental
  clientName?: string; // For Rental display
  startDate: string;
  endDate: string | null;
  dailyRate: number; // The actual agreed rate (billing rate or project cost rate)
  status: 'Active' | 'Returned' | 'Pending';
}

export interface FleetUsageLog {
  id: string;
  equipmentId: string;
  assignmentId?: string; // Associated assignment
  projectId?: string;
  date: string;
  engineHours: number;
  operatorName?: string;
  status: 'Draft' | 'Submitted' | 'Approved' | 'Invoiced';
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
  dailyRate: number;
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
  cost: number;
  status: string;
  operatorName?: string | null;
}

export interface UnavailableEquipment {
  id: string;
  code: string;
  name: string;
  type: string;
  status: 'Available' | 'Assigned' | 'Maintenance';
  dailyRate: number;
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

export type MaintenanceStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'WAITING_PARTS' | 'COMPLETED' | 'CANCELLED';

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
  partsCost: number;
  laborCost: number;
  totalCost: number;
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
  intervalValue: number; // hours or days
  lastServiceDate?: string | null;
  nextDueDate: string;
  status: 'DUE_SOON' | 'OVERDUE' | 'GOOD';
  daysUntilDue: number;
}

export interface MaintenanceStats {
  activeWorkOrders: number;
  inWorkshopCount: number;
  overduePMSchedules: number;
  totalMaintenanceSpend: number;
  criticalBreakdowns: number;
  completedThisMonth: number;
}

