import axios from 'axios';
import { 
  FleetEquipment, FleetAssignment, FleetUsageLog, FleetActionItems,
  FleetMaintenanceRecord, MaintenanceStats, PMScheduleItem 
} from './types';

// Map backend to frontend
const mapEqToFrontend = (e: any): FleetEquipment => ({
  id: e.id,
  code: e.code,
  name: e.name,
  category: e.type,
  status: e.status === 'AVAILABLE' ? 'Available' : e.status === 'ASSIGNED' ? 'Assigned' : 'Maintenance',
  dailyCostRate: e.dailyRate,
  dailyRentalRate: e.dailyRate
});

const mapEqToBackend = (e: FleetEquipment): any => ({
  name: e.name,
  type: e.category,
  dailyRate: e.dailyRentalRate,
  status: e.status === 'Available' ? 'AVAILABLE' : e.status === 'Assigned' ? 'ASSIGNED' : 'MAINTENANCE'
});

const mapAssigToFrontend = (a: any): FleetAssignment => ({
  id: a.id,
  equipmentId: a.equipmentId,
  assignmentType: a.assignmentType === 'PROJECT' ? 'Project' : 'Rental',
  projectId: a.projectId || undefined,
  projectName: a.project?.title || '',
  clientName: a.client?.name || '',
  startDate: a.startDate ? new Date(a.startDate).toISOString().split('T')[0] : '',
  endDate: a.endDate ? new Date(a.endDate).toISOString().split('T')[0] : null,
  dailyRate: a.dailyRate,
  status: a.status === 'ACTIVE' ? 'Active' : a.status === 'RETURNED' ? 'Returned' : 'Pending'
});

const mapAssigToBackend = (a: FleetAssignment | Partial<FleetAssignment>): any => {
  const data: any = {};
  if (a.equipmentId !== undefined) data.equipmentId = a.equipmentId;
  if (a.assignmentType !== undefined) data.assignmentType = a.assignmentType === 'Project' ? 'PROJECT' : 'RENTAL';
  if (a.projectId !== undefined) data.projectId = a.projectId;
  if (a.clientId !== undefined) data.clientId = a.clientId;
  if (a.startDate !== undefined) data.startDate = a.startDate;
  if (a.endDate !== undefined) data.endDate = a.endDate || null;
  if (a.dailyRate !== undefined) data.dailyRate = a.dailyRate;
  if (a.status !== undefined) data.status = a.status === 'Active' ? 'ACTIVE' : a.status === 'Returned' ? 'RETURNED' : 'PENDING';
  return data;
};

const mapUsageToFrontend = (u: any): FleetUsageLog => ({
  id: u.id,
  equipmentId: u.equipmentId,
  assignmentId: undefined,
  projectId: u.projectId || undefined,
  date: u.date ? new Date(u.date).toISOString().split('T')[0] : '',
  engineHours: u.hoursUsed,
  operatorName: u.operatorName || '',
  status:
    u.status === 'DRAFT'
      ? 'Draft'
      : u.status === 'INVOICED'
      ? 'Invoiced'
      : u.status === 'INVOICE_READY' || u.status === 'APPROVED'
      ? 'Approved'
      : 'Submitted'
});

const mapUsageToBackend = (u: FleetUsageLog, assignments: FleetAssignment[]): any => {
  let projectId = null;
  if (u.projectId) {
    projectId = u.projectId;
  } else if (u.assignmentId) {
    const assignment = assignments.find(a => a.id === u.assignmentId);
    if (assignment && assignment.assignmentType === 'Project' && assignment.projectId) {
      projectId = assignment.projectId;
    }
  }
  
  return {
    equipmentId: u.equipmentId,
    projectId: projectId,
    date: u.date,
    hoursUsed: u.engineHours,
    operatorName: u.operatorName || null,
    status: u.status === 'Approved' ? 'INVOICE_READY' : 'DRAFT'
  };
};

export const FleetAPI = {
  getEquipment: async (): Promise<FleetEquipment[]> => {
    const res = await axios.get('/api/fleet');
    return res.data.map(mapEqToFrontend);
  },
  addEquipment: async (item: FleetEquipment): Promise<void> => {
    await axios.post('/api/fleet', mapEqToBackend(item));
  },
  updateEquipment: async (item: FleetEquipment): Promise<void> => {
    await axios.put(`/api/fleet/${item.id}`, mapEqToBackend(item));
  },
  
  getAssignments: async (): Promise<FleetAssignment[]> => {
    const res = await axios.get('/api/fleet/assignments');
    return res.data.map(mapAssigToFrontend);
  },
  addAssignment: async (item: FleetAssignment): Promise<void> => {
    await axios.post('/api/fleet/assignments', mapAssigToBackend(item));
  },
  updateAssignment: async (id: string, updates: Partial<FleetAssignment>): Promise<void> => {
    await axios.put(`/api/fleet/assignments/${id}`, mapAssigToBackend(updates as FleetAssignment));
  },

  getActionItems: async (): Promise<FleetActionItems> => {
    const res = await axios.get('/api/fleet/dashboard/action-items');
    return res.data;
  },
  
  getUsageLogs: async (): Promise<FleetUsageLog[]> => {
    const res = await axios.get('/api/fleet/usage');
    return res.data.map(mapUsageToFrontend);
  },
  addUsageLog: async (item: FleetUsageLog, assignments: FleetAssignment[]): Promise<void> => {
    await axios.post('/api/fleet/usage', mapUsageToBackend(item, assignments));
  },
  updateUsageLog: async (item: FleetUsageLog, assignments: FleetAssignment[]): Promise<void> => {
    await axios.put(`/api/fleet/usage/${item.id}`, mapUsageToBackend(item, assignments));
  },

  getMaintenanceRecords: async (params?: { status?: string; equipmentId?: string; serviceType?: string; priority?: string }): Promise<FleetMaintenanceRecord[]> => {
    const res = await axios.get('/api/fleet/maintenance', { params });
    return res.data;
  },

  getMaintenanceStats: async (): Promise<MaintenanceStats> => {
    const res = await axios.get('/api/fleet/maintenance/stats');
    return res.data;
  },

  getPMSchedules: async (): Promise<PMScheduleItem[]> => {
    const res = await axios.get('/api/fleet/maintenance/schedules');
    return res.data;
  },

  createMaintenanceRecord: async (data: Partial<FleetMaintenanceRecord> & { updateEquipmentStatus?: boolean }): Promise<FleetMaintenanceRecord> => {
    const res = await axios.post('/api/fleet/maintenance', data);
    return res.data;
  },

  updateMaintenanceRecord: async (id: string, updates: Partial<FleetMaintenanceRecord>): Promise<FleetMaintenanceRecord> => {
    const res = await axios.put(`/api/fleet/maintenance/${id}`, updates);
    return res.data;
  },

  deleteMaintenanceRecord: async (id: string): Promise<void> => {
    await axios.delete(`/api/fleet/maintenance/${id}`);
  }
};

