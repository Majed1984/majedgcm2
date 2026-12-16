import { getAuthenticatedRole } from '../../lib/authUtils';
import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
  Fuel,
  TrendingUp,
  BarChart3,
  Calculator,
  Plus,
  Trash2,
  CheckCircle2,
  X,
  AlertTriangle,
  Eye,
  RotateCcw,
} from 'lucide-react';
import {
  FleetEquipment,
  FleetAnalyticsResponse,
  FleetFuelLog,
  FleetDepreciationRun,
} from './types';
import { FleetAPI, formatFleetSAR, extractApiError } from './api';
import {
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  ActionButton,
  FormError,
} from '../SharedComponents';
import { shouldMask, hasPermission } from '../../lib/erp-engines';
import { useLanguage } from '../../lib/i18n';
import AssetDetailDrawer from './AssetDetailDrawer';

const HIGH_BURN_LPH_BENCHMARK = 35;

export default function FuelAndPnlTab() {
  const { isRtl } = useLanguage();
  const currentRole = getAuthenticatedRole();
  const isRateMasked = shouldMask(currentRole, 'fleet_rates');
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canEdit = hasPermission(currentRole, 'fleet', 'edit');
  const canApprove =
    hasPermission(currentRole, 'fleet', 'approve') ||
    hasPermission(currentRole, 'finance', 'approve');

  const [subView, setSubView] = useState<'PNL' | 'FUEL' | 'DEPRECIATION'>('PNL');
  const [equipmentList, setEquipmentList] = useState<FleetEquipment[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<FleetAnalyticsResponse | null>(null);
  const [fuelLogs, setFuelLogs] = useState<FleetFuelLog[]>([]);
  const [depreciationRuns, setDepreciationRuns] = useState<FleetDepreciationRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const [drawerEquipment, setDrawerEquipment] = useState<FleetEquipment | null>(null);

  // Fuel Form (supports External Station + Yard Stock Warehouse/Material GL deduction)
  const [fuelSubmitting, setFuelSubmitting] = useState(false);
  const [fuelForm, setFuelForm] = useState({
    equipmentId: '',
    sourceType: 'EXTERNAL_STATION' as 'EXTERNAL_STATION' | 'YARD_STOCK',
    warehouseId: '',
    materialId: '',
    projectId: '',
    logDate: new Date().toISOString().split('T')[0],
    liters: '',
    unitPrice: '1.15',
    meterReading: '',
    stationRef: '',
  });

  // Monthly Depreciation Runner
  const [deprecMonth, setDeprecMonth] = useState(new Date().toISOString().slice(0, 7));
  const [isRunningDeprec, setIsRunningDeprec] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [eq, anal, fls, deps, prjRes, whRes, matRes] = await Promise.all([
        FleetAPI.getEquipment(),
        FleetAPI.getAnalytics().catch(() => null),
        FleetAPI.getFuelLogs().catch(() => []),
        FleetAPI.getDepreciationRuns().catch(() => []),
        axios.get('/api/projects?pageSize=200').catch(() => ({ data: [] })),
        axios.get('/api/inventory/warehouses').catch(() => ({ data: [] })),
        axios.get('/api/materials?pageSize=200').catch(() => ({ data: [] })),
      ]);
      setEquipmentList(eq);
      if (anal) setAnalytics(anal);
      setFuelLogs(Array.isArray(fls) ? fls : []);
      setDepreciationRuns(Array.isArray(deps) ? deps : []);
      const rawP = prjRes.data;
      setProjects(Array.isArray(rawP) ? rawP : rawP?.items || []);
      const rawW = whRes.data;
      setWarehouses(Array.isArray(rawW) ? rawW : rawW?.items || rawW?.data || []);
      const rawM = matRes.data;
      setMaterials(Array.isArray(rawM) ? rawM : rawM?.items || rawM?.data || []);
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to load fleet fuel, depreciation & P&L data.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleLogFuel = async (e: React.FormEvent) => {
    e.preventDefault();
    setPageError(null);
    setActionBanner(null);
    if (isRateMasked && fuelForm.sourceType === 'EXTERNAL_STATION') {
      setPageError(
        isRtl
          ? 'صلاحية الأسعار المالية مطلوبة: لا يمكن تسجيل فواتير محطات الوقود الخارجية بدون صلاحية إدخال سعر اللتر.'
          : 'Financial rate permission required: External station fuel expenses cannot be logged at SAR 0 without unit price authorization. Contact a Fleet or Finance Manager, or use Yard Stock Tank.'
      );
      return;
    }
    setFuelSubmitting(true);
    try {
      await axios.post('/api/fleet/fuel-logs', {
        equipmentId: fuelForm.equipmentId,
        sourceType: fuelForm.sourceType,
        warehouseId: fuelForm.sourceType === 'YARD_STOCK' ? fuelForm.warehouseId || null : null,
        materialId: fuelForm.sourceType === 'YARD_STOCK' ? fuelForm.materialId || null : null,
        projectId: fuelForm.projectId || null,
        logDate: fuelForm.logDate,
        liters: Number(fuelForm.liters),
        unitPrice: isRateMasked ? 0 : Number(fuelForm.unitPrice || 0),
        meterReading: fuelForm.meterReading ? Number(fuelForm.meterReading) : null,
        stationRef: fuelForm.stationRef || undefined,
      });
      setFuelForm((prev) => ({ ...prev, liters: '', meterReading: '', stationRef: '' }));
      await loadData();
      setActionBanner(
        fuelForm.sourceType === 'YARD_STOCK'
          ? 'Yard fuel refill logged — Warehouse diesel stock decremented & SOCPA GL (Dr 5010 / Cr 1300) posted.'
          : 'External station fuel refill logged — SOCPA GL (Dr 5010 / Cr 2010) & ProjectCost updated.'
      );
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to record fuel refill.'));
    } finally {
      setFuelSubmitting(false);
    }
  };

  const handleRunDepreciation = async () => {
    setPageError(null);
    setActionBanner(null);
    setIsRunningDeprec(true);
    try {
      const summary = await FleetAPI.runMonthlyDepreciation({ periodMonth: deprecMonth });
      await loadData();
      setActionBanner(
        `Monthly Fleet Depreciation (${summary.periodMonth}): ${summary.postedCount} asset(s) posted (GL Dr 6080 / Cr 1590), ${summary.skippedCount} skipped.`
      );
    } catch (err) {
      setPageError(extractApiError(err, 'Failed to run monthly fleet depreciation.'));
    } finally {
      setIsRunningDeprec(false);
    }
  };

  const totalFuelLiters = fuelLogs.reduce((s, l) => s + Number(l.liters || 0), 0);
  const totalPostedDeprec = depreciationRuns.reduce(
    (s, r) => s + (typeof r.amount === 'number' ? r.amount : 0),
    0
  );
  const highBurnCount = (analytics?.assetProfitability || []).filter(
    (a) => typeof a.fuelBurnRateLph === 'number' && a.fuelBurnRateLph > HIGH_BURN_LPH_BENCHMARK
  ).length;

  return (
    <div className="space-y-6 animate-fade-in" dir={isRtl ? 'rtl' : 'ltr'}>
      {pageError && <FormError message={pageError} />}
      {actionBanner && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 size={15} /> {actionBanner}
          </span>
          <button onClick={() => setActionBanner(null)} className="text-emerald-600 hover:text-emerald-900 cursor-pointer">
            <X size={14} />
          </button>
        </div>
      )}

      <SummaryCardGrid>
        <SummaryCard
          title={isRtl ? 'إجمالي إيرادات الأسطول' : 'Fleet Revenue Earned'}
          value={formatFleetSAR(analytics?.summary?.totalRevenueEarned, isRateMasked)}
          icon={TrendingUp}
          color="green"
        />
        <SummaryCard
          title={isRtl ? 'إجمالي الوقود المنصرف' : 'Total Fuel Dispensed'}
          value={`${totalFuelLiters.toLocaleString('en-US', { maximumFractionDigits: 1 })} L`}
          icon={Fuel}
          color="amber"
        />
        <SummaryCard
          title={isRtl ? 'الإهلاك المرحّل (GL 6080)' : 'Posted CapEx Depreciation'}
          value={isRateMasked ? 'Restricted' : formatFleetSAR(totalPostedDeprec, false)}
          icon={Calculator}
          color="purple"
        />
        <SummaryCard
          title={isRtl ? 'صافي مساهمة الأسطول' : 'Net Fleet Contribution'}
          value={formatFleetSAR(analytics?.summary?.netFleetContribution, isRateMasked)}
          icon={BarChart3}
          color="blue"
        />
      </SummaryCardGrid>

      {/* SUB-NAVIGATION */}
      <div className="bg-white rounded-xl border border-brand-border p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl">
          {[
            { id: 'PNL' as const, label: isRtl ? 'أرباح المعدات واستغلالها' : 'True Asset P&L & Burn Rate', icon: BarChart3 },
            { id: 'FUEL' as const, label: isRtl ? `سجلات الوقود (${fuelLogs.length})` : `Fuel & Yard Tank (${fuelLogs.length})`, icon: Fuel },
            { id: 'DEPRECIATION' as const, label: isRtl ? `سجل الإهلاك (${depreciationRuns.length})` : `CapEx Depreciation (${depreciationRuns.length})`, icon: Calculator },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setSubView(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  subView === item.id
                    ? 'bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon size={14} /> {item.label}
              </button>
            );
          })}
        </div>

        {canApprove && (
          <div className="inline-flex items-center gap-1.5">
            <input
              type="month"
              value={deprecMonth}
              onChange={(e) => setDeprecMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-xl bg-white font-mono"
            />
            <ActionButton
              variant="primary"
              icon={Calculator}
              disabled={isRunningDeprec}
              onClick={handleRunDepreciation}
            >
              {isRunningDeprec
                ? isRtl ? 'جاري الترحيل...' : 'Posting...'
                : isRtl ? 'ترحيل الإهلاك الشهري' : 'Run Depreciation'}
            </ActionButton>
          </div>
        )}
      </div>

      {/* VIEW 1: TRUE ASSET P&L */}
      {subView === 'PNL' && (
        <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-border bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {isRtl ? 'ربحية كل معدة واستهلاك الوقود والعائد الحقيقي' : 'Per-Asset True TCO P&L, Utilization & Fuel Burn Intelligence'}
              </h3>
              <p className="text-xs text-slate-500">
                {isRtl ? 'انقر على أي معدة لفتح ملف المعدة الشامل 360°' : 'Click any asset to open its full 360° Profile Drawer'}
              </p>
            </div>
            {highBurnCount > 0 && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                <AlertTriangle size={13} /> {highBurnCount} {isRtl ? 'معدات باستهلاك وقود مرتفع' : `High Fuel Burn Alert (> ${HIGH_BURN_LPH_BENCHMARK} L/hr)`}
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <th className="py-3.5 px-4 text-start">{isRtl ? 'المعدة' : 'Asset & Class'}</th>
                  <th className="py-3.5 px-4 text-start">{isRtl ? 'الحالة' : 'Status'}</th>
                  <th className="py-3.5 px-4 text-end">{isRtl ? 'الساعات' : 'Logged Hrs'}</th>
                  <th className="py-3.5 px-4 text-end">{isRtl ? 'الإيرادات' : 'Revenue'}</th>
                  <th className="py-3.5 px-4 text-end">{isRtl ? 'الصيانة' : 'Maint.'}</th>
                  <th className="py-3.5 px-4 text-end">{isRtl ? 'إهلاك / استئجار' : 'Deprec. / Hire-In'}</th>
                  <th className="py-3.5 px-4 text-end">{isRtl ? 'الوقود (لتر/س)' : 'Fuel Burn'}</th>
                  <th className="py-3.5 px-4 text-end">{isRtl ? 'صافي المساهمة' : 'True Net P&L'}</th>
                  <th className="py-3.5 px-4 text-end">360°</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {loading || !analytics || analytics.assetProfitability.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      {loading ? 'Loading fleet P&L analytics...' : 'No fleet analytics available yet.'}
                    </td>
                  </tr>
                ) : (
                  analytics.assetProfitability.map((a) => {
                    const trueNet = a.trueNetContribution !== undefined ? a.trueNetContribution : a.netContribution;
                    const netNum = typeof trueNet === 'number' ? trueNet : 0;
                    const capexOrHire =
                      typeof a.hireInCost === 'number' && a.hireInCost > 0
                        ? a.hireInCost
                        : typeof a.depreciationCost === 'number'
                          ? a.depreciationCost
                          : isRateMasked
                            ? 'Restricted'
                            : 0;
                    const isHighBurn =
                      typeof a.fuelBurnRateLph === 'number' && a.fuelBurnRateLph > HIGH_BURN_LPH_BENCHMARK;
                    const fullEq = equipmentList.find((e) => e.id === a.id) || null;
                    return (
                      <tr
                        key={a.id}
                        onClick={() => fullEq && setDrawerEquipment(fullEq)}
                        className="hover:bg-slate-50/70 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900 text-xs">{a.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {a.code} • {a.category}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusBadge
                            status={a.status}
                            variant={
                              a.status === 'AVAILABLE'
                                ? 'success'
                                : a.status === 'ASSIGNED'
                                  ? 'info'
                                  : a.status === 'OUT_OF_SERVICE'
                                    ? 'error'
                                    : 'warning'
                            }
                          />
                        </td>
                        <td className="py-3.5 px-4 text-end font-mono text-xs font-semibold text-slate-700">
                          {a.loggedHours}h ({a.utilizationPct}%)
                        </td>
                        <td className="py-3.5 px-4 text-end font-mono text-xs font-semibold text-emerald-700">
                          {formatFleetSAR(a.revenueEarned, isRateMasked, 2)}
                        </td>
                        <td className="py-3.5 px-4 text-end font-mono text-xs font-semibold text-amber-700">
                          {formatFleetSAR(a.maintenanceSpend, isRateMasked, 2)}
                        </td>
                        <td className="py-3.5 px-4 text-end font-mono text-xs text-slate-600">
                          {formatFleetSAR(capexOrHire, isRateMasked, 2)}
                        </td>
                        <td className="py-3.5 px-4 text-end font-mono text-xs">
                          {a.fuelBurnRateLph !== null && a.fuelBurnRateLph !== undefined ? (
                            <span
                              className={`px-1.5 py-0.5 rounded font-bold ${
                                isHighBurn ? 'bg-rose-100 text-rose-800' : 'text-slate-600'
                              }`}
                            >
                              {a.fuelBurnRateLph.toFixed(1)} L/h
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td
                          className={`py-3.5 px-4 text-end font-mono text-xs font-bold ${
                            isRateMasked ? 'text-slate-500' : netNum >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatFleetSAR(trueNet, isRateMasked, 2)}
                        </td>
                        <td className="py-3.5 px-4 text-end">
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-purple">
                            <Eye size={13} />
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 2: FUEL & YARD STOCK INVENTORY REFILLS */}
      {subView === 'FUEL' && (
        <div className="space-y-5">
          {canCreate && (
            <form onSubmit={handleLogFuel} className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-brand-purple flex items-center gap-1.5">
                  <Fuel size={15} /> {isRtl ? 'تسجيل تزويد الوقود (محطة خارجية أو خزان الساحة)' : 'Log Fuel Refill (External Station or Yard Tank Stock GL)'}
                </h3>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-bold">
                  {(['EXTERNAL_STATION', 'YARD_STOCK'] as const).map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setFuelForm({ ...fuelForm, sourceType: src })}
                      className={`px-2.5 py-1 rounded-md cursor-pointer ${
                        fuelForm.sourceType === src ? 'bg-white text-brand-purple shadow-xs' : 'text-slate-600'
                      }`}
                    >
                      {src === 'EXTERNAL_STATION' ? (isRtl ? 'محطة خارجية' : 'External Station') : (isRtl ? 'خزان المستودع' : 'Yard Stock Tank')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <select
                  required
                  value={fuelForm.equipmentId}
                  onChange={(e) => setFuelForm({ ...fuelForm, equipmentId: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl bg-slate-50 font-semibold"
                >
                  <option value="">{isRtl ? 'اختر المعدة *' : 'Select Equipment *'}</option>
                  {equipmentList.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.code} — {eq.name}
                    </option>
                  ))}
                </select>
                <select
                  value={fuelForm.projectId}
                  onChange={(e) => setFuelForm({ ...fuelForm, projectId: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl bg-slate-50"
                >
                  <option value="">{isRtl ? 'تلقائي من المشروع النشط' : 'Auto-Resolve Active Project'}</option>
                  {projects.map((p: any) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.title || p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  required
                  min="0.1"
                  step="any"
                  placeholder={isRtl ? 'الكمية باللتر *' : 'Liters Dispensed *'}
                  value={fuelForm.liters}
                  onChange={(e) => setFuelForm({ ...fuelForm, liters: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                />
                {isRateMasked && fuelForm.sourceType === 'EXTERNAL_STATION' && (
                  <div className="md:col-span-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                    <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      {isRtl
                        ? 'تنبيه صلاحيات الأسعار المالية: دورك الحالي لا يملك صلاحية إدخال تكلفة الوقود الخارجية. يرجى التبديل إلى "خزان المستودع" أو تكليف مدير الأسطول/المالية.'
                        : 'Financial Rate Permission Required: Your role has masked fleet rates and cannot log External Station fuel expenses (which require a valid SAR/L invoice rate). Switch to Yard Stock Tank or ask a Fleet/Finance Manager.'}
                    </span>
                  </div>
                )}
                {!isRateMasked && (
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="SAR / Liter"
                    value={fuelForm.unitPrice}
                    onChange={(e) => setFuelForm({ ...fuelForm, unitPrice: e.target.value })}
                    className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                  />
                )}
                {fuelForm.sourceType === 'YARD_STOCK' && (
                  <>
                    <select
                      required
                      value={fuelForm.warehouseId}
                      onChange={(e) => setFuelForm({ ...fuelForm, warehouseId: e.target.value })}
                      className="px-3 py-2 border border-indigo-200 rounded-xl bg-indigo-50/40"
                    >
                      <option value="">{isRtl ? 'مستودع / خزان الساحة *' : 'Yard Fuel Warehouse *'}</option>
                      {warehouses.map((w: any) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                    </select>
                    <select
                      required
                      value={fuelForm.materialId}
                      onChange={(e) => setFuelForm({ ...fuelForm, materialId: e.target.value })}
                      className="px-3 py-2 border border-indigo-200 rounded-xl bg-indigo-50/40"
                    >
                      <option value="">{isRtl ? 'صنف الديزل بالمخزون *' : 'Diesel Material SKU *'}</option>
                      {materials.map((m: any) => (
                        <option key={m.id} value={m.id}>
                          {m.code} — {m.name} ({m.quantity} {m.unit || 'L'})
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <input
                  type="date"
                  value={fuelForm.logDate}
                  onChange={(e) => setFuelForm({ ...fuelForm, logDate: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                />
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder={isRtl ? 'قراءة العداد (SMU)' : 'Meter Reading (hrs)'}
                  value={fuelForm.meterReading}
                  onChange={(e) => setFuelForm({ ...fuelForm, meterReading: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl font-mono"
                />
                <input
                  type="text"
                  placeholder={isRtl ? 'مرجع المحطة / البطاقة' : 'Station / Card Ref'}
                  value={fuelForm.stationRef}
                  onChange={(e) => setFuelForm({ ...fuelForm, stationRef: e.target.value })}
                  className="px-3 py-2 border border-brand-border rounded-xl"
                />
                <ActionButton
                  type="submit"
                  variant="primary"
                  disabled={fuelSubmitting || (isRateMasked && fuelForm.sourceType === 'EXTERNAL_STATION')}
                  icon={Plus}
                >
                  {fuelSubmitting ? (isRtl ? 'جاري التسجيل...' : 'Logging...') : (isRtl ? 'تسجيل الوقود' : 'Record Fuel Log')}
                </ActionButton>
              </div>
            </form>
          )}

          <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-start">Ref / Date</th>
                    <th className="py-3 px-4 text-start">Equipment</th>
                    <th className="py-3 px-4 text-start">Project / Station</th>
                    <th className="py-3 px-4 text-end">Liters</th>
                    <th className="py-3 px-4 text-end">Total Cost</th>
                    {canEdit && <th className="py-3 px-4 text-end">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fuelLogs.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 6 : 5} className="py-10 text-center text-slate-400">
                        No fuel logs recorded yet.
                      </td>
                    </tr>
                  ) : (
                    fuelLogs.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-brand-purple">{l.code}</span>
                            {String(l.notes || '').includes('[REVERSED') && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                {isRtl ? 'معكوس' : 'Reversed'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400">{l.logDate?.slice(0, 10)}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{l.equipment?.name}</div>
                          <div className="text-[11px] font-mono text-slate-400">{l.equipment?.code}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <div>{l.project?.title || 'Overhead / Yard'}</div>
                          {l.stationRef && <div className="text-[11px] text-slate-400">{l.stationRef}</div>}
                        </td>
                        <td className="py-3 px-4 text-end font-mono font-bold text-slate-800">{l.liters} L</td>
                        <td className="py-3 px-4 text-end font-mono font-bold text-emerald-700">
                          {formatFleetSAR(l.totalCost, isRateMasked, 2)}
                        </td>
                        {canEdit && (
                          <td className="py-3 px-4 text-end">
                            {String(l.notes || '').includes('[REVERSED') ? (
                              <span className="text-[11px] text-slate-400">—</span>
                            ) : l.journalEntryId || l.sourceType === 'YARD_STOCK' ? (
                              <button
                                type="button"
                                title={isRtl ? 'عكس القيد المحاسبي للوقود' : 'Reverse GL Fuel Entry'}
                                onClick={async () => {
                                  setPageError(null);
                                  setActionBanner(null);
                                  try {
                                    await FleetAPI.reverseFuelLog(l.id);
                                    await loadData();
                                    setActionBanner(
                                      isRtl
                                        ? `تم عكس قيد الوقود ${l.code} وإعادة رصيد التكلفة بنجاح.`
                                        : `Reversed fuel entry ${l.code} and posted balancing GL journal.`
                                    );
                                  } catch (err) {
                                    setPageError(extractApiError(err, 'Failed to reverse fuel log.'));
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 cursor-pointer"
                              >
                                <RotateCcw size={12} />
                                {isRtl ? 'عكس القيد' : 'Reverse'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                title={isRtl ? 'حذف السجل' : 'Delete Draft Fuel Log'}
                                onClick={async () => {
                                  setPageError(null);
                                  setActionBanner(null);
                                  try {
                                    await FleetAPI.deleteFuelLog(l.id);
                                    await loadData();
                                  } catch (err) {
                                    setPageError(extractApiError(err, 'Failed to delete fuel log.'));
                                  }
                                }}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: MONTHLY DEPRECIATION LEDGER */}
      {subView === 'DEPRECIATION' && (
        <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-brand-border bg-slate-50">
            <h3 className="text-sm font-bold text-slate-900">
              {isRtl ? 'دفتر إهلاك الأصول الثقيلة المملوكة (Dr 6080 / Cr 1590)' : 'Owned Heavy Fleet Straight-Line Depreciation Ledger (Dr 6080 / Cr 1590)'}
            </h3>
            <p className="text-xs text-slate-500">
              {isRtl ? 'ترحيل شهري محمي ضد التكرار مع التحقق من إقفال الفترات المحاسبية' : 'Idempotent monthly CapEx depreciation runs with SOCPA accounting period-lock enforcement'}
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4 text-start">Period &amp; Run #</th>
                  <th className="py-3 px-4 text-start">Asset</th>
                  <th className="py-3 px-4 text-end">Monthly Deprec.</th>
                  <th className="py-3 px-4 text-end">Accumulated</th>
                  <th className="py-3 px-4 text-end">Net Book Value</th>
                  <th className="py-3 px-4 text-start">GL Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {depreciationRuns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      No monthly depreciation runs posted yet. Select a month above and click &ldquo;Run Depreciation&rdquo;.
                    </td>
                  </tr>
                ) : (
                  depreciationRuns.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono">
                        <div className="font-bold text-brand-purple">{r.periodMonth}</div>
                        <div className="text-[11px] text-slate-400">{r.code}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{r.equipment?.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">{r.equipment?.code}</div>
                      </td>
                      <td className="py-3 px-4 text-end font-mono font-bold text-rose-700">
                        {formatFleetSAR(r.amount, isRateMasked, 2)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono text-slate-700">
                        {formatFleetSAR(r.accumulatedAfter, isRateMasked, 2)}
                      </td>
                      <td className="py-3 px-4 text-end font-mono font-bold text-slate-900">
                        {formatFleetSAR(r.bookValueAfter, isRateMasked, 2)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={r.journalEntryId ? 'POSTED' : 'RECORDED'} variant="success" />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <AssetDetailDrawer
        equipment={drawerEquipment}
        isRateMasked={isRateMasked}
        onClose={() => setDrawerEquipment(null)}
      />
    </div>
  );
}
