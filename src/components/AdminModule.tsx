import {useSessionRole} from "../lib/roleContext";
import React, { useState, useEffect, useMemo } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { 
  ShieldCheck, Server, Database, Key, CheckCircle, RefreshCw, 
  AlertTriangle, FileText, Users, UserPlus, Settings2, ShieldAlert,
  Save, Eye, ArrowLeft, Trash2, Edit2, Clock, CheckCircle2, QrCode,
  Copy, Check, Sparkles, Shield, ExternalLink, Zap, Info, Lock,
  Building2, Hash, FileCheck, Layers, ChevronRight, Plus, Cpu, Play,
  DollarSign, Receipt, AlertCircle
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
  ConfirmModal,
  WorkflowStepper, 
  WorkflowStep, 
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
  const [reseeding, setReseeding] = useState(false);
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
    password: "Password123!"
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

  // Simulation & Pipeline Inspector State
  const [runningSimulation, setRunningSimulation] = useState(false);
  const [pruningSimulation, setPruningSimulation] = useState(false);
  const [confirmPruneOpen, setConfirmPruneOpen] = useState(false);
  const [simulationResult, setSimulationResult] = useState<any | null>(null);
  const [simulationQrUrl, setSimulationQrUrl] = useState<string | null>(null);

  const activeRole = useSessionRole();

  // Route to active tab mapping
  const path = location.pathname;
  const currentTab = useMemo(() => {
    if (path.includes("/simulator") || path.includes("/uat")) return "simulator";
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
    if (!newUser.name.trim() || !newUser.email.trim()) {
      setFormError("Name and Email are required to register a system user.");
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
          password: newUser.password || "Password123!"
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        setFormError(errData.error || "Failed to create user");
        return;
      }
      
      setFormSuccess(`User ${newUser.name} (${newUser.email}) registered successfully with role ${newUser.role}.`);
      setNewUser({ name: "", email: "", role: "Project Manager", status: "ACTIVE", department: "Operations", password: "Password123!" });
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
    const numericVat = Number(settings.vatRate ?? 0.15);
    const normalizedVatRate = Number.isFinite(numericVat)
      ? numericVat > 1 ? Number((numericVat / 100).toFixed(4)) : numericVat
      : 0.15;
    try {
      const saved=await axios.put("/api/admin/settings", {
        ...settings,
        vatRate: normalizedVatRate,
        defaultCurrency: "SAR"
      }, {
        headers: { "x-user-role": activeRole }
      });
      if(saved.status===202){
        setSettings(saved.data.settings);
        setFormSuccess("Payroll change pending independent approval. Other edits were not applied.");
        return;
      }
      setSettings(saved.data.settings);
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

  const handleRunSimulation = async () => {
    setRunningSimulation(true);
    setFormError(null);
    setFormSuccess(null);
    try {
      const res = await axios.post("/api/admin/simulate-pipeline", {}, {
        headers: { "x-user-role": activeRole }
      });
      if (res.data?.success) {
        setSimulationResult(res.data);
        if (res.data?.zatca?.qrCode) {
          try {
            const url = await QRCode.toDataURL(res.data.zatca.qrCode, {
              width: 180,
              margin: 1,
              color: { dark: "#0f172a", light: "#ffffff" }
            });
            setSimulationQrUrl(url);
          } catch (qrErr) {
            console.warn("QR generation error:", qrErr);
          }
        }
        setFormSuccess(`Simulation Run ID ${res.data.runId} executed successfully in ${res.data.durationMs}ms across all 5 stages!`);
      }
    } catch (err: any) {
      setFormError(err.response?.data?.message || err.response?.data?.error || "Failed to execute simulation pipeline.");
    } finally {
      setRunningSimulation(false);
    }
  };

  const handlePruneSimulation = () => {
    if (!simulationResult?.runId) return;
    setConfirmPruneOpen(true);
  };

  const executePruneSimulation = async () => {
    if (!simulationResult?.runId) return;
    setConfirmPruneOpen(false);
    setPruningSimulation(true);
    setFormError(null);
    try {
      const res = await axios.delete(`/api/admin/simulate-pipeline/${simulationResult.runId}`, {
        headers: { "x-user-role": activeRole }
      });
      if (res.data?.success) {
        setFormSuccess(`Successfully pruned simulation test records for Run ID ${simulationResult.runId}.`);
        setSimulationResult(null);
        setSimulationQrUrl(null);
      }
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to prune simulation records.");
    } finally {
      setPruningSimulation(false);
    }
  };

  const simulationWorkflowSteps: WorkflowStep[] = [
    {
      id: "stage-1",
      stepNumber: 1,
      label: "Commercial Intake",
      subtitle: simulationResult 
        ? `${simulationResult.entities.client.code} • ${simulationResult.entities.contract.code}`
        : "Client, RFQ, Proposal, Contract",
      state: simulationResult ? "completed" : runningSimulation ? "current" : "upcoming"
    },
    {
      id: "stage-2",
      stepNumber: 2,
      label: "Scope Routing & Project WBS",
      subtitle: simulationResult 
        ? `${simulationResult.entities.project.code} • ${simulationResult.entities.milestone.code}`
        : "Operations Scope, PRJ, Milestones, Stages",
      state: simulationResult ? "completed" : runningSimulation ? "current" : "upcoming"
    },
    {
      id: "stage-3",
      stepNumber: 3,
      label: "Resource Allocation & Fleet",
      subtitle: simulationResult 
        ? `${simulationResult.entities.equipment.code} • ${simulationResult.entities.invoiceRequest.code}`
        : "100-Ton Crane, Usage, IRR, Claim",
      state: simulationResult ? "completed" : runningSimulation ? "current" : "upcoming"
    },
    {
      id: "stage-4",
      stepNumber: 4,
      label: "ZATCA Phase 2 Clearance",
      subtitle: simulationResult 
        ? `${simulationResult.entities.invoice.code} • TLV QR Verified`
        : "Cryptographic UUID, SHA-256, TLV Base64",
      state: simulationResult ? "completed" : runningSimulation ? "current" : "upcoming"
    },
    {
      id: "stage-5",
      stepNumber: 5,
      label: "Payment Settlement & AR",
      subtitle: simulationResult 
        ? `${simulationResult.entities.payment.code} • AR Balance: SAR 0.00`
        : "Riyad Bank Wire, Reconciliation, PAID",
      state: simulationResult ? "completed" : runningSimulation ? "current" : "upcoming"
    }
  ];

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
          {currentTab === "simulator" ? (
            <PageBreadcrumb items={[
              { label: "System & Governance" },
              { label: "Master Admin Console", href: "/admin/users" },
              { label: "Pipeline Simulator & UAT" }
            ]} />
          ) : (
            <PageBreadcrumb items={[
              { label: "System & Governance" },
              { label: "Master Admin Console" }
            ]} />
          )}
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              {currentTab === "simulator" ? <Cpu size={18} /> : <ShieldCheck size={18} />}
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                {currentTab === "simulator" ? "Pipeline Simulator & UAT Console" : "Master Admin Console"}
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {currentTab === "simulator" 
                  ? "Automated end-to-end operational lifecycle verification in Yanbu: Commercial Intake → Project Execution → Resource Mobilization → ZATCA Phase 2 Clearance → AR Settlement."
                  : "Role-based security administration, autonomous document sequence engines, and ZATCA Phase 2 EGS telemetry."}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {currentTab === "simulator" ? (
            <>
              {simulationResult && (
                <ActionButton
                  variant="danger"
                  icon={Trash2}
                  onClick={handlePruneSimulation}
                  disabled={pruningSimulation || runningSimulation}
                  loading={pruningSimulation}
                >
                  {pruningSimulation ? "Pruning..." : "Prune Simulation Test Records"}
                </ActionButton>
              )}
              <ActionButton
                variant="primary"
                icon={Sparkles}
                onClick={handleRunSimulation}
                disabled={runningSimulation || pruningSimulation}
                loading={runningSimulation}
              >
                {runningSimulation ? "Executing 5-Stage Simulation..." : "Run End-to-End Yanbu Simulation"}
              </ActionButton>
            </>
          ) : (
            <>
              <ActionButton
                variant="outline"
                icon={Database}
                loading={reseeding}
                disabled={reseeding}
                onClick={async () => {
                  setFormError(null);
                  setFormSuccess(null);
                  setReseeding(true);
                  try {
                    const res = await axios.post("/api/admin/reseed", {}, { headers: { "x-user-role": activeRole } });
                    const c = res.data?.counts;
                    setFormSuccess(
                      c
                        ? `Database seeded successfully: ${c.clients} clients, ${c.contracts} contracts, ${c.projects} projects, ${c.workers} workers, ${c.equipment} fleet assets, ${c.invoices} invoices.`
                        : "All ERP modules seeded successfully."
                    );
                    await handleRefresh();
                  } catch (err: any) {
                    setFormError(err.response?.data?.error || "Failed to seed demo database.");
                  } finally {
                    setReseeding(false);
                  }
                }}
              >
                {reseeding ? "Seeding Modules..." : "Seed All Demo Modules"}
              </ActionButton>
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
            </>
          )}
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
        <button
          onClick={() => navigate("/admin/simulator")}
          className={clsx(
            "px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap",
            currentTab === "simulator" ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" : "text-slate-600 hover:text-slate-900"
          )}
        >
          <Sparkles size={14} className="text-brand-purple" />
          Pipeline Simulator & UAT
        </button>
      </div>

      <FormError message={formError} />
      <FormSuccess message={formSuccess} />

      {/* 3. 4-Card KPI SummaryCardGrid for Standard Admin Tabs */}
      {currentTab !== "simulator" && (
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
                        Initial Temporary Password
                      </label>
                      <input
                        type="password"
                        placeholder="Default: Password123!"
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
            <fieldset className="rounded-xl border p-5 grid gap-3 sm:grid-cols-2">
              <legend>Payroll rules · requires HR/legal sign-off</legend>
              {Object.entries({payrollOvertimeDivisorHours:"Overtime divisor",payrollDeductionCapPct:"Deduction cap (%)",payrollRamadanStart:"Ramadan start",payrollRamadanEnd:"Ramadan end",payrollRamadanReducedHoursPerDay:"Ramadan hours",payrollSickPeriodStart:"Sick period start",payrollSickPeriodEnd:"Sick period end",payrollPenaltyAccountCode:"Penalty account",payrollApprovalReference:"HR/legal approval reference"}).map(([key,label])=>
                <label key={key}>{label}<input className="block border p-2 rounded w-full" type={/Start|End/.test(key)?"date":"text"} value={(settings as any)[key]??""}
                  onChange={e=>setSettings({...settings,[key]:e.target.value||undefined})}/></label>)}
              {(settings as any).pendingPayrollPolicy && <div className="sm:col-span-2">
                <p>Pending payroll change</p><pre className="whitespace-pre-wrap break-all">{JSON.stringify((settings as any).pendingPayrollPolicy,null,2)}</pre>
                <button type="button" disabled={saving} className="border rounded p-2" onClick={async()=>{
                  setSaving(true); setFormError(null); setFormSuccess(null);
                  try {
                    const approved=await axios.put("/api/admin/settings",{payrollApprovalId:(settings as any).pendingPayrollPolicy.id});
                    setSettings(approved.data.settings); setFormSuccess("Payroll changes approved.");
                  } catch(e:any){setFormError(e.response?.data?.error||"Approval failed.");} finally {setSaving(false);}
                }}>Approve reviewed payroll change</button>
              </div>}
            </fieldset>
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
                    min={0}
                    max={100}
                    step="0.5"
                    value={
                      settings.vatRate !== undefined && settings.vatRate !== null
                        ? Number(settings.vatRate) <= 1
                          ? Number((Number(settings.vatRate) * 100).toFixed(2))
                          : Number(settings.vatRate)
                        : 15
                    }
                    onChange={(e) => {
                      const raw = parseFloat(e.target.value);
                      setSettings({
                        ...settings,
                        vatRate: Number.isFinite(raw) ? Number((raw / 100).toFixed(4)) : 0,
                      });
                    }}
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

      {/* 8. Tab 5: Pipeline Simulator & UAT Console */}
      {currentTab === "simulator" && (
        <div className="space-y-6">
          {/* Simulation Header Banner */}
          <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-2 max-w-3xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-100 text-[11px] font-semibold text-brand-purple">
                  <Sparkles size={13} className="text-brand-purple" />
                  <span>Yanbu Industrial Project Lifecycle Test Suite • Automated E2E Verification</span>
                </div>
                <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900">
                  Autonomous Project Lifecycle Simulator & Pipeline Inspector
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Executes a complete 5-stage corporate lifecycle in under 500ms: Commercial Intake (Client, RFQ, Proposal, Contract) → Scope Routing & Project WBS → Resource Mobilization (100-Ton Crane, Usage, Invoice Request) → Cryptographic ZATCA Phase 2 Clearance (TLV QR, SHA-256) → Settlement & AR Reconciliation (0.00 SAR Balance).
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                {simulationResult && (
                  <ActionButton
                    variant="danger"
                    icon={Trash2}
                    onClick={handlePruneSimulation}
                    disabled={pruningSimulation || runningSimulation}
                    loading={pruningSimulation}
                  >
                    {pruningSimulation ? "Pruning..." : "Prune Simulation Test Records"}
                  </ActionButton>
                )}
                <ActionButton
                  variant="primary"
                  icon={Sparkles}
                  onClick={handleRunSimulation}
                  disabled={runningSimulation || pruningSimulation}
                  loading={runningSimulation}
                >
                  {runningSimulation ? "Executing 5-Stage Simulation..." : "Run End-to-End Yanbu Simulation"}
                </ActionButton>
              </div>
            </div>
          </div>

          {/* Interactive 5-Step Pipeline Progress Stepper */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-primary flex items-center gap-2">
                <Cpu size={16} className="text-brand-purple" />
                5-Stage Yanbu Industrial Pipeline Verification Status
              </h3>
              {simulationResult ? (
                <span className="text-xs font-mono font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                  Run ID: {simulationResult.runId} • All 5 Stages Passed ({simulationResult.durationMs}ms)
                </span>
              ) : runningSimulation ? (
                <span className="text-xs font-mono font-bold text-brand-purple bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200 flex items-center gap-1.5 animate-pulse">
                  <RefreshCw size={12} className="animate-spin" /> Executing Pipeline...
                </span>
              ) : (
                <span className="text-xs font-semibold text-brand-text-secondary">
                  Ready to simulate
                </span>
              )}
            </div>

            <WorkflowStepper
              steps={simulationWorkflowSteps}
              title="End-to-End Enterprise Value Chain Stages"
            />
          </div>

          {/* Execution Progress Spinner Banner */}
          {runningSimulation && (
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-8 text-center space-y-3 animate-pulse">
              <div className="w-12 h-12 rounded-full bg-brand-purple text-white flex items-center justify-center mx-auto shadow-md">
                <RefreshCw size={24} className="animate-spin" />
              </div>
              <h4 className="text-sm font-bold text-indigo-950">
                Executing Automated Yanbu Industrial Project Pipeline...
              </h4>
              <p className="text-xs text-indigo-700 max-w-xl mx-auto">
                Provisioning client, RFQ, proposal, and contract; routing scope package to Operations; registering heavy crane asset; creating billing claims; executing cryptographic ZATCA Phase 2 clearance; and reconciling client wire payment.
              </p>
            </div>
          )}

          {/* Simulation Results View */}
          {simulationResult && (
            <div className="space-y-6">
              {/* 1. 4-Card SummaryCardGrid */}
              <SummaryCardGrid>
                <SummaryCard 
                  title="Execution Duration" 
                  value={`${simulationResult.durationMs} ms`} 
                  icon={Clock} 
                  color="purple" 
                />
                <SummaryCard 
                  title="Contract Value" 
                  value={`SAR ${simulationResult.financials.contractValue.toLocaleString(undefined, { minimumFractionDigits: 2 })}`} 
                  icon={FileCheck} 
                  color="blue" 
                />
                <SummaryCard 
                  title="Billed (15% VAT)" 
                  value={`SAR ${simulationResult.financials.totalBilledWithVat.toLocaleString(undefined, { minimumFractionDigits: 2 })}`} 
                  icon={Receipt} 
                  color="amber" 
                />
                <SummaryCard 
                  title="Accounts Receivable" 
                  value={`SAR ${simulationResult.financials.accountsReceivableOutstanding.toFixed(2)}`} 
                  icon={CheckCircle2} 
                  color="green" 
                />
              </SummaryCardGrid>

              {/* 2. Decoded ZATCA Phase 2 TLV Tags & QR Code Inspector */}
              <div className="bg-white border border-brand-border rounded-xl p-6 shadow-xs space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-brand-border pb-4">
                  <div>
                    <h3 className="text-sm font-bold text-brand-text-primary flex items-center gap-2">
                      <ShieldCheck size={18} className="text-emerald-600" />
                      Decoded ZATCA Phase 2 TLV Tags & Cryptographic Clearance
                    </h3>
                    <p className="text-xs text-brand-text-secondary mt-0.5">
                      Statutory electronic invoice clearance verified using TLV Tag-Length-Value Base64 parser.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                      ZATCA CLEARED
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-indigo-100 text-brand-purple border border-indigo-200">
                      TAGS 1-5 VERIFIED
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                  {/* Left: 5 Decoded TLV Tags */}
                  <div className="lg:col-span-2 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {/* Tag 1 */}
                      <div className="p-3.5 bg-slate-50 border border-brand-border rounded-lg space-y-1">
                        <span className="text-xs font-semibold text-slate-600 block">
                          TLV Tag 1: Seller Name
                        </span>
                        <span className="text-xs font-bold text-brand-text-primary block">
                          {simulationResult.zatca.decodedTags.tag1_seller}
                        </span>
                      </div>

                      {/* Tag 2 */}
                      <div className="p-3.5 bg-slate-50 border border-brand-border rounded-lg space-y-1">
                        <span className="text-xs font-semibold text-slate-600 block">
                          TLV Tag 2: VAT Registration TIN
                        </span>
                        <span className="text-xs font-mono font-bold text-brand-purple block">
                          {simulationResult.zatca.decodedTags.tag2_vatNumber}
                        </span>
                      </div>

                      {/* Tag 3 */}
                      <div className="p-3.5 bg-slate-50 border border-brand-border rounded-lg space-y-1">
                        <span className="text-xs font-semibold text-slate-600 block">
                          TLV Tag 3: Clearance Timestamp
                        </span>
                        <span className="text-xs font-mono font-bold text-brand-text-primary block">
                          {simulationResult.zatca.decodedTags.tag3_timestamp}
                        </span>
                      </div>

                      {/* Tag 4 */}
                      <div className="p-3.5 bg-slate-50 border border-brand-border rounded-lg space-y-1">
                        <span className="text-xs font-semibold text-slate-600 block">
                          TLV Tag 4: Invoice Total (with VAT)
                        </span>
                        <span className="text-xs font-mono font-bold text-emerald-700 block">
                          SAR {parseFloat(simulationResult.zatca.decodedTags.tag4_totalWithVat).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      </div>

                      {/* Tag 5 */}
                      <div className="p-3.5 bg-slate-50 border border-brand-border rounded-lg space-y-1 sm:col-span-2">
                        <span className="text-xs font-semibold text-slate-600 block">
                          TLV Tag 5: Total 15% VAT Amount
                        </span>
                        <span className="text-xs font-mono font-bold text-amber-700 block">
                          SAR {parseFloat(simulationResult.zatca.decodedTags.tag5_vatAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>

                    {/* Cryptographic Security Tokens */}
                    <div className="p-4 bg-slate-900 text-slate-200 rounded-xl space-y-2.5 font-mono text-xs">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                        <span className="text-[11px] uppercase font-bold text-slate-400">ZATCA Cryptographic Clearance Tokens</span>
                        <span className="text-[11px] text-emerald-400 font-bold">ECDSA secp256k1 Signed</span>
                      </div>

                      <div>
                        <span className="text-slate-400 text-[11px] block">Cryptographic UUID:</span>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-indigo-300 font-bold truncate">{simulationResult.zatca.uuid}</span>
                          <button
                            onClick={() => handleCopy(simulationResult.zatca.uuid, "uuid")}
                            className="text-slate-400 hover:text-white shrink-0 p-1"
                            title="Copy UUID"
                          >
                            {copiedField === "uuid" ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <span className="text-slate-400 text-[11px] block">Invoice SHA-256 Hash:</span>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-amber-300 truncate">{simulationResult.zatca.invoiceHash}</span>
                          <button
                            onClick={() => handleCopy(simulationResult.zatca.invoiceHash, "hash")}
                            className="text-slate-400 hover:text-white shrink-0 p-1"
                            title="Copy Hash"
                          >
                            {copiedField === "hash" ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right: QR Code Visual Preview */}
                  <div className="flex flex-col items-center justify-center p-6 bg-slate-50 border border-brand-border rounded-xl text-center space-y-3">
                    <span className="text-xs font-bold text-brand-text-primary">
                      Phase 2 QR Code Preview
                    </span>
                    {simulationQrUrl ? (
                      <div className="p-2.5 bg-white rounded-xl border border-brand-border shadow-xs">
                        <img 
                          src={simulationQrUrl} 
                          alt="ZATCA Phase 2 QR Code" 
                          className="w-40 h-40 object-contain mx-auto" 
                        />
                      </div>
                    ) : (
                      <div className="w-40 h-40 bg-slate-200 rounded-xl flex items-center justify-center text-slate-400">
                        <QrCode size={48} />
                      </div>
                    )}
                    <div className="text-[11px] text-brand-text-secondary max-w-[200px]">
                      Scannable via ZATCA official Fatoorah validator application.
                    </div>
                    {simulationResult.zatca.qrCode && (
                      <button
                        onClick={() => handleCopy(simulationResult.zatca.qrCode, "qr")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-brand-border bg-white text-xs font-bold text-brand-text-primary hover:bg-slate-50 cursor-pointer"
                      >
                        {copiedField === "qr" ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                        <span>{copiedField === "qr" ? "Copied Base64" : "Copy TLV Base64"}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 3. Created Simulation Records Matrix & Direct Jump Links */}
              <div className="bg-white border border-brand-border rounded-xl p-6 shadow-xs space-y-5">
                <div className="flex items-center justify-between border-b border-brand-border pb-4">
                  <div>
                    <h3 className="text-sm font-bold text-brand-text-primary flex items-center gap-2">
                      <Layers size={18} className="text-brand-purple" />
                      Created Simulation Records Matrix & Live Jump Links
                    </h3>
                    <p className="text-xs text-brand-text-secondary mt-0.5">
                      Direct deep-links into the active ERP database records created during this simulation run.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-bold text-brand-text-secondary">
                    14 Entities Provisioned
                  </span>
                </div>

                {/* 4 Jump Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div 
                    onClick={() => navigate(`/clients/${simulationResult.entities.client.id}`)}
                    className="p-4 bg-slate-50 hover:bg-indigo-50/60 border border-brand-border hover:border-brand-purple/40 rounded-xl transition-all cursor-pointer group space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-brand-purple uppercase">Stage 1 • Client</span>
                      <ExternalLink size={14} className="text-brand-text-secondary group-hover:text-brand-purple" />
                    </div>
                    <div className="font-bold text-xs text-brand-text-primary truncate">
                      {simulationResult.entities.client.name}
                    </div>
                    <div className="text-[11px] font-mono text-brand-text-secondary">
                      {simulationResult.entities.client.code}
                    </div>
                  </div>

                  <div 
                    onClick={() => navigate(`/contracts/${simulationResult.entities.contract.id}`)}
                    className="p-4 bg-slate-50 hover:bg-indigo-50/60 border border-brand-border hover:border-brand-purple/40 rounded-xl transition-all cursor-pointer group space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-blue-600 uppercase">Stage 1 • Contract</span>
                      <ExternalLink size={14} className="text-brand-text-secondary group-hover:text-brand-purple" />
                    </div>
                    <div className="font-bold text-xs text-brand-text-primary truncate">
                      {simulationResult.entities.contract.title}
                    </div>
                    <div className="text-[11px] font-mono text-brand-text-secondary">
                      {simulationResult.entities.contract.code} (SAR {simulationResult.entities.contract.value.toLocaleString()})
                    </div>
                  </div>

                  <div 
                    onClick={() => navigate(`/projects/${simulationResult.entities.project.id}`)}
                    className="p-4 bg-slate-50 hover:bg-indigo-50/60 border border-brand-border hover:border-brand-purple/40 rounded-xl transition-all cursor-pointer group space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-amber-600 uppercase">Stage 2 • Project</span>
                      <ExternalLink size={14} className="text-brand-text-secondary group-hover:text-brand-purple" />
                    </div>
                    <div className="font-bold text-xs text-brand-text-primary truncate">
                      {simulationResult.entities.project.title}
                    </div>
                    <div className="text-[11px] font-mono text-brand-text-secondary">
                      {simulationResult.entities.project.code} ({simulationResult.entities.project.site})
                    </div>
                  </div>

                  <div 
                    onClick={() => navigate(`/finance/invoices/${simulationResult.entities.invoice.id}`)}
                    className="p-4 bg-slate-50 hover:bg-indigo-50/60 border border-brand-border hover:border-brand-purple/40 rounded-xl transition-all cursor-pointer group space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-emerald-600 uppercase">Stage 4 • Tax Invoice</span>
                      <ExternalLink size={14} className="text-brand-text-secondary group-hover:text-brand-purple" />
                    </div>
                    <div className="font-bold text-xs text-brand-text-primary truncate">
                      Tax Invoice {simulationResult.entities.invoice.code}
                    </div>
                    <div className="text-[11px] font-mono text-brand-text-secondary">
                      SAR {simulationResult.entities.invoice.amount.toLocaleString()} (Status: {simulationResult.entities.invoice.status})
                    </div>
                  </div>
                </div>

                {/* Complete Lifecycle Entity Table */}
                <div className="overflow-x-auto border border-brand-border rounded-xl">
                  <table className="w-full text-start border-collapse">
                    <thead>
                      <tr className="bg-slate-50/90 border-b border-brand-border">
                        <th className="px-5 py-3 text-[11px] font-semibold text-brand-text-secondary uppercase">Pipeline Stage</th>
                        <th className="px-5 py-3 text-[11px] font-semibold text-brand-text-secondary uppercase">Entity Class</th>
                        <th className="px-5 py-3 text-[11px] font-semibold text-brand-text-secondary uppercase">Record Code</th>
                        <th className="px-5 py-3 text-[11px] font-semibold text-brand-text-secondary uppercase">Operational Specification</th>
                        <th className="px-5 py-3 text-[11px] font-semibold text-brand-text-secondary uppercase">Financial Value</th>
                        <th className="px-5 py-3 text-[11px] font-semibold text-brand-text-secondary uppercase">Verification Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-brand-purple">Stage 1</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Corporate Client</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.client.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">{simulationResult.entities.client.name} (CR: 2050012345)</td>
                        <td className="px-5 py-3 font-mono">Credit: SAR 1,000,000</td>
                        <td className="px-5 py-3"><StatusBadge status="ACTIVE" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-brand-purple">Stage 1</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Commercial RFQ</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.rfq.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">{simulationResult.entities.rfq.title}</td>
                        <td className="px-5 py-3 font-mono text-slate-400">—</td>
                        <td className="px-5 py-3"><StatusBadge status="ACCEPTED" variant="info" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-brand-purple">Stage 1</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Commercial Proposal</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.proposal.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">{simulationResult.entities.proposal.title}</td>
                        <td className="px-5 py-3 font-mono font-bold">SAR {simulationResult.entities.proposal.value.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="APPROVED" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-brand-purple">Stage 1</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Master Contract</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.contract.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">Binding EPC Service Contract (Yanbu)</td>
                        <td className="px-5 py-3 font-mono font-bold">SAR {simulationResult.entities.contract.value.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="ACTIVE" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-blue-600">Stage 2</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Scope Route</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">ROUTED</td>
                        <td className="px-5 py-3 text-brand-text-secondary">Category: {simulationResult.entities.scopeRoute.category}</td>
                        <td className="px-5 py-3 font-mono font-bold">SAR {simulationResult.entities.scopeRoute.value.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="ASSIGNED" variant="purple" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-blue-600">Stage 2</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Operational Project</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.project.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">{simulationResult.entities.project.title} • {simulationResult.entities.project.site}</td>
                        <td className="px-5 py-3 font-mono font-bold">SAR 350,000</td>
                        <td className="px-5 py-3"><StatusBadge status="ACTIVE" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-blue-600">Stage 2</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Project Milestone</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.milestone.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">{simulationResult.entities.milestone.name} (30% Weight)</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-purple">SAR {simulationResult.entities.milestone.value.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="COMPLETED" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-blue-600">Stage 2</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Milestone Stage</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.stage.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">{simulationResult.entities.stage.name}</td>
                        <td className="px-5 py-3 font-mono text-slate-500">Billing Eligible</td>
                        <td className="px-5 py-3"><StatusBadge status="COMPLETED" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-amber-600">Stage 3</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Heavy Equipment</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.equipment.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">{simulationResult.entities.equipment.name}</td>
                        <td className="px-5 py-3 font-mono">SAR 3,500 / day</td>
                        <td className="px-5 py-3"><StatusBadge status="ASSIGNED" variant="purple" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-amber-600">Stage 3</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Fleet Daily Usage</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.usageLog.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">10 Operating Hours • Rigging & Foundation Positioning</td>
                        <td className="px-5 py-3 font-mono font-bold">SAR {simulationResult.entities.usageLog.cost.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="APPROVED" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-amber-600">Stage 3</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">InvoiceReadyRecord</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.invoiceReadyRecord.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">Project Milestone Billing Source</td>
                        <td className="px-5 py-3 font-mono font-bold">SAR 120,750</td>
                        <td className="px-5 py-3"><StatusBadge status="PROCESSED" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-amber-600">Stage 3</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Invoice Request</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.invoiceRequest.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">Milestone Progress Billing Request with 15% VAT</td>
                        <td className="px-5 py-3 font-mono font-bold text-amber-700">SAR {simulationResult.entities.invoiceRequest.amount.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="APPROVED" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-emerald-600">Stage 4</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Finance Invoice</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.invoice.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">ZATCA Tax Invoice • Base: SAR 105,000 + 15% VAT: SAR 15,750</td>
                        <td className="px-5 py-3 font-mono font-bold text-emerald-700">SAR {simulationResult.entities.invoice.amount.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="CLEARED" variant="success" /></td>
                      </tr>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-emerald-600">Stage 5</td>
                        <td className="px-5 py-3 font-semibold text-brand-text-primary">Client Wire Settlement</td>
                        <td className="px-5 py-3 font-mono font-bold text-brand-text-primary">{simulationResult.entities.payment.code}</td>
                        <td className="px-5 py-3 text-brand-text-secondary">Riyad Bank (Operating Account) • Full AR Settlement</td>
                        <td className="px-5 py-3 font-mono font-bold text-emerald-700">SAR {simulationResult.entities.payment.amount.toLocaleString()}</td>
                        <td className="px-5 py-3"><StatusBadge status="PAID" variant="success" /></td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Bottom Prune Action Button */}
                <div className="flex items-center justify-between pt-3 border-t border-brand-border">
                  <div className="text-xs text-brand-text-secondary">
                    Run ID <span className="font-mono font-bold text-brand-text-primary">{simulationResult.runId}</span> can be pruned cleanly at any time to preserve database hygiene.
                  </div>
                  <ActionButton
                    variant="danger"
                    icon={Trash2}
                    onClick={handlePruneSimulation}
                    disabled={pruningSimulation}
                    loading={pruningSimulation}
                  >
                    {pruningSimulation ? "Pruning Records..." : "Prune Simulation Test Records"}
                  </ActionButton>
                </div>
              </div>
            </div>
          )}

          {/* Empty State when no simulation run yet */}
          {!simulationResult && !runningSimulation && (
            <EmptyState
              icon={Sparkles}
              title="No Simulation Run in Current Session"
              description="Execute the automated Yanbu end-to-end industrial lifecycle test to programmatically provision client, contract, project WBS, heavy crane usage, invoice request, cryptographically cleared ZATCA Phase 2 invoice with TLV QR, and Riyad Bank payment reconciliation."
              action={
                <ActionButton
                  variant="primary"
                  icon={Play}
                  onClick={handleRunSimulation}
                  disabled={runningSimulation}
                  className="mt-2"
                >
                  Run End-to-End Yanbu Simulation
                </ActionButton>
              }
            />
          )}
        </div>
      )}
      <ConfirmModal
        open={confirmPruneOpen}
        onClose={() => setConfirmPruneOpen(false)}
        onConfirm={executePruneSimulation}
        title="Purge Simulation Records"
        message={simulationResult?.runId ? `Are you sure you want to prune and purge all test records generated for Run ID ${simulationResult.runId}? This action is irreversible.` : ""}
        confirmLabel="Purge Records"
        busy={pruningSimulation}
      />
    </div>
  );
}

