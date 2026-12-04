import React, { Suspense, lazy } from "react";
import { Routes, Route, Link, useLocation } from "react-router-dom";
import {
  Users,
  Briefcase,
  Clock,
  FileText,
  UserCheck,
  LayoutDashboard,
  Truck,
  CalendarClock,
  TrendingUp,
  Grid,
  Building2,
  Landmark,
} from "lucide-react";

const Dashboard = lazy(() => import("./manpower/Dashboard"));
const WorkerList = lazy(() => import("./manpower/WorkerList"));
const WorkerDetail = lazy(() => import("./manpower/WorkerDetail"));
const WorkerForm = lazy(() => import("./manpower/WorkerForm"));
const RequirementList = lazy(() => import("./manpower/RequirementList"));
const RequirementDetail = lazy(() => import("./manpower/RequirementDetail"));
const RequirementForm = lazy(() => import("./manpower/RequirementForm"));
const AssignmentList = lazy(() => import("./manpower/AssignmentList"));
const AssignmentForm = lazy(() => import("./manpower/AssignmentForm"));
const AssignmentDetail = lazy(() => import("./manpower/AssignmentDetail"));
const AttendanceList = lazy(() => import("./manpower/AttendanceList"));
const AttendanceForm = lazy(() => import("./manpower/AttendanceForm"));
const WeeklyMusterMatrix = lazy(() => import("./manpower/WeeklyMusterMatrix"));
const MonthlyMusterMatrix = lazy(() => import("./manpower/MonthlyMusterMatrix"));
const TimesheetList = lazy(() => import("./manpower/TimesheetList"));
const TimesheetForm = lazy(() => import("./manpower/TimesheetForm"));
const TimesheetDetail = lazy(() => import("./manpower/TimesheetDetail"));
const ManpowerAnalyticsHub = lazy(() => import("./manpower/ManpowerAnalyticsHub"));
const DeploymentGroupList = lazy(() => import("./manpower/DeploymentGroupList"));
const DeploymentGroupDetail = lazy(() => import("./manpower/DeploymentGroupDetail"));
const DeploymentGroupForm = lazy(() => import("./manpower/DeploymentGroupForm"));
const MobilizationList = lazy(() => import("./manpower/MobilizationList"));
const MatchWorkers = lazy(() => import("./manpower/MatchWorkers"));
const CampRosterView = lazy(() => import("./manpower/CampRosterView"));
const OutsourcedAndStatutoryPanel = lazy(() => import("./manpower/OutsourcedAndStatutoryPanel"));
import { PageBreadcrumb } from "./SharedComponents";

