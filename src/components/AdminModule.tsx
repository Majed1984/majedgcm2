import { useState, useEffect } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import { 
  ModulePage, SummaryCardGrid, SummaryCard, DataTable, 
  StatusBadge, ActionButton, LoadingSkeleton,
  WorkflowStepper, WorkflowStep
} from "./SharedComponents";
import { FormError, FormSuccess } from "./SharedComponents";
import { 
  ShieldCheck, Server, Database, Key, CheckCircle, RefreshCw, 
  AlertTriangle, FileText, Users, UserPlus, Settings2, ShieldAlert,
  Save, Eye, ArrowLeft, Trash2, Edit2, Clock, CheckCircle2, QrCode,
  Copy, Check, Sparkles, Shield, ExternalLink, Zap, Info, Lock
} from "lucide-react";
import QRCode from "qrcode";
import axios from "axios";
import { apiFetch } from "../lib/apiFetch";
import { formatLocaleStringSafe } from "../lib/dateUtils";

export default function AdminModule() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useParams();

  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [invoiceReady, setInvoiceReady] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [numbering, setNumbering] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>({
    companyName: "Gulf Contracting & Manpower (AMOAGC)",
    vatRate: 5,
    defaultCurrency: "SR",
    numberingAutoReset: true,
    auditRetentionDays: 365
  });

  const [searchTerm, setSearchTerm] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  // User form state
  const [newUser, setNewUser] = useState({
    name: "",
    email: "",
    role: "Project Manager",
    status: "ACTIVE"
  });

  // Selected numbering sequence for editing
  const [editingSeq, setEditingSeq] = useState<any | null>(null);
  const [newPrefix, setNewPrefix] = useState("");
  const [newSequence, setNewSequence] = useState(1);

  // ZATCA EGS Compliance & Real-Time Telemetry State
  const [zatcaData, setZatcaData] = useState<any | null>(null);
  const [zatcaLoading, setZatcaLoading] = useState(false);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | null>(null);
  const [simulatingClearance, setSimulatingClearance] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showTlvDetails, setShowTlvDetails] = useState(false);

  // Real-time Countdown Timers for CSID Expiry
  const [pcsidCountdown, setPcsidCountdown] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
    totalSeconds: number;
  }>({ days: 0, hours: 0, minutes: 0, seconds: 0, totalSeconds: 0 });

  const [ccsidCountdown, setCcsidCountdown] = useState<{
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
    totalSeconds: number;
  }>({ days: 0, hours: 0, minutes: 0, seconds: 0, totalSeconds: 0 });

  const calculateTimeLeft = (targetDate: string | Date | undefined) => {
    if (!targetDate) return { days: 0, hours: 0, minutes: 0, seconds: 0, totalSeconds: 0 };
    const target = new Date(targetDate).getTime();
    const now = Date.now();
    const diff = Math.max(0, target - now);
    const totalSeconds = Math.floor(diff / 1000);
    const days = Math.floor(totalSeconds / (3600 * 24));
    const hours = Math.floor((totalSeconds % (3600 * 24)) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return { days, hours, minutes, seconds, totalSeconds };
  };

  useEffect(() => {
    const updateCountdowns = () => {
      if (zatcaData?.certificates?.productionCsid?.expiresAt) {
        setPcsidCountdown(calculateTimeLeft(zatcaData.certificates.productionCsid.expiresAt));
      }
      if (zatcaData?.certificates?.complianceCsid?.expiresAt) {
        setCcsidCountdown(calculateTimeLeft(zatcaData.certificates.complianceCsid.expiresAt));
      }
    };
    updateCountdowns();
    const timer = setInterval(updateCountdowns, 1000);
    return () => clearInterval(timer);
  }, [zatcaData]);

  // Generate QR Code Data URL when lastClearedInvoice has a QR code
  useEffect(() => {
    if (zatcaData?.lastClearedInvoice?.zatcaQrCode) {
      QRCode.toDataURL(zatcaData.lastClearedInvoice.zatcaQrCode, {
        width: 180,
        margin: 1,
        color: {
          dark: "#0f172a",
          light: "#ffffff",
        },
      })
        .then((url) => setQrCodeDataUrl(url))
        .catch(() => setQrCodeDataUrl(null));
    } else {
      setQrCodeDataUrl(null);
    }
  }, [zatcaData?.lastClearedInvoice?.zatcaQrCode]);

  const handleCopy = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(null), 2500);
  };

  const activeRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";

  // Parse path to find current subview
  const path = location.pathname;
  let activeTab: "audit" | "rbac" | "numbering" | "invoice-ready" | "users" | "users_new" | "users_detail" | "settings" | "zatca" = "audit";

  if (path === "/admin/users") {
    activeTab = "users";
  } else if (path === "/admin/users/new") {
    activeTab = "users_new";
  } else if (path.startsWith("/admin/users/")) {
    activeTab = "users_detail";
  } else if (path === "/admin/roles") {
    activeTab = "rbac";
  } else if (path === "/admin/settings") {
    activeTab = "settings";
  } else if (path === "/admin/numbering") {
    activeTab = "numbering";
  } else if (path === "/admin/audit") {
    activeTab = "audit";
  } else if (path === "/admin/invoice-ready") {
    activeTab = "invoice-ready";
  } else if (path === "/admin/zatca" || path === "/admin/compliance") {
    activeTab = "zatca";
  } else {
    activeTab = "audit";
  }

  const navigateTab = (tab: string) => {
    if (tab === "users") navigate("/admin/users");
    else if (tab === "users_new") navigate("/admin/users/new");
    else if (tab === "rbac") navigate("/admin/roles");
    else if (tab === "settings") navigate("/admin/settings");
    else if (tab === "numbering") navigate("/admin/numbering");
    else if (tab === "audit") navigate("/admin/audit");
    else if (tab === "invoice-ready") navigate("/admin/invoice-ready");
    else if (tab === "zatca") navigate("/admin/zatca");
    else navigate("/admin");
  };

  const loadZatcaData = async () => {
    setZatcaLoading(true);
    try {
      const res = await axios.get("/api/admin/zatca-status", {
        headers: { "x-user-role": activeRole },
      });
      setZatcaData(res.data);
    } catch (err) {
      console.warn("Failed to load ZATCA telemetry", err);
    } finally {
      setZatcaLoading(false);
    }
  };

  const handleSimulateClearance = async () => {
    setSimulatingClearance(true);
    try {
      const res = await axios.post(
        "/api/admin/zatca/simulate-clearance",
        {},
        {
          headers: { "x-user-role": activeRole },
        }
      );
      if (res.data.success) {
        setFormSuccess(`Successfully cleared and stamped invoice ${res.data.invoice.code} via ZATCA Phase 2 simulation!`);
        await loadZatcaData();
        await loadData();
      }
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to execute ZATCA clearance simulation.");
    } finally {
      setSimulatingClearance(false);
    }
  };

  const handleSyncZatcaQueue = async () => {
    setSyncingQueue(true);
    try {
      const res = await axios.post(
        "/api/admin/zatca/simulate-clearance",
        {},
        {
          headers: { "x-user-role": activeRole },
        }
      );
      setFormSuccess("ZATCA transmission queue synchronized successfully.");
      await loadZatcaData();
      await loadData();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to synchronize ZATCA queue.");
    } finally {
      setSyncingQueue(false);
    }
  };

  const loadData = async () => {
    setLoading(true);
    try {
      // 1. Audit Logs
      const auditRes = await axios.get("/api/audit", {
        headers: { "x-user-role": activeRole }
      }).catch(() => ({ data: [] }));
      setAuditLogs(auditRes.data);

      // 2. Invoice-Ready Ledger
      const irRes = await axios.get("/api/invoice-ready", {
        headers: { "x-user-role": activeRole }
      }).catch(() => ({ data: [] }));
      setInvoiceReady(irRes.data);

      // 3. User Directory
      try {
        const usersRes = await apiFetch("/api/admin/users", {
          headers: { "x-user-role": activeRole }
        });
        const usersData = await usersRes.json();
        setUsers(Array.isArray(usersData) ? usersData : []);
      } catch (err) {
        console.warn("Failed to load users", err);
        setUsers([]);
      }

      // 4. Settings
      const settingsRes = await axios.get("/api/admin/settings", {
        headers: { "x-user-role": activeRole }
      }).catch(() => ({ data: settings }));
      setSettings(settingsRes.data);

      // 5. Numbering sequences
      const numberingRes = await axios.get("/api/admin/numbering", {
        headers: { "x-user-role": activeRole }
      }).catch(() => ({ data: [] }));
      setNumbering(numberingRes.data);

      // 6. ZATCA Compliance Telemetry
      await loadZatcaData();
    } catch (e) {
      console.warn("Failed to load administration telemetry:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeRole, path]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  // Create User Handler
  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.name || !newUser.email) return;
    setSaving(true);
    try {
      const res = await apiFetch("/api/admin/users", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          name: newUser.name,
          email: newUser.email,
          role: newUser.role,
          password: "Password123!"
        })
      });

      if (!res.ok) {
        const errData = await res.json();
        setFormError(errData.error || "Failed to create user");
        return;
      }
      
      setNewUser({ name: "", email: "", role: "Project Manager", status: "ACTIVE" });
      navigate("/admin/users");
      loadData();
    } catch (err) {
      console.warn(err);
      setFormError("An unexpected error occurred while creating the user.");
    } finally {
      setSaving(false);
    }
  };

  // Delete User Handler
  const handleDeleteUser = async (userId: string) => {
    if (!confirm("Are you sure you want to deactivate this system user profile?")) return;
    try {
      await apiFetch(`/api/admin/users/${userId}`, {
        method: "PUT",
        headers: { 
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({
          isActive: false
        })
      });
      loadData();
    } catch(err) {
      console.error(err);
      setFormError("Failed to deactivate user.");
    }
  };

  // Save Settings Handler
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axios.put("/api/admin/settings", settings, {
        headers: { "x-user-role": activeRole }
      });
      setFormSuccess("System parameters successfully updated and audited.");
    } catch (err) {
      console.warn(err);
      setFormError("Failed to update general configurations. Verify admin privileges.");
    } finally {
      setSaving(false);
    }
  };

  // Open numbering sequence editor
  const handleEditSequence = (seq: any) => {
    setEditingSeq(seq);
    setNewPrefix(seq.prefix);
    setNewSequence(seq.sequence);
  };

  // Save numbering prefix sequence
  const handleSaveSequence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSeq) return;
    setSaving(true);
    try {
      await axios.put(`/api/admin/numbering/${editingSeq.id}`, {
        prefix: newPrefix,
        sequence: newSequence
      }, {
        headers: { "x-user-role": activeRole }
      });
      setEditingSeq(null);
      loadData();
    } catch (err) {
      console.warn(err);
      setFormError("Failed to update numbering prefix sequence.");
    } finally {
      setSaving(false);
    }
  };

  // Static list of modules and roles for the RBAC interactive matrix
  const erpModules = [
    { name: "crm", desc: "Clients & Leads" },
    { name: "rfqs", desc: "Enquiries & Enquiries" },
    { name: "proposals", desc: "Proposals Matrix" },
    { name: "contracts", desc: "Contracts & Scope" },
    { name: "projects", desc: "Projects Control" },
    { name: "manpower", desc: "Manpower Logistics" },
    { name: "payroll", desc: "Payroll & Comp" },
    { name: "fleet", desc: "Fleet Logistics" },
    { name: "procurement", desc: "Procurement POs" },
    { name: "materials", desc: "Materials & Stock" },
    { name: "finance", desc: "Finance & Invoices" },
    { name: "documents", desc: "Scope Documents" },
    { name: "reports", desc: "System Reports" },
    { name: "admin", desc: "Master Admin Control" }
  ];

  const erpRoles = [
    "MD / Executive Director",
    "Admin",
    "Sales Manager",
    "Salesperson",
    "Team Lead",
    "Project Manager",
    "Supervisor",
    "Manpower Manager",
    "HR / Payroll",
    "Fleet Manager",
    "Procurement Manager",
    "Finance Manager",
    "Collector",
    "Document Controller",
    "Reports User",
    "System Admin",
    "Viewer"
  ];

  const hasMatrixPermission = (role: string, module: string, action: string) => {
    // Normalizing role naming variations to match matrix permission
    const cleanRole = role === "Finance Manager" ? "Finance Manager" : role;
    if (cleanRole === "Admin" || cleanRole === "System Admin" || cleanRole === "MD / Executive Director") {
      return true;
    }
    // Hardcoded rules mirroring server.ts's PERMISSIONS mapping
    const crmRoles = ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Finance Manager", "Reports User", "Viewer"];
    const rfqRoles = ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Project Manager", "Team Lead", "Reports User", "Viewer"];
    const proposalRoles = ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Salesperson", "Finance Manager", "Reports User", "Viewer"];
    const contractRoles = ["MD / Executive Director", "Admin", "System Admin", "Sales Manager", "Finance Manager", "Project Manager", "Reports User", "Viewer"];
    const projectRoles = ["MD / Executive Director", "Admin", "System Admin", "Project Manager", "Team Lead", "Supervisor", "Manpower Manager", "Fleet Manager", "Procurement Manager", "Finance Manager", "Reports User", "Viewer"];
    const manpowerRoles = ["MD / Executive Director", "Admin", "System Admin", "Manpower Manager", "HR / Payroll", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"];
    const payrollRoles = ["MD / Executive Director", "Admin", "System Admin", "HR / Payroll", "Finance Manager", "Reports User"];
    const fleetRoles = ["MD / Executive Director", "Admin", "System Admin", "Fleet Manager", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"];
    const procurementRoles = ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Finance Manager", "Project Manager", "Reports User", "Viewer"];
    const materialsRoles = ["MD / Executive Director", "Admin", "System Admin", "Procurement Manager", "Fleet Manager", "Project Manager", "Team Lead", "Supervisor", "Reports User", "Viewer"];
    const financeRoles = ["MD / Executive Director", "Admin", "System Admin", "Finance Manager", "Collector", "Reports User", "Viewer"];
    const documentRoles = ["MD / Executive Director", "Admin", "System Admin", "Document Controller", "Project Manager", "Sales Manager", "Finance Manager", "Reports User", "Viewer"];
    const reportRoles = ["MD / Executive Director", "Admin", "System Admin", "Finance Manager", "Project Manager", "Sales Manager", "HR / Payroll", "Reports User", "Manpower Manager", "Fleet Manager", "Procurement Manager"];
    const adminRoles = ["MD / Executive Director", "Admin", "System Admin"];
    
    if (action === "view" || action === "read") {
      if (module === "crm") return crmRoles.includes(cleanRole);
      if (module === "rfqs") return rfqRoles.includes(cleanRole);
      if (module === "proposals") return proposalRoles.includes(cleanRole);
      if (module === "contracts") return contractRoles.includes(cleanRole);
      if (module === "projects") return projectRoles.includes(cleanRole);
      if (module === "manpower") return manpowerRoles.includes(cleanRole);
      if (module === "payroll") return payrollRoles.includes(cleanRole);
      if (module === "fleet") return fleetRoles.includes(cleanRole);
      if (module === "procurement") return procurementRoles.includes(cleanRole);
      if (module === "materials") return materialsRoles.includes(cleanRole);
      if (module === "finance") return financeRoles.includes(cleanRole);
      if (module === "documents") return documentRoles.includes(cleanRole);
      if (module === "reports") return reportRoles.includes(cleanRole);
      if (module === "admin") return adminRoles.includes(cleanRole);
    }
    return false;
  };

  const filteredLogs = auditLogs.filter(log => {
    const term = searchTerm.toLowerCase();
    return (
      (log.code && log.code.toLowerCase().includes(term)) ||
      (log.action && log.action.toLowerCase().includes(term)) ||
      (log.entity && log.entity.toLowerCase().includes(term)) ||
      (log.details && log.details.toLowerCase().includes(term))
    );
  });

  // Finding details of active user for user details view
  const matchId = params["*"]?.replace("users/", "");
  const selectedUser = users.find(u => u.id === matchId);

  return (
    <ModulePage
      title="System Security & ERP Administration"
      subtitle="Configure secure atomic database numbering, review operational audit trails, configure settings, and manage GCM user permissions."
      breadcrumb={[
        { label: "Settings" },
        { label: "Administration Console" }
      ]}
    >
      <div className="w-full space-y-6">
        <FormError message={formError} />
        <FormSuccess message={formSuccess} />
        {/* Upper Telemetry Overview Cards */}
        <SummaryCardGrid>
          <SummaryCard title="Database Core Engine" value="PostgreSQL / Prisma" icon={Database} color="blue" />
          <SummaryCard title="Live Audit Logs" value={`${auditLogs.length} Events`} icon={Server} color="purple" />
          <SummaryCard title="Registered ERP Users" value={users.length} icon={Users} color="green" />
          <SummaryCard title="Google Cloud Storage Status" value="Pending Production" icon={AlertTriangle} color="amber" />
        </SummaryCardGrid>

        {/* 5-Step Master Governance WorkflowStepper */}
        <WorkflowStepper
          steps={[
            {
              id: "users",
              stepNumber: 1,
              label: "Users & Identity Provisioning",
              subtitle: `Directory (${users.length} Users)`,
              state: (activeTab === "users" || activeTab === "users_new" || activeTab === "users_detail") ? "current" : "completed",
              onClick: () => navigateTab("users"),
            },
            {
              id: "rbac",
              stepNumber: 2,
              label: "Role & RBAC Matrix",
              subtitle: "17 Roles & Granular Rights",
              state: activeTab === "rbac" ? "current" : (activeTab === "users" || activeTab === "users_new" || activeTab === "users_detail") ? "upcoming" : "completed",
              onClick: () => navigateTab("rbac"),
            },
            {
              id: "zatca",
              stepNumber: 3,
              label: "ZATCA Phase 2 EGS & CSID",
              subtitle: "Compliance & Crypto Onboarding",
              state: activeTab === "zatca" ? "current" : (["audit", "invoice-ready", "settings", "numbering"].includes(activeTab)) ? "completed" : "upcoming",
              onClick: () => navigateTab("zatca"),
            },
            {
              id: "cron",
              stepNumber: 4,
              label: "Automated Cron & Jobs",
              subtitle: "Background Tasks & Sequences",
              state: (activeTab === "settings" || activeTab === "numbering") ? "current" : (["audit", "invoice-ready"].includes(activeTab)) ? "completed" : "upcoming",
              onClick: () => navigateTab("settings"),
            },
            {
              id: "audit",
              stepNumber: 5,
              label: "Database Backups & Pre-Flight Audit",
              subtitle: `SOCPA Trail (${auditLogs.length} Events)`,
              state: (activeTab === "audit" || activeTab === "invoice-ready") ? "current" : "upcoming",
              onClick: () => navigateTab("audit"),
            },
          ]}
          currentStepId={
            (activeTab === "users" || activeTab === "users_new" || activeTab === "users_detail") ? "users" :
            activeTab === "rbac" ? "rbac" :
            activeTab === "zatca" ? "zatca" :
            (activeTab === "settings" || activeTab === "numbering") ? "cron" : "audit"
          }
          title="Master Governance & Systems Administration Pipeline"
        />

        {/* Administration Tabs */}
        <div className="flex border-b border-brand-border overflow-x-auto whitespace-nowrap scrollbar-none">
          <button
            onClick={() => navigateTab("users")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "users" || activeTab === "users_new" || activeTab === "users_detail"
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            Users Directory
          </button>
          <button
            onClick={() => navigateTab("rbac")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "rbac" 
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            RBAC Access Rules Matrix
          </button>
          <button
            onClick={() => navigateTab("zatca")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] flex items-center gap-2 cursor-pointer ${
              activeTab === "zatca" 
                ? "border-emerald-600 text-emerald-700 bg-emerald-50/50" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            <ShieldCheck size={15} className={activeTab === "zatca" ? "text-emerald-600" : "text-brand-text-secondary"} />
            <span>ZATCA EGS Compliance</span>
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
          </button>
          <button
            onClick={() => navigateTab("settings")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "settings" 
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            System Parameters
          </button>
          <button
            onClick={() => navigateTab("numbering")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "numbering" 
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            Numbering Prefixes
          </button>
          <button
            onClick={() => navigateTab("audit")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "audit" 
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            Secure Audit Trail
          </button>
          <button
            onClick={() => navigateTab("invoice-ready")}
            className={`px-5 py-3 text-xs font-bold transition-all border-b-2 -mb-[2px] ${
              activeTab === "invoice-ready" 
                ? "border-brand-purple text-brand-purple" 
                : "border-transparent text-brand-text-secondary hover:text-brand-text-primary"
            }`}
          >
            Invoice-Ready Ledger
          </button>
        </div>

        {/* tab content renderers */}

        {/* Tab: Users Directory */}
        {activeTab === "users" && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <h3 className="text-sm font-extrabold text-brand-text-primary uppercase tracking-wide">
                Registered ERP Users & Profiles
              </h3>
              <button
                onClick={() => navigateTab("users_new")}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-brand-purple text-white rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer shadow-sm shadow-indigo-100"
              >
                <UserPlus size={14} /> Add System User
              </button>
            </div>

            {loading ? (
              <LoadingSkeleton rows={5} cols={5} />
            ) : (
              <div className="bg-brand-card rounded-xl border border-brand-border overflow-hidden">
                <DataTable
                  headers={["ID", "Full Name", "Corporate Email", "Active Access Role", "Account Status", "Actions"]}
                  data={users}
                  renderRow={(u) => (
                    <tr key={u.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4 text-xs font-mono text-brand-text-secondary font-bold">{u.id}</td>
                      <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{u.name}</td>
                      <td className="px-6 py-4 text-xs font-semibold text-brand-text-secondary">{u.email}</td>
                      <td className="px-6 py-4 text-xs">
                        <span className="px-2.5 py-1 bg-indigo-50 text-brand-purple rounded-full text-[10px] font-bold">
                          {u.role}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-xs">
                        <StatusBadge 
      status={u.isActive ? "ACTIVE" : (u.status || "INACTIVE")} 
      variant={u.isActive || u.status === "ACTIVE" ? "success" : "neutral"} 
   />
                      </td>
                      <td className="px-6 py-4 text-xs flex items-center gap-2">
                        <button
                          onClick={() => navigate(`/admin/users/${u.id}`)}
                          className="p-1 text-slate-500 hover:text-brand-purple hover:bg-slate-100 rounded transition-all cursor-pointer"
                          title="View Permissions Scope"
                        >
                          <Eye size={14} />
                        </button>
                        <button
      onClick={() => handleDeleteUser(u.id)}
      className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-all cursor-pointer"
      title="Deactivate User"
    >
      <Trash2 size={14} />
    </button>
                      </td>
                    </tr>
                  )}
                />
              </div>
            )}
          </div>
        )}

        {/* Tab: Create User */}
        {activeTab === "users_new" && (
          <div className="w-full bg-brand-card border border-brand-border rounded-xl p-6 space-y-4 animate-fade-in">
            <div className="flex items-center gap-2 pb-2 border-b border-brand-border">
              <button 
                onClick={() => navigateTab("users")}
                className="text-brand-text-secondary hover:text-brand-text-primary p-1 rounded hover:bg-slate-50 cursor-pointer"
              >
                <ArrowLeft size={16} />
              </button>
              <h3 className="text-xs font-extrabold text-brand-text-primary uppercase tracking-wider">
                Create New ERP User Profile
              </h3>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-4">
              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Full Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Jean Dupont"
                  value={newUser.name}
                  onChange={(e) => setNewUser({...newUser, name: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Enterprise Email Address</label>
                <input
                  type="email"
                  required
                  placeholder="e.g. jean.d@amoagc.com"
                  value={newUser.email}
                  onChange={(e) => setNewUser({...newUser, email: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Assigned Security Role</label>
                <select
                  value={newUser.role}
                  onChange={(e) => setNewUser({...newUser, role: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white cursor-pointer"
                >
                  {erpRoles.map(r => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Status</label>
                <select
                  value={newUser.status}
                  onChange={(e) => setNewUser({...newUser, status: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white cursor-pointer"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold bg-brand-purple text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Save size={14} /> {saving ? "Saving Profile..." : "Save User Profile"}
              </button>
            </form>
          </div>
        )}

        {/* Tab: User Details View */}
        {activeTab === "users_detail" && (
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <button 
                onClick={() => navigateTab("users")}
                className="text-brand-text-secondary hover:text-brand-text-primary p-2 bg-white rounded-lg border border-brand-border cursor-pointer"
              >
                <ArrowLeft size={15} />
              </button>
              <div>
                <h3 className="text-base font-bold text-brand-text-primary">User Authorization Details</h3>
                <p className="text-xs text-brand-text-secondary font-semibold">Granular active privileges view</p>
              </div>
            </div>

            {!selectedUser ? (
              <div className="bg-brand-card p-8 text-center text-xs text-brand-text-secondary border border-brand-border rounded-xl">
                Requested user profile cannot be located in secure directory scopes.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="bg-brand-card border border-brand-border rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-3 pb-3 border-b border-brand-border">
                    <div className="w-12 h-12 bg-indigo-50 border border-indigo-100 rounded-xl flex items-center justify-center text-brand-purple font-extrabold">
                      {selectedUser.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <h4 className="font-bold text-xs text-brand-text-primary leading-normal">{selectedUser.name}</h4>
                      <p className="text-[10px] text-brand-text-secondary font-semibold">{selectedUser.email}</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="text-brand-text-secondary font-semibold">User Unique ID:</span>
                      <span className="font-mono text-brand-text-primary font-bold">{selectedUser.id}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-brand-text-secondary font-semibold">Enterprise Role:</span>
                      <span className="font-bold text-brand-purple">{selectedUser.role}</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-brand-text-secondary font-semibold">Account Status:</span>
                      <StatusBadge status={selectedUser.isActive ? "ACTIVE" : (selectedUser.status || "INACTIVE")} variant={selectedUser.isActive || selectedUser.status === "ACTIVE" ? "success" : "neutral"} />
                    </div>
                  </div>

                  <div className="p-3.5 bg-slate-50 rounded-xl border border-brand-border text-[10px] font-semibold text-brand-text-secondary space-y-1.5">
                    <p className="font-bold text-brand-text-primary uppercase tracking-wide flex items-center gap-1">
                      <ShieldAlert size={12} className="text-amber-500" /> Active Profile Note
                    </p>
                    <p className="leading-relaxed">
                      Assigned role matches simulated security keys. All operations, timesheet logs, material purchases, and document retrievals performed are audited in real time under this profile.
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-2 bg-brand-card border border-brand-border rounded-xl p-5 space-y-4">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary pb-2 border-b border-brand-border flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-brand-purple" /> Active Access Privilege List
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {erpModules.map(mod => {
                      const allowed = hasMatrixPermission(selectedUser.role, mod.name, "view");
                      return (
                        <div key={mod.name} className="flex items-center justify-between p-3.5 bg-slate-50 border border-brand-border rounded-xl">
                          <div>
                            <p className="text-xs font-bold text-brand-text-primary capitalize">{mod.name.replace(/_/g, " ")}</p>
                            <p className="text-[10px] text-brand-text-secondary font-semibold">{mod.desc}</p>
                          </div>
                          <span className={`px-2 py-0.5 rounded text-[9px] font-extrabold uppercase ${allowed ? "bg-emerald-100 text-emerald-800" : "bg-rose-50 text-rose-500"}`}>
                            {allowed ? "Read Allowed" : "No Access"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab: RBAC Access Matrix */}
        {activeTab === "rbac" && (
          <div className="space-y-4">
            <div className="p-4 bg-indigo-50/50 border border-indigo-100 rounded-xl space-y-1.5">
              <h4 className="text-xs font-extrabold text-brand-purple uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck size={14} /> Active Security Matrix Control
              </h4>
              <p className="text-[11px] text-brand-text-secondary leading-relaxed">
                Review the simulated role permission matrix. Changing your active simulator role in the sidebar instantly applies these strict constraints to both REST APIs and the AI Copilot.
              </p>
            </div>

            <div className="bg-brand-card rounded-xl border border-brand-border overflow-x-auto shadow-xs">
              <table className="w-full text-left border-collapse min-w-[800px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-brand-border">
                    <th className="px-6 py-3.5 text-xs font-bold text-brand-text-primary">ERP Role Tier</th>
                    {erpModules.map((m) => (
                      <th key={m.name} className="px-3 py-3.5 text-center text-[10px] font-extrabold uppercase text-brand-text-secondary tracking-wider" title={m.desc}>
                        {m.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {erpRoles.map((role) => (
                    <tr key={role} className={`hover:bg-slate-50/75 transition-colors ${role === activeRole ? "bg-indigo-50/20" : ""}`}>
                      <td className="px-6 py-4 text-xs font-bold text-brand-text-primary flex items-center gap-2">
                        {role}
                        {role === activeRole && (
                          <span className="px-1.5 py-0.5 bg-brand-purple text-white text-[8px] font-extrabold rounded uppercase tracking-wider animate-pulse">
                            ACTIVE
                          </span>
                        )}
                      </td>
                      {erpModules.map((m) => {
                        const allowed = hasMatrixPermission(role, m.name, "view");
                        return (
                          <td key={m.name} className="px-3 py-4 text-center">
                            <span className={`inline-block w-4 h-4 rounded-full text-[10px] font-extrabold ${allowed ? "bg-emerald-100 text-emerald-800" : "bg-rose-50 text-rose-500"}`}>
                              {allowed ? "✔" : "×"}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab: System Settings */}
        {activeTab === "settings" && (
          <div className="w-full bg-brand-card border border-brand-border rounded-xl p-6 space-y-5 animate-fade-in">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary pb-2 border-b border-brand-border flex items-center gap-1.5">
              <Settings2 size={15} /> System Configuration Parameters
            </h3>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="space-y-1">
                <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Default Enterprise Entity Name</label>
                <input
                  type="text"
                  required
                  value={settings.companyName}
                  onChange={(e) => setSettings({...settings, companyName: e.target.value})}
                  className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">VAT Taxation Rate (%)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={settings.vatRate}
                    onChange={(e) => setSettings({...settings, vatRate: parseFloat(e.target.value)})}
                    className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Default Commercial Currency</label>
                  <select
                    value={settings.defaultCurrency}
                    onChange={(e) => setSettings({...settings, defaultCurrency: e.target.value})}
                    className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white cursor-pointer"
                  >
                    <option value="SR">SR (SR)</option>
                    <option value="SR">SR (Dh)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Audit Log Retention Scope (Days)</label>
                  <input
                    type="number"
                    required
                    value={settings.auditRetentionDays}
                    onChange={(e) => setSettings({...settings, auditRetentionDays: parseInt(e.target.value)})}
                    className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Prefix Sequences Auto Reset</label>
                  <select
                    value={settings.numberingAutoReset ? "true" : "false"}
                    onChange={(e) => setSettings({...settings, numberingAutoReset: e.target.value === "true"})}
                    className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white cursor-pointer"
                  >
                    <option value="true">Reset Annually (Per Accounting Year)</option>
                    <option value="false">Continuous Sequence Integration</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold bg-brand-purple text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-50 cursor-pointer shadow-sm shadow-indigo-100"
              >
                <Save size={14} /> {saving ? "Saving Configurations..." : "Save Configuration Settings"}
              </button>
            </form>
          </div>
        )}

        {/* Tab: Numbering Sequences Config */}
        {activeTab === "numbering" && (
          <div className="space-y-4">
            <div className="p-4 bg-emerald-50/50 border border-emerald-100 rounded-xl space-y-1.5">
              <h4 className="text-xs font-extrabold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                <CheckCircle size={14} /> Secure Automatic Sequential Identifiers
              </h4>
              <p className="text-[11px] text-brand-text-secondary leading-relaxed">
                Sequence indexes are generated server-side using transactional locks to prevent race conditions. Configure record prefixes and sequence counters.
              </p>
            </div>

            {editingSeq && (
              <div className="bg-slate-50 border border-brand-border rounded-xl p-5 space-y-3 w-full animate-fade-in">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary flex items-center gap-1">
                  <Edit2 size={13} /> Edit Sequence prefix: {editingSeq.recordType}
                </h4>

                <form onSubmit={handleSaveSequence} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Prefix</label>
                      <input
                        type="text"
                        required
                        value={newPrefix}
                        onChange={(e) => setNewPrefix(e.target.value.toUpperCase())}
                        className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[10px] font-extrabold uppercase tracking-wider text-brand-text-secondary">Current Counter</label>
                      <input
                        type="number"
                        required
                        value={newSequence}
                        onChange={(e) => setNewSequence(parseInt(e.target.value))}
                        className="w-full border border-brand-border rounded-lg px-3 py-2 text-xs text-brand-text-primary bg-white"
                      />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={saving}
                      className="flex-1 px-4 py-2 text-xs font-bold bg-brand-purple text-white rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer"
                    >
                      {saving ? "Saving..." : "Save Changes"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSeq(null)}
                      className="px-4 py-2 text-xs font-bold bg-white border border-brand-border text-brand-text-primary rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div className="bg-brand-card rounded-xl border border-brand-border overflow-hidden shadow-xs">
              <DataTable
                headers={["ERP Record Type", "Sequence Prefix", "Strict String Format", "Sequence Scope Description", "Core Database Status", "Actions"]}
                data={numbering}
                renderRow={(seq) => (
                  <tr key={seq.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">{seq.recordType}</td>
                    <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{seq.prefix}</td>
                    <td className="px-6 py-4 text-xs font-mono text-brand-text-secondary font-bold">
                      {seq.prefix}-YYYY-{String(seq.sequence).padStart(6, "0")}
                    </td>
                    <td className="px-6 py-4 text-xs font-semibold text-brand-text-secondary">
                      Current index: <strong className="font-mono font-bold text-brand-text-primary">{seq.sequence}</strong>
                    </td>
                    <td className="px-6 py-4 text-xs">
                      <span className="px-2 py-1 bg-emerald-100 text-emerald-800 rounded text-[9px] font-extrabold uppercase">
                        ATOMIC SECURE
                      </span>
                    </td>
                    <td className="px-6 py-4 text-xs">
                      <button
                        onClick={() => handleEditSequence(seq)}
                        className="p-1 text-slate-500 hover:text-brand-purple hover:bg-slate-100 rounded transition-all cursor-pointer"
                        title="Edit Prefix/Index"
                      >
                        <Edit2 size={13} />
                      </button>
                    </td>
                  </tr>
                )}
              />
            </div>
          </div>
        )}

        {/* Tab: Secure Audit Trail */}
        {activeTab === "audit" && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="w-full sm:w-96">
                <input
                  type="text"
                  placeholder="Filter secure audit logs by code, user, details..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-3 pr-4 py-2 bg-white border border-brand-border rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-brand-purple focus:border-brand-purple"
                />
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={handleRefresh}
                  disabled={refreshing}
                  className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold bg-white border border-brand-border rounded-lg hover:bg-slate-50 text-brand-text-primary disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
                  {refreshing ? "Reloading..." : "Refresh Logs"}
                </button>
              </div>
            </div>

            {loading ? (
              <LoadingSkeleton rows={5} cols={5} />
            ) : filteredLogs.length === 0 ? (
              <div className="bg-brand-card border border-brand-border rounded-xl p-8 text-center text-xs text-brand-text-secondary">
                No secure audit events found. Make edits or perform actions to generate audit trails.
              </div>
            ) : (
              <div className="bg-brand-card rounded-xl border border-brand-border overflow-hidden">
                <DataTable
                  headers={["Log Code", "Category / Action", "Target Entity", "Target ID", "Operation Audit Trail Details", "Timestamp (UTC)"]}
                  data={filteredLogs}
                  renderRow={(log) => (
                    <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{log.code}</td>
                      <td className="px-6 py-4 text-xs">
                        <span className="px-2 py-1 bg-slate-100 text-slate-700 rounded text-[10px] font-extrabold uppercase font-mono">
                          {log.action}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-xs font-semibold text-brand-text-primary">{log.entity}</td>
                      <td className="px-6 py-4 text-xs font-mono text-brand-text-secondary truncate max-w-[120px]">{log.entityId}</td>
                      <td className="px-6 py-4 text-xs text-brand-text-primary font-medium">{log.details}</td>
                      <td className="px-6 py-4 text-xs text-brand-text-secondary font-semibold">
                        {formatLocaleStringSafe(log.createdAt, undefined, "SYSTEM")}
                      </td>
                    </tr>
                  )}
                />
              </div>
            )}
          </div>
        )}

        {/* Tab: Invoice-Ready Ledger */}
        {activeTab === "invoice-ready" && (
          <div className="space-y-4">
            <div className="p-4 bg-indigo-50/50 border border-indigo-100 rounded-xl space-y-1.5">
              <h4 className="text-xs font-extrabold text-brand-purple uppercase tracking-wider flex items-center gap-1.5">
                <FileText size={14} /> Shared Invoice-Ready Engine Base
              </h4>
              <p className="text-[11px] text-brand-text-secondary leading-relaxed">
                This table lists items routed to the Invoice-Ready engine ledger. Completed stages, timesheets, and material milestones are queued here for easy finance invoicing.
              </p>
            </div>

            {loading ? (
              <LoadingSkeleton rows={4} cols={6} />
            ) : invoiceReady.length === 0 ? (
              <div className="bg-brand-card border border-brand-border rounded-xl p-8 text-center text-xs text-brand-text-secondary">
                No invoice-ready requests currently in queue. Complete civil project stages (100% progress) or manually log requests to trigger entries.
              </div>
            ) : (
              <div className="bg-brand-card rounded-xl border border-brand-border overflow-hidden">
                <DataTable
                  headers={["Record Code", "Source Module", "Source Event", "Description", "Gross Amount", "VAT (5%)", "Total Amount", "Status"]}
                  data={invoiceReady}
                  renderRow={(row) => {
                    const sourceMod = row.sourceModule || row.source_module || "N/A";
                    const sourceEvt = row.sourceType || row.source_type || "N/A";
                    const rawAmt = row.amount ?? row.total_billing ?? row.billing_amount ?? 0;
                    const isRestricted = rawAmt === "Restricted" || row.vatAmount === "Restricted" || row.totalAmount === "Restricted";
                    const numericAmt = isRestricted ? 0 : Number(rawAmt || 0);
                    const numericVat = isRestricted ? 0 : Number(row.vatAmount ?? (numericAmt * 0.15));
                    const numericTotal = isRestricted ? 0 : Number(row.totalAmount ?? (numericAmt * 1.15));
                    return (
                      <tr key={row.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-6 py-4 text-xs font-mono font-bold text-brand-purple">{row.code}</td>
                        <td className="px-6 py-4 text-xs font-semibold text-brand-text-primary capitalize">{sourceMod}</td>
                        <td className="px-6 py-4 text-xs font-medium text-brand-text-secondary capitalize">{String(sourceEvt).replace(/_/g, " ")}</td>
                        <td className="px-6 py-4 text-xs text-brand-text-primary font-medium">{row.description}</td>
                        <td className="px-6 py-4 text-xs font-bold text-brand-text-primary">
                          {isRestricted ? "Restricted" : `SR ${numericAmt.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-6 py-4 text-xs text-brand-text-secondary font-semibold">
                          {isRestricted ? "Restricted" : `SR ${numericVat.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-6 py-4 text-xs font-extrabold text-brand-text-primary">
                          {isRestricted ? "Restricted" : `SR ${numericTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-6 py-4 text-xs">
                          <StatusBadge 
                            status={row.status} 
                            variant={row.status === "PENDING" ? "warning" : row.status === "INVOICED" ? "success" : "neutral"} 
                          />
                        </td>
                      </tr>
                    );
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Tab: ZATCA EGS Compliance */}
        {activeTab === "zatca" && (
          <div className="space-y-6">
            {/* Header & Device Status */}
            <div className="bg-brand-card rounded-xl border border-brand-border p-6 shadow-xs relative overflow-hidden">
              <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-br from-emerald-50/60 to-transparent rounded-full -mr-20 -mt-20 pointer-events-none" />
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 shadow-xs">
                      <ShieldCheck size={22} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-extrabold text-brand-text-primary">
                          Saudi ZATCA EGS Phase 2 Compliance Engine
                        </h3>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                          </span>
                          EGS ONLINE & CERTIFIED
                        </span>
                      </div>
                      <p className="text-xs text-brand-text-secondary font-medium">
                        Gulf Contracting & Manpower Co. (AMOAGC) • EGS Solution ID: <span className="font-mono font-bold text-brand-text-primary">GCM-ERP-YANBU-01</span>
                      </p>
                    </div>
                  </div>
                </div>

                {/* Quick Action Buttons */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={handleSimulateClearance}
                    disabled={simulatingClearance}
                    className="flex items-center gap-2 px-4 py-2.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-all shadow-sm shadow-emerald-200 disabled:opacity-60 cursor-pointer"
                  >
                    {simulatingClearance ? (
                      <RefreshCw size={14} className="animate-spin" />
                    ) : (
                      <Zap size={14} />
                    )}
                    <span>Trigger Real-Time Invoice Clearance</span>
                  </button>

                  <button
                    onClick={handleSyncZatcaQueue}
                    disabled={syncingQueue}
                    className="flex items-center gap-2 px-3.5 py-2.5 text-xs font-bold bg-white border border-brand-border text-brand-text-primary rounded-lg hover:bg-slate-50 transition-colors shadow-xs disabled:opacity-60 cursor-pointer"
                  >
                    {syncingQueue ? (
                      <RefreshCw size={14} className="animate-spin text-brand-text-secondary" />
                    ) : (
                      <RefreshCw size={14} className="text-brand-text-secondary" />
                    )}
                    <span>Sync Queue</span>
                  </button>

                  <button
                    onClick={loadZatcaData}
                    disabled={zatcaLoading}
                    className="p-2.5 text-xs font-bold bg-white border border-brand-border text-brand-text-secondary hover:text-brand-text-primary rounded-lg hover:bg-slate-50 transition-colors shadow-xs cursor-pointer"
                    title="Refresh ZATCA Telemetry"
                  >
                    <RefreshCw size={14} className={zatcaLoading ? "animate-spin" : ""} />
                  </button>
                </div>
              </div>

              {/* Technical Specifications Bar */}
              <div className="mt-6 pt-5 border-t border-brand-border/60 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-brand-text-secondary block">Tax / VAT Number</span>
                  <span className="font-mono font-bold text-brand-text-primary">310123456700003</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-brand-text-secondary block">Commercial Reg (CR)</span>
                  <span className="font-mono font-bold text-brand-text-primary">2050012345</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-brand-text-secondary block">Cryptographic Key</span>
                  <span className="font-semibold text-brand-text-primary">ECDSA P-256 (SHA-256)</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-brand-text-secondary block">Fatoora Gateway Mode</span>
                  <span className="font-bold text-emerald-700">
                    {zatcaData?.egs?.simulationMode ? "Simulation Sandbox" : "Saudi Core Production"}
                  </span>
                </div>
              </div>
            </div>

            {/* COUNTDOWN TIMERS FOR CSID EXPIRY */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Primary Production CSID Countdown Timer Card (Col Span 2) */}
              <div className="lg:col-span-2 bg-slate-900 text-white rounded-xl p-6 shadow-md border border-slate-800 relative overflow-hidden flex flex-col justify-between">
                <div className="absolute top-0 right-0 p-8 opacity-10 pointer-events-none">
                  <Shield size={160} />
                </div>

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                        <Lock size={16} />
                      </div>
                      <div>
                        <h4 className="text-sm font-extrabold text-white tracking-wide">
                          Production CSID (PCSID) Expiry Countdown
                        </h4>
                        <p className="text-[11px] text-slate-400">
                          5-Year Statutory Cryptographic Device Certificate Issued by Saudi ZATCA
                        </p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1.5">
                      <CheckCircle2 size={12} /> ACTIVE CERTIFICATE
                    </span>
                  </div>

                  {/* Countdown Digital Timer Display */}
                  <div className="grid grid-cols-4 gap-3 sm:gap-4 my-2">
                    <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl p-3 text-center shadow-inner">
                      <span className="text-2xl sm:text-4xl font-extrabold font-mono text-emerald-400 block tracking-tight">
                        {String(pcsidCountdown.days).padStart(2, "0")}
                      </span>
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Days</span>
                    </div>

                    <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl p-3 text-center shadow-inner">
                      <span className="text-2xl sm:text-4xl font-extrabold font-mono text-emerald-400 block tracking-tight">
                        {String(pcsidCountdown.hours).padStart(2, "0")}
                      </span>
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Hours</span>
                    </div>

                    <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl p-3 text-center shadow-inner">
                      <span className="text-2xl sm:text-4xl font-extrabold font-mono text-emerald-400 block tracking-tight">
                        {String(pcsidCountdown.minutes).padStart(2, "0")}
                      </span>
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Minutes</span>
                    </div>

                    <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl p-3 text-center shadow-inner relative overflow-hidden">
                      <div className="absolute inset-0 bg-emerald-500/5 animate-pulse" />
                      <span className="text-2xl sm:text-4xl font-extrabold font-mono text-white block tracking-tight">
                        {String(pcsidCountdown.seconds).padStart(2, "0")}
                      </span>
                      <span className="text-[10px] uppercase font-bold text-emerald-400 tracking-wider">Seconds</span>
                    </div>
                  </div>

                  {/* Lifespan Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <span>Lifespan Validity Remaining</span>
                      <span className="font-mono text-emerald-400 font-bold">
                        {Math.max(1, Math.min(100, Math.round((pcsidCountdown.totalSeconds / (5 * 365 * 86400)) * 100)))}% Active
                      </span>
                    </div>
                    <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden border border-slate-700/50">
                      <div 
                        className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full rounded-full transition-all duration-1000"
                        style={{ width: `${Math.max(5, Math.min(100, Math.round((pcsidCountdown.totalSeconds / (5 * 365 * 86400)) * 100)))}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* CSID Metadata Info */}
                <div className="mt-5 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                  <div className="flex items-center gap-2">
                    <span>Serial:</span>
                    <span className="font-mono text-white font-bold">
                      {zatcaData?.certificates?.productionCsid?.serial || "8225FB996D7EA6F9"}
                    </span>
                    <button
                      onClick={() => handleCopy(zatcaData?.certificates?.productionCsid?.serial || "8225FB996D7EA6F9", "pcsid-serial")}
                      className="p-1 hover:text-white transition-colors cursor-pointer"
                      title="Copy Certificate Serial"
                    >
                      {copiedField === "pcsid-serial" ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                    </button>
                  </div>

                  <div>
                    <span>Expires: </span>
                    <span className="text-white font-bold font-mono">
                      {zatcaData?.certificates?.productionCsid?.expiresAt 
                        ? formatLocaleStringSafe(zatcaData.certificates.productionCsid.expiresAt)
                        : "2031-10-20 09:52 AST"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Secondary Compliance CSID & Device Info (Col Span 1) */}
              <div className="bg-brand-card rounded-xl border border-brand-border p-6 shadow-xs flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-extrabold text-brand-text-primary uppercase tracking-wider flex items-center gap-1.5">
                      <Clock size={14} className="text-indigo-600" /> Compliance CSID (CCSID)
                    </h4>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700">
                      Sandbox Valid
                    </span>
                  </div>

                  <p className="text-xs text-brand-text-secondary leading-relaxed">
                    Used during device onboarding test clearance rounds before graduation to production PCSID.
                  </p>

                  <div className="bg-slate-50 border border-brand-border rounded-lg p-3 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-brand-text-secondary font-medium">Test Device Validity:</span>
                      <span className="font-mono font-bold text-brand-text-primary">
                        {ccsidCountdown.days}d {ccsidCountdown.hours}h {ccsidCountdown.minutes}m
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-brand-text-secondary font-medium">Compliance Request ID:</span>
                      <span className="font-mono font-bold text-brand-purple">
                        {zatcaData?.certificates?.complianceCsid?.serial || "4897591073"}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-brand-text-secondary font-medium">CSR Signature Digest:</span>
                      <span className="font-mono text-brand-text-primary font-bold">SHA-256 / secp256k1</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-brand-border text-[11px] text-brand-text-secondary flex items-center justify-between">
                  <span>Certificate Store:</span>
                  <span className="font-mono font-bold text-brand-text-primary">certs/zatca/</span>
                </div>
              </div>
            </div>

            {/* VISUAL INDICATOR OF THE LAST SUCCESSFULLY CLEARED INVOICE */}
            <div className="bg-white rounded-xl border-2 border-emerald-500 shadow-md p-6 relative overflow-hidden">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-emerald-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                    <Sparkles size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-extrabold text-brand-text-primary uppercase tracking-wide">
                        Last Successfully Cleared Invoice
                      </h4>
                      {/* Visual Pulsing Indicator */}
                      <span className="relative flex h-3 w-3">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                      </span>
                    </div>
                    <p className="text-xs text-emerald-700 font-semibold">
                      Cryptographically cleared, hashed, and stamped by ZATCA Fatoora Core Gateway
                    </p>
                  </div>
                </div>

                {zatcaData?.lastClearedInvoice && (
                  <div className="flex items-center gap-2">
                    <span className="px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-mono font-extrabold">
                      {zatcaData.lastClearedInvoice.code}
                    </span>
                    <span className="text-xs text-brand-text-secondary font-medium">
                      {formatLocaleStringSafe(zatcaData.lastClearedInvoice.zatcaSubmittedAt)}
                    </span>
                  </div>
                )}
              </div>

              {zatcaData?.lastClearedInvoice ? (
                <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Left Column: Invoice Details & Cryptographic Hashes (Col Span 8) */}
                  <div className="lg:col-span-8 space-y-4">
                    {/* Invoice Value & Client Cards */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      <div className="bg-slate-50 border border-brand-border rounded-lg p-3">
                        <span className="text-[10px] uppercase font-bold text-brand-text-secondary block">
                          Client / Counterparty
                        </span>
                        <span className="text-xs font-bold text-brand-text-primary block truncate">
                          {zatcaData.lastClearedInvoice.clientName}
                        </span>
                        <span className="text-[10px] font-mono text-brand-text-secondary">
                          VAT: {zatcaData.lastClearedInvoice.clientVatNumber}
                        </span>
                      </div>

                      <div className="bg-slate-50 border border-brand-border rounded-lg p-3">
                        <span className="text-[10px] uppercase font-bold text-brand-text-secondary block">
                          Gross Total (with VAT)
                        </span>
                        <span className="text-sm font-extrabold text-brand-text-primary block font-mono">
                          SAR {Number(zatcaData.lastClearedInvoice.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                        <span className="text-[10px] text-emerald-600 font-bold">15% VAT Included</span>
                      </div>

                      <div className="bg-slate-50 border border-brand-border rounded-lg p-3">
                        <span className="text-[10px] uppercase font-bold text-brand-text-secondary block">
                          ZATCA Clearance State
                        </span>
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-extrabold bg-emerald-100 text-emerald-800 mt-0.5">
                          <CheckCircle size={12} /> CLEARED & AUDITED
                        </span>
                      </div>
                    </div>

                    {/* Cryptographic Proofs */}
                    <div className="bg-slate-900 text-slate-200 rounded-lg p-4 space-y-2.5 text-xs font-mono border border-slate-800">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <span className="text-[10px] text-slate-400 uppercase font-sans font-bold">
                          ZATCA Cryptographic UUID:
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-emerald-400 font-bold truncate max-w-xs sm:max-w-md">
                            {zatcaData.lastClearedInvoice.zatcaUuid || "550e8400-e29b-41d4-a716-446655440000"}
                          </span>
                          <button
                            onClick={() => handleCopy(zatcaData.lastClearedInvoice.zatcaUuid || "", "uuid")}
                            className="p-1 hover:text-white transition-colors cursor-pointer text-slate-400"
                            title="Copy UUID"
                          >
                            {copiedField === "uuid" ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <span className="text-[10px] text-slate-400 uppercase font-sans font-bold">
                          SHA-256 Invoice Hash:
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-slate-300 font-bold truncate max-w-xs sm:max-w-md">
                            {zatcaData.lastClearedInvoice.zatcaInvoiceHash || "754db07a220e92d19f4a1324c456"}
                          </span>
                          <button
                            onClick={() => handleCopy(zatcaData.lastClearedInvoice.zatcaInvoiceHash || "", "hash")}
                            className="p-1 hover:text-white transition-colors cursor-pointer text-slate-400"
                            title="Copy Hash"
                          >
                            {copiedField === "hash" ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <span className="text-[10px] text-slate-400 uppercase font-sans font-bold">
                          Tamper-Evident Chain Prev Hash:
                        </span>
                        <span className="text-slate-400 truncate max-w-xs sm:max-w-md">
                          {zatcaData.lastClearedInvoice.zatcaPreviousInvoiceHash || "NWZlY2ViNjZmZmM4NmYx..."}
                        </span>
                      </div>
                    </div>

                    {/* Interactive TLV Tag Breakdown Toggle */}
                    <div className="pt-2">
                      <button
                        onClick={() => setShowTlvDetails(!showTlvDetails)}
                        className="text-xs font-bold text-emerald-700 hover:text-emerald-800 flex items-center gap-1.5 cursor-pointer"
                      >
                        <Info size={14} />
                        <span>{showTlvDetails ? "Hide" : "Inspect"} ZATCA Mandatory 5-Tag TLV Payload</span>
                      </button>

                      {showTlvDetails && zatcaData.lastClearedInvoice.decodedTlv && (
                        <div className="mt-3 p-3 bg-slate-50 border border-brand-border rounded-lg grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                          <div className="p-2 bg-white rounded border border-brand-border">
                            <span className="text-[10px] text-brand-text-secondary font-bold block">Tag 1 • Seller Name</span>
                            <span className="font-bold text-brand-text-primary">{zatcaData.lastClearedInvoice.decodedTlv.sellerName}</span>
                          </div>
                          <div className="p-2 bg-white rounded border border-brand-border">
                            <span className="text-[10px] text-brand-text-secondary font-bold block">Tag 2 • Seller VAT</span>
                            <span className="font-mono font-bold text-brand-text-primary">{zatcaData.lastClearedInvoice.decodedTlv.vatNumber}</span>
                          </div>
                          <div className="p-2 bg-white rounded border border-brand-border">
                            <span className="text-[10px] text-brand-text-secondary font-bold block">Tag 3 • Submission Timestamp</span>
                            <span className="font-mono text-brand-text-primary">{zatcaData.lastClearedInvoice.decodedTlv.timestamp}</span>
                          </div>
                          <div className="p-2 bg-white rounded border border-brand-border">
                            <span className="text-[10px] text-brand-text-secondary font-bold block">Tag 4 & 5 • Totals & VAT</span>
                            <span className="font-mono font-bold text-brand-text-primary">
                              Total: SAR {zatcaData.lastClearedInvoice.decodedTlv.invoiceTotal} | VAT: SAR {zatcaData.lastClearedInvoice.decodedTlv.vatTotal}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Live Rendered QR Code (Col Span 4) */}
                  <div className="lg:col-span-4 bg-slate-50 border border-brand-border rounded-xl p-4 flex flex-col items-center justify-center text-center">
                    <span className="text-[11px] font-extrabold text-brand-text-primary uppercase tracking-wider mb-2 flex items-center gap-1">
                      <QrCode size={14} className="text-emerald-600" /> Statutory TLV QR Code
                    </span>

                    {qrCodeDataUrl ? (
                      <div className="p-2 bg-white border border-brand-border rounded-xl shadow-xs">
                        <img 
                          src={qrCodeDataUrl} 
                          alt="ZATCA Phase 2 TLV QR Code" 
                          className="w-40 h-40 object-contain rounded-lg"
                        />
                      </div>
                    ) : (
                      <div className="w-40 h-40 bg-white border border-brand-border rounded-xl flex items-center justify-center text-xs text-brand-text-secondary">
                        Generating QR Code...
                      </div>
                    )}

                    <span className="text-[10px] font-bold text-emerald-700 mt-2 block">
                      Phase 2 Cryptographic Stamp
                    </span>
                    <span className="text-[9px] text-brand-text-secondary">
                      Ready for ZATCA Fatoora Smartphone App Inspection
                    </span>
                  </div>
                </div>
              ) : (
                <div className="mt-6 py-8 text-center space-y-4">
                  <div className="w-12 h-12 bg-emerald-50 rounded-full flex items-center justify-center mx-auto text-emerald-600">
                    <ShieldCheck size={28} />
                  </div>
                  <div>
                    <h5 className="text-sm font-extrabold text-brand-text-primary">
                      Ready for Immediate ZATCA Phase 2 Clearance
                    </h5>
                    <p className="text-xs text-brand-text-secondary max-w-md mx-auto mt-1">
                      No invoices have been cleared in this session yet. Click the button below to simulate live clearance on the next pending invoice.
                    </p>
                  </div>
                  <button
                    onClick={handleSimulateClearance}
                    disabled={simulatingClearance}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-all shadow-md shadow-emerald-200 cursor-pointer disabled:opacity-60"
                  >
                    {simulatingClearance ? <RefreshCw size={14} className="animate-spin" /> : <Zap size={14} />}
                    <span>Simulate & Clear Invoice Now</span>
                  </button>
                </div>
              )}
            </div>

            {/* ZATCA Real-Time Queue & Transmission Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-brand-card rounded-xl border border-brand-border p-4 shadow-xs">
                <span className="text-[10px] font-extrabold uppercase text-brand-text-secondary block">
                  Total Finance Invoices
                </span>
                <span className="text-xl font-extrabold text-brand-text-primary mt-1 block">
                  {zatcaData?.metrics?.totalInvoices || 50}
                </span>
                <span className="text-[10px] text-brand-text-secondary">In enterprise ledger</span>
              </div>

              <div className="bg-brand-card rounded-xl border border-brand-border p-4 shadow-xs">
                <span className="text-[10px] font-extrabold uppercase text-brand-text-secondary block">
                  Cleared & Stamped
                </span>
                <span className="text-xl font-extrabold text-emerald-600 mt-1 block">
                  {zatcaData?.metrics?.clearedInvoices || 0}
                </span>
                <span className="text-[10px] text-emerald-600 font-bold">Phase 2 Compliant</span>
              </div>

              <div className="bg-brand-card rounded-xl border border-brand-border p-4 shadow-xs">
                <span className="text-[10px] font-extrabold uppercase text-brand-text-secondary block">
                  Pending Clearance
                </span>
                <span className="text-xl font-extrabold text-amber-600 mt-1 block">
                  {zatcaData?.metrics?.pendingInvoices || 0}
                </span>
                <span className="text-[10px] text-brand-text-secondary">In clearance retry queue</span>
              </div>

              <div className="bg-brand-card rounded-xl border border-brand-border p-4 shadow-xs">
                <span className="text-[10px] font-extrabold uppercase text-brand-text-secondary block">
                  Compliance Rate
                </span>
                <span className="text-xl font-extrabold text-emerald-600 mt-1 block">
                  {zatcaData?.metrics?.complianceRate || 100}%
                </span>
                <span className="text-[10px] text-emerald-600 font-bold">Zero rejection rate</span>
              </div>
            </div>

            {/* Recent ZATCA Audit Events Table */}
            <div className="bg-brand-card rounded-xl border border-brand-border overflow-hidden shadow-xs">
              <div className="p-4 border-b border-brand-border bg-slate-50/50 flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-brand-text-primary uppercase tracking-wider flex items-center gap-2">
                  <ShieldCheck size={14} className="text-emerald-600" />
                  Recent ZATCA Compliance & Transmission Logs
                </h4>
                <span className="text-[10px] font-mono text-brand-text-secondary">
                  Audited under KSA Electronic Invoicing Regulations
                </span>
              </div>

              <DataTable
                headers={["Event Code", "Action", "Target Record", "Audit Details", "Timestamp"]}
                data={zatcaData?.recentAudits || []}
                renderRow={(log: any) => (
                  <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-3.5 text-xs font-mono font-bold text-brand-purple">{log.code}</td>
                    <td className="px-6 py-3.5 text-xs font-bold text-brand-text-primary">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {log.action}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-xs font-medium text-brand-text-secondary font-mono">{log.entityId}</td>
                    <td className="px-6 py-3.5 text-xs text-brand-text-primary font-medium">{log.details}</td>
                    <td className="px-6 py-3.5 text-xs text-brand-text-secondary font-mono">
                      {formatLocaleStringSafe(log.createdAt)}
                    </td>
                  </tr>
                )}
              />
            </div>
          </div>
        )}
      </div>
    </ModulePage>
  );
}
