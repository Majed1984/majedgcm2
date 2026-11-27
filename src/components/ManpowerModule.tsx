import React from "react";
import { Routes, Route, Link, useLocation, useNavigate } from "react-router-dom";
import { 
  Users, 
  Briefcase, 
  Clock, 
  FileText, 
  Activity, 
  ShieldCheck, 
  UserCheck, 
  LayoutDashboard, 
  MapPin, 
  Truck, 
  CalendarClock, 
  Calculator, 
  Files, 
  BarChart3, 
  FileCheck 
} from "lucide-react";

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
import { PageBreadcrumb } from "./SharedComponents";

export default function ManpowerModule() {
  const location = useLocation();
  const navigate = useNavigate();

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
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }]} />
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <Users className="text-purple-700" size={26} />
            Manpower & Labour Management
          </h1>
          <p className="text-xs text-slate-500 mt-1 font-medium">
            Track resource requirements, worker assignments, daily attendance, and process timesheets for payroll and billing.
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="border border-slate-200 bg-slate-50 px-2 overflow-x-auto rounded-t-xl">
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
                    ? "bg-white text-purple-700 shadow-xs border border-slate-200"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                }`}
              >
                <Icon size={14} className={isActive ? "text-purple-700" : "text-slate-400"} />
                {tab.name}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Routed Content Container */}
      <div className="pb-12 bg-white rounded-b-xl border-x border-b border-slate-200 p-6 shadow-xs">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          
          <Route path="/requirements" element={<RequirementList />} />
          <Route path="/requirements/new" element={<RequirementForm />} />
          <Route path="/requirements/:id" element={<RequirementDetail />} />
          <Route path="/requirements/:id/edit" element={<RequirementForm />} />
          <Route path="/requirements/:id/matching" element={<MatchWorkers />} />
          <Route path="/requirements/:id/match" element={<MatchWorkers />} />
          
          <Route path="/deployment-groups" element={<DeploymentGroupList />} />
          <Route path="/deployment-groups/new" element={<DeploymentGroupForm />} />
          <Route path="/deployment-groups/:id" element={<DeploymentGroupDetail />} />
          <Route path="/deployment-groups/:id/edit" element={<DeploymentGroupForm />} />
          <Route path="/deployments" element={<DeploymentGroupList />} />
          <Route path="/deployments/new" element={<DeploymentGroupForm />} />
          <Route path="/deployments/:id" element={<DeploymentGroupDetail />} />
          <Route path="/deployments/:id/edit" element={<DeploymentGroupForm />} />
          
          <Route path="/workers" element={<WorkerList />} />
          <Route path="/workers/new" element={<WorkerForm />} />
          <Route path="/workers/:id" element={<WorkerDetail />} />
          <Route path="/workers/:id/edit" element={<WorkerForm />} />
          
          <Route path="/assignments" element={<AssignmentList />} />
          <Route path="/assignments/new" element={<AssignmentForm />} />
          <Route path="/assignments/:id" element={<AssignmentDetail />} />
          <Route path="/assignments/:id/edit" element={<AssignmentForm />} />
          
          <Route path="/mobilization" element={<MobilizationList />} />
          <Route path="/mobilizations" element={<MobilizationList />} />
          <Route path="/attendance" element={<AttendanceList />} />
          <Route path="/attendance/new" element={<AttendanceForm />} />
          
          <Route path="/group-timesheets" element={<TimesheetList />} />
          <Route path="/group-timesheets/new" element={<TimesheetForm />} />
          <Route path="/group-timesheets/:id" element={<TimesheetDetail />} />
          
          <Route path="/payroll-ready" element={<ProcessingHub />} />
          <Route path="/processing-hub" element={<ProcessingHub />} />
          <Route path="/reports" element={<Reports />} />
        </Routes>
      </div>
    </div>
  );
}
