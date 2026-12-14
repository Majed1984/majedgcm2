import axios from 'axios';
import {
  AssignmentType,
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
  FleetOperatorOption,
  FleetInspection,
  FleetInspectionInput,
  FleetPlantTimesheet,
  FleetPmPlan,
  FleetPartIssue,
  FleetDepreciationRun,
  FleetDepreciationBatchSummary,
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
  dailyCostRate: e.internalCostRate && e.internalCostRate !== 0 ? e.internalCostRate : e.dailyRate,
  dailyRentalRate: e.dailyRate,
  internalCostRate: e.internalCostRate,
  overtimeHourlyRate: e.overtimeHourlyRate,
  standbyDailyRate: e.standbyDailyRate,
  standardShiftHours: Number(e.standardShiftHours || 8),
  plateNumber: e.plateNumber || null,
  chassisVin: e.chassisVin || null,
  ownershipType: e.ownershipType === 'RENTED_IN' ? 'RENTED_IN' : 'OWNED',
  vendorId: e.vendorId || null,
  vendorName: e.vendor?.name || null,
  vendorDailyRate: e.vendorDailyRate,
  acquisitionDate: toDateInput(e.acquisitionDate),
  purchaseCost: e.purchaseCost,
  salvageValue: e.salvageValue,
  usefulLifeMonths: Number(e.usefulLifeMonths || 60),
  currentLocation: e.currentLocation || null,
  meterHours: Number(e.meterHours || 0),
  istimaraExpiry: toDateInput(e.istimaraExpiry),
  fahasExpiry: toDateInput(e.fahasExpiry),
  tuvCertExpiry: toDateInput(e.tuvCertExpiry),
  insuranceExpiry: toDateInput(e.insuranceExpiry),
  complianceStatus: e.complianceStatus,
  complianceBlockingReasons: e.complianceBlockingReasons || [],
  complianceWarnings: e.complianceWarnings || [],
});

const mapEqToBackend = (e: Partial<FleetEquipment>): any => {
  const payload: any = {};
  if (e.code !== undefined && e.code.trim()) payload.code = e.code.trim();
  if (e.name !== undefined) payload.name = e.name;
  if (e.category !== undefined) payload.type = e.category;
  if (e.dailyRentalRate !== undefined && e.dailyRentalRate !== 'Restricted') {
    payload.dailyRate = e.dailyRentalRate;
  }
  if (e.internalCostRate !== undefined && e.internalCostRate !== 'Restricted') {
    payload.internalCostRate = e.internalCostRate;
  }
  if (e.overtimeHourlyRate !== undefined && e.overtimeHourlyRate !== 'Restricted') {
    payload.overtimeHourlyRate = e.overtimeHourlyRate;
  }
  if (e.standbyDailyRate !== undefined && e.standbyDailyRate !== 'Restricted') {
    payload.standbyDailyRate = e.standbyDailyRate;
  }
  if (e.standardShiftHours !== undefined) {
    payload.standardShiftHours = Number(e.standardShiftHours) || 8;
  }
  if (e.status !== undefined) payload.status = mapStatusToBackend(e.status);
  if (e.plateNumber !== undefined) payload.plateNumber = e.plateNumber || null;
  if (e.chassisVin !== undefined) payload.chassisVin = e.chassisVin || null;
  if (e.ownershipType !== undefined) payload.ownershipType = e.ownershipType;
  if (e.vendorId !== undefined) payload.vendorId = e.vendorId || null;
  if (e.vendorDailyRate !== undefined && e.vendorDailyRate !== 'Restricted') {
    payload.vendorDailyRate = e.vendorDailyRate;
  }
  if (e.acquisitionDate !== undefined) payload.acquisitionDate = e.acquisitionDate || null;
  if (e.purchaseCost !== undefined && e.purchaseCost !== 'Restricted') {
    payload.purchaseCost = e.purchaseCost;
  }
  if (e.salvageValue !== undefined && e.salvageValue !== 'Restricted') {
    payload.salvageValue = e.salvageValue;
  }
  if (e.usefulLifeMonths !== undefined) payload.usefulLifeMonths = Number(e.usefulLifeMonths) || 60;
  if (e.currentLocation !== undefined) payload.currentLocation = e.currentLocation || null;
  if (e.meterHours !== undefined) payload.meterHours = Number(e.meterHours) || 0;
  if (e.istimaraExpiry !== undefined) payload.istimaraExpiry = e.istimaraExpiry || null;
  if (e.fahasExpiry !== undefined) payload.fahasExpiry = e.fahasExpiry || null;
  if (e.tuvCertExpiry !== undefined) payload.tuvCertExpiry = e.tuvCertExpiry || null;
  if (e.insuranceExpiry !== undefined) payload.insuranceExpiry = e.insuranceExpiry || null;
  return payload;
};

