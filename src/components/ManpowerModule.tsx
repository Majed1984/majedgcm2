import { Routes, Route, Link, useLocation, useNavigate } from "react-router-dom";
import { Users, Briefcase, Clock, FileText, Activity, ShieldCheck, UserCheck, LayoutDashboard, MapPin, Truck, CalendarClock, Calculator, Files, BarChart3, FileCheck } from "lucide-react";

import Dashboard from "./manpower/Dashboard";
import WorkerList from "./manpower/WorkerList";
import WorkerDetail from "./manpower/WorkerDetail";
import WorkerForm from "./manpower/WorkerForm";
import RequirementList from "./manpower/RequirementList";
import RequirementDetail from "./manpower/RequirementDetail";
import RequirementForm from "./manpower/RequirementForm";
import AssignmentList from "./manpower/AssignmentList";
import AssignmentForm from "./manpower/AssignmentForm";
import AssignmentDetail from "./manpower/AssignmentDetail";
import AttendanceList from "./manpower/AttendanceList";
import AttendanceForm from "./manpower/AttendanceForm";
import TimesheetList from "./manpower/TimesheetList";
import TimesheetForm from "./manpower/TimesheetForm";
import TimesheetDetail from "./manpower/TimesheetDetail";
import PayrollReadyList from "./manpower/PayrollReadyList";
import ProcessingHub from "./manpower/ProcessingHub";
import DeploymentGroupList from "./manpower/DeploymentGroupList";
import DeploymentGroupDetail from "./manpower/DeploymentGroupDetail";
import DeploymentGroupForm from "./manpower/DeploymentGroupForm";
import MobilizationList from "./manpower/MobilizationList";
import Reports from "./manpower/Reports";
import MatchWorkers from "./manpower/MatchWorkers";
import { PageBreadcrumb, WorkflowStepper, WorkflowStep } from "./SharedComponents";

