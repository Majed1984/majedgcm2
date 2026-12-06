import { getAuthenticatedRole } from '../../lib/authUtils';
import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Truck, Activity, Layers, MapPin, Clock, ShieldCheck, Plus, Fuel } from 'lucide-react';
import { PageBreadcrumb, ActionButton } from '../SharedComponents';
import { hasPermission } from '../../lib/erp-engines';
import { useLanguage } from '../../lib/i18n';
import DashboardTab from './DashboardTab';
import EquipmentTab from './EquipmentTab';
import AssignmentTab from './AssignmentTab';
import UsageTab from './UsageTab';
import MaintenanceTab from './MaintenanceTab';
import FuelAndPnlTab from './FuelAndPnlTab';
import RequisitionsTab from './RequisitionsTab';

export type FleetTab =
  | 'dashboard'
  | 'requisitions'
  | 'equipment'
  | 'assignments'
  | 'usage'
  | 'maintenance'
  | 'fuel_pnl';

export default function FleetView() {
  const [searchParams] = useSearchParams();
  const { isRtl } = useLanguage();
  const [activeTab, setActiveTab] = useState<FleetTab>('dashboard');
  const [initialAction, setInitialAction] = useState<'register' | 'mobilize' | 'log' | null>(null);
  const currentRole = getAuthenticatedRole();
  const canCreate = hasPermission(currentRole, 'fleet', 'create');
  const canApprove = hasPermission(currentRole, 'fleet', 'approve');

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const actionParam = searchParams.get('action');
    const contractId = searchParams.get('contractId');
    const projectId = searchParams.get('projectId');

    if (tabParam === 'requisitions') {
      setActiveTab('requisitions');
    } else if (tabParam === 'mobilization' || tabParam === 'assignments' || contractId || projectId) {
      setActiveTab('assignments');
      setInitialAction('mobilize');
    } else if (tabParam === 'usage' || tabParam === 'timesheets') {
      setActiveTab('usage');
      if (actionParam === 'log') {
        setInitialAction('log');
      }
    } else if (tabParam === 'maintenance' || tabParam === 'workshop') {
      setActiveTab('maintenance');
    } else if (tabParam === 'fuel' || tabParam === 'pnl' || tabParam === 'fuel_pnl' || tabParam === 'depreciation') {
      setActiveTab('fuel_pnl');
    } else if (tabParam === 'equipment') {
      setActiveTab('equipment');
    }
  }, [searchParams]);

  const tabs: {
    id: FleetTab;
    labelEn: string;
    labelAr: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
  }[] = [
    { id: 'dashboard', labelEn: 'Control Tower & Alerts', labelAr: 'برج التحكم والتنبيهات', icon: Activity },
    ...((canCreate || canApprove)
      ? [{ id: 'requisitions' as FleetTab, labelEn: 'Project Requisitions', labelAr: 'طلبات المشاريع', icon: Truck }]
      : []),
    { id: 'equipment', labelEn: 'Asset Registry & 360°', labelAr: 'سجل المعدات 360°', icon: Layers },
    { id: 'assignments', labelEn: 'Mobilization & Rentals', labelAr: 'التحريك والتأجير', icon: MapPin },
    { id: 'usage', labelEn: 'Shifts & Plant Timesheets', labelAr: 'الورديات وكشوف التشغيل', icon: Clock },
    { id: 'maintenance', labelEn: 'Workshop, PM & Parts', labelAr: 'الورشة والصيانة وقطع الغيار', icon: ShieldCheck },
    { id: 'fuel_pnl', labelEn: 'Fuel, Deprec. & Asset P&L', labelAr: 'الوقود والإهلاك وأرباح المعدات', icon: Fuel },
  ];

  const handleRegisterClick = () => {
    setActiveTab('equipment');
    setInitialAction('register');
  };

  const handleMobilizeClick = () => {
    setActiveTab('assignments');
    setInitialAction('mobilize');
  };

  return (
    <div className="w-full space-y-6 animate-fade-in" dir={isRtl ? 'rtl' : 'ltr'}>
      {/* Top Header with Breadcrumbs & Action Buttons */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb
            items={[
              { label: isRtl ? 'اللوجستيات والموارد' : 'Logistics & Resources' },
              { label: isRtl ? 'الأسطول والمعدات الثقيلة' : 'Fleet & Heavy Machinery' },
            ]}
          />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Truck size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl leading-tight font-semibold tracking-tight text-slate-900">
                {isRtl ? 'الأسطول والمعدات الثقيلة' : 'Fleet & Heavy Machinery'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                {isRtl
                  ? 'سجل الأصول الثقيلة 360°، طلبات المشاريع، التحريك والتأجير، كشوف التشغيل، صيانة الورش وقطع الغيار، الوقود والإهلاك الشهري'
                  : 'Asset 360° registry, project requisitions, mobilization & rentals, consolidated plant timesheets, workshop PM & spare parts, fuel & CapEx depreciation P&L'}
              </p>
            </div>
          </div>
        </div>

        {canCreate && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <ActionButton variant="outline" icon={Plus} onClick={handleRegisterClick}>
              {isRtl ? 'تسجيل معدة جديدة' : 'Register Equipment'}
            </ActionButton>

            <ActionButton variant="primary" icon={Plus} onClick={handleMobilizeClick}>
              {isRtl ? 'تحريك / تأجير معدة' : 'Mobilize Asset'}
            </ActionButton>
          </div>
        )}
      </div>

      {/* Enterprise Sub-Module Navigation Bar */}
      <div className="bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            const Icon = tab.icon;

            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setInitialAction(null);
                }}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon size={14} />
                {isRtl ? tab.labelAr : tab.labelEn}
              </button>
            );
          })}
        </div>
      </div>

      <div className="w-full">
        {activeTab === 'requisitions' && <RequisitionsTab role={currentRole} />}
        {activeTab === 'dashboard' && <DashboardTab onSelectTab={setActiveTab} />}
        {activeTab === 'equipment' && (
          <EquipmentTab
            onSelectTab={setActiveTab}
            initialAction={initialAction === 'register' ? 'register' : null}
            onActionConsumed={() => setInitialAction(null)}
          />
        )}
        {activeTab === 'assignments' && (
          <AssignmentTab
            onSelectTab={setActiveTab}
            initialAction={initialAction === 'mobilize' ? 'mobilize' : null}
            onActionConsumed={() => setInitialAction(null)}
          />
        )}
        {activeTab === 'usage' && (
          <UsageTab
            onSelectTab={setActiveTab}
            initialAction={initialAction === 'log' ? 'log' : null}
            onActionConsumed={() => setInitialAction(null)}
          />
        )}
        {activeTab === 'maintenance' && <MaintenanceTab onSelectTab={setActiveTab} />}
        {activeTab === 'fuel_pnl' && <FuelAndPnlTab />}
      </div>
    </div>
  );
}