const mapAssigStatusToFrontend = (s: string): FleetAssignment['status'] => {
  const upper = String(s || '').toUpperCase();
  if (upper === 'ACTIVE') return 'Active';
  if (upper === 'RETURNED') return 'Returned';
  if (upper === 'TRANSFERRED') return 'Transferred';
  if (upper === 'CANCELLED') return 'Cancelled';
  return 'Pending';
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
  contractId: a.contractId || null,
  operatorWorkerId: a.operatorWorkerId || null,
  operatorName: a.operatorName || a.operator?.full_name || null,
  hireMode: a.hireMode === 'DRY_HIRE' ? 'DRY_HIRE' : 'WITH_OPERATOR',
  billingBasis: a.billingBasis || 'DAILY',
  startDate: a.startDate ? new Date(a.startDate).toISOString().split('T')[0] : '',
  endDate: a.endDate ? new Date(a.endDate).toISOString().split('T')[0] : null,
  dailyRate: a.dailyRate,
  internalCostRate: a.internalCostRate,
  overtimeHourlyRate: a.overtimeHourlyRate,
  standbyDailyRate: a.standbyDailyRate,
  mobFee: a.mobFee,
  demobFee: a.demobFee,
  previousAssignmentId: a.previousAssignmentId || null,
  complianceOverrideReason: a.complianceOverrideReason || null,
  status: mapAssigStatusToFrontend(a.status),
});

const mapAssigToBackend = (
  a: (FleetAssignment | Partial<FleetAssignment>) & { inspection?: FleetInspectionInput }
): any => {
  const data: any = {};
  if (a.equipmentId !== undefined) data.equipmentId = a.equipmentId;
  if (a.assignmentType !== undefined)
    data.assignmentType = a.assignmentType === 'Project' ? 'PROJECT' : 'RENTAL';
  if (a.projectId !== undefined) data.projectId = a.projectId;
  if (a.clientId !== undefined) data.clientId = a.clientId;
  if (a.contractId !== undefined) data.contractId = a.contractId || null;
  if (a.operatorWorkerId !== undefined) data.operatorWorkerId = a.operatorWorkerId || null;
  if (a.hireMode !== undefined) data.hireMode = a.hireMode;
  if (a.billingBasis !== undefined) data.billingBasis = a.billingBasis;
  if (a.startDate !== undefined) data.startDate = a.startDate;
  if (a.endDate !== undefined) data.endDate = a.endDate || null;
  if (a.dailyRate !== undefined && a.dailyRate !== 'Restricted') data.dailyRate = a.dailyRate;
  if (a.internalCostRate !== undefined && a.internalCostRate !== 'Restricted') {
    data.internalCostRate = a.internalCostRate;
  }
  if (a.overtimeHourlyRate !== undefined && a.overtimeHourlyRate !== 'Restricted') {
    data.overtimeHourlyRate = a.overtimeHourlyRate;
  }
  if (a.standbyDailyRate !== undefined && a.standbyDailyRate !== 'Restricted') {
    data.standbyDailyRate = a.standbyDailyRate;
  }
  if (a.mobFee !== undefined && a.mobFee !== 'Restricted') data.mobFee = a.mobFee;
  if (a.demobFee !== undefined && a.demobFee !== 'Restricted') data.demobFee = a.demobFee;
  if (a.complianceOverrideReason !== undefined) {
    data.complianceOverrideReason = a.complianceOverrideReason || null;
    if (a.complianceOverrideReason && a.complianceOverrideReason.trim().length >= 5) {
      data.overrideCompliance = true;
    }
  }
  if (a.inspection !== undefined) data.inspection = a.inspection;
  if (a.status !== undefined) {
    data.status =
      a.status === 'Active'
        ? 'ACTIVE'
        : a.status === 'Returned'
          ? 'RETURNED'
          : a.status === 'Transferred'
            ? 'TRANSFERRED'
            : a.status === 'Cancelled'
              ? 'CANCELLED'
              : 'PENDING';
  }
  return data;
};

