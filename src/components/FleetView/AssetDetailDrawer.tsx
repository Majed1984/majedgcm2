import React, { useEffect, useState } from 'react';
import {
  X,
  Truck,
  ShieldCheck,
  ShieldAlert,
  Clock,
  MapPin,
  Wrench,
  Fuel,
  TrendingUp,
  FileDown,
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  Building2,
  User,
} from 'lucide-react';
import {
  FleetEquipment,
  FleetAssignment,
  FleetInspection,
  FleetMaintenanceRecord,
  FleetFuelLog,
  FleetDepreciationRun,
  FleetAnalyticsAsset,
} from './types';
import { FleetAPI, formatFleetSAR } from './api';
import { StatusBadge } from '../SharedComponents';
import { useLanguage } from '../../lib/i18n';

interface AssetDetailDrawerProps {
  equipment: FleetEquipment | null;
  isRateMasked: boolean;
  onClose: () => void;
  onEdit?: (eq: FleetEquipment) => void;
}

type DrawerTab = 'OVERVIEW' | 'CUSTODY' | 'SERVICE_FUEL' | 'PNL';

function getExpiryMeta(dateStr?: string | null) {
  if (!dateStr) return { labelEn: 'Not Set', labelAr: 'غير محدد', tone: 'slate' as const, days: null };
  const exp = new Date(dateStr);
  if (Number.isNaN(exp.getTime())) return { labelEn: 'Invalid', labelAr: 'غير صالح', tone: 'slate' as const, days: null };
  const days = Math.ceil((exp.getTime() - Date.now()) / 86400000);
  if (days < 0) return { labelEn: `Expired (${Math.abs(days)}d ago)`, labelAr: `منتهي منذ ${Math.abs(days)} يوم`, tone: 'rose' as const, days };
  if (days <= 30) return { labelEn: `Expiring in ${days}d`, labelAr: `ينتهي خلال ${days} يوم`, tone: 'amber' as const, days };
  return { labelEn: `Valid (${days}d left)`, labelAr: `ساري (${days} يوم)`, tone: 'emerald' as const, days };
}

