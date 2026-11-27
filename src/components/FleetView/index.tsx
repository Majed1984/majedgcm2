import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Truck, Activity, Layers, MapPin, Clock, ShieldCheck, Plus } from 'lucide-react';
import { PageBreadcrumb, ActionButton } from '../SharedComponents';
import DashboardTab from './DashboardTab';
import EquipmentTab from './EquipmentTab';
import AssignmentTab from './AssignmentTab';
import UsageTab from './UsageTab';
import MaintenanceTab from './MaintenanceTab';

type FleetTab = 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance';

export default function FleetView() {
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<FleetTab>('dashboard');
  const [initialAction, setInitialAction] = useState<'register' | 'mobilize' | 'log' | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const actionParam = searchParams.get('action');
    const contractId = searchParams.get('contractId');
    const projectId = searchParams.get('projectId');
    
    if (tabParam === 'mobilization' || tabParam === 'assignments' || contractId || projectId) {
      setActiveTab('assignments');
      setInitialAction('mobilize');
    } else if (tabParam === 'usage') {
      setActiveTab('usage');
      if (actionParam === 'log') {
        setInitialAction('log');
      }
    }
  }, [searchParams]);

  const tabs: { id: FleetTab; label: string; icon: React.ComponentType<{ size?: number; className?: string }> }[] = [
    { id: 'dashboard', label: 'Operations & Alerts', icon: Activity },
    { id: 'equipment', label: 'Equipment Directory', icon: Layers },
    { id: 'assignments', label: 'Assignments & Rentals', icon: MapPin },
    { id: 'usage', label: 'Usage Logs', icon: Clock },
    { id: 'maintenance', label: 'Maintenance & Service', icon: ShieldCheck },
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
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header with Breadcrumbs & Action Buttons */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Fleet & Heavy Machinery" }]} />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <Truck className="text-brand-purple shrink-0" size={26} />
            Fleet & Heavy Machinery
          </h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Track high-value mechanical assets, manage internal project deployments, commercial rentals, and workshop service life
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={Plus}
            onClick={handleRegisterClick}
          >
            Register Equipment
          </ActionButton>

          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={handleMobilizeClick}
          >
            Mobilize Asset
          </ActionButton>
        </div>
      </div>

      {/* Enterprise Sub-Module Segmented Navigation Bar */}
      <div className="bg-slate-50/80 border border-slate-200/80 p-1.5 rounded-2xl overflow-x-auto">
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
                className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-all cursor-pointer ${
                  isActive
                    ? "bg-white text-brand-purple shadow-2xs border border-slate-200/80"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                }`}
              >
                <Icon size={15} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="w-full">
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
      </div>
    </div>
  );
}
