import axios from 'axios';
import {
  FleetEquipment,
  FleetEquipmentStatus,
  FleetAssignment,
  FleetUsageLog,
  FleetActionItems,
  FleetMaintenanceRecord,
  MaintenanceStats,
  PMScheduleItem,
  FleetAnalyticsResponse,
  FleetComplianceResponse,
  FleetFuelLog,
  NumericOrMasked,
} from './types';

export function normalizeEquipmentCategory(rawType: string | null | undefined): string {
  const t = String(rawType || '').toLowerCase();
  if (
    t.includes('crane') ||
    t.includes('lift') ||
    t.includes('boom') ||
    t.includes('forklift') ||
    t.includes('hoist') ||
    t.includes('telehandler') ||
    t.includes('scissor') ||
    t.includes('lifting')
  ) {
    return 'Lifting & Cranes';
  }
  if (
    t.includes('excavator') ||
    t.includes('loader') ||
    t.includes('dozer') ||
    t.includes('grader') ||
    t.includes('roller') ||
    t.includes('compactor') ||
    t.includes('backhoe') ||
    t.includes('earthmoving') ||
    t.includes('bobcat') ||
    t.includes('skid')
  ) {
    return 'Earthmoving';
  }
  if (
    t.includes('truck') ||
    t.includes('tanker') ||
    t.includes('tipper') ||
    t.includes('trailer') ||
    t.includes('flatbed') ||
    t.includes('lowbed') ||
    t.includes('bus') ||
    t.includes('pickup') ||
    t.includes('van') ||
    t.includes('transport')
  ) {
    return 'Transport & Haulage';
  }
  if (
    t.includes('generator') ||
    t.includes('compressor') ||
    t.includes('welding') ||
    t.includes('tower light') ||
    t.includes('light tower') ||
    t.includes('pump') ||
    t.includes('power')
  ) {
    return 'Power & Air';
  }
  return 'Site Support';
}

