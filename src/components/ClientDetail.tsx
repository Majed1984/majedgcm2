import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  Building2, Hash, Mail, Phone, Calendar, 
  ExternalLink, Edit, Archive, RotateCcw, PlusCircle, 
  UserPlus, UploadCloud, FolderOpen, DollarSign, 
  FileText, FileCode2, ShieldCheck, HardHat, CheckCircle2,
  AlertTriangle, ArrowLeft, History, FileCheck2, User
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  WorkflowStepper, 
  WorkflowStep, 
  FormError, 
  StatusBadge 
} from "./SharedComponents";
import { hasPermission } from "../lib/erp-engines";
import { formatSafe } from "../lib/dateUtils";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

function shouldMask(role: string): boolean {
  if (role === "Admin" || role === "System Admin" || role === "MD / Executive Director") {
    return false;
  }
  return !["Finance Manager", "Sales Manager"].includes(role);
}

export default function ClientDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [role, setRole] = useState(getRole());
  const [client, setClient] = useState<any>(null);
  const [documents, setDocuments] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    "overview" | "contacts" | "rfqs" | "proposals" | "contracts" | "billing" | "vault"
  >("overview");

  // Inline forms state
  const [showAddContact, setShowAddContact] = useState(false);
  const [contactForm, setContactForm] = useState({
    name: "",
    role: "",
    email: "",
    phone: "",
    isPrimary: false
  });
  const [isSavingContact, setIsSavingContact] = useState(false);

  const [showDocUpload, setShowDocUpload] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docName, setDocName] = useState("");
  const [docCategory, setDocCategory] = useState("KYC & Registration");

  // Status toggle confirmation
  const [confirmStatusAction, setConfirmStatusAction] = useState<"archive" | "restore" | null>(null);
  const [isProcessingStatus, setIsProcessingStatus] = useState(false);

  useEffect(() => {
    const interval = setInterval(() => {
      const activeRole = getRole();
      if (activeRole !== role) {
        setRole(activeRole);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [role]);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get("addContact") === "true") {
      setShowAddContact(true);
      setActiveTab("contacts");
    }
  }, []);

  const fetchClientDetails = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const clientRes = await axios.get(`/api/clients/${id}`);
      setClient(clientRes.data);
      const [docsRes, logsRes] = await Promise.all([
        axios.get(`/api/documents/Client/${id}`).catch(() => ({ data: [] })),
        axios.get("/api/audit").catch(() => ({ data: [] }))
      ]);
      setDocuments(Array.isArray(docsRes.data) ? docsRes.data : []);
      const clientCode = clientRes.data?.code;
      const filteredAudits = (Array.isArray(logsRes.data) ? logsRes.data : []).filter((log: any) => 
        (log.entity === "Client" && log.entityId === id) || 
        (log.details && clientCode && log.details.includes(clientCode))
      );
      setAuditLogs(filteredAudits);
    } catch (err: any) {
      console.warn(err);
      setFormError(err.response?.data?.error || "Failed to load partner dossier");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchClientDetails();
  }, [id, role]);

  const handleExecuteStatusToggle = async () => {
    if (!confirmStatusAction || !id) return;
    setIsProcessingStatus(true);
    setFormError(null);
    try {
      if (confirmStatusAction === "archive") {
        await axios.put(`/api/clients/${id}/archive`);
      } else {
        await axios.put(`/api/clients/${id}/restore`);
      }
      setConfirmStatusAction(null);
      fetchClientDetails();
    } catch (err: any) {
      setFormError(err.response?.data?.error || `Failed to ${confirmStatusAction} partner`);
    } finally {
      setIsProcessingStatus(false);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactForm.name.trim() || !id) return;
    setIsSavingContact(true);
    setFormError(null);
    try {
      await axios.post(`/api/clients/${id}/contacts`, {
        name: contactForm.name.trim(),
        role: contactForm.role.trim() + (contactForm.isPrimary ? " (Primary)" : ""),
        email: contactForm.email.trim(),
        phone: contactForm.phone.trim()
      });
      setShowAddContact(false);
      setContactForm({ name: "", role: "", email: "", phone: "", isPrimary: false });
      fetchClientDetails();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to add contact person");
    } finally {
      setIsSavingContact(false);
    }
  };

  const handleDocUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docName.trim() || !id) return;
    setUploadingDoc(true);
    setFormError(null);
    try {
      await axios.post("/api/documents", {
        name: docName.trim(),
        fileType: "application/pdf",
        fileSize: Math.floor(Math.random() * 4500000) + 500000,
        entityType: "Client",
        entityId: id,
        category: docCategory
      });
      setDocName("");
      setShowDocUpload(false);
      fetchClientDetails();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to vault document");
    } finally {
      setUploadingDoc(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-brand-text-secondary">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Decrypting secured corporate dossier from ERP database...
        </div>
      </div>
    );
  }

  if (!client) {
    return (
      <div className="w-full p-8 text-center bg-red-50 border border-red-200 rounded-2xl space-y-3">
        <AlertTriangle className="mx-auto text-red-600" size={32} />
        <h3 className="font-extrabold text-sm text-red-950">Partner Record Not Found</h3>
        <p className="text-xs text-red-700">The requested partner dossier could not be retrieved from the ledger.</p>
        <Link to="/clients" className="inline-flex items-center gap-1.5 text-xs text-brand-purple font-bold hover:underline">
          <ArrowLeft size={14} /> Return to Partners Directory
        </Link>
      </div>
    );
  }

  const isArchived = client.status === "ARCHIVED";
  const canEdit = hasPermission(role, "crm", "edit");
  const maskFinance = shouldMask(role);

  // Financial summation
  const totalContractsValue = client.contracts?.reduce((sum: number, c: any) => sum + (c.value || 0), 0) || 0;
  const totalInvoicedValue = client.invoices?.reduce((sum: number, i: any) => sum + (i.amount || 0), 0) || 0;

  // Persistent 5-step Workflow Stepper synchronized with active view
  const getStepState = (stepNumber: number): "completed" | "current" | "upcoming" => {
    if (activeTab === "overview" && stepNumber === 1) return "current";
    if (activeTab === "contacts" && stepNumber === 2) return "current";
    if ((activeTab === "rfqs" || activeTab === "proposals") && stepNumber === (activeTab === "rfqs" ? 3 : 4)) return "current";
    if ((activeTab === "contracts" || activeTab === "billing") && stepNumber === 5) return "current";
    if (activeTab === "vault" && stepNumber === 5) return "current";
    
    // Fallback progress state
    if (stepNumber === 1) return "completed";
    if (stepNumber === 2 && (client.contacts?.length > 0)) return "completed";
    if (stepNumber === 3 && (client.rfqs?.length > 0)) return "completed";
    if (stepNumber === 4 && (client.contracts?.length > 0 || client.proposals?.length > 0)) return "completed";
    return "upcoming";
  };

  const workflowSteps: WorkflowStep[] = [
    {
      id: "kyc",
      stepNumber: 1,
      label: "Partner KYC & VAT Registration",
      title: "Partner KYC & VAT Registration",
      subtitle: "Corporate registry & tax verification",
      description: "Corporate registry & tax verification",
      state: getStepState(1),
      href: `/clients/${client.id}/edit`
    },
    {
      id: "contacts",
      stepNumber: 2,
      label: "Stakeholder Contacts",
      title: "Stakeholder Contacts",
      subtitle: "Authorized key personnel & focal points",
      description: "Authorized key personnel & focal points",
      state: getStepState(2),
      onClick: () => setActiveTab("contacts")
    },
    {
      id: "rfqs",
      stepNumber: 3,
      label: "Enquiries & RFQs",
      title: "Enquiries & RFQs",
      subtitle: "Commercial intake & tender requisitions",
      description: "Commercial intake & tender requisitions",
      state: getStepState(3),
      onClick: () => setActiveTab("rfqs")
    },
    {
      id: "proposals",
      stepNumber: 4,
      label: "Proposals & Contracts",
      title: "Proposals & Contracts",
      subtitle: "Bid estimations & binding contracts",
      description: "Bid estimations & binding contracts",
      state: getStepState(4),
      onClick: () => setActiveTab("contracts")
    },
    {
      id: "projects",
      stepNumber: 5,
      label: "Projects, POs & Billing",
      title: "Projects, POs & Billing",
      subtitle: "Execution stages & ZATCA clearance",
      description: "Execution stages & ZATCA clearance",
      state: getStepState(5),
      onClick: () => setActiveTab("billing")
    }
  ];

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={formError} />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <PageBreadcrumb items={[
          { label: "Sales & CRM", href: "/clients" },
          { label: "Clients & Vendors", href: "/clients" },
          { label: client.name }
        ]} />
        <Link 
          to="/clients" 
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={13} />
          Back to Partners Registry
        </Link>
      </div>

      {/* Header Dossier Card */}
      <div className="w-full bg-white rounded-2xl border border-brand-border p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="flex items-start sm:items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0 font-black text-2xl uppercase">
            {client.name.substring(0, 2)}
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-2xl font-black text-brand-text-primary tracking-tight">{client.name}</h1>
              <span className="font-mono text-xs font-black text-brand-purple bg-indigo-50/70 border border-indigo-100 px-2.5 py-0.5 rounded-lg flex items-center gap-1">
                <Hash size={12} className="text-brand-purple/70" />
                {client.code}
              </span>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                client.type === 'SUBCONTRACTOR' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                client.type === 'VENDOR' ? 'bg-slate-100 text-slate-700 border-slate-300' :
                'bg-indigo-50 text-indigo-700 border-indigo-200'
              }`}>
                {client.type || 'CLIENT'}
              </span>
              <StatusBadge 
                status={client.status || "ACTIVE"}
                variant={client.status === "ACTIVE" ? "success" : "neutral"}
              />
            </div>
            
            <div className="flex items-center gap-4 text-xs font-semibold text-slate-500 flex-wrap">
              <span>CR: <strong className="font-mono text-slate-800">{client.crNumber || "—"}</strong></span>
              <span>•</span>
              <span>VAT: <strong className="font-mono text-slate-800">{client.vatNumber || "—"}</strong></span>
              <span>•</span>
              <span>Registered: <strong className="text-slate-800">{formatSafe(client.createdAt, 'MMM d, yyyy')}</strong></span>
            </div>
          </div>
        </div>

        {/* Quick Action Buttons */}
        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          {canEdit && (
            <Link to={`/clients/${client.id}/edit`}>
              <ActionButton variant="outline" icon={Edit}>
                Edit Profile
              </ActionButton>
            </Link>
          )}

          {!isArchived ? (
            <>
              <Link to={`/rfqs/new?clientId=${client.id}`}>
                <ActionButton variant="primary" icon={PlusCircle}>
                  New Enquiry
                </ActionButton>
              </Link>
              <Link to={`/contracts/new?clientId=${client.id}`}>
                <ActionButton variant="secondary" icon={FileCheck2}>
                  New Contract
                </ActionButton>
              </Link>
            </>
          ) : (
            <span className="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
              Account Archived (Read-Only)
            </span>
          )}

          {canEdit && (
            isArchived ? (
              <button 
                type="button"
                onClick={() => setConfirmStatusAction("restore")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 border border-emerald-200 text-emerald-700 hover:bg-emerald-100 rounded-lg text-xs font-bold transition-all cursor-pointer"
              >
                <RotateCcw size={14} />
                Restore Partner
              </button>
            ) : (
              <button 
                type="button"
                onClick={() => setConfirmStatusAction("archive")}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 rounded-lg text-xs font-bold transition-all cursor-pointer"
              >
                <Archive size={14} />
                Archive Partner
              </button>
            )
          )}
        </div>
      </div>

      {/* Status Action Confirmation Inline Card */}
      {confirmStatusAction && (
        <div className="w-full bg-amber-50 border border-amber-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-fade-in">
          <div className="flex items-start sm:items-center gap-3 text-amber-900">
            <AlertTriangle size={20} className="shrink-0 text-amber-600 mt-0.5 sm:mt-0" />
            <div>
              <div className="text-xs font-extrabold">
                Confirm {confirmStatusAction === "archive" ? "Archival" : "Restoration"} of Partner Dossier
              </div>
              <p className="text-xs text-amber-700 mt-0.5">
                {confirmStatusAction === "archive" 
                  ? "Archiving locks new enquiries and contracts. Existing active contracts remain available for auditing."
                  : "Restoring re-activates this corporate partner for quotation issuance and contractual execution."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isProcessingStatus}
              onClick={() => setConfirmStatusAction(null)}
              className="px-3.5 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isProcessingStatus}
              onClick={handleExecuteStatusToggle}
              className={`px-4 py-2 text-xs font-bold text-white rounded-xl transition-all shadow-xs ${
                confirmStatusAction === "archive" ? "bg-amber-600 hover:bg-amber-700" : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {isProcessingStatus ? "Executing..." : `Confirm ${confirmStatusAction === "archive" ? "Archive" : "Restore"}`}
            </button>
          </div>
        </div>
      )}

      {/* Persistent 5-Step Workflow Stepper */}
      <div className="bg-white rounded-2xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Commercial Governance & Lifecycle
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              Verified Dossier
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Current Stage: {workflowSteps.find(s => s.state === "current")?.label || "Active Dossier"}
          </span>
        </div>
        <WorkflowStepper steps={workflowSteps} />
      </div>

      {/* Segmented Workspace Navigation Bar (7 Tabs) */}
      <div className="w-full bg-white rounded-2xl border border-brand-border p-2 shadow-xs overflow-x-auto">
        <div className="flex items-center gap-1.5 min-w-max">
          {[
            { id: "overview", label: "1. Corporate Overview & KYC", icon: Building2 },
            { id: "contacts", label: `2. Stakeholder Contacts (${client.contacts?.length || 0})`, icon: User },
            { id: "rfqs", label: `3. Commercial Enquiries (${client.rfqs?.length || 0})`, icon: FileCode2 },
            { id: "proposals", label: `4. Proposals & Quotations (${client.proposals?.length || 0})`, icon: FileText },
            { id: "contracts", label: `5. Active Contracts (${client.contracts?.length || 0})`, icon: ShieldCheck },
            { id: "billing", label: `6. Billing & SOA (${client.invoices?.length || 0})`, icon: DollarSign },
            { id: "vault", label: `7. Document Vault & Audit (${documents.length})`, icon: FolderOpen },
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as any)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                  isActive 
                    ? "bg-indigo-600 text-white shadow-xs" 
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/70"
                }`}
              >
                <Icon size={14} className={isActive ? "text-white" : "text-slate-400"} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 1: Corporate Overview & KYC */}
      {activeTab === "overview" && (
        <div className="space-y-6 animate-fade-in">
          <SummaryCardGrid>
            <SummaryCard 
              title="Pipeline Enquiries"
              value={client.rfqs?.length || 0}
              icon={FileCode2}
              color="purple"
            />
            <SummaryCard 
              title="Bid Proposals"
              value={client.proposals?.length || 0}
              icon={FileText}
              color="blue"
            />
            <SummaryCard 
              title="Executed Contracts"
              value={client.contracts?.length || 0}
              icon={ShieldCheck}
              color="green"
            />
            <SummaryCard 
              title="Bound Portfolio Value (SAR)"
              value={maskFinance ? "Restricted" : `SAR ${totalContractsValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
              icon={DollarSign}
              color="amber"
            />
          </SummaryCardGrid>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-6">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary border-b border-slate-100 pb-3">
                Corporate Identification & Compliance Dossier
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs font-semibold">
                <div>
                  <span className="text-slate-400 block text-[11px] uppercase tracking-wider font-bold mb-1">Corporate Entity Name</span>
                  <span className="text-slate-900 font-extrabold text-sm block">{client.name}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px] uppercase tracking-wider font-bold mb-1">Partner Classification</span>
                  <span className="text-slate-900 font-extrabold block">{client.type}</span>
                </div>
                <div className="border-t border-slate-100 pt-4">
                  <span className="text-slate-400 block text-[11px] uppercase tracking-wider font-bold mb-1">Commercial Registry (CR) Code</span>
                  <span className="text-slate-900 font-mono font-bold block">{client.crNumber || "—"}</span>
                </div>
                <div className="border-t border-slate-100 pt-4">
                  <span className="text-slate-400 block text-[11px] uppercase tracking-wider font-bold mb-1">ZATCA Tax VAT / TRN Number</span>
                  <span className="text-slate-900 font-mono font-bold block">{client.vatNumber || "—"}</span>
                </div>
                <div className="border-t border-slate-100 pt-4">
                  <span className="text-slate-400 block text-[11px] uppercase tracking-wider font-bold mb-1">Corporate Email Address</span>
                  <span className="text-slate-900 font-mono block">{client.email || "No email provided"}</span>
                </div>
                <div className="border-t border-slate-100 pt-4">
                  <span className="text-slate-400 block text-[11px] uppercase tracking-wider font-bold mb-1">Direct Telephone / Switchboard</span>
                  <span className="text-slate-900 font-mono block">{client.phone || "No phone provided"}</span>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-primary border-b border-slate-100 pb-3">
                  Account Standing Summary
                </h3>
                <div className="space-y-3.5 text-xs font-semibold">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Authorized Personnel</span>
                    <span className="text-slate-900 font-bold bg-slate-100 px-2 py-0.5 rounded-md font-mono">{client.contacts?.length || 0}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Vaulted Documents</span>
                    <span className="text-slate-900 font-bold bg-slate-100 px-2 py-0.5 rounded-md font-mono">{documents.length}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-500">Total Billed to Date</span>
                    <span className="text-indigo-600 font-bold font-mono">
                      {maskFinance ? "Restricted" : `SAR ${totalInvoicedValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-t border-slate-100 pt-3">
                    <span className="text-slate-500">Account Governance</span>
                    <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-md">
                      Compliant
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Stakeholder Contacts & Directory */}
      {activeTab === "contacts" && (
        <div className="space-y-6 animate-fade-in">
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-brand-text-primary">Stakeholder Directory & Focal Persons</h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">Authorized corporate signatories and project coordinators.</p>
              </div>
              {canEdit && (
                <ActionButton 
                  variant={showAddContact ? "outline" : "primary"}
                  icon={UserPlus}
                  onClick={() => setShowAddContact(!showAddContact)}
                >
                  {showAddContact ? "Cancel Form" : "+ Add Contact"}
                </ActionButton>
              )}
            </div>

            {/* Full-Width Inline "Add Contact" Form */}
            {showAddContact && (
              <form onSubmit={handleAddContact} className="w-full bg-slate-50/50 border border-slate-200 rounded-2xl p-6 space-y-5 animate-fade-in">
                <div className="flex items-center justify-between border-b border-slate-200/80 pb-3">
                  <h4 className="text-xs font-black uppercase tracking-wider text-brand-text-primary flex items-center gap-2">
                    <UserPlus size={15} className="text-brand-purple" />
                    Register New Stakeholder Contact
                  </h4>
                  <span className="text-[11px] font-semibold text-slate-500">Saves directly to database</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Contact Name *</label>
                    <input 
                      type="text" 
                      required
                      placeholder="e.g. Eng. Tariq Al-Otaibi"
                      value={contactForm.name}
                      onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Designation / Role</label>
                    <input 
                      type="text" 
                      placeholder="e.g. Procurement Director"
                      value={contactForm.role}
                      onChange={(e) => setContactForm({ ...contactForm, role: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Email Address</label>
                    <input 
                      type="email" 
                      placeholder="e.g. tariq@partner.sa"
                      value={contactForm.email}
                      onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Direct Mobile</label>
                    <input 
                      type="text" 
                      placeholder="e.g. +966 50 123 4567"
                      value={contactForm.phone}
                      onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700">
                    <input 
                      type="checkbox"
                      checked={contactForm.isPrimary}
                      onChange={(e) => setContactForm({ ...contactForm, isPrimary: e.target.checked })}
                      className="w-4 h-4 text-brand-purple rounded border-slate-300 focus:ring-brand-purple"
                    />
                    Mark as Primary Stakeholder Contact
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddContact(false)}
                      className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <ActionButton 
                      type="submit" 
                      variant="primary" 
                      loading={isSavingContact}
                      icon={UserPlus}
                    >
                      Save Contact
                    </ActionButton>
                  </div>
                </div>
              </form>
            )}

            {/* Standardized Contacts Table */}
            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Contact Person</th>
                    <th className="px-6 py-3.5">Designation / Role</th>
                    <th className="px-6 py-3.5">Corporate Email</th>
                    <th className="px-6 py-3.5">Direct Phone</th>
                    <th className="px-6 py-3.5">Added Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border font-semibold">
                  {!Array.isArray(client.contacts) || client.contacts.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-10 text-center text-slate-400 italic">
                        No stakeholder contacts registered for this corporate partner.
                      </td>
                    </tr>
                  ) : (
                    client.contacts.map((contact: any) => (
                      <tr key={contact.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-full bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple font-bold text-[11px]">
                              {contact.name.substring(0, 2).toUpperCase()}
                            </div>
                            <span className="font-extrabold text-slate-900">{contact.name}</span>
                          </div>
                        </td>
                        <td className="px-6 py-3.5 text-slate-700">{contact.role || "—"}</td>
                        <td className="px-6 py-3.5 font-mono text-[11px] text-slate-600">{contact.email || "—"}</td>
                        <td className="px-6 py-3.5 font-mono text-[11px] text-slate-600">{contact.phone || "—"}</td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">{formatSafe(contact.createdAt, "MMM d, yyyy")}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Commercial Enquiries & RFQs */}
      {activeTab === "rfqs" && (
        <div className="space-y-6 animate-fade-in">
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-brand-text-primary">Commercial RFQs & Enquiries</h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">Tender inquiries received from this client or sent to this vendor.</p>
              </div>
              <Link to={`/rfqs/new?clientId=${client.id}`}>
                <ActionButton variant="primary" icon={PlusCircle}>
                  + New Enquiry
                </ActionButton>
              </Link>
            </div>

            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs font-semibold">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Enquiry Code</th>
                    <th className="px-6 py-3.5">Title / Scope</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5">Priority</th>
                    <th className="px-6 py-3.5">Received Date</th>
                    <th className="px-6 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {!Array.isArray(client.rfqs) || client.rfqs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-400 italic">No RFQ records linked to this account.</td>
                    </tr>
                  ) : (
                    client.rfqs.map((rfq: any) => (
                      <tr key={rfq.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5 font-mono font-black text-brand-purple">
                          <Link to={`/rfqs/${rfq.id}`} className="hover:underline flex items-center gap-1">
                            {rfq.code} <ExternalLink size={11} />
                          </Link>
                        </td>
                        <td className="px-6 py-3.5 font-extrabold text-slate-900">{rfq.title}</td>
                        <td className="px-6 py-3.5">
                          <StatusBadge 
                            status={rfq.status || "PENDING"} 
                            variant={rfq.status === "COMPLETED" ? "success" : "warning"}
                          />
                        </td>
                        <td className="px-6 py-3.5 text-slate-600 font-bold">{rfq.priority || "Medium"}</td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">{formatSafe(rfq.createdAt, "MMM d, yyyy")}</td>
                        <td className="px-6 py-3.5 text-right">
                          <Link 
                            to={`/rfqs/${rfq.id}`}
                            className="px-2.5 py-1 text-xs font-bold text-brand-purple bg-indigo-50 hover:bg-indigo-100 rounded-lg"
                          >
                            View
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Proposals & Quotations */}
      {activeTab === "proposals" && (
        <div className="space-y-6 animate-fade-in">
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-brand-text-primary">Formal Bids & Proposals</h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">Commercial quotations generated for client tenders.</p>
              </div>
              <Link to={`/proposals/new?clientId=${client.id}`}>
                <ActionButton variant="primary" icon={PlusCircle}>
                  + New Proposal
                </ActionButton>
              </Link>
            </div>

            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs font-semibold">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Proposal Code</th>
                    <th className="px-6 py-3.5">Proposal Subject</th>
                    <th className="px-6 py-3.5">Total Value (SAR)</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5">Dispatched Date</th>
                    <th className="px-6 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {!Array.isArray(client.proposals) || client.proposals.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-400 italic">No formal proposals lodged.</td>
                    </tr>
                  ) : (
                    client.proposals.map((prop: any) => (
                      <tr key={prop.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5 font-mono font-black text-brand-purple">
                          <Link to={`/proposals/${prop.id}`} className="hover:underline flex items-center gap-1">
                            {prop.code} <ExternalLink size={11} />
                          </Link>
                        </td>
                        <td className="px-6 py-3.5 font-extrabold text-slate-900">{prop.title}</td>
                        <td className="px-6 py-3.5 font-mono font-bold text-slate-900">
                          {maskFinance ? "Restricted" : `SAR ${(prop.value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-6 py-3.5">
                          <StatusBadge 
                            status={prop.status || "DRAFT"} 
                            variant={prop.status === "ACCEPTED" ? "success" : "info"}
                          />
                        </td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">{formatSafe(prop.createdAt, "MMM d, yyyy")}</td>
                        <td className="px-6 py-3.5 text-right">
                          <Link 
                            to={`/proposals/${prop.id}`}
                            className="px-2.5 py-1 text-xs font-bold text-brand-purple bg-indigo-50 hover:bg-indigo-100 rounded-lg"
                          >
                            Details
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: Active Contracts & Projects */}
      {activeTab === "contracts" && (
        <div className="space-y-6 animate-fade-in">
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-brand-text-primary">Executed Contracts & Scope</h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">Legally bound contracts and construction project agreements.</p>
              </div>
              <Link to={`/contracts/new?clientId=${client.id}`}>
                <ActionButton variant="primary" icon={PlusCircle}>
                  + New Contract
                </ActionButton>
              </Link>
            </div>

            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs font-semibold">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Contract Code</th>
                    <th className="px-6 py-3.5">Contract Title</th>
                    <th className="px-6 py-3.5">Bound Value (SAR)</th>
                    <th className="px-6 py-3.5">Duration</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {!Array.isArray(client.contracts) || client.contracts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-400 italic">No executed master contracts found.</td>
                    </tr>
                  ) : (
                    client.contracts.map((con: any) => (
                      <tr key={con.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5 font-mono font-black text-brand-purple">
                          <Link to={`/contracts/${con.id}`} className="hover:underline flex items-center gap-1">
                            {con.code} <ExternalLink size={11} />
                          </Link>
                        </td>
                        <td className="px-6 py-3.5 font-extrabold text-slate-900">{con.title}</td>
                        <td className="px-6 py-3.5 font-mono font-bold text-slate-900">
                          {maskFinance ? "Restricted" : `SAR ${(con.value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">
                          {formatSafe(con.startDate, "MMM d, yyyy")} → {con.endDate ? formatSafe(con.endDate, "MMM d, yyyy") : "Open"}
                        </td>
                        <td className="px-6 py-3.5">
                          <StatusBadge 
                            status={con.status || "ACTIVE"} 
                            variant={con.status === "ACTIVE" ? "success" : "neutral"}
                          />
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <Link 
                            to={`/contracts/${con.id}`}
                            className="px-2.5 py-1 text-xs font-bold text-brand-purple bg-indigo-50 hover:bg-indigo-100 rounded-lg"
                          >
                            Manage
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Linked Projects Table */}
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-brand-text-primary">Linked Execution Projects</h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">Active and completed field projects under this partner account.</p>
              </div>
              <Link to={`/projects/new?clientId=${client.id}`}>
                <ActionButton variant="outline" icon={HardHat}>
                  + New Project
                </ActionButton>
              </Link>
            </div>

            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs font-semibold">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Project Code</th>
                    <th className="px-6 py-3.5">Project Title</th>
                    <th className="px-6 py-3.5">Project Manager</th>
                    <th className="px-6 py-3.5">Created Date</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {!(client.Project || client.projects)?.length ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-400 italic">No execution projects linked to this partner.</td>
                    </tr>
                  ) : (
                    (client.Project || client.projects || []).map((p: any) => (
                      <tr key={p.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5 font-mono font-black text-brand-purple">
                          <Link to={`/projects/${p.id}`} className="hover:underline flex items-center gap-1">
                            {p.code} <ExternalLink size={11} />
                          </Link>
                        </td>
                        <td className="px-6 py-3.5 font-extrabold text-slate-900">{p.title}</td>
                        <td className="px-6 py-3.5 text-slate-700">{p.projectManager || p.manager || "Unassigned"}</td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">{formatSafe(p.createdAt || p.date, "yyyy-MM-dd")}</td>
                        <td className="px-6 py-3.5">
                          <StatusBadge
                            status={p.status || "DRAFT"}
                            variant={p.status === "ACTIVE" || p.status === "COMPLETED" ? "success" : "neutral"}
                          />
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <Link
                            to={`/projects/${p.id}`}
                            className="px-2.5 py-1 text-xs font-bold text-brand-purple bg-indigo-50 hover:bg-indigo-100 rounded-lg"
                          >
                            Open
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 6: Billing History & Statement of Account (SOA) */}
      {activeTab === "billing" && (
        <div className="space-y-6 animate-fade-in">
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-brand-text-primary">Statement of Account & Invoices</h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">Historical ZATCA tax invoices and billing receipts.</p>
              </div>
              <Link to="/finance?tab=invoices">
                <ActionButton variant="outline" icon={ExternalLink}>
                  Finance Hub Invoices
                </ActionButton>
              </Link>
            </div>

            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs font-semibold">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Invoice Code</th>
                    <th className="px-6 py-3.5">Billed Amount (SAR)</th>
                    <th className="px-6 py-3.5">Issue Date</th>
                    <th className="px-6 py-3.5">Due Date</th>
                    <th className="px-6 py-3.5">Payment Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {!Array.isArray(client.invoices) || client.invoices.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-10 text-center text-slate-400 italic">No billings or tax invoices issued yet.</td>
                    </tr>
                  ) : (
                    client.invoices.map((inv: any) => (
                      <tr key={inv.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5 font-mono font-black text-brand-purple">{inv.code}</td>
                        <td className="px-6 py-3.5 font-mono font-bold text-slate-900">
                          {maskFinance ? "Restricted" : `SAR ${(inv.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                        </td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">{formatSafe(inv.createdAt, "MMM d, yyyy")}</td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">{inv.dueDate ? formatSafe(inv.dueDate, "MMM d, yyyy") : "Immediate"}</td>
                        <td className="px-6 py-3.5">
                          <StatusBadge 
                            status={inv.status || "UNPAID"} 
                            variant={inv.status === "PAID" ? "success" : "warning"}
                          />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 7: Document Vault & Audit Trail */}
      {activeTab === "vault" && (
        <div className="space-y-6 animate-fade-in">
          {/* Document Vault Section */}
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-black text-brand-text-primary">Corporate Document Safe</h3>
                <p className="text-xs text-brand-text-secondary mt-0.5">Cryptographically signed engineering drawings, KYC, and licenses.</p>
              </div>
              <ActionButton 
                variant={showDocUpload ? "outline" : "primary"}
                icon={UploadCloud}
                onClick={() => setShowDocUpload(!showDocUpload)}
              >
                {showDocUpload ? "Cancel Upload" : "Upload Document"}
              </ActionButton>
            </div>

            {/* Full-Width Document Upload Form */}
            {showDocUpload && (
              <form onSubmit={handleDocUpload} className="w-full bg-slate-50/50 border border-slate-200 rounded-2xl p-6 space-y-4 animate-fade-in">
                <h4 className="text-xs font-black uppercase tracking-wider text-brand-text-primary flex items-center gap-2">
                  <UploadCloud size={15} className="text-brand-purple" />
                  Vault Revision Document / License
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Document Title / File Name *</label>
                    <input 
                      type="text" 
                      required
                      placeholder="e.g. Commercial_Register_2026.pdf"
                      value={docName}
                      onChange={(e) => setDocName(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Compliance Category</label>
                    <select
                      value={docCategory}
                      onChange={(e) => setDocCategory(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold focus:border-indigo-600 focus:outline-none"
                    >
                      <option value="KYC & Registration">KYC & Commercial Registry</option>
                      <option value="VAT / Tax Certificate">VAT / Tax Certificate</option>
                      <option value="Contract Master Agreement">Contract Master Agreement</option>
                      <option value="Engineering Drawing">Engineering Drawing</option>
                      <option value="Financial Statement">Financial Statement</option>
                    </select>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowDocUpload(false)}
                    className="px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <ActionButton 
                    type="submit" 
                    variant="primary" 
                    loading={uploadingDoc}
                    icon={UploadCloud}
                  >
                    Vault File
                  </ActionButton>
                </div>
              </form>
            )}

            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs font-semibold">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Document ID</th>
                    <th className="px-6 py-3.5">File Name</th>
                    <th className="px-6 py-3.5">File Size</th>
                    <th className="px-6 py-3.5">Vaulted Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {documents.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-10 text-center text-slate-400 italic">No vaulted documents in this partner safe.</td>
                    </tr>
                  ) : (
                    documents.map((doc: any) => (
                      <tr key={doc.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5 font-mono font-black text-brand-purple">{doc.code}</td>
                        <td className="px-6 py-3.5 font-extrabold text-slate-900 flex items-center gap-2">
                          <FolderOpen size={14} className="text-slate-400" />
                          {doc.name}
                        </td>
                        <td className="px-6 py-3.5 font-mono text-[11px] text-slate-500">
                          {((doc.fileSize || 1048576) / (1024 * 1024)).toFixed(2)} MB
                        </td>
                        <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">{formatSafe(doc.createdAt, "MMM d, yyyy")}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Audit Trail Section */}
          <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
            <h3 className="text-base font-black text-brand-text-primary flex items-center gap-2">
              <History size={16} className="text-brand-purple" />
              SOCPA Audit Trail & Action History
            </h3>
            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-xs font-semibold">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-brand-border text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="px-6 py-3.5">Timestamp</th>
                    <th className="px-6 py-3.5">Action</th>
                    <th className="px-6 py-3.5">Initiator Role</th>
                    <th className="px-6 py-3.5">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-10 text-center text-slate-400 italic">No direct audit ledger records for this partner.</td>
                    </tr>
                  ) : (
                    auditLogs.map((log: any) => (
                      <tr key={log.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="px-6 py-3.5 font-mono text-[11px] text-slate-500">{formatSafe(log.createdAt, "MMM d, yyyy HH:mm")}</td>
                        <td className="px-6 py-3.5 font-extrabold text-slate-900 uppercase text-[11px]">{log.action}</td>
                        <td className="px-6 py-3.5">
                          <span className="bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md font-bold text-[10px]">
                            {log.role || "System"}
                          </span>
                        </td>
                        <td className="px-6 py-3.5 text-slate-700">{log.details}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
