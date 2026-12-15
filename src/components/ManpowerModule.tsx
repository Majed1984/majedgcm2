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
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Manpower Operations" }]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Users size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Manpower & Labour Operations
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                End-to-end KSA labor contracting lifecycle: demand intake, compliance screening, crew mobilization, weekly muster, client sign-off, WPS payroll & margin control.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 6 Consolidated Primary Workspaces */}
      <div className="space-y-3">
        <div className="bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {workspaces.map((tab) => {
              const Icon = tab.icon;
              return (
                <Link
                  key={tab.name}
                  to={tab.path}
                  className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-all ${
                    tab.active
                      ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Icon size={14} className={tab.active ? "text-brand-purple" : "text-slate-400"} />
                  {tab.name}
                </Link>
              );
            })}
          </div>
        </div>

        {/* Contextual Sub-Switcher for Crews & Mobilization */}
        {isCrewsWorkspace && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">
              Crews & Mobilization:
            </span>
            {crewsSubTabs.map((sub) => {
              const SubIcon = sub.icon;
              return (
                <Link
                  key={sub.name}
                  to={sub.path}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    sub.active
                      ? "bg-indigo-50 text-brand-purple border border-indigo-200"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <SubIcon size={13} />
                  {sub.name}
                </Link>
              );
            })}
          </div>
        )}

        {/* Contextual Sub-Switcher for Muster & Timesheets */}
        {isMusterWorkspace && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">
              Muster & Timesheets:
            </span>
            {musterSubTabs.map((sub) => {
              const SubIcon = sub.icon;
              return (
                <Link
                  key={sub.name}
                  to={sub.path}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    sub.active
                      ? "bg-indigo-50 text-brand-purple border border-indigo-200"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <SubIcon size={13} />
                  {sub.name}
                </Link>
              );
            })}
          </div>
        )}
        {/* Contextual Sub-Switcher for Billing, Payroll & Margin */}
        {isAnalyticsWorkspace && (
          <div className="bg-white rounded-xl border border-brand-border px-4 py-2.5 shadow-xs flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 me-1">
              Financial &amp; Statutory:
            </span>
            <Link
              to="/manpower/analytics"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                !path.startsWith("/manpower/statutory")
                  ? "bg-indigo-50 text-brand-purple border border-indigo-200"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <TrendingUp size={13} />
              Gross Margin &amp; Processing
            </Link>
            <Link
              to="/manpower/statutory"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                path.startsWith("/manpower/statutory")
                  ? "bg-indigo-50 text-brand-purple border border-indigo-200"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Landmark size={13} />
              GOSI, EOSB &amp; Outsourced AP
            </Link>
          </div>
        )}
      </div>
      <div className="min-w-0">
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
          <Route path="/invoice-ready" element={<ManpowerAnalyticsHub initialTab="processing" />} />
          <Route path="/processing-hub" element={<ManpowerAnalyticsHub initialTab="processing" />} />
            <Route path="/reports" element={<ManpowerAnalyticsHub initialTab="reports" />} />
            <Route path="/statutory" element={<OutsourcedAndStatutoryPanel />} />
          </Routes>
        </Suspense>
      </div>
    </div>
  );
}