export default function ManpowerModule() {
  const location = useLocation();
  const path = location.pathname;

  const isCrewsWorkspace =
    path.startsWith("/manpower/deployment-groups") ||
    path.startsWith("/manpower/deployments") ||
    path.startsWith("/manpower/mobilization") ||
    path.startsWith("/manpower/mobilizations") ||
    path.startsWith("/manpower/assignments") ||
    path.startsWith("/manpower/camps");

  const isMusterWorkspace =
    path.startsWith("/manpower/muster-matrix") ||
    path.startsWith("/manpower/monthly-muster") ||
    path.startsWith("/manpower/attendance") ||
    path.startsWith("/manpower/group-timesheets");

  const isAnalyticsWorkspace =
    path.startsWith("/manpower/analytics") ||
    path.startsWith("/manpower/payroll-ready") ||
    path.startsWith("/manpower/processing-hub") ||
    path.startsWith("/manpower/reports") ||
    path.startsWith("/manpower/statutory");

  const workspaces = [
    {
      name: "Control Tower",
      path: "/manpower",
      icon: LayoutDashboard,
      active: path === "/manpower" || path === "/manpower/",
    },
    {
      name: "Demand & Requisitions",
      path: "/manpower/requirements",
      icon: FileText,
      active: path.startsWith("/manpower/requirements"),
    },
    {
      name: "Workforce Pool",
      path: "/manpower/workers",
      icon: Users,
      active: path.startsWith("/manpower/workers"),
    },
    {
      name: "Crews & Mobilization",
      path: "/manpower/deployment-groups",
      icon: UserCheck,
      active: isCrewsWorkspace,
    },
    {
      name: "Muster & Timesheets",
      path: "/manpower/group-timesheets",
      icon: CalendarClock,
      active: isMusterWorkspace,
    },
    {
      name: "Billing, Payroll & Margin",
      path: "/manpower/analytics",
      icon: TrendingUp,
      active: isAnalyticsWorkspace,
    },
  ];

  const crewsSubTabs = [
    {
      name: "Active Crews",
      path: "/manpower/deployment-groups",
      icon: UserCheck,
      active: path.startsWith("/manpower/deployment-groups") || path.startsWith("/manpower/deployments"),
    },
    {
      name: "Mobilization Gate",
      path: "/manpower/mobilization",
      icon: Truck,
      active: path.startsWith("/manpower/mobilization"),
    },
    {
      name: "All Assignments",
      path: "/manpower/assignments",
      icon: Briefcase,
      active: path.startsWith("/manpower/assignments"),
    },
    {
      name: "Camps & Beds",
      path: "/manpower/camps",
      icon: Building2,
      active: path.startsWith("/manpower/camps"),
    },
  ];

  const musterSubTabs = [
    {
      name: "Weekly Muster Matrix",
      path: "/manpower/muster-matrix",
      icon: Grid,
      active: path.startsWith("/manpower/muster-matrix"),
    },
    {
      name: "Monthly Muster Matrix",
      path: "/manpower/monthly-muster",
      icon: CalendarClock,
      active: path.startsWith("/manpower/monthly-muster"),
    },
    {
      name: "Daily Muster Log",
      path: "/manpower/attendance",
      icon: Clock,
      active: path.startsWith("/manpower/attendance"),
    },
    {
      name: "Group Timesheets",
      path: "/manpower/group-timesheets",
      icon: CalendarClock,
      active: path.startsWith("/manpower/group-timesheets"),
    },
  ];

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Manpower Operations" }]} />
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <Users className="text-purple-700" size={26} />
            Manpower & Labour Operations
          </h1>
          <p className="text-xs text-slate-500 mt-1 font-medium">
            End-to-end KSA labor contracting lifecycle: demand intake, compliance screening, crew mobilization, weekly muster, client sign-off, WPS payroll & margin control.
          </p>
        </div>
      </div>

      {/* 6 Consolidated Primary Workspaces */}
      <div className="border border-slate-200 bg-slate-50 rounded-t-xl overflow-hidden">
        <div className="px-2 overflow-x-auto">
          <div className="flex gap-1 min-w-max">
            {workspaces.map((tab) => {
              const Icon = tab.icon;
              return (
                <Link
                  key={tab.name}
                  to={tab.path}
                  className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg my-1.5 transition-all ${
                    tab.active
                      ? "bg-white text-purple-700 shadow-xs border border-slate-200"
                      : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
                  }`}
                >
                  <Icon size={14} className={tab.active ? "text-purple-700" : "text-slate-400"} />
                  {tab.name}
                </Link>
              );
            })}
          </div>
        </div>

        {/* Contextual Sub-Switcher for Crews & Mobilization */}
        {isCrewsWorkspace && (
          <div className="px-4 py-2 bg-white/80 border-t border-slate-200 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
              Crews & Mobilization:
            </span>
            {crewsSubTabs.map((sub) => {
              const SubIcon = sub.icon;
              return (
                <Link
                  key={sub.name}
                  to={sub.path}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-bold transition-colors ${
                    sub.active
                      ? "bg-purple-50 text-purple-700 border border-purple-200"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <SubIcon size={12} />
                  {sub.name}
                </Link>
              );
            })}
          </div>
        )}

        {/* Contextual Sub-Switcher for Muster & Timesheets */}
        {isMusterWorkspace && (
          <div className="px-4 py-2 bg-white/80 border-t border-slate-200 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
              Muster & Timesheets:
            </span>
            {musterSubTabs.map((sub) => {
              const SubIcon = sub.icon;
              return (
                <Link
                  key={sub.name}
                  to={sub.path}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-bold transition-colors ${
                    sub.active
                      ? "bg-purple-50 text-purple-700 border border-purple-200"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <SubIcon size={12} />
                  {sub.name}
                </Link>
              );
            })}
          </div>
        )}
        {/* Contextual Sub-Switcher for Billing, Payroll & Margin */}
        {isAnalyticsWorkspace && (
          <div className="px-4 py-2 bg-white/80 border-t border-slate-200 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
              Financial &amp; Statutory:
            </span>
            <Link
              to="/manpower/analytics"
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-bold transition-colors ${
                !path.startsWith("/manpower/statutory")
                  ? "bg-purple-50 text-purple-700 border border-purple-200"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <TrendingUp size={12} />
              Gross Margin &amp; Processing
            </Link>
            <Link
              to="/manpower/statutory"
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-bold transition-colors ${
                path.startsWith("/manpower/statutory")
                  ? "bg-purple-50 text-purple-700 border border-purple-200"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Landmark size={12} />
              GOSI, EOSB &amp; Outsourced AP
            </Link>
          </div>
        )}
      </div>
      <div className="pb-12 bg-white rounded-b-xl border-x border-b border-slate-200 p-6 shadow-xs">
        <Suspense
          fallback={
            <div className="flex items-center justify-center py-16 text-sm text-slate-500">
              Loading manpower workspace...
            </div>
          }
        >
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
          <Route path="/camps" element={<CampRosterView />} />

          <Route path="/muster-matrix" element={<WeeklyMusterMatrix />} />
          <Route path="/monthly-muster" element={<MonthlyMusterMatrix />} />
          <Route path="/attendance" element={<AttendanceList />} />
          <Route path="/attendance/new" element={<AttendanceForm />} />

          <Route path="/group-timesheets" element={<TimesheetList />} />
          <Route path="/group-timesheets/new" element={<TimesheetForm />} />
          <Route path="/group-timesheets/:id" element={<TimesheetDetail />} />

          <Route path="/analytics" element={<ManpowerAnalyticsHub initialTab="margin" />} />
          <Route path="/payroll-ready" element={<ManpowerAnalyticsHub initialTab="processing" />} />
          <Route path="/processing-hub" element={<ManpowerAnalyticsHub initialTab="processing" />} />
            <Route path="/reports" element={<ManpowerAnalyticsHub initialTab="reports" />} />
            <Route path="/statutory" element={<OutsourcedAndStatutoryPanel />} />
          </Routes>
        </Suspense>
      </div>
    </div>
  );
}
