import React, { useState } from 'react';
import { Activity, Layers, MapPin, Clock, ShieldCheck } from 'lucide-react';
import { PageBreadcrumb, WorkflowStepper, WorkflowStep } from '../SharedComponents';
import DashboardTab from './DashboardTab';
import EquipmentTab from './EquipmentTab';
import AssignmentTab from './AssignmentTab';
import UsageTab from './UsageTab';
import MaintenanceTab from './MaintenanceTab';

type FleetTab = 'dashboard' | 'equipment' | 'assignments' | 'usage' | 'maintenance';

export default function FleetView() {
  const [activeTab, setActiveTab] = useState<FleetTab>('dashboard');

  const tabs: { id: FleetTab; label: string; icon: React.ComponentType<{ size?: number; className?: string }> }[] = [
    { id: 'dashboard', label: 'Operations & Alerts', icon: Activity },
    { id: 'equipment', label: 'Equipment Directory', icon: Layers },
    { id: 'assignments', label: 'Assignments & Rentals', icon: MapPin },
    { id: 'usage', label: 'Usage Logs', icon: Clock },
    { id: 'maintenance', label: 'Maintenance & Service', icon: ShieldCheck },
  ];

  const getStepState = (stepId: FleetTab): 'completed' | 'current' | 'upcoming' => {
    const order: FleetTab[] = ['dashboard', 'equipment', 'assignments', 'usage', 'maintenance'];
    const currentIndex = order.indexOf(activeTab);
    const stepIndex = order.indexOf(stepId);
    if (stepIndex === currentIndex) return 'current';
    if (stepIndex < currentIndex) return 'completed';
    return 'upcoming';
  };

  const workflowSteps: WorkflowStep[] = [
    {
      id: 'dashboard',
      stepNumber: 1,
      label: 'Operations & Action Center',
      subtitle: 'Live Alerts & Urgency Feeds',
      state: getStepState('dashboard'),
      onClick: () => setActiveTab('dashboard'),
    },
    {
      id: 'equipment',
      stepNumber: 2,
      label: 'Fleet Asset Registry',
      subtitle: 'Machinery Inventory & Rates',
      state: getStepState('equipment'),
      onClick: () => setActiveTab('equipment'),
    },
    {
      id: 'assignments',
      stepNumber: 3,
      label: 'Project & Rental Mobilization',
      subtitle: 'Internal & Client Allocation',
      state: getStepState('assignments'),
      onClick: () => setActiveTab('assignments'),
    },
    {
      id: 'usage',
      stepNumber: 4,
      label: 'Daily Usage & Fuel Logs',
      subtitle: 'Engine Hours & Fuel Tracking',
      state: getStepState('usage'),
      onClick: () => setActiveTab('usage'),
    },
    {
      id: 'maintenance',
      stepNumber: 5,
      label: 'Preventive & Breakdown Maintenance',
      subtitle: 'Work Orders & Service Records',
      state: getStepState('maintenance'),
      onClick: () => setActiveTab('maintenance'),
    },
  ];

  return (
    <div className="space-y-6 animate-fade-in w-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Fleet Logistics" }]} />
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">Fleet & Heavy Machinery</h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Track high-value mechanical assets, manage internal projects and external rentals.
          </p>
        </div>
      </div>

      {/* Persistent 5-step Fleet Logistics Stepper */}
      <WorkflowStepper 
        steps={workflowSteps}
        currentStepId={activeTab}
        title="Fleet Lifecycle & Operational Dispatch Pipeline"
      />

      {/* Enterprise Sub-Module Segmented Navigation Bar */}
      <div className="bg-slate-50/80 border border-slate-200/80 p-1.5 rounded-2xl overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            const Icon = tab.icon;
            
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl transition-all ${
                  isActive
                    ? "bg-white text-indigo-700 shadow-2xs border border-slate-200/80"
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
        {activeTab === 'equipment' && <EquipmentTab onSelectTab={setActiveTab} />}
        {activeTab === 'assignments' && <AssignmentTab onSelectTab={setActiveTab} />}
        {activeTab === 'usage' && <UsageTab onSelectTab={setActiveTab} />}
        {activeTab === 'maintenance' && <MaintenanceTab onSelectTab={setActiveTab} />}
      </div>
    </div>
  );
}