export default function ManpowerModule() {
  const location = useLocation();
  const navigate = useNavigate();

  const getActiveWorkflowIndex = () => {
    const p = location.pathname;
    if (p.includes("/manpower/requirements")) return 0;
    if (p.includes("/manpower/workers")) return 1;
    if (p.includes("/manpower/deployment-groups")) return 2;
    if (p.includes("/manpower/mobilization")) return 3;
    if (p.includes("/manpower/attendance") || p.includes("/manpower/group-timesheets") || p.includes("/manpower/assignments")) return 4;
    if (p.includes("/manpower/payroll-ready")) return 5;
    return 0;
  };

  const activeWorkflowIdx = getActiveWorkflowIndex();

  const manpowerWorkflowStages = [
    { id: "requirements", stepNumber: 1, label: "1. Requisition Intake", subtitle: "Demands, trade skills & client quotas", href: "/manpower/requirements" },
    { id: "workers", stepNumber: 2, label: "2. Worker Directory & Matching", subtitle: "Iqama, trade verify & candidate matching", href: "/manpower/workers" },
    { id: "deployment-groups", stepNumber: 3, label: "3. Deployment Groups", subtitle: "Crew roasters, foreman & vehicle grouping", href: "/manpower/deployment-groups" },
    { id: "mobilization", stepNumber: 4, label: "4. Site Mobilization", subtitle: "Site gate passes, badges & dispatch", href: "/manpower/mobilization" },
    { id: "group-timesheets", stepNumber: 5, label: "5. Attendance & Timesheets", subtitle: "Daily muster, shifts & approval signoff", href: "/manpower/group-timesheets" },
    { id: "payroll-ready", stepNumber: 6, label: "6. Payroll & Billing Hub", subtitle: "WPS payroll export & ZATCA invoice queue", href: "/manpower/payroll-ready" }
  ];

  const workflowSteps: WorkflowStep[] = manpowerWorkflowStages.map((stage, idx) => ({
    id: stage.id,
    stepNumber: stage.stepNumber,
    label: stage.label,
    title: stage.label,
    subtitle: stage.subtitle,
    description: stage.subtitle,
    href: stage.href,
    state: (idx < activeWorkflowIdx ? "completed" : idx === activeWorkflowIdx ? "current" : "upcoming") as "completed" | "current" | "upcoming"
  }));

  const manpowerLinks = [
    { name: "Dashboard", path: "/manpower", icon: LayoutDashboard },
    { name: "Requirements", path: "/manpower/requirements", icon: FileText },
    { name: "Worker Directory", path: "/manpower/workers", icon: Users },
    { name: "Deployment Groups", path: "/manpower/deployment-groups", icon: UserCheck },
    { name: "Assignments", path: "/manpower/assignments", icon: Briefcase },
    { name: "Mobilization", path: "/manpower/mobilization", icon: Truck },
    { name: "Attendance", path: "/manpower/attendance", icon: Clock },
    { name: "Group Timesheets", path: "/manpower/group-timesheets", icon: CalendarClock },
    { name: "Payroll & Billing Hub", path: "/manpower/payroll-ready", icon: Calculator },
    { name: "Reports", path: "/manpower/reports", icon: BarChart3 }
  ];

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Manpower Logistics" }]} />
          <h1 className="text-2xl font-black tracking-tight text-brand-text-primary flex items-center gap-2.5">
            <Users className="text-brand-purple" size={26} />
            Manpower & Labour Management
          </h1>
          <p className="text-xs text-brand-text-secondary mt-1 font-medium">
            Track resource requirements, worker assignments, daily attendance, and process timesheets for payroll and billing.
          </p>
        </div>
      </div>

      {/* 6-Step End-to-End Manpower Stepper */}
      <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">End-to-End Manpower Fulfilment Lifecycle</span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              Yanbu / KSA Labor Protocol
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Step {activeWorkflowIdx + 1} of 6 Active
          </span>
        </div>
        <WorkflowStepper steps={workflowSteps} />
      </div>

      {/* Tabs */}
      <div className="border border-brand-border bg-slate-50 px-2 overflow-x-auto rounded-t-xl">
        <div className="flex gap-1 min-w-max">
          {manpowerLinks.map((tab) => {
            const isActive = location.pathname === tab.path || (tab.path !== "/manpower" && location.pathname.startsWith(tab.path));
            const Icon = tab.icon;
            
            return (
              <Link
                key={tab.name}
                to={tab.path}
                className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-bold rounded-lg my-1.5 transition-all ${
                  isActive
                    ? "bg-white text-indigo-700 shadow-2xs border border-slate-200/80"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                }`}
              >
                <Icon size={14} className={isActive ? "text-indigo-600" : "text-slate-400"} />
                {tab.name}
              </Link>
            );
          })}
        </div>
      </div>

      <div className="pb-12 bg-white rounded-b-xl border-x border-b border-brand-border p-6 shadow-2xs">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          
          <Route path="/requirements" element={<RequirementList />} />
          <Route path="/requirements/new" element={<RequirementForm />} />
          <Route path="/requirements/:id" element={<RequirementDetail />} />
          <Route path="/requirements/:id/edit" element={<RequirementForm />} />
          <Route path="/requirements/:id/matching" element={<MatchWorkers />} />
          
          <Route path="/deployment-groups" element={<DeploymentGroupList />} />
          <Route path="/deployment-groups/new" element={<DeploymentGroupForm />} />
          <Route path="/deployment-groups/:id" element={<DeploymentGroupDetail />} />
          <Route path="/deployment-groups/:id/edit" element={<DeploymentGroupForm />} />

          <Route path="/workers" element={<WorkerList />} />
          <Route path="/workers/new" element={<WorkerForm />} />
          <Route path="/workers/:id" element={<WorkerDetail />} />
          <Route path="/workers/:id/edit" element={<WorkerForm />} />
          
          <Route path="/assignments" element={<AssignmentList />} />
          <Route path="/assignments/new" element={<AssignmentForm />} />
          <Route path="/assignments/:id" element={<AssignmentDetail />} />
          <Route path="/assignments/:id/edit" element={<AssignmentForm />} />
          
          <Route path="/mobilization" element={<MobilizationList />} />

          <Route path="/attendance" element={<AttendanceList />} />
          <Route path="/attendance/new" element={<AttendanceForm />} />
          
          <Route path="/group-timesheets" element={<TimesheetList />} />
          <Route path="/group-timesheets/new" element={<TimesheetForm />} />
          <Route path="/group-timesheets/:id" element={<TimesheetDetail />} />
          
          <Route path="/payroll-ready" element={<ProcessingHub />} />
          <Route path="/reports" element={<Reports />} />
        </Routes>
      </div>
    </div>
  );
}