export function formatFleetSAR(
  value: NumericOrMasked | string | null | undefined,
  isMasked: boolean,
  decimals = 0
): string {
  if (isMasked || value === 'Restricted' || value === null || value === undefined || value === '') {
    return 'Restricted';
  }
  const num = Number(value);
  if (Number.isNaN(num)) {
    return 'Restricted';
  }
  return `SAR ${num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function extractApiError(err: any, fallback = 'Operation failed. Please try again.'): string {
  return err?.response?.data?.error || err?.message || fallback;
}

const mapStatusToFrontend = (s: string): FleetEquipmentStatus => {
  const upper = String(s || '').toUpperCase();
  if (upper === 'AVAILABLE') return 'Available';
  if (upper === 'ASSIGNED') return 'Assigned';
  if (upper === 'OUT_OF_SERVICE') return 'Out of Service';
  return 'Maintenance';
};

const mapStatusToBackend = (s: FleetEquipmentStatus): string => {
  if (s === 'Available') return 'AVAILABLE';
  if (s === 'Assigned') return 'ASSIGNED';
  if (s === 'Out of Service') return 'OUT_OF_SERVICE';
  return 'MAINTENANCE';
};

const toDateInput = (d: any): string | null => {
  if (!d) return null;
  const parsed = new Date(d);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().split('T')[0];
};

const mapEqToFrontend = (e: any): FleetEquipment => ({
  id: e.id,
  code: e.code,
  name: e.name,
  category: e.type,
  normalizedCategory: normalizeEquipmentCategory(e.type),
  status: mapStatusToFrontend(e.status),
  dailyCostRate: e.dailyRate,
  dailyRentalRate: e.dailyRate,
  plateNumber: e.plateNumber || null,
  chassisVin: e.chassisVin || null,
  ownershipType: e.ownershipType === 'RENTED_IN' ? 'RENTED_IN' : 'OWNED',
  meterHours: Number(e.meterHours || 0),
  istimaraExpiry: toDateInput(e.istimaraExpiry),
  fahasExpiry: toDateInput(e.fahasExpiry),
  tuvCertExpiry: toDateInput(e.tuvCertExpiry),
  insuranceExpiry: toDateInput(e.insuranceExpiry),
});

const mapEqToBackend = (e: Partial<FleetEquipment>): any => {
  const payload: any = {};
  if (e.code !== undefined && e.code.trim()) payload.code = e.code.trim();
  if (e.name !== undefined) payload.name = e.name;
  if (e.category !== undefined) payload.type = e.category;
  if (e.dailyRentalRate !== undefined && e.dailyRentalRate !== 'Restricted') {
    payload.dailyRate = e.dailyRentalRate;
  }
  if (e.status !== undefined) payload.status = mapStatusToBackend(e.status);
  if (e.plateNumber !== undefined) payload.plateNumber = e.plateNumber || null;
  if (e.chassisVin !== undefined) payload.chassisVin = e.chassisVin || null;
  if (e.ownershipType !== undefined) payload.ownershipType = e.ownershipType;
  if (e.meterHours !== undefined) payload.meterHours = Number(e.meterHours) || 0;
  if (e.istimaraExpiry !== undefined) payload.istimaraExpiry = e.istimaraExpiry || null;
  if (e.fahasExpiry !== undefined) payload.fahasExpiry = e.fahasExpiry || null;
  if (e.tuvCertExpiry !== undefined) payload.tuvCertExpiry = e.tuvCertExpiry || null;
  if (e.insuranceExpiry !== undefined) payload.insuranceExpiry = e.insuranceExpiry || null;
  return payload;
};

const mapAssigToFrontend = (a: any): FleetAssignment => ({
  id: a.id,
  code: a.code,
  equipmentId: a.equipmentId,
  assignmentType: a.assignmentType === 'PROJECT' ? 'Project' : 'Rental',
  projectId: a.projectId || undefined,
  projectName: a.project?.title || '',
  clientId: a.clientId || undefined,
  clientName: a.client?.name || '',
  startDate: a.startDate ? new Date(a.startDate).toISOString().split('T')[0] : '',
  endDate: a.endDate ? new Date(a.endDate).toISOString().split('T')[0] : null,
  dailyRate: a.dailyRate,
  status: a.status === 'ACTIVE' ? 'Active' : a.status === 'RETURNED' ? 'Returned' : 'Pending',
});

const mapAssigToBackend = (a: FleetAssignment | Partial<FleetAssignment>): any => {
  const data: any = {};
  if (a.equipmentId !== undefined) data.equipmentId = a.equipmentId;
  if (a.assignmentType !== undefined)
    data.assignmentType = a.assignmentType === 'Project' ? 'PROJECT' : 'RENTAL';
  if (a.projectId !== undefined) data.projectId = a.projectId;
  if (a.clientId !== undefined) data.clientId = a.clientId;
  if (a.startDate !== undefined) data.startDate = a.startDate;
  if (a.endDate !== undefined) data.endDate = a.endDate || null;
  if (a.dailyRate !== undefined && a.dailyRate !== 'Restricted') data.dailyRate = a.dailyRate;
  if (a.status !== undefined)
    data.status =
      a.status === 'Active' ? 'ACTIVE' : a.status === 'Returned' ? 'RETURNED' : 'PENDING';
  return data;
};

const mapUsageToFrontend = (u: any): FleetUsageLog => ({
  id: u.id,
  code: u.code,
  equipmentId: u.equipmentId,
  assignmentId: undefined,
  assignmentType: u.assignmentType === 'RENTAL' ? 'Rental' : 'Project',
  projectId: u.projectId || undefined,
  projectName: u.projectName || undefined,
  clientId: u.clientId || undefined,
  clientName: u.clientName || undefined,
  date: u.date ? new Date(u.date).toISOString().split('T')[0] : '',
  engineHours: u.hoursUsed,
  cost: u.cost,
  operatorName: u.operatorName || '',
  status:
    u.status === 'DRAFT'
      ? 'Draft'
      : u.status === 'INVOICED'
        ? 'Invoiced'
        : u.status === 'REJECTED'
          ? 'Rejected'
          : u.status === 'INVOICE_READY' || u.status === 'APPROVED'
            ? 'Approved'
            : 'Submitted',
});

const mapUsageStatusToBackend = (status: FleetUsageLog['status']): string => {
  if (status === 'Approved') return 'INVOICE_READY';
  if (status === 'Rejected') return 'REJECTED';
  if (status === 'Invoiced') return 'INVOICED';
  if (status === 'Submitted') return 'SUBMITTED';
  return 'DRAFT';
};

const mapUsageToBackend = (u: FleetUsageLog, assignments: FleetAssignment[]): any => {
  let projectId: string | null = null;
  if (u.projectId) {
    projectId = u.projectId;
  } else if (u.assignmentId) {
    const assignment = assignments.find((a) => a.id === u.assignmentId);
    if (assignment && assignment.assignmentType === 'Project' && assignment.projectId) {
      projectId = assignment.projectId;
    }
  }

  return {
    equipmentId: u.equipmentId,
    projectId,
    date: u.date,
    hoursUsed: u.engineHours,
    operatorName: u.operatorName || null,
    status: mapUsageStatusToBackend(u.status),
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
  updateEquipment: async (item: Partial<FleetEquipment> & { id: string }): Promise<void> => {
    await axios.put(`/api/fleet/${item.id}`, mapEqToBackend(item));
  },
  deleteEquipment: async (id: string): Promise<void> => {
    await axios.delete(`/api/fleet/${id}`);
  },

  getAssignments: async (): Promise<FleetAssignment[]> => {
    const res = await axios.get('/api/fleet/assignments');
    return res.data.map(mapAssigToFrontend);
  },
  addAssignment: async (item: FleetAssignment): Promise<void> => {
    await axios.post('/api/fleet/assignments', mapAssigToBackend(item));
  },
  updateAssignment: async (id: string, updates: Partial<FleetAssignment>): Promise<void> => {
    await axios.put(`/api/fleet/assignments/${id}`, mapAssigToBackend(updates));
  },
  downloadDispatchPdf: async (id: string, code?: string): Promise<void> => {
    const res = await axios.get(`/api/fleet/assignments/${id}/dispatch-pdf`, {
      responseType: 'blob',
    });
    const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `GatePass_${code || id}.pdf`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  },

  getActionItems: async (): Promise<FleetActionItems> => {
    const res = await axios.get('/api/fleet/dashboard/action-items');
    return res.data;
  },

  getAnalytics: async (): Promise<FleetAnalyticsResponse> => {
    const res = await axios.get('/api/fleet/analytics');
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

  getMaintenanceRecords: async (params?: {
    status?: string;
    equipmentId?: string;
    serviceType?: string;
    priority?: string;
  }): Promise<FleetMaintenanceRecord[]> => {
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

  createMaintenanceRecord: async (
    data: Partial<FleetMaintenanceRecord> & { updateEquipmentStatus?: boolean }
  ): Promise<FleetMaintenanceRecord> => {
    const res = await axios.post('/api/fleet/maintenance', data);
    return res.data;
  },

  updateMaintenanceRecord: async (
    id: string,
    updates: Partial<FleetMaintenanceRecord>
  ): Promise<FleetMaintenanceRecord> => {
    const res = await axios.put(`/api/fleet/maintenance/${id}`, updates);
    return res.data;
  },

  deleteMaintenanceRecord: async (id: string): Promise<void> => {
    await axios.delete(`/api/fleet/maintenance/${id}`);
  },

  getCompliance: async (): Promise<FleetComplianceResponse> => {
    const res = await axios.get('/api/fleet/compliance');
    return res.data;
  },

  getFuelLogs: async (params?: { equipmentId?: string; projectId?: string }): Promise<FleetFuelLog[]> => {
    const res = await axios.get('/api/fleet/fuel-logs', { params });
    return res.data;
  },

  createFuelLog: async (data: {
    equipmentId: string;
    projectId?: string | null;
    logDate?: string;
    liters: number;
    unitPrice?: number;
    meterReading?: number | null;
    operatorName?: string;
    stationRef?: string;
    notes?: string;
  }): Promise<FleetFuelLog> => {
    const res = await axios.post('/api/fleet/fuel-logs', data);
    return res.data;
  },

  deleteFuelLog: async (id: string): Promise<void> => {
    await axios.delete(`/api/fleet/fuel-logs/${id}`);
  },
};