const mapUsageToFrontend = (u: any): FleetUsageLog => ({
  id: u.id,
  code: u.code,
  equipmentId: u.equipmentId,
  assignmentId: u.assignmentId || undefined,
  assignmentCode: u.assignmentCode || u.assignment?.code || null,
  assignmentType: u.assignmentType === 'RENTAL' ? 'Rental' : 'Project',
  projectId: u.projectId || undefined,
  projectName: u.projectName || undefined,
  clientId: u.clientId || undefined,
  clientName: u.clientName || undefined,
  operatorWorkerId: u.operatorWorkerId || null,
  date: u.date ? new Date(u.date).toISOString().split('T')[0] : '',
  engineHours: u.hoursUsed,
  overtimeHours: Number(u.overtimeHours || 0),
  standbyHours: Number(u.standbyHours || 0),
  breakdownHours: Number(u.breakdownHours || 0),
  meterStart: u.meterStart ?? null,
  meterEnd: u.meterEnd ?? null,
  cost: u.cost,
  internalCostAmount: u.internalCostAmount,
  billableAmount: u.billableAmount,
  operatorName: u.operatorName || u.operator?.full_name || '',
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
    assignmentId: u.assignmentId || null,
    projectId,
    operatorWorkerId: u.operatorWorkerId || null,
    date: u.date,
    hoursUsed: u.engineHours,
    overtimeHours: u.overtimeHours ?? 0,
    standbyHours: u.standbyHours ?? 0,
    breakdownHours: u.breakdownHours ?? 0,
    meterStart: u.meterStart ?? null,
    meterEnd: u.meterEnd ?? null,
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
  addAssignment: async (
    item: FleetAssignment & { inspection?: FleetInspectionInput }
  ): Promise<void> => {
    await axios.post('/api/fleet/assignments', mapAssigToBackend(item));
  },
  updateAssignment: async (
    id: string,
    updates: Partial<FleetAssignment> & { inspection?: FleetInspectionInput }
  ): Promise<void> => {
    await axios.put(`/api/fleet/assignments/${id}`, mapAssigToBackend(updates));
  },
  transferAssignment: async (
    id: string,
    payload: {
      assignmentType: AssignmentType;
      projectId?: string;
      clientId?: string;
      operatorWorkerId?: string | null;
      hireMode?: 'WITH_OPERATOR' | 'DRY_HIRE';
      transferDate?: string;
      dailyRate?: number;
      internalCostRate?: number;
      complianceOverrideReason?: string;
      inspection?: FleetInspectionInput;
    }
  ): Promise<void> => {
    await axios.post(`/api/fleet/assignments/${id}/transfer`, {
      ...payload,
      assignmentType: payload.assignmentType === 'Project' ? 'PROJECT' : 'RENTAL',
    });
  },
  getOperators: async (): Promise<FleetOperatorOption[]> => {
    const res = await axios.get('/api/fleet/operators');
    return res.data;
  },
  getInspections: async (params?: {
    equipmentId?: string;
    assignmentId?: string;
  }): Promise<FleetInspection[]> => {
    const res = await axios.get('/api/fleet/inspections', { params });
    return res.data;
  },
  createInspection: async (
    payload: FleetInspectionInput & { equipmentId: string; assignmentId?: string | null }
  ): Promise<FleetInspection> => {
    const res = await axios.post('/api/fleet/inspections', payload);
    return res.data;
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

  reverseFuelLog: async (id: string): Promise<any> => {
    const res = await axios.post(`/api/fleet/fuel-logs/${id}/reverse`);
    return res.data;
  },

  // Wave F4: Consolidated Monthly Plant Timesheets (SoD)
  getTimesheets: async (params?: { status?: string; equipmentId?: string }): Promise<FleetPlantTimesheet[]> => {
    const res = await axios.get('/api/fleet/timesheets', { params });
    return res.data;
  },
  generateTimesheet: async (payload: {
    assignmentId: string;
    periodStart: string;
    periodEnd: string;
    includeMobFee?: boolean;
    includeDemobFee?: boolean;
    clientSignedRef?: string;
    notes?: string;
  }): Promise<{ timesheet: FleetPlantTimesheet; linkedUsageCount: number }> => {
    const res = await axios.post('/api/fleet/timesheets/generate', payload);
    return res.data;
  },
  decideTimesheet: async (
    id: string,
    payload: { status: 'APPROVED' | 'REJECTED'; clientSignedRef?: string; notes?: string }
  ): Promise<{
    timesheet: FleetPlantTimesheet;
    projectCostPosted: boolean;
    invoiceReadyCreated: boolean;
    journalPosted: boolean;
  }> => {
    const res = await axios.put(`/api/fleet/timesheets/${id}`, payload);
    return res.data;
  },

  // Wave F4: Configurable PM Plans
  getPmPlans: async (): Promise<FleetPmPlan[]> => {
    const res = await axios.get('/api/fleet/pm-plans');
    return res.data;
  },
  createPmPlan: async (payload: {
    name: string;
    equipmentId?: string | null;
    equipmentCategory?: string | null;
    intervalHours?: number | null;
    intervalDays?: number | null;
    serviceType?: string;
    estimatedPartsCost?: number;
    notes?: string;
  }): Promise<FleetPmPlan> => {
    const res = await axios.post('/api/fleet/pm-plans', payload);
    return res.data;
  },
  deletePmPlan: async (id: string): Promise<void> => {
    await axios.delete(`/api/fleet/pm-plans/${id}`);
  },

  // Wave F4: Workshop Spare Parts Inventory Issue (Dr 6030 / Cr 1300)
  getMaintenanceParts: async (maintenanceId: string): Promise<FleetPartIssue[]> => {
    const res = await axios.get(`/api/fleet/maintenance/${maintenanceId}/parts`);
    return res.data;
  },
  issueMaintenancePart: async (
    maintenanceId: string,
    payload: { materialId: string; warehouseId: string; quantity: number; notes?: string }
  ): Promise<{ partIssue: FleetPartIssue }> => {
    const res = await axios.post(`/api/fleet/maintenance/${maintenanceId}/parts`, payload);
    return res.data;
  },

  // Wave F4: Monthly Owned-Fleet Depreciation Runs (Dr 6080 / Cr 1590)
  getDepreciationRuns: async (params?: { periodMonth?: string }): Promise<FleetDepreciationRun[]> => {
    const res = await axios.get('/api/fleet/depreciation', { params });
    return res.data;
  },
  runMonthlyDepreciation: async (payload: {
    periodMonth: string;
    equipmentId?: string;
  }): Promise<FleetDepreciationBatchSummary> => {
    const res = await axios.post('/api/fleet/depreciation/run', payload);
    return res.data;
  },
};