export default function AssetDetailDrawer({
  equipment,
  isRateMasked,
  onClose,
  onEdit,
}: AssetDetailDrawerProps) {
  const { isRtl } = useLanguage();
  const [tab, setTab] = useState<DrawerTab>('OVERVIEW');
  const [loading, setLoading] = useState(false);
  const [assignments, setAssignments] = useState<FleetAssignment[]>([]);
  const [inspections, setInspections] = useState<FleetInspection[]>([]);
  const [maintenances, setMaintenances] = useState<FleetMaintenanceRecord[]>([]);
  const [fuelLogs, setFuelLogs] = useState<FleetFuelLog[]>([]);
  const [depreciationRuns, setDepreciationRuns] = useState<FleetDepreciationRun[]>([]);
  const [pnlRow, setPnlRow] = useState<FleetAnalyticsAsset | null>(null);

  useEffect(() => {
    if (!equipment) return;
    let cancelled = false;
    setTab('OVERVIEW');
    setLoading(true);
    Promise.all([
      FleetAPI.getAssignments().catch(() => []),
      FleetAPI.getInspections({ equipmentId: equipment.id }).catch(() => []),
      FleetAPI.getMaintenanceRecords({ equipmentId: equipment.id }).catch(() => []),
      FleetAPI.getFuelLogs({ equipmentId: equipment.id }).catch(() => []),
      FleetAPI.getDepreciationRuns().catch(() => []),
      FleetAPI.getAnalytics().catch(() => null),
    ])
      .then(([asgs, insps, maints, fuels, deps, anal]) => {
        if (cancelled) return;
        setAssignments(asgs.filter((a) => a.equipmentId === equipment.id));
        setInspections(Array.isArray(insps) ? insps : []);
        setMaintenances(Array.isArray(maints) ? maints : []);
        setFuelLogs(Array.isArray(fuels) ? fuels : []);
        setDepreciationRuns(
          Array.isArray(deps) ? deps.filter((d) => d.equipmentId === equipment.id) : []
        );
        setPnlRow(anal?.assetProfitability?.find((p) => p.id === equipment.id) || null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [equipment?.id]);

  if (!equipment) return null;

  const docs = [
    { labelEn: 'Istimara (Registration)', labelAr: 'الاستمارة', value: equipment.istimaraExpiry },
    { labelEn: 'Fahas (MVPI)', labelAr: 'الفحص الدوري', value: equipment.fahasExpiry },
    { labelEn: 'TUV / Aramco Lifting Cert', labelAr: 'شهادة TUV / أرامكو', value: equipment.tuvCertExpiry },
    { labelEn: 'Fleet Insurance Policy', labelAr: 'وثيقة التأمين', value: equipment.insuranceExpiry },
  ];

  const tabs: { id: DrawerTab; labelEn: string; labelAr: string; icon: React.ComponentType<{ size?: number }> }[] = [
    { id: 'OVERVIEW', labelEn: 'Overview & KSA Vault', labelAr: 'نظرة عامة والامتثال', icon: ShieldCheck },
    { id: 'CUSTODY', labelEn: `Custody (${assignments.length})`, labelAr: `العهدة (${assignments.length})`, icon: MapPin },
    { id: 'SERVICE_FUEL', labelEn: `Service & Fuel`, labelAr: 'الصيانة والوقود', icon: Wrench },
    { id: 'PNL', labelEn: 'True P&L & Deprec.', labelAr: 'الأرباح والإهلاك', icon: TrendingUp },
  ];

  const trueNet = pnlRow?.trueNetContribution !== undefined ? pnlRow.trueNetContribution : pnlRow?.netContribution;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[2px] flex justify-end"
      dir={isRtl ? 'rtl' : 'ltr'}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full max-w-2xl h-full shadow-xl border-s border-brand-border flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50/80 border-b border-brand-border flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Truck size={20} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-indigo-50 text-brand-purple border border-indigo-100">
                  {equipment.code}
                </span>
                <StatusBadge
                  status={equipment.status}
                  variant={
                    equipment.status === 'Available'
                      ? 'success'
                      : equipment.status === 'Assigned'
                        ? 'info'
                        : equipment.status === 'Out of Service'
                          ? 'error'
                          : 'warning'
                  }
                />
                {equipment.complianceStatus === 'NON_COMPLIANT' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-100 text-rose-800">
                    <ShieldAlert size={11} /> {isRtl ? 'امتثال منتهي' : 'KSA Blocked'}
                  </span>
                )}
              </div>
              <h2 className="text-base font-semibold text-slate-900 truncate mt-1">{equipment.name}</h2>
              <p className="text-xs text-slate-500">
                {equipment.category} • {equipment.ownershipType === 'RENTED_IN' ? (isRtl ? 'مستأجر من مورد' : 'Rented-In (3rd Party)') : (isRtl ? 'مملوك للشركة' : 'Company Owned')} • {Number(equipment.meterHours || 0).toLocaleString()}h SMU
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onEdit && (
              <button
                onClick={() => onEdit(equipment)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-brand-border text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {isRtl ? 'تعديل' : 'Edit'}
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="px-4 py-2.5 bg-white border-b border-brand-border overflow-x-auto shrink-0">
          <div className="inline-flex items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl">
            {tabs.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    tab === t.id
                      ? 'bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon size={13} />
                  {isRtl ? t.labelAr : t.labelEn}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">
              {isRtl ? 'جاري تحميل ملف المعدة الشامل...' : 'Loading Asset 360° telemetry...'}
            </div>
          ) : (
            <>
              {tab === 'OVERVIEW' && (
                <div className="space-y-5">
                  {/* Identification & Telemetry */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[11px] font-bold uppercase text-slate-500">{isRtl ? 'رقم اللوحة' : 'Plate No.'}</div>
                      <div className="text-xs font-mono font-bold text-slate-900 mt-1">{equipment.plateNumber || '—'}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[11px] font-bold uppercase text-slate-500">{isRtl ? 'رقم الهيكل' : 'Chassis / VIN'}</div>
                      <div className="text-xs font-mono font-bold text-slate-900 mt-1 truncate">{equipment.chassisVin || '—'}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[11px] font-bold uppercase text-slate-500">{isRtl ? 'ساعات العداد' : 'Meter Hours'}</div>
                      <div className="text-xs font-mono font-bold text-brand-purple mt-1">{Number(equipment.meterHours || 0).toLocaleString()} hrs</div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[11px] font-bold uppercase text-slate-500">{isRtl ? 'ساعات الوردية' : 'Shift Basis'}</div>
                      <div className="text-xs font-mono font-bold text-slate-900 mt-1">{equipment.standardShiftHours || 8} hrs/day</div>
                    </div>
                  </div>

                  {/* Dual Rate Card & CapEx */}
                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
                      {isRtl ? 'بطاقة الأسعار المزدوجة والتكلفة الرأسمالية' : 'Dual-Rate Card & CapEx / Hire-In Economics'}
                    </div>
                    <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500">{isRtl ? 'سعر التأجير التجاري' : 'Commercial Daily Rate'}</div>
                        <div className="font-mono font-bold text-emerald-700 mt-0.5">
                          {formatFleetSAR(equipment.dailyRentalRate, isRateMasked)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">{isRtl ? 'التكلفة الداخلية / يوم' : 'Internal Cost / Day'}</div>
                        <div className="font-mono font-bold text-slate-900 mt-0.5">
                          {formatFleetSAR(equipment.internalCostRate, isRateMasked)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">{isRtl ? 'ساعة الإضافي / التوقف' : 'OT /Hr • Standby /Day'}</div>
                        <div className="font-mono font-semibold text-slate-700 mt-0.5">
                          {formatFleetSAR(equipment.overtimeHourlyRate, isRateMasked)} / {formatFleetSAR(equipment.standbyDailyRate, isRateMasked)}
                        </div>
                      </div>
                      {equipment.ownershipType === 'RENTED_IN' ? (
                        <div className="col-span-2 sm:col-span-3 pt-2 border-t border-slate-100">
                          <div className="text-[11px] text-amber-700 font-semibold">{isRtl ? 'معدل استئجار المورد الخارجي' : '3rd-Party Vendor Hire-In Daily Rate'}</div>
                          <div className="font-mono font-bold text-amber-800 mt-0.5">
                            {formatFleetSAR(equipment.vendorDailyRate, isRateMasked)} {equipment.vendorName ? `(${equipment.vendorName})` : ''}
                          </div>
                        </div>
                      ) : (
                        <>
                          <div>
                            <div className="text-[11px] text-slate-500">{isRtl ? 'قيمة الشراء (CapEx)' : 'Purchase Cost'}</div>
                            <div className="font-mono font-bold text-slate-800 mt-0.5">
                              {formatFleetSAR(equipment.purchaseCost, isRateMasked)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">{isRtl ? 'القيمة التخريدية' : 'Salvage Value'}</div>
                            <div className="font-mono font-semibold text-slate-700 mt-0.5">
                              {formatFleetSAR(equipment.salvageValue, isRateMasked)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">{isRtl ? 'العمر الإنتاجي' : 'Useful Life'}</div>
                            <div className="font-mono font-semibold text-slate-700 mt-0.5">
                              {equipment.usefulLifeMonths || 60} {isRtl ? 'شهر' : 'months'}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* KSA Compliance Vault */}
                  <div className="rounded-xl border border-slate-200 overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
                      {isRtl ? 'خزينة الامتثال السعودي (استمارة / فحص / TUV / تأمين)' : 'KSA Statutory Compliance Vault'}
                    </div>
                    <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {docs.map((doc) => {
                        const meta = getExpiryMeta(doc.value);
                        const badgeClass =
                          meta.tone === 'rose'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : meta.tone === 'amber'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : meta.tone === 'emerald'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-50 text-slate-500 border-slate-200';
                        return (
                          <div key={doc.labelEn} className={`p-3 rounded-xl border ${badgeClass}`}>
                            <div className="text-[11px] font-bold">{isRtl ? doc.labelAr : doc.labelEn}</div>
                            <div className="flex items-center justify-between mt-1 text-xs font-mono">
                              <span>{doc.value || '—'}</span>
                              <span className="font-sans text-[11px] font-bold">
                                {isRtl ? meta.labelAr : meta.labelEn}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'CUSTODY' && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      {isRtl ? 'سجل التخصيص والتحريك والتأجير' : 'Mobilization, Transfer & Rental Custody Trail'}
                    </h4>
                    {assignments.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                        {isRtl ? 'لا توجد عمليات تحريك مسجلة لهذه المعدة.' : 'No mobilizations recorded for this asset yet.'}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {assignments.map((a) => (
                          <div key={a.id} className="p-3.5 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-bold text-brand-purple">{a.code}</span>
                                <StatusBadge
                                  status={a.status}
                                  variant={a.status === 'Active' ? 'info' : a.status === 'Returned' || a.status === 'Transferred' ? 'success' : 'warning'}
                                />
                              </div>
                              <div className="text-xs font-semibold text-slate-900 mt-1 flex items-center gap-1.5">
                                {a.assignmentType === 'Project' ? <Building2 size={12} /> : <User size={12} />}
                                {a.assignmentType === 'Project' ? a.projectName || 'Internal Project' : a.clientName || 'Client Rental'}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                                {a.startDate} → {a.endDate || 'Ongoing'} • {a.operatorName || (a.hireMode === 'DRY_HIRE' ? 'Dry Hire' : 'Operator TBD')}
                              </div>
                            </div>
                            <button
                              onClick={() => FleetAPI.downloadDispatchPdf(a.id, a.code)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer"
                            >
                              <FileDown size={13} /> {isRtl ? 'إذن الخروج' : 'Gate Pass'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      {isRtl ? 'فحوصات الاستلام والتسليم الرقمية' : 'Digital Pre-Dispatch / Transfer / Demob Inspections'}
                    </h4>
                    {inspections.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                        {isRtl ? 'لا توجد فحوصات رقمية مسجلة.' : 'No digital handover inspections recorded yet.'}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {inspections.map((insp) => (
                          <div key={insp.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-2.5">
                              <ClipboardCheck size={15} className={insp.passed ? 'text-emerald-600' : 'text-rose-600'} />
                              <div>
                                <div className="font-bold text-slate-900">
                                  <span className="font-mono text-brand-purple">{insp.code}</span> • {insp.inspectionType}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono">
                                  {insp.inspectionDate?.slice(0, 10)} • SMU {insp.meterHours}h • Fuel {insp.fuelLevelPct}%
                                </div>
                              </div>
                            </div>
                            <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${insp.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                              {insp.passed ? 'PASS' : 'FAIL'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'SERVICE_FUEL' && (
                <div className="space-y-5">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      {isRtl ? 'أوامر عمل الورشة والصيانة' : `Workshop Work Orders (${maintenances.length})`}
                    </h4>
                    {maintenances.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                        {isRtl ? 'لا توجد أوامر صيانة مسجلة.' : 'No maintenance work orders recorded.'}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {maintenances.map((m) => (
                          <div key={m.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                            <div>
                              <div className="font-bold text-slate-900">
                                <span className="font-mono text-brand-purple">{m.code}</span> — {m.title}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {m.serviceType} • {m.scheduledDate} {m.sparePartsUsed ? `• Parts: ${m.sparePartsUsed}` : ''}
                              </div>
                            </div>
                            <div className="text-end shrink-0">
                              <div className="font-mono font-bold text-slate-800">{formatFleetSAR(m.totalCost, isRateMasked, 2)}</div>
                              <span className="text-[11px] font-semibold text-slate-500">{m.status}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2 flex items-center justify-between">
                      <span>{isRtl ? 'سجل تزويد الوقود' : `Fuel Refills (${fuelLogs.length})`}</span>
                      {pnlRow?.fuelBurnRateLph !== null && pnlRow?.fuelBurnRateLph !== undefined && (
                        <span className="font-mono text-brand-purple">
                          {pnlRow.fuelBurnRateLph.toFixed(1)} L/hr
                        </span>
                      )}
                    </h4>
                    {fuelLogs.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                        {isRtl ? 'لا توجد عمليات تعبئة وقود مسجلة.' : 'No fuel logs recorded.'}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {fuelLogs.slice(0, 12).map((f) => (
                          <div key={f.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-2">
                              <Fuel size={14} className="text-amber-600 shrink-0" />
                              <div>
                                <div className="font-bold text-slate-900 font-mono">
                                  {f.code} • {f.liters} L
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {f.logDate?.slice(0, 10)} {f.stationRef ? `• ${f.stationRef}` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="font-mono font-bold text-slate-800">
                              {formatFleetSAR(f.totalCost, isRateMasked, 2)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'PNL' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                      <div className="text-[11px] font-bold uppercase text-emerald-700">{isRtl ? 'الإيرادات المكتسبة' : 'Revenue Earned'}</div>
                      <div className="text-sm font-mono font-bold text-emerald-900 mt-1">
                        {formatFleetSAR(pnlRow?.revenueEarned ?? 0, isRateMasked, 2)}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                      <div className="text-[11px] font-bold uppercase text-amber-700">{isRtl ? 'الصيانة والوقود' : 'Maint. & Fuel'}</div>
                      <div className="text-sm font-mono font-bold text-amber-900 mt-1">
                        {isRateMasked
                          ? 'Restricted'
                          : formatFleetSAR(
                              (Number(pnlRow?.maintenanceSpend || 0) + Number(pnlRow?.fuelSpend || 0)),
                              false,
                              2
                            )}
                      </div>
                    </div>
                    <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200">
                      <div className="text-[11px] font-bold uppercase text-indigo-700">{isRtl ? 'صافي المساهمة الحقيقي' : 'True Net Contribution'}</div>
                      <div className="text-sm font-mono font-bold text-indigo-900 mt-1">
                        {formatFleetSAR(trueNet ?? 0, isRateMasked, 2)}
                      </div>
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      {isRtl ? 'سجل الإهلاك الشهري المرحّل (Dr 6080 / Cr 1590)' : `Posted Monthly Depreciation Ledger (${depreciationRuns.length})`}
                    </h4>
                    {depreciationRuns.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                        {isRtl ? 'لم يتم ترحيل إهلاك شهري لهذه المعدة بعد.' : 'No monthly depreciation runs posted for this asset yet.'}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {depreciationRuns.map((d) => (
                          <div key={d.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
                            <div>
                              <div className="font-mono font-bold text-slate-900">
                                {d.periodMonth} • {d.code}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {isRtl ? 'القيمة الدفترية بعد الإهلاك:' : 'Book Value After:'} {formatFleetSAR(d.bookValueAfter, isRateMasked, 2)}
                              </div>
                            </div>
                            <div className="text-end font-mono">
                              <div className="font-bold text-rose-700">-{formatFleetSAR(d.amount, isRateMasked, 2)}</div>
                              <span className="text-[11px] text-emerald-700 font-semibold">
                                {d.journalEntryId ? 'GL Posted' : 'Recorded'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
