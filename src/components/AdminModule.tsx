import React, { useState, useEffect, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { 
  ShieldCheck, Server, Database, Key, CheckCircle, RefreshCw, 
  AlertTriangle, FileText, Users, UserPlus, Settings2, ShieldAlert,
  Save, Eye, ArrowLeft, Edit2, CheckCircle2, QrCode,
  Copy, Check, Shield, Zap, Info, Lock,
  Building2, Hash, FileCheck, ChevronRight, Plus,
  AlertCircle
} from "lucide-react";
import clsx from "clsx";
import QRCode from "qrcode";
import axios from "axios";
import { apiFetch } from "../lib/apiFetch";
import { validateCanonicalEmail } from "../lib/emailValidation";
import { formatSafe } from "../lib/dateUtils";
import { useLanguage } from "../lib/i18n";
import { 
  PageBreadcrumb, 
  ActionButton, 
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  EmptyState, 
  Pagination, 
  FormError, 
  FormSuccess,
  LoadingSkeleton 
} from "./SharedComponents";
import { shouldMask, ROLES } from "../lib/erp-engines";

export default function AdminModule() {
  const { language } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();

  const formatLastActive = (dateVal: any) => {
    if (!dateVal) return "N/A";
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "N/A";
    if (language === "ar") {
      return d.toLocaleString("ar-SA", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    }
    return formatSafe(d, "MMM d, yyyy h:mm a");
  };

  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  
  // System Data
  const [users, setUsers] = useState<any[]>([]);
  const [numbering, setNumbering] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>({
    companyName: "Gulf Contracting & Manpower Co. (AMOAGC)",
    crNumber: "4030123456",
    vatRegistrationNumber: "310123456700003",
    vatRate: 0.15,
    defaultCurrency: "SAR",
    numberingAutoReset: true,
    auditRetentionDays: 365,
    branchLocation: "Yanbu Industrial City, KSA"
  });

  const [searchTerm, setSearchTerm] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);

  // New User Form State
  const [showNewUserForm, setShowNewUserForm] = useState(false);
  const [newUser, setNewUser] = useState({
    name: "",
    email: "",
    role: "Project Manager",
    status: "ACTIVE",
    department: "Operations",
    password: ""
  });

  // Numbering Sequence Editor State
  const [editingSeq, setEditingSeq] = useState<any | null>(null);
  const [newPrefix, setNewPrefix] = useState("");
  const [newSequence, setNewSequence] = useState(1);

  // ZATCA Telemetry State
  const [zatcaData, setZatcaData] = useState<any | null>(null);
  const [zatcaLoading, setZatcaLoading] = useState(false);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | null>(null);
  const [simulatingClearance, setSimulatingClearance] = useState(false);
  const [recoveryDocuments, setRecoveryDocuments] = useState<any[]>([]);
  const [recoveryChoices, setRecoveryChoices] = useState<Record<string, { decision: string; evidenceReference: string }>>({});
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showTlvDetails, setShowTlvDetails] = useState(false);

  // CSID Countdown Timers
  const [pcsidCountdown, setPcsidCountdown] = useState<{
    days: number; hours: number; minutes: number; seconds: number; totalSeconds: number;
  }>({ days: 0, hours: 0, minutes: 0, seconds: 0, totalSeconds: 0 });

  const [ccsidCountdown, setCcsidCountdown] = useState<{
    days: number; hours: number; minutes: number; seconds: number; totalSeconds: number;
  }>({ days: 0, hours: 0, minutes: 0, seconds: 0, totalSeconds: 0 });

  const activeRole = localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";

  // Route to active tab mapping
  const path = location.pathname;
  const currentTab = useMemo(() => {
    if (path.includes("/users")) return "users";
    if (path.includes("/numbering")) return "numbering";
    if (path.includes("/zatca") || path.includes("/compliance")) return "zatca";
    if (path.includes("/settings")) return "settings";
    return "users";
  }, [path]);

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

  useEffect(() => {
    if (zatcaData?.lastClearedInvoice?.zatcaQrCode) {
      QRCode.toDataURL(zatcaData.lastClearedInvoice.zatcaQrCode, {
        width: 180,
        margin: 1,
        color: { dark: "#0f172a", light: "#ffffff" },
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

  const loadZatcaData = async () => {
    setZatcaLoading(true);
    try {
      const res = await axios.get("/api/admin/zatca-status", {
        headers: { "x-user-role": activeRole },
      });
      setZatcaData(res.data);
      const recovery = await axios.get("/api/admin/zatca/recovery");
      setRecoveryDocuments(recovery.data.items || []);
    } catch (err) {
      console.warn("Failed to load ZATCA telemetry", err);
    } finally {
      setZatcaLoading(false);
    }
  };

  const loadData = async () => {
    setLoading(true);
    try {
      // 1. Users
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

      // 2. Settings
      try {
        const settingsRes = await axios.get("/api/admin/settings", {
          headers: { "x-user-role": activeRole }
        });
        if (settingsRes.data) {
          setSettings((prev: any) => ({ ...prev, ...settingsRes.data, defaultCurrency: "SAR" }));
        }
      } catch (err) {
        console.warn("Failed to load settings", err);
      }

      // 3. Numbering sequences
      try {
        const numberingRes = await axios.get("/api/admin/numbering", {
          headers: { "x-user-role": activeRole }
        });
        setNumbering(Array.isArray(numberingRes.data) ? numberingRes.data : []);
      } catch (err) {
        console.warn("Failed to load numbering sequences", err);
        setNumbering([]);
      }

      // 4. ZATCA Compliance Telemetry
      await loadZatcaData();
    } catch (e) {
      console.warn("Admin telemetry error:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    if (path === "/admin/users/new") {
      setShowNewUserForm(true);
    }
  }, [activeRole, path]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.name.trim() || !newUser.email.trim() || !newUser.password.trim()) {
      setFormError("Name, Email, and Initial Temporary Password are required to register a system user.");
      return;
    }
    const emailCheck = validateCanonicalEmail(newUser.email);
    if (!emailCheck.valid) {
      setFormError(emailCheck.error || "A valid email address is required.");
      return;
    }
    setSaving(true);
    setFormError(null);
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
          department: newUser.department,
          status: newUser.status,
          isActive: newUser.status === "ACTIVE",
          password: newUser.password
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setFormError(errData.error || "Failed to create user");
        return;
      }
      
      setFormSuccess(`User ${newUser.name} (${newUser.email}) registered successfully with role ${newUser.role}.`);
      setNewUser({ name: "", email: "", role: "Project Manager", status: "ACTIVE", department: "Operations", password: "" });
      setShowNewUserForm(false);
      navigate("/admin/users");
      await loadData();
    } catch (err) {
      console.warn(err);
      setFormError("An unexpected error occurred while creating user.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleUserStatus = async (user: any) => {
    const nextStatus = user.isActive === false ? true : false;
    try {
      const res = await apiFetch(`/api/admin/users/${user.id}`, {
        method: "PUT",
        headers: { 
          "Content-Type": "application/json",
          "x-user-role": activeRole
        },
        body: JSON.stringify({ isActive: nextStatus })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setFormError(errData.error || `Failed to update status for ${user.name}`);
        return;
      }
      setFormSuccess(`User ${user.name} status updated to ${nextStatus ? "ACTIVE" : "INACTIVE"}.`);
      await loadData();
    } catch (err) {
      console.error(err);
      setFormError("Failed to update user active status.");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await axios.put("/api/admin/settings", {
        ...settings,
        defaultCurrency: "SAR"
      }, {
        headers: { "x-user-role": activeRole }
      });
      setFormSuccess("System configuration & corporate parameters saved successfully. SOCPA compliance rules updated.");
    } catch (err) {
      console.warn(err);
      setFormError("Failed to save settings. Verify administrator credentials.");
    } finally {
      setSaving(false);
    }
  };

  const handleEditSequence = (seq: any) => {
    setEditingSeq(seq);
    setNewPrefix(seq.prefix);
    setNewSequence(seq.sequence);
  };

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
      setFormSuccess(`Numbering sequence for ${editingSeq.recordType} updated to ${newPrefix}-${newSequence}.`);
      setEditingSeq(null);
      await loadData();
    } catch (err) {
      console.warn(err);
      setFormError("Failed to update numbering sequence.");
    } finally {
      setSaving(false);
    }
  };

  const handleSimulateClearance = async () => {
    setSimulatingClearance(true);
    setFormError(null);
    try {
      const res = await axios.post("/api/admin/zatca/simulate-clearance", {}, {
        headers: { "x-user-role": activeRole }
      });
      if (res.data?.success) {
        setFormSuccess(`Successfully cleared and stamped invoice ${res.data.invoice?.code || "INV"} via ZATCA Phase 2 simulation.`);
        await loadZatcaData();
      }
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to execute ZATCA clearance simulation.");
    } finally {
      setSimulatingClearance(false);
    }
  };

  const handleSyncZatcaQueue = async () => {
    setSyncingQueue(true);
    setFormError(null);
    setFormSuccess(null);
    try {
      const res = await axios.post("/api/admin/zatca/queue-sync", {});
      const processed = res.data?.details?.scannedCount ?? 0;
      setFormSuccess(`ZATCA queue synchronization completed (${processed} pending invoice(s) scanned; ${res.data?.details?.clearedCount ?? 0} completed, ${res.data?.details?.failedCount ?? 0} failed).`);
      await loadZatcaData();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to synchronize ZATCA queue.");
    } finally {
      setSyncingQueue(false);
    }
  };

  const filteredUsers = useMemo(() => {
    if (!searchTerm) return users;
    const q = searchTerm.toLowerCase();
    return users.filter(u => 
      (u.name && u.name.toLowerCase().includes(q)) ||
      (u.email && u.email.toLowerCase().includes(q)) ||
      (u.role && u.role.toLowerCase().includes(q))
    );
  }, [users, searchTerm]);

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 1. Header & Navigation */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "System & Governance" },
            { label: "Master Admin Console" }
          ]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <ShieldCheck size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Master Admin Console
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Role-based security administration, autonomous document sequence engines, and ZATCA Phase 2 EGS telemetry.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={RefreshCw}
            onClick={handleRefresh}
            disabled={refreshing}
          >
            {refreshing ? "Refreshing..." : "Reload Telemetry"}
          </ActionButton>
          <ActionButton
            variant="primary"
            icon={UserPlus}
            onClick={() => {
              navigate("/admin/users");
              setShowNewUserForm(true);
            }}
          >
            + Register System User
          </ActionButton>
        </div>
      </div>

      {/* Segmented Tab Navigation Bar */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full overflow-x-auto">
        <button
          onClick={() => navigate("/admin/users")}
          className={clsx(
            "px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap",
            currentTab === "users" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" : "text-slate-600 hover:text-slate-900"
          )}
        >
          <Users size={14} /> User Directory & RBAC
        </button>
        <button
          onClick={() => navigate("/admin/numbering")}
          className={clsx(
            "px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap",
            currentTab === "numbering" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" : "text-slate-600 hover:text-slate-900"
          )}
        >
          <Hash size={14} /> Document Numbering Engines
        </button>
        <button
          onClick={() => navigate("/admin/zatca")}
          className={clsx(
            "px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap",
            currentTab === "zatca" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" : "text-slate-600 hover:text-slate-900"
          )}
        >
          <ShieldCheck size={14} /> ZATCA EGS Telemetry
        </button>
        <button
          onClick={() => navigate("/admin/settings")}
          className={clsx(
            "px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap",
            currentTab === "settings" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" : "text-slate-600 hover:text-slate-900"
          )}
        >
          <Settings2 size={14} /> System Settings
        </button>
      </div>

      <FormError message={formError} />
      <FormSuccess message={formSuccess} />

      {/* 3. 4-Card KPI SummaryCardGrid for Standard Admin Tabs */}
      {true && (
        <SummaryCardGrid>
          <SummaryCard 
            title="Active User Accounts" 
            value={users.filter(u => u.isActive !== false).length || users.length} 
            icon={Users} 
            color="green" 
          />
          <SummaryCard 
            title="Configured Security Roles" 
            value={`${ROLES.length} Roles`} 
            icon={Key} 
            color="blue" 
          />
          <SummaryCard 
            title="Active Sequence Engines" 
            value={`${numbering.length || 9} Sequences`} 
            icon={Hash} 
            color="purple" 
          />
          <SummaryCard 
            title="ZATCA EGS Telemetry" 
            value={
              zatcaData?.egs?.simulationMode
                ? "Simulation Mode"
                : zatcaData?.egs?.status === "ACTIVE_PRODUCTION_COMPLIANT"
                  ? "Live Production"
                  : zatcaData?.egs?.status === "CSID_EXPIRED"
                    ? "CSID Expired"
                    : "Onboarding Required"
            } 
            icon={ShieldCheck} 
            color={zatcaData?.egs?.status === "ACTIVE_PRODUCTION_COMPLIANT" ? "green" : "amber"} 
          />
        </SummaryCardGrid>
      )}

      {/* 4. Tab 1: User Directory & RBAC */}
      {currentTab === "users" && (
        <div className="space-y-6">
          {/* New User 3-Section Form (Expandable) */}
          {showNewUserForm && (
            <div className="bg-white border border-brand-border rounded-xl p-6 shadow-sm space-y-6">
              <div className="flex items-center justify-between border-b border-brand-border pb-4">
                <div>
                  <h2 className="text-base font-bold text-brand-text-primary">
                    Register New Enterprise System User
                  </h2>
                  <p className="text-xs text-brand-text-secondary mt-0.5">
                    Provision employee credentials, designate RBAC permission scope, and activate system access.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewUserForm(false)}
                  className="px-3 py-1.5 text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary border border-brand-border rounded-lg"
                >
                  Cancel
                </button>
              </div>

              <form onSubmit={handleSaveUser} noValidate className="space-y-6">
                {/* Section 1: Identity & Credentials */}
                <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
                  <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                    <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                      Identity & Account Credentials
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                        Full Name *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Tariq Al-Ghamdi"
                        value={newUser.name}
                        onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                        Corporate Email Address *
                      </label>
                      <input
                        type="email"
                        required
                        placeholder="e.g. tariq@gcm.com.sa"
                        value={newUser.email}
                        onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                        Initial Temporary Password *
                      </label>
                      <input
                        type="password"
                        required
                        placeholder="Enter initial temporary password"
                        value={newUser.password}
                        onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                      />
                    </div>
                  </div>
                </div>

                {/* Section 2: Role & Module Permissions */}
                <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
                  <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                    <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                      Role & Module Permission Scope
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                        Assigned RBAC Security Role *
                      </label>
                      <select
                        value={newUser.role}
                        onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                        Operating Department / Site
                      </label>
                      <select
                        value={newUser.department}
                        onChange={(e) => setNewUser({ ...newUser, department: e.target.value })}
                        className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                      >
                        <option value="Operations">Operations & Field Management</option>
                        <option value="Finance">Finance & General Ledger</option>
                        <option value="Commercial">Commercial, Sales & Proposals</option>
                        <option value="Manpower">HR & Manpower Logistics</option>
                        <option value="Fleet">Heavy Fleet & Yard Logistics</option>
                        <option value="Executive">Executive Directorate</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Section 3: Account Status & Activation */}
                <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
                  <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                    <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                      Account Status & Activation
                    </h3>
                  </div>

                  <div className="flex items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-brand-text-primary cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newUser.status === "ACTIVE"}
                        onChange={(e) => setNewUser({ ...newUser, status: e.target.checked ? "ACTIVE" : "INACTIVE" })}
                        className="w-4 h-4 text-brand-purple rounded border-brand-border focus:ring-brand-purple"
                      />
                      Enable Account Immediately (Send Activation Notification)
                    </label>
                  </div>
                </div>

                {/* Form Buttons */}
                <div className="flex items-center justify-end gap-3 pt-3 border-t border-brand-border">
                  <ActionButton
                    type="button"
                    variant="outline"
                    onClick={() => setShowNewUserForm(false)}
                  >
                    Cancel
                  </ActionButton>
                  <ActionButton
                    type="submit"
                    variant="primary"
                    icon={Save}
                    disabled={saving}
                  >
                    {saving ? "Registering..." : "Register System User"}
                  </ActionButton>
                </div>
              </form>
            </div>
          )}

          {/* User Directory Toolbar */}
          <div className="bg-white border border-brand-border rounded-xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder="Search user accounts by name, corporate email, or role..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-50 border border-brand-border rounded-lg text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="flex items-center gap-3">
              <span className="text-xs text-brand-text-secondary font-mono">
                {filteredUsers.length} Users Listed
              </span>
              <ActionButton
                variant="primary"
                icon={Plus}
                onClick={() => setShowNewUserForm(true)}
              >
                Add User
              </ActionButton>
            </div>
          </div>

          {/* User Directory Table */}
          {loading ? (
            <LoadingSkeleton rows={5} cols={4} />
          ) : (
            <div className="bg-white rounded-xl border border-brand-border overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-start border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-brand-border">
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        User Identity
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Corporate Email
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Security Role
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Account Status
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600">
                        Last Active
                      </th>
                      <th className="px-5 py-3.5 text-xs font-semibold text-slate-600 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUsers.map((u) => {
                      const isActive = u.isActive !== false && u.status !== "INACTIVE";
                      const initials = (u.name || "U").split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-indigo-50 border border-indigo-100 text-brand-purple font-bold text-xs flex items-center justify-center shrink-0">
                                {initials}
                              </div>
                              <div>
                                <span className="text-xs font-bold text-brand-text-primary block">
                                  {u.name}
                                </span>
                                <span className="text-[11px] text-brand-text-secondary font-mono">
                                  ID: {u.id?.slice(0, 8)}...
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-3.5 text-xs font-medium text-brand-text-primary">
                            {u.email}
                          </td>
                          <td className="px-5 py-3.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-indigo-50 text-brand-purple border border-indigo-100">
                              <Key size={11} /> {u.role}
                            </span>
                          </td>
                          <td className="px-5 py-3.5">
                            <StatusBadge 
                              status={isActive ? "ACTIVE" : "INACTIVE"} 
                              variant={isActive ? "success" : "neutral"} 
                            />
                          </td>
                          <td className="px-5 py-3.5 text-xs text-brand-text-secondary font-mono whitespace-nowrap" dir={language === "ar" ? "rtl" : "ltr"}>
                            {formatLastActive(u.updatedAt || u.createdAt)}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <button
                              onClick={() => handleToggleUserStatus(u)}
                              className={`text-xs font-bold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                                isActive 
                                  ? "text-red-600 bg-red-50 border-red-100 hover:bg-red-100" 
                                  : "text-emerald-700 bg-emerald-50 border-emerald-100 hover:bg-emerald-100"
                              }`}
                            >
                              {isActive ? "Deactivate" : "Activate"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. Tab 2: Numbering Sequence Engines */}
      {currentTab === "numbering" && (
        <div className="space-y-6">
          {/* Edit Sequence Drawer / Card */}
          {editingSeq && (
            <div className="bg-white border border-brand-border rounded-xl p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-brand-border pb-3">
                <h3 className="text-sm font-bold text-brand-text-primary">
                  Edit Sequence Engine: {editingSeq.recordType}
                </h3>
                <button
                  onClick={() => setEditingSeq(null)}
                  className="text-xs text-brand-text-secondary hover:text-brand-text-primary border border-brand-border rounded px-2.5 py-1"
                >
                  Cancel
                </button>
              </div>

              <form onSubmit={handleSaveSequence} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Prefix Code
                  </label>
                  <input
                    type="text"
                    required
                    value={newPrefix}
                    onChange={(e) => setNewPrefix(e.target.value)}
                    className="w-full px-3.5 py-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Next Sequence Counter
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={newSequence}
                    onChange={(e) => setNewSequence(parseInt(e.target.value) || 1)}
                    className="w-full px-3.5 py-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div>
                  <ActionButton
                    type="submit"
                    variant="primary"
                    icon={Save}
                    disabled={saving}
                    className="w-full py-2"
                  >
                    {saving ? "Saving..." : "Save Sequence Rule"}
                  </ActionButton>
                </div>
              </form>
            </div>
          )}

          <div className="bg-white rounded-xl border border-brand-border overflow-hidden shadow-xs">
            <div className="px-5 py-4 bg-slate-50 border-b border-brand-border flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                  Autonomous Document Numbering Engines
                </h3>
                <p className="text-[11px] text-brand-text-secondary">
                  Guarantees collision-free sequential codes for RFQs, proposals, contracts, projects, POs, and invoices.
                </p>
              </div>
              <span className="text-xs text-brand-text-secondary font-mono">
                Auto-Reset: Annual (Calendar Year)
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 border-b border-brand-border">
                    <th className="px-5 py-3 text-xs font-semibold text-slate-600">
                      Target Record Type
                    </th>
                    <th className="px-5 py-3 text-xs font-semibold text-slate-600">
                      Prefix Pattern
                    </th>
                    <th className="px-5 py-3 text-xs font-semibold text-slate-600">
                      Current Sequence Counter
                    </th>
                    <th className="px-5 py-3 text-xs font-semibold text-slate-600">
                      Generated Code Sample
                    </th>
                    <th className="px-5 py-3 text-xs font-semibold text-slate-600 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(numbering.length > 0 ? numbering : [
                    { id: "1", recordType: "Rfq", prefix: "RFQ", sequence: 104 },
                    { id: "2", recordType: "Proposal", prefix: "PROP", sequence: 108 },
                    { id: "3", recordType: "Contract", prefix: "CON", sequence: 102 },
                    { id: "4", recordType: "Project", prefix: "PRJ", sequence: 101 },
                    { id: "5", recordType: "PurchaseOrder", prefix: "PO", sequence: 112 },
                    { id: "6", recordType: "FinanceInvoice", prefix: "INV", sequence: 103 },
                    { id: "7", recordType: "Payment", prefix: "PAYM", sequence: 105 },
                    { id: "8", recordType: "Document", prefix: "DOC", sequence: 119 },
                    { id: "9", recordType: "AuditLog", prefix: "AUD", sequence: 250 },
                  ]).map((seq: any) => {
                    const sample = `${seq.prefix}-2026-${String(seq.sequence).padStart(6, "0")}`;
                    return (
                      <tr key={seq.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-5 py-3.5 text-xs font-bold text-brand-text-primary">
                          {seq.recordType}
                        </td>
                        <td className="px-5 py-3.5">
                          <span className="font-mono text-xs font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                            {seq.prefix}-
                          </span>
                        </td>
                        <td className="px-5 py-3.5 font-mono text-xs font-bold text-brand-text-primary">
                          {seq.sequence}
                        </td>
                        <td className="px-5 py-3.5 font-mono text-xs text-brand-text-secondary">
                          {sample}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            onClick={() => handleEditSequence(seq)}
                            className="inline-flex items-center gap-1 text-xs font-bold text-brand-purple hover:underline cursor-pointer"
                          >
                            <Edit2 size={12} /> Edit Rule
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 6. Tab 3: ZATCA EGS Phase 2 Compliance Telemetry */}
      {currentTab === "zatca" && (
        <div className="space-y-6">
          {/* Telemetry Action Bar */}
          <div className="bg-white border border-brand-border rounded-xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary flex items-center gap-2">
                <ShieldCheck size={16} className="text-emerald-600" />
                ZATCA Fatoorah EGS Phase 2 Live Gateway
              </h3>
              <p className="text-[11px] text-brand-text-secondary mt-0.5">
                Real-time cryptographic verification, CSID expiration alerts, and TLV Phase 2 clearance simulation.
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <ActionButton
                variant="outline"
                icon={RefreshCw}
                onClick={handleSyncZatcaQueue}
                disabled={syncingQueue}
              >
                {syncingQueue ? "Syncing..." : "Force Queue Synchronization"}
              </ActionButton>
              <ActionButton
                variant="primary"
                icon={Zap}
                onClick={handleSimulateClearance}
                disabled={simulatingClearance}
              >
                {simulatingClearance ? "Transmitting..." : "Simulate ZATCA Clearance (Dry Run)"}
              </ActionButton>
            </div>
          </div>

          <div className="bg-white border rounded-xl p-4 space-y-3">
            <h3 className="font-bold">Fiscal documents requiring recovery</h3>
            <p className="text-sm text-slate-600">Verify the UUID and hash in gateway records before recording a Finance decision. This records your attestation; it does not perform an online verification. Accepted documents can then be finalized using queue synchronization. Uncertain documents are never automatically regenerated.</p>
            {!recoveryDocuments.length && <p>No unresolved documents found.</p>}
            {recoveryDocuments.map(document => {
              const choice = recoveryChoices[document.id] || { decision: "", evidenceReference: "" };
              return <form key={document.id} className="border rounded p-3 space-y-2" onSubmit={async e => {
                e.preventDefault(); setFormError(null);
                try { await axios.post(`/api/admin/zatca/recovery/${document.id}`, choice); setFormSuccess("Finance recovery decision recorded."); await loadZatcaData(); }
                catch (error: any) { setFormError(error.response?.data?.error || "Recovery decision failed."); }
              }}>
                <p className="font-semibold">{document.invoice?.code} · {document.state} · Counter {document.counter}</p>
                <p className="text-xs break-all">UUID: {document.id} · Hash: {document.invoiceHash || "Not generated"}</p>
                <select required aria-label="Finance recovery decision" value={choice.decision} onChange={e => setRecoveryChoices(prev => ({ ...prev, [document.id]: { ...choice, decision: e.target.value } }))} className="border rounded p-2">
                  <option value="">Select verified outcome...</option>
                  {document.invoiceHash ? <><option value="ACCEPTED">Gateway acceptance verified by Finance</option><option value="REJECTED">Definitive gateway rejection verified by Finance</option></> : <option value="ABANDON_PREPARATION">Abandon incomplete preparation (no transmission)</option>}
                </select>
                <input required minLength={10} aria-label="Gateway evidence reference" placeholder="Gateway record / support reference and verification note" value={choice.evidenceReference} onChange={e => setRecoveryChoices(prev => ({ ...prev, [document.id]: { ...choice, evidenceReference: e.target.value } }))} className="w-full border rounded p-2" />
                <button className="bg-indigo-700 text-white rounded p-2" type="submit">Record Finance Attestation</button>
              </form>;
            })}
          </div>

          {/* Certificate Expiry Timers (Honest X.509 Telemetry) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-brand-purple">
                  Production CSID (Cryptographic Stamp Identifier)
                </span>
                {zatcaData?.certificates?.productionCsid?.status === "ACTIVE" ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    <CheckCircle2 size={11} /> Active X.509 CSID
                  </span>
                ) : zatcaData?.certificates?.productionCsid?.status === "RENEWAL_REQUIRED" ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                    <AlertTriangle size={11} /> Renewal Due Soon
                  </span>
                ) : zatcaData?.certificates?.productionCsid?.status === "EXPIRED" ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                    <AlertCircle size={11} /> Expired
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                    <AlertTriangle size={11} /> Not Onboarded
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2">
                {zatcaData?.certificates?.productionCsid?.exists && zatcaData?.certificates?.productionCsid?.expiresAt ? (
                  <>
                    <span className="text-3xl font-bold font-mono text-brand-text-primary">
                      {pcsidCountdown.days > 0 ? `${pcsidCountdown.days}d ` : ""}{pcsidCountdown.hours}h {pcsidCountdown.minutes}m {pcsidCountdown.seconds}s
                    </span>
                    <span className="text-xs text-brand-text-secondary font-semibold">remaining</span>
                  </>
                ) : (
                  <span className="text-lg font-bold font-mono text-slate-600">
                    No Production CSID Installed
                  </span>
                )}
              </div>
              <p className="text-[11px] text-brand-text-secondary">
                {zatcaData?.certificates?.productionCsid?.serial
                  ? `Serial: ${zatcaData.certificates.productionCsid.serial} • Gateway: ${zatcaData?.egs?.gatewayUrl || "—"}`
                  : "Run ZATCA CSR generation and Fatoora OTP onboarding to install a live Production CSID."}
              </p>
            </div>

            <div className="bg-white border border-brand-border rounded-xl p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-600">
                  Compliance CSID &amp; Gateway Mode
                </span>
                <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded border ${
                  zatcaData?.egs?.simulationMode
                    ? "text-amber-700 bg-amber-50 border-amber-200"
                    : "text-emerald-700 bg-emerald-50 border-emerald-200"
                }`}>
                  <Shield size={11} /> {zatcaData?.egs?.simulationMode ? "Simulation Mode" : (zatcaData?.egs?.environment || "Live").toUpperCase()}
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                {zatcaData?.certificates?.complianceCsid?.exists && zatcaData?.certificates?.complianceCsid?.expiresAt ? (
                  <>
                    <span className="text-3xl font-bold font-mono text-brand-text-primary">
                      {ccsidCountdown.days > 0 ? `${ccsidCountdown.days}d ` : ""}{ccsidCountdown.hours}h {ccsidCountdown.minutes}m {ccsidCountdown.seconds}s
                    </span>
                    <span className="text-xs text-brand-text-secondary font-semibold">remaining</span>
                  </>
                ) : (
                  <span className="text-lg font-bold font-mono text-slate-600">
                    {zatcaData?.metrics?.clearedInvoices ?? 0} Cleared / {zatcaData?.metrics?.pendingInvoices ?? 0} Pending / {zatcaData?.metrics?.rejectedInvoices ?? 0} Rejected
                  </span>
                )}
              </div>
              <p className="text-[11px] text-brand-text-secondary">
                {zatcaData?.egs?.simulationMode
                  ? "Local ZATCA Phase 2 cryptographic simulation is active. Set ZATCA_SIMULATION_MODE=false with valid Fatoora CSID credentials for production clearance."
                  : `Live ZATCA gateway connected (${zatcaData?.egs?.gatewayUrl || "Fatoora API"}).`}
              </p>
            </div>
          </div>

          {/* Rejected Invoices Monitor */}
          {Array.isArray(zatcaData?.rejectedInvoiceList) && zatcaData.rejectedInvoiceList.length > 0 && (
            <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-5 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-800 flex items-center gap-2">
                <AlertTriangle size={15} />
                ZATCA Rejected Invoices Requiring Action ({zatcaData.rejectedInvoiceList.length})
              </h3>
              <div className="space-y-2">
                {zatcaData.rejectedInvoiceList.map((rej: any) => (
                  <div key={rej.id} className="bg-white border border-rose-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-rose-700">{rej.code}</span>
                      <span className="text-slate-600 ml-2">{rej.clientName}</span>
                      <div className="text-[11px] text-rose-600 mt-0.5">{rej.zatcaError}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/finance/invoices/${rej.id}`)}
                      className="px-3 py-1 bg-rose-600 text-white rounded-lg font-bold text-[11px] hover:bg-rose-700 shrink-0"
                    >
                      Inspect Invoice
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Cryptographic Compliance Stamp Card */}
          <div className="bg-white border border-brand-border rounded-xl p-6 shadow-xs space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary flex items-center gap-2">
              <QrCode size={16} className="text-brand-purple" />
              Latest Cleared Invoice Cryptographic Stamp &amp; TLV Base64 QR Code
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
              <div className="flex flex-col items-center justify-center p-4 bg-slate-50 border border-brand-border rounded-xl">
                {qrCodeDataUrl ? (
                  <img src={qrCodeDataUrl} alt="ZATCA Phase 2 QR" className="w-40 h-40 border border-brand-border rounded-lg" />
                ) : (
                  <div className="w-40 h-40 bg-slate-100 flex items-center justify-center text-brand-text-secondary text-xs font-mono text-center p-2">
                    No cleared invoice QR yet
                  </div>
                )}
                <span className="text-[11px] font-mono text-brand-text-secondary mt-2">
                  ZATCA Phase 2 TLV Encoded
                </span>
              </div>

              <div className="md:col-span-2 space-y-3">
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-brand-text-secondary">
                    ZATCA Cryptographic Invoice Hash (SHA-256)
                  </span>
                  <div className="flex items-center gap-2">
                    <code className="text-xs font-mono font-bold text-slate-800 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 block truncate flex-1">
                      {zatcaData?.lastClearedInvoice?.zatcaInvoiceHash || "No cleared invoice recorded yet"}
                    </code>
                    {zatcaData?.lastClearedInvoice?.zatcaInvoiceHash && (
                      <button
                        onClick={() => handleCopy(zatcaData.lastClearedInvoice.zatcaInvoiceHash, "hash")}
                        className="p-2 border border-brand-border rounded-lg bg-white hover:bg-slate-50 text-xs font-bold text-brand-purple"
                      >
                        {copiedField === "hash" ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-brand-text-secondary">
                    Cryptographic UUID
                  </span>
                  <div className="flex items-center gap-2">
                    <code className="text-xs font-mono font-bold text-slate-800 bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200 block truncate flex-1">
                      {zatcaData?.lastClearedInvoice?.zatcaUuid || "No cleared invoice recorded yet"}
                    </code>
                    {zatcaData?.lastClearedInvoice?.zatcaUuid && (
                      <button
                        onClick={() => handleCopy(zatcaData.lastClearedInvoice.zatcaUuid, "uuid")}
                        className="p-2 border border-brand-border rounded-lg bg-white hover:bg-slate-50 text-xs font-bold text-brand-purple"
                      >
                        {copiedField === "uuid" ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                      </button>
                    )}
                  </div>
                </div>

                <div className={`p-3 border rounded-lg text-xs ${
                  zatcaData?.egs?.simulationMode
                    ? "bg-amber-50 border-amber-200 text-amber-900"
                    : "bg-emerald-50 border-emerald-100 text-emerald-800"
                }`}>
                  <strong>EGS Telemetry Status:</strong>{" "}
                  {zatcaData?.egs?.simulationMode
                    ? "Running in Simulation Mode (local cryptographic signing & TLV QR generation). Production CSID onboarding is required before live ZATCA submission."
                    : `Connected to ZATCA ${zatcaData?.egs?.environment || "production"} gateway (${zatcaData?.egs?.status}).`}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. Tab 4: System Settings */}
      {currentTab === "settings" && (
        <div className="bg-white border border-brand-border rounded-xl p-6 shadow-sm space-y-6">
          <div className="border-b border-brand-border pb-4">
            <h2 className="text-base font-bold text-brand-text-primary">
              Global System Parameters & Statutory Corporate Identity
            </h2>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Maintain regulatory identifiers, currency standards, and immutable audit retention configurations.
            </p>
          </div>

          <form onSubmit={handleSaveSettings} className="space-y-6">
            {/* Section 1: Corporate Identity */}
            <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">1</span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                  Corporate Identity & Statutory Registration
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Legal Enterprise Name
                  </label>
                  <input
                    type="text"
                    required
                    value={settings.companyName || "Gulf Contracting & Manpower Co. (AMOAGC)"}
                    onChange={(e) => setSettings({ ...settings, companyName: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Commercial Registration (CR)
                  </label>
                  <input
                    type="text"
                    required
                    value={settings.crNumber || settings.companyCr || ""}
                    onChange={(e) => setSettings({ ...settings, crNumber: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    ZATCA VAT Registration Number (15-digit)
                  </label>
                  <input
                    type="text"
                    required
                    value={settings.vatRegistrationNumber || "310123456700003"}
                    onChange={(e) => setSettings({ ...settings, vatRegistrationNumber: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
              </div>
            </div>

            {/* Section 2: Financial & Tax Defaults */}
            <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">2</span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                  Financial & Tax Defaults
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Standard KSA VAT Rate (%)
                  </label>
                  <input
                    type="number"
                    value={settings.vatRate || 15}
                    onChange={(e) => setSettings({ ...settings, vatRate: parseFloat(e.target.value) || 15 })}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    System Base Currency
                  </label>
                  <input
                    type="text"
                    disabled
                    value="SAR (Saudi Riyal)"
                    className="w-full px-3.5 py-2.5 bg-slate-100 border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-secondary"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    Operating Hub Location
                  </label>
                  <input
                    type="text"
                    value={settings.branchLocation || "Yanbu Industrial City, KSA"}
                    onChange={(e) => setSettings({ ...settings, branchLocation: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Security & Audit Retention Rules */}
            <div className="bg-slate-50/50 rounded-xl border border-brand-border p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-brand-border/60 pb-3">
                <span className="w-6 h-6 rounded-full bg-brand-purple text-white text-xs font-bold flex items-center justify-center">3</span>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary">
                  Security, Audit Retention & Sequence Auto-Reset
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-brand-text-secondary uppercase tracking-wider">
                    SOCPA Statutory Audit Retention (Days)
                  </label>
                  <input
                    type="number"
                    value={settings.auditRetentionDays || 365}
                    onChange={(e) => setSettings({ ...settings, auditRetentionDays: parseInt(e.target.value) || 365 })}
                    className="w-full px-3.5 py-2.5 bg-white border border-brand-border rounded-lg text-xs font-mono font-bold text-brand-text-primary focus:ring-1 focus:ring-brand-purple"
                  />
                </div>

                <div className="flex items-center gap-3 pt-6">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-brand-text-primary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.numberingAutoReset !== false}
                      onChange={(e) => setSettings({ ...settings, numberingAutoReset: e.target.checked })}
                      className="w-4 h-4 text-brand-purple rounded border-brand-border focus:ring-brand-purple"
                    />
                    Enable Annual Auto-Reset for Numbering Engines (January 1st)
                  </label>
                </div>
              </div>
            </div>

            {/* Submit Bar */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-brand-border">
              <ActionButton
                type="submit"
                variant="primary"
                icon={Save}
                disabled={saving}
              >
                {saving ? "Saving Configuration..." : "Save System Settings"}
              </ActionButton>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

