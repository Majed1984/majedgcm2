import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Save,
  FileText,
  Plus,
  Trash2,
  ShieldCheck,
  Receipt,
  DollarSign,
  Building2,
  CheckCircle2,
  Clock,
  Percent,
  ArrowRight,
  AlertCircle,
  FileCode2,
  Edit3,
  X,
  Check,
  GitBranch,
  Truck,
  ClipboardCheck,
  Users,
  Send,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  Lock,
  ShoppingCart,
  Package
} from "lucide-react";
import axios from "axios";
import {
  PageBreadcrumb,
  WorkflowStepper,
  WorkflowStep,
  SummaryCardGrid,
  SummaryCard,
  ActionButton,
  StatusBadge,
  FormError
} from "./SharedComponents";

export default function TransactionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [tx, setTx] = useState<any>(null);
  const [proposals, setProposals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [addingLine, setAddingLine] = useState(false);
  const [workflowLoading, setWorkflowLoading] = useState(false);
  const [convertingProposal, setConvertingProposal] = useState(false);
  const [selectedProposalToBind, setSelectedProposalToBind] = useState("");
  const [materials, setMaterials] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [showCreateSoBar, setShowCreateSoBar] = useState(false);
  const [clientPoNumber, setClientPoNumber] = useState("");
  const [creatingSalesOrder, setCreatingSalesOrder] = useState(false);

  // Inline editing state for BoQ line item
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [editLineDraft, setEditLineDraft] = useState({
    description: "",
    quantity: 1,
    unit: "PCS",
    costPricePerUnitExVat: 0,
    sellingPricePerUnitExVat: 0,
    vatRatePercentage: 15
  });
  const [savingLineEdit, setSavingLineEdit] = useState(false);

  // New line item draft state
  const [newLineItem, setNewLineItem] = useState({
    materialId: "",
    preferredVendorId: "",
    description: "",
    quantity: 1,
    unit: "PCS",
    costPricePerUnitExVat: 0,
    sellingPricePerUnitExVat: 0,
    vatRatePercentage: 15
  });

  // Commercial Terms state
  const [termsForm, setTermsForm] = useState({
    quoteValidityDays: 30,
    paymentTerms: "30% Advance Mobilization, 70% Progress IPC within 30 Days of Invoice",
    deliveryWindowMinDays: 7,
    deliveryWindowMaxDays: 14,
    subVendorDeliveryType: "DIRECT_TO_SITE",
    clientFacingDeliveryMinDays: 7,
    clientFacingDeliveryMaxDays: 14,
    cancellationPolicy: "15% restocking & demobilization fee if cancelled after equipment/crew dispatch.",
    notes: "All rates are exclusive of 15% ZATCA VAT unless explicitly stated."
  });
  const [savingTerms, setSavingTerms] = useState(false);

  // Client Responsibilities state
  const [newResponsibilityText, setNewResponsibilityText] = useState("");
  const [newResponsibilityRequired, setNewResponsibilityRequired] = useState(true);
  const [addingResponsibility, setAddingResponsibility] = useState(false);

  // Stakeholder Party state
  const [newParty, setNewParty] = useState({
    partyType: "SUB_VENDOR",
    name: "",
    contactName: "",
    phone: "",
    vatNumber: ""
  });
  const [addingParty, setAddingParty] = useState(false);

  useEffect(() => {
    fetchTx();
    axios
      .get("/api/proposals")
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : res.data?.items || [];
        setProposals(list);
      })
      .catch(() => {});
    axios
      .get("/api/sales/catalogue")
      .then((res) => setMaterials(Array.isArray(res.data) ? res.data : []))
      .catch(() => {});
    axios
      .get("/api/procurement/suppliers")
      .then((res) => setSuppliers(Array.isArray(res.data) ? res.data : []))
      .catch(() => {});
  }, [id]);

  const fetchTx = async () => {
    try {
      const res = await axios.get(`/api/transactions/${id}`);
      const data = res.data;
      setTx(data);
      if (data.terms) {
        setTermsForm({
          quoteValidityDays: data.terms.quoteValidityDays ?? 30,
          paymentTerms:
            data.terms.paymentTerms ||
            "30% Advance Mobilization, 70% Progress IPC within 30 Days of Invoice",
          deliveryWindowMinDays: data.terms.deliveryWindowMinDays ?? 7,
          deliveryWindowMaxDays: data.terms.deliveryWindowMaxDays ?? 14,
          subVendorDeliveryType: data.terms.subVendorDeliveryType || "DIRECT_TO_SITE",
          clientFacingDeliveryMinDays: data.terms.clientFacingDeliveryMinDays ?? 7,
          clientFacingDeliveryMaxDays: data.terms.clientFacingDeliveryMaxDays ?? 14,
          cancellationPolicy: data.terms.cancellationPolicy || "",
          notes: data.terms.notes || ""
        });
      }
      if (data.proposalId) {
        setSelectedProposalToBind(data.proposalId);
      }
    } catch (_err: any) {
      setFormError("Failed to load commercial quotation.");
    } finally {
      setLoading(false);
    }
  };

  const showSuccess = (msg: string) => {
    setSuccessBanner(msg);
    setTimeout(() => {
      setSuccessBanner((prev) => (prev === msg ? null : prev));
    }, 4000);
  };

  const isLocked = tx?.status === "Approved" || tx?.status === "Converted";

  const handleAddLineItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLineItem.description.trim()) {
      setFormError("Line item description is required.");
      return;
    }

    setFormError(null);
    setAddingLine(true);
    try {
      await axios.post(`/api/transactions/${id}/line-items`, {
        itemNumber: (tx.lineItems?.length || 0) + 1,
        materialId: newLineItem.materialId || undefined,
        preferredVendorId: newLineItem.preferredVendorId || undefined,
        description: newLineItem.description,
        quantity: Number(newLineItem.quantity) || 1,
        unit: newLineItem.unit || "PCS",
        costPricePerUnitExVat: Number(newLineItem.costPricePerUnitExVat) || 0,
        sellingPricePerUnitExVat: Number(newLineItem.sellingPricePerUnitExVat) || 0,
        vatRatePercentage: Number(newLineItem.vatRatePercentage) || 15
      });
      setNewLineItem({
        materialId: "",
        preferredVendorId: "",
        description: "",
        quantity: 1,
        unit: "PCS",
        costPricePerUnitExVat: 0,
        sellingPricePerUnitExVat: 0,
        vatRatePercentage: 15
      });
      await fetchTx();
      showSuccess("BoQ line item added and financial summary recalculated.");
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to add line item to quotation.");
    } finally {
      setAddingLine(false);
    }
  };

  const startEditLineItem = (li: any) => {
    setEditingLineId(li.id);
    setEditLineDraft({
      description: li.description || "",
      quantity: Number(li.quantity) || 1,
      unit: li.unit || "PCS",
      costPricePerUnitExVat: Number(li.costPricePerUnitExVat) || 0,
      sellingPricePerUnitExVat: Number(li.sellingPricePerUnitExVat) || 0,
      vatRatePercentage: Number(li.vatRatePercentage) || 15
    });
  };

  const handleSaveLineEdit = async (lineItemId: string) => {
    if (!editLineDraft.description.trim()) {
      setFormError("Line item description cannot be empty.");
      return;
    }
    setFormError(null);
    setSavingLineEdit(true);
    try {
      await axios.put(`/api/transactions/${id}/line-items/${lineItemId}`, editLineDraft);
      setEditingLineId(null);
      await fetchTx();
      showSuccess("BoQ line item updated.");
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to update BoQ line item.");
    } finally {
      setSavingLineEdit(false);
    }
  };

  const handleDeleteLineItem = async (liId: string) => {
    setFormError(null);
    try {
      await axios.delete(`/api/transactions/${id}/line-items/${liId}`);
      await fetchTx();
      showSuccess("BoQ line item removed.");
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to delete line item.");
    }
  };

  const handleSaveTerms = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSavingTerms(true);
    try {
      await axios.put(`/api/transactions/${id}/terms`, termsForm);
      await fetchTx();
      showSuccess("Commercial terms & delivery windows saved.");
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to save commercial terms.");
    } finally {
      setSavingTerms(false);
    }
  };

  const handleAddResponsibility = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newResponsibilityText.trim()) return;
    setFormError(null);
    setAddingResponsibility(true);
    try {
      await axios.post(`/api/transactions/${id}/responsibilities`, {
        responsibilityText: newResponsibilityText.trim(),
        isRequired: newResponsibilityRequired
      });
      setNewResponsibilityText("");
      setNewResponsibilityRequired(true);
      await fetchTx();
      showSuccess("Client site responsibility added.");
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to add client responsibility.");
    } finally {
      setAddingResponsibility(false);
    }
  };

  const handleToggleResponsibility = async (resp: any) => {
    setFormError(null);
    try {
      await axios.put(`/api/transactions/${id}/responsibilities/${resp.id}`, {
        isRequired: !resp.isRequired
      });
      await fetchTx();
    } catch (_err: any) {
      setFormError("Failed to update responsibility status.");
    }
  };

  const handleDeleteResponsibility = async (respId: string) => {
    setFormError(null);
    try {
      await axios.delete(`/api/transactions/${id}/responsibilities/${respId}`);
      await fetchTx();
    } catch (_err: any) {
      setFormError("Failed to remove client responsibility.");
    }
  };

  const handleAddParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newParty.name.trim()) return;
    setFormError(null);
    setAddingParty(true);
    try {
      await axios.post(`/api/transactions/${id}/parties`, newParty);
      setNewParty({
        partyType: "SUB_VENDOR",
        name: "",
        contactName: "",
        phone: "",
        vatNumber: ""
      });
      await fetchTx();
      showSuccess("Stakeholder party added to quotation.");
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to add stakeholder party.");
    } finally {
      setAddingParty(false);
    }
  };

  const handleDeleteParty = async (partyId: string) => {
    setFormError(null);
    try {
      await axios.delete(`/api/transactions/${id}/parties/${partyId}`);
      await fetchTx();
    } catch (_err: any) {
      setFormError("Failed to remove party.");
    }
  };

  const handleWorkflowAction = async (action: "SUBMIT" | "APPROVE" | "REJECT" | "REVISE" | "EXPIRE") => {
    setFormError(null);
    setWorkflowLoading(true);
    try {
      const res = await axios.post(`/api/transactions/${id}/workflow`, { action });
      setTx(res.data);
      const labelMap: Record<string, string> = {
        SUBMIT: "Quotation submitted for commercial approval.",
        APPROVE: "Quotation approved and locked.",
        REJECT: "Quotation marked as Rejected for re-estimation.",
        REVISE: `New revision (Rev ${res.data?.revisionCount || 1}) opened for BoQ editing.`,
        EXPIRE: "Quotation marked as Expired."
      };
      showSuccess(labelMap[action] || "Workflow updated.");
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to execute workflow action.");
    } finally {
      setWorkflowLoading(false);
    }
  };

  const handleConvertOrBindProposal = async (bindExisting: boolean) => {
    setFormError(null);
    setConvertingProposal(true);
    try {
      const payload = bindExisting && selectedProposalToBind
        ? { proposalId: selectedProposalToBind }
        : {};
      const res = await axios.post(`/api/transactions/${id}/convert-to-proposal`, payload);
      await fetchTx();
      const propCode = res.data?.proposal?.code || "Proposal";
      showSuccess(`Quotation successfully linked and synced to ${propCode}.`);
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to convert or bind quotation to Proposal.");
    } finally {
      setConvertingProposal(false);
    }
  };

  const handleCreateSalesOrderFromQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setCreatingSalesOrder(true);
    try {
      const res = await axios.post(`/api/sales/orders/from-quote/${id}`, {
        clientPoNumber: clientPoNumber.trim() || undefined,
      });
      navigate(`/sales?orderId=${res.data.id}`);
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to create Sales Order from Quotation.");
      setCreatingSalesOrder(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="h-6 bg-slate-200 rounded w-1/4 mb-4"></div>
        <div className="h-32 bg-slate-200 rounded-2xl"></div>
      </div>
    );
  }

  if (!tx) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb
          items={[
            { label: "Commercial & Contracts" },
            { label: "Enterprise Quotes & Costing", href: "/transactions" }
          ]}
        />
        <div className="p-8 text-center bg-red-50 text-red-700 rounded-2xl max-w-xl mx-auto border border-red-200">
          <AlertCircle className="mx-auto mb-2 text-red-600" size={32} />
          <h3 className="font-extrabold text-sm">Quotation Not Found</h3>
          <div className="mt-4">
            <ActionButton variant="outline" onClick={() => navigate("/transactions")}>
              Back to Transactions
            </ActionButton>
          </div>
        </div>
      </div>
    );
  }

  const hasLineItems = Array.isArray(tx.lineItems) && tx.lineItems.length > 0;
  const isApprovedOrConverted = tx.status === "Approved" || tx.status === "Converted";

  const workflowSteps: WorkflowStep[] = [
    {
      id: "quote-header",
      stepNumber: 1,
      label: "Quotation Header",
      subtitle: "Customer & Parties",
      state: "completed"
    },
    {
      id: "boq-lines",
      stepNumber: 2,
      label: "BoQ Line Items",
      subtitle: `${tx.lineItems?.length || 0} Cost Lines Formulated`,
      state: hasLineItems ? "completed" : "current"
    },
    {
      id: "margin-vat",
      stepNumber: 3,
      label: "Margin, VAT & Approval",
      subtitle: isApprovedOrConverted
        ? `Approved (Rev ${tx.revisionCount || 0})`
        : tx.status === "Pending Approval"
        ? "Pending Approval"
        : "Terms & Governance",
      state: isApprovedOrConverted
        ? "completed"
        : hasLineItems
        ? "current"
        : "upcoming"
    },
    {
      id: "proposal-link",
      stepNumber: 4,
      label: "Link to Proposal",
      subtitle: tx.proposal ? `Bound: ${tx.proposal.code}` : "Handover to Proposal",
      href: tx.proposalId ? `/proposals/${tx.proposalId}` : undefined,
      state: tx.proposalId ? "completed" : isApprovedOrConverted ? "current" : "upcoming"
    }
  ];

  const totalCost =
    Number(tx.totalCostExVat) ||
    Number(tx.financialSummary?.totalCostExVat) ||
    tx.lineItems?.reduce(
      (acc: number, item: any) =>
        acc + (Number(item.costPricePerUnitExVat) || 0) * (Number(item.quantity) || 1),
      0
    ) ||
    0;
  const totalSell =
    Number(tx.totalSellingExVat) ||
    Number(tx.financialSummary?.totalRevenueExVat) ||
    tx.lineItems?.reduce(
      (acc: number, item: any) =>
        acc + (Number(item.sellingPricePerUnitExVat) || 0) * (Number(item.quantity) || 1),
      0
    ) ||
    0;
  const netProfit = totalSell - totalCost;
  const vatAmount =
    Number(tx.totalVatAmount) ||
    Number(tx.financialSummary?.clientVatAmount) ||
    totalSell * 0.15 ||
    0;
  const grandTotal =
    Number(tx.grandTotalInclVat) ||
    Number(tx.financialSummary?.clientGrandTotalIncVat) ||
    totalSell + vatAmount ||
    0;
  const grossMargin = totalSell > 0 ? (((totalSell - totalCost) / totalSell) * 100).toFixed(1) : "0.0";
  const markupPct = totalCost > 0 ? (((totalSell - totalCost) / totalCost) * 100).toFixed(1) : "0.0";

  return (
    <div className="w-full space-y-6 animate-fade-in pb-12">
      <PageBreadcrumb
        items={[
          { label: "Commercial & Contracts" },
          { label: "Enterprise Quotes & Costing", href: "/transactions" },
          { label: tx.code }
        ]}
      />

      <WorkflowStepper
        title="Commercial Quotation Pipeline • مسار تسعير جدول الكميات واعتماد العرض"
        steps={workflowSteps}
      />

      <FormError message={formError} />

      {successBanner && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button
            onClick={() => setSuccessBanner(null)}
            className="text-emerald-600 hover:text-emerald-900 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Header & Governance Card */}
      <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shadow-xs shrink-0">
              <Receipt size={28} />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-mono font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                  {tx.code}
                </span>
                <span className="text-[11px] font-mono font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md border border-slate-200 flex items-center gap-1">
                  <GitBranch size={11} /> Rev {tx.revisionCount || 0}
                </span>
                <StatusBadge
                  status={tx.status || "Draft"}
                  variant={
                    tx.status === "Approved" || tx.status === "Converted"
                      ? "success"
                      : tx.status === "Rejected" || tx.status === "Expired"
                      ? "error"
                      : tx.status === "Pending Approval"
                      ? "warning"
                      : "purple"
                  }
                />
                {isLocked && (
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                    <Lock size={10} /> BoQ Locked
                  </span>
                )}
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary mt-1">
                {tx.subject || "Quotation & Bill of Quantities"}
              </h1>
              <div className="flex items-center gap-4 text-xs text-brand-text-secondary mt-1 flex-wrap">
                <span className="flex items-center gap-1.5 font-semibold text-brand-text-primary">
                  <Building2 size={13} className="text-brand-text-secondary" />
                  {tx.client?.name || "Corporate Client"}
                </span>
                {tx.rfq && (
                  <Link
                    to={`/rfqs/${tx.rfq.id}`}
                    className="hover:text-brand-purple font-mono underline font-semibold"
                  >
                    RFQ: {tx.rfq.code} ({tx.rfq.status})
                  </Link>
                )}
                {tx.proposal && (
                  <Link
                    to={`/proposals/${tx.proposal.id}`}
                    className="hover:text-brand-purple font-mono underline font-semibold text-indigo-700"
                  >
                    Proposal: {tx.proposal.code} ({tx.proposal.status})
                  </Link>
                )}
                {Array.isArray(tx.salesOrders) && tx.salesOrders.map((so: any) => (
                  <Link
                    key={so.id}
                    to={`/sales?orderId=${so.id}`}
                    className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono font-bold hover:bg-emerald-100"
                  >
                    Sales Order: {so.code} ({so.status})
                  </Link>
                ))}
                <span className="text-[11px] text-slate-400">
                  Created by: <strong className="text-slate-600">{tx.createdBy || "Commercial Desk"}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {tx.proposalId && (
              <Link
                to={`/proposals/${tx.proposalId}`}
                className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-200 rounded-xl font-bold flex items-center gap-1.5 transition-colors text-xs shadow-xs"
              >
                <FileCode2 size={14} /> Open Proposal Dossier →
              </Link>
            )}
            <ActionButton
              variant="outline"
              icon={ArrowLeft}
              onClick={() => navigate("/transactions")}
            >
              Back to Quotes
            </ActionButton>
          </div>
        </div>

        {/* Workflow Governance Action Bar */}
        <div className="pt-4 border-t border-brand-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70 -mx-6 -mb-6 p-4 rounded-b-2xl">
          <div className="flex items-center gap-2 text-xs text-brand-text-secondary">
            <ShieldCheck size={16} className="text-brand-purple shrink-0" />
            <span>
              <strong>Quotation Governance:</strong>{" "}
              {tx.status === "Draft" &&
                "Formulate BoQ line items & commercial terms, then submit for approval."}
              {tx.status === "Pending Approval" &&
                "Awaiting commercial management review and margin sign-off."}
              {tx.status === "Approved" &&
                "Approved for commercial proposal binding. Create a revision if client requests changes."}
              {tx.status === "Converted" &&
                "Bound to Commercial Proposal dossier. Create a revision to update pricing."}
              {tx.status === "Rejected" &&
                "Rejected during review. Adjust BoQ rates or open a new revision and re-submit."}
              {tx.status === "Expired" &&
                "Quotation validity window expired. Create a new revision to reactivate."}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {(tx.status === "Draft" || tx.status === "Rejected") && (
              <ActionButton
                variant="primary"
                icon={Send}
                loading={workflowLoading}
                onClick={() => handleWorkflowAction("SUBMIT")}
              >
                Submit for Approval
              </ActionButton>
            )}

            {tx.status === "Pending Approval" && (
              <ActionButton
                variant="primary"
                icon={ThumbsUp}
                loading={workflowLoading}
                onClick={() => handleWorkflowAction("APPROVE")}
              >
                Approve Quote
              </ActionButton>
            )}

            {tx.status === "Pending Approval" && (
              <ActionButton
                variant="danger"
                icon={ThumbsDown}
                loading={workflowLoading}
                onClick={() => handleWorkflowAction("REJECT")}
              >
                Reject
              </ActionButton>
            )}

            {(tx.status === "Approved" ||
              tx.status === "Converted" ||
              tx.status === "Rejected" ||
              tx.status === "Expired") && (
              <ActionButton
                variant="outline"
                icon={RefreshCw}
                loading={workflowLoading}
                onClick={() => handleWorkflowAction("REVISE")}
              >
                New Revision (Rev {(tx.revisionCount || 0) + 1})
              </ActionButton>
            )}

            {!tx.proposalId && hasLineItems && (
              <ActionButton
                variant="primary"
                icon={FileCode2}
                loading={convertingProposal}
                onClick={() => handleConvertOrBindProposal(false)}
              >
                Generate Proposal from Quote →
              </ActionButton>
            )}

            {hasLineItems &&
              ["Approved", "Sent", "Accepted", "Converted"].includes(tx.status) &&
              (!tx.salesOrders || tx.salesOrders.length === 0) && (
              <ActionButton
                variant="primary"
                icon={ShoppingCart}
                onClick={() => setShowCreateSoBar((v) => !v)}
              >
                Client Accepted → Create Sales Order
              </ActionButton>
            )}
          </div>
        </div>

        {showCreateSoBar && (
          <form
            onSubmit={handleCreateSalesOrderFromQuote}
            className="mt-4 p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-end justify-between gap-3"
          >
            <div className="flex-1">
              <div className="text-xs font-extrabold text-emerald-950">
                Convert Approved Quote to Itemized Sales Order (Material Supply Chain)
              </div>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                Carries all {tx.lineItems?.length || 0} BoQ items, Material SKUs, Preferred Suppliers, and unit cost baselines directly into Sales Order fulfillment &amp; Back-to-Back PO automation.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={clientPoNumber}
                onChange={(e) => setClientPoNumber(e.target.value)}
                placeholder="Client PO # (Optional)"
                className="px-3 py-2 bg-white border border-emerald-300 rounded-lg text-xs font-mono font-semibold"
              />
              <ActionButton
                type="submit"
                variant="primary"
                icon={ShoppingCart}
                loading={creatingSalesOrder}
              >
                Confirm &amp; Open Sales Order →
              </ActionButton>
            </div>
          </form>
        )}
      </div>

      {/* 4-Card Financial Summary Grid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Cost Excl. VAT"
          value={`SAR ${Number(totalCost).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          })}`}
          icon={DollarSign}
          color="slate"
          trend={{ value: `Markup: ${markupPct}%`, isPositive: true }}
        />
        <SummaryCard
          title="Total Selling Excl. VAT"
          value={`SAR ${Number(totalSell).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          })}`}
          icon={Receipt}
          color="blue"
          trend={{
            value: `Net Profit: SAR ${Number(netProfit).toLocaleString(undefined, {
              maximumFractionDigits: 0
            })} (${grossMargin}% Margin)`,
            isPositive: netProfit >= 0
          }}
        />
        <SummaryCard
          title="15% ZATCA VAT Amount"
          value={`SAR ${Number(vatAmount).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          })}`}
          icon={Percent}
          color="amber"
          trend={{ value: "Standard KSA Tax Rate (15%)", isPositive: true }}
        />
        <SummaryCard
          title="Grand Total (Incl. VAT)"
          value={`SAR ${Number(grandTotal).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
          })}`}
          icon={CheckCircle2}
          color="purple"
          trend={{ value: "Client Payable Total", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Step 2: Interactive Bill of Quantities (BoQ) Table */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-5 border-b border-brand-border bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-brand-text-primary">
              Step 2: Itemized Bill of Quantities (BoQ) & Rate Card Breakdown
            </h3>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Line-by-line technical specification, direct unit cost, client selling rate, markup %, gross margin %, and 15% VAT
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-3 py-1 rounded-lg">
              {tx.lineItems?.length || 0} Line Items
            </span>
          </div>
        </div>

        {/* Line Items Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border">
                <th className="px-4 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">#</th>
                <th className="px-4 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Description / Specification
                </th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Qty
                </th>
                <th className="px-4 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Unit
                </th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Unit Cost (SAR)
                </th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Unit Sell (SAR)
                </th>
                <th className="px-4 py-3 text-center text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Margin / Markup
                </th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Total Ex-VAT (SAR)
                </th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Total Incl. 15% VAT
                </th>
                <th className="px-4 py-3 text-center text-[10px] font-extrabold text-brand-text-secondary uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border text-xs">
              {!tx.lineItems || tx.lineItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-brand-text-secondary">
                    No BoQ line items added yet. Use the formulation form below to add itemized costs and selling rates.
                  </td>
                </tr>
              ) : (
                tx.lineItems.map((li: any, idx: number) => {
                  const isEditingThis = editingLineId === li.id;
                  const lineCost = (Number(li.costPricePerUnitExVat) || 0) * (Number(li.quantity) || 1);
                  const lineSell = (Number(li.sellingPricePerUnitExVat) || 0) * (Number(li.quantity) || 1);
                  const lineVat = Number(li.vatAmount) || lineSell * ((Number(li.vatRatePercentage) || 15) / 100);
                  const lineIncVat = Number(li.totalIncVat) || lineSell + lineVat;
                  const lineMargin =
                    lineSell > 0 ? (((lineSell - lineCost) / lineSell) * 100).toFixed(1) : "0.0";
                  const lineMarkup =
                    lineCost > 0 ? (((lineSell - lineCost) / lineCost) * 100).toFixed(1) : "0.0";

                  if (isEditingThis) {
                    return (
                      <tr key={li.id || idx} className="bg-indigo-50/40">
                        <td className="px-4 py-2.5 font-mono font-bold text-brand-text-secondary">
                          {idx + 1}
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="text"
                            value={editLineDraft.description}
                            onChange={(e) =>
                              setEditLineDraft({ ...editLineDraft, description: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 bg-white border border-brand-border rounded-lg text-xs font-semibold"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            value={editLineDraft.quantity}
                            onChange={(e) =>
                              setEditLineDraft({
                                ...editLineDraft,
                                quantity: Number(e.target.value)
                              })
                            }
                            className="w-20 px-2 py-1.5 bg-white border border-brand-border rounded-lg text-xs font-mono text-right"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <select
                            value={editLineDraft.unit}
                            onChange={(e) =>
                              setEditLineDraft({ ...editLineDraft, unit: e.target.value })
                            }
                            className="px-2 py-1.5 bg-white border border-brand-border rounded-lg text-xs font-semibold"
                          >
                            <option value="PCS">PCS</option>
                            <option value="HOURS">HOURS</option>
                            <option value="DAYS">DAYS</option>
                            <option value="MONTHS">MONTHS</option>
                            <option value="LOT">LOT</option>
                            <option value="TRIPS">TRIPS</option>
                            <option value="EA">EA</option>
                          </select>
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="number"
                            step="0.01"
                            value={editLineDraft.costPricePerUnitExVat}
                            onChange={(e) =>
                              setEditLineDraft({
                                ...editLineDraft,
                                costPricePerUnitExVat: Number(e.target.value)
                              })
                            }
                            className="w-28 px-2 py-1.5 bg-white border border-brand-border rounded-lg text-xs font-mono text-right"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="number"
                            step="0.01"
                            value={editLineDraft.sellingPricePerUnitExVat}
                            onChange={(e) =>
                              setEditLineDraft({
                                ...editLineDraft,
                                sellingPricePerUnitExVat: Number(e.target.value)
                              })
                            }
                            className="w-28 px-2 py-1.5 bg-white border border-brand-border rounded-lg text-xs font-mono text-right font-bold"
                          />
                        </td>
                        <td className="px-4 py-2.5 text-center text-[10px] text-slate-500 font-mono">
                          Auto
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-bold">
                          SAR{" "}
                          {(
                            (Number(editLineDraft.sellingPricePerUnitExVat) || 0) *
                            (Number(editLineDraft.quantity) || 1)
                          ).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-brand-purple font-bold">
                          SAR{" "}
                          {(
                            (Number(editLineDraft.sellingPricePerUnitExVat) || 0) *
                            (Number(editLineDraft.quantity) || 1) *
                            1.15
                          ).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              disabled={savingLineEdit}
                              onClick={() => handleSaveLineEdit(li.id)}
                              className="p-1.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 cursor-pointer"
                              title="Save Line Changes"
                            >
                              <Check size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingLineId(null)}
                              className="p-1.5 bg-slate-200 text-slate-700 rounded-lg hover:bg-slate-300 cursor-pointer"
                              title="Cancel"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={li.id || idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-brand-text-secondary">
                        {li.itemNumber || idx + 1}
                      </td>
                      <td className="px-4 py-3 font-semibold text-brand-text-primary">
                        <div>{li.description}</div>
                        {(li.material || li.preferredVendor) && (
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            {li.material && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100 text-[10px] font-mono font-bold">
                                <Package size={10} /> {li.material.code}
                              </span>
                            )}
                            {li.preferredVendor && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-100 text-[10px] font-bold">
                                Vendor: {li.preferredVendor.name}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">{li.quantity}</td>
                      <td className="px-4 py-3 font-mono text-brand-text-secondary uppercase">
                        {li.unit || "PCS"}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                        SAR{" "}
                        {Number(li.costPricePerUnitExVat || 0).toLocaleString(undefined, {
                          minimumFractionDigits: 2
                        })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-brand-text-primary">
                        SAR{" "}
                        {Number(li.sellingPricePerUnitExVat || 0).toLocaleString(undefined, {
                          minimumFractionDigits: 2
                        })}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="inline-flex flex-col items-center">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {lineMargin}% GM
                          </span>
                          <span className="text-[9px] font-mono text-slate-400 mt-0.5">
                            +{lineMarkup}% Markup
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-brand-text-primary">
                        SAR{" "}
                        {Number(lineSell).toLocaleString(undefined, {
                          minimumFractionDigits: 2
                        })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-black text-brand-purple">
                        SAR{" "}
                        {Number(lineIncVat).toLocaleString(undefined, {
                          minimumFractionDigits: 2
                        })}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {isLocked ? (
                          <span className="text-[10px] text-slate-400 font-semibold">Locked</span>
                        ) : (
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEditLineItem(li)}
                              className="p-1 hover:text-brand-purple text-brand-text-secondary transition-colors cursor-pointer"
                              title="Edit Line Item"
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteLineItem(li.id)}
                              className="p-1 hover:text-red-600 text-brand-text-secondary transition-colors cursor-pointer"
                              title="Remove Line Item"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {hasLineItems && (
              <tfoot>
                <tr className="bg-slate-50/90 border-t-2 border-brand-border font-mono text-xs font-extrabold">
                  <td colSpan={4} className="px-4 py-3 text-right uppercase text-brand-text-secondary">
                    Quotation BoQ Subtotals:
                  </td>
                  <td className="px-4 py-3 text-right text-slate-700">
                    SAR {Number(totalCost).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-500">—</td>
                  <td className="px-4 py-3 text-center text-emerald-700">{grossMargin}% GM</td>
                  <td className="px-4 py-3 text-right text-brand-text-primary">
                    SAR {Number(totalSell).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3 text-right text-brand-purple">
                    SAR {Number(grandTotal).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Add Line Item Subform */}
        {!isLocked && (
          <div className="p-5 bg-slate-50 border-t border-brand-border">
            <h4 className="text-xs font-bold uppercase tracking-wider text-brand-text-primary mb-3">
              + Add Bill of Quantities (BoQ) Line Item
            </h4>
            <form
              onSubmit={handleAddLineItem}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-brand-text-secondary">
                    Catalog Material SKU (Optional — Auto-fills Cost &amp; Unit)
                  </label>
                  <select
                    value={newLineItem.materialId}
                    onChange={(e) => {
                      const matId = e.target.value;
                      const mat = materials.find((m) => m.id === matId);
                      setNewLineItem((prev) => ({
                        ...prev,
                        materialId: matId,
                        description: mat ? mat.name : prev.description,
                        unit: mat?.unit || prev.unit,
                        costPricePerUnitExVat: mat ? Number(mat.unitCost || 0) : prev.costPricePerUnitExVat,
                        sellingPricePerUnitExVat: mat
                          ? Number(mat.effectiveUnitPrice || mat.sellingPrice || Math.round(Number(mat.unitCost || 0) * 1.25 * 100) / 100)
                          : prev.sellingPricePerUnitExVat,
                      }));
                    }}
                    className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  >
                    <option value="">Custom / Non-Catalog Line Item</option>
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.code} — {m.name} (Stock: {m.availableQuantity}, Cost: SAR {Number(m.unitCost || 0).toFixed(2)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-brand-text-secondary">
                    Preferred Supplier (Optional — Used for Back-to-Back POs)
                  </label>
                  <select
                    value={newLineItem.preferredVendorId}
                    onChange={(e) => setNewLineItem({ ...newLineItem, preferredVendorId: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  >
                    <option value="">Auto / Select Later in Procurement</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
              <div className="sm:col-span-2 space-y-1">
                <label className="text-[11px] font-bold text-brand-text-secondary">
                  Description *
                </label>
                <input
                  type="text"
                  required
                  value={newLineItem.description}
                  onChange={(e) =>
                    setNewLineItem({ ...newLineItem, description: e.target.value })
                  }
                  placeholder="e.g. Heavy Crawler Crane 250T (Daily Shift)"
                  className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-medium text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-brand-text-secondary">Quantity</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={newLineItem.quantity}
                  onChange={(e) =>
                    setNewLineItem({ ...newLineItem, quantity: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-mono font-bold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-brand-text-secondary">Unit</label>
                <select
                  value={newLineItem.unit}
                  onChange={(e) => setNewLineItem({ ...newLineItem, unit: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                >
                  <option value="PCS">PCS</option>
                  <option value="HOURS">HOURS</option>
                  <option value="DAYS">DAYS</option>
                  <option value="MONTHS">MONTHS</option>
                  <option value="LOT">LOT</option>
                  <option value="TRIPS">TRIPS</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-brand-text-secondary">
                  Cost Price (SAR)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={newLineItem.costPricePerUnitExVat}
                  onChange={(e) =>
                    setNewLineItem({
                      ...newLineItem,
                      costPricePerUnitExVat: Number(e.target.value)
                    })
                  }
                  placeholder="0.00"
                  className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-mono font-bold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-brand-text-secondary">
                  Selling Price (SAR) *
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={newLineItem.sellingPricePerUnitExVat}
                    onChange={(e) =>
                      setNewLineItem({
                        ...newLineItem,
                        sellingPricePerUnitExVat: Number(e.target.value)
                      })
                    }
                    placeholder="0.00"
                    className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-mono font-bold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                  />
                  <ActionButton
                    type="submit"
                    variant="primary"
                    icon={Plus}
                    loading={addingLine}
                    className="shrink-0"
                  >
                    Add
                  </ActionButton>
                </div>
              </div>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Step 3: Commercial Terms, Delivery Schedule & Client Responsibilities */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Commercial Terms & Delivery Windows (7 cols) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-brand-border shadow-xs p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-brand-border pb-3">
            <div className="flex items-center gap-2">
              <Truck size={18} className="text-brand-purple" />
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary">
                  Step 3A: Commercial Terms & Mobilization Delivery Windows
                </h3>
                <p className="text-[11px] text-brand-text-secondary">
                  Payment milestones, quote validity period, and site mobilization lead times
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleSaveTerms} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block font-bold text-brand-text-secondary">
                  Quote Validity (Days)
                </label>
                <input
                  type="number"
                  min="1"
                  value={termsForm.quoteValidityDays}
                  onChange={(e) =>
                    setTermsForm({ ...termsForm, quoteValidityDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-brand-border rounded-xl font-mono font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-bold text-brand-text-secondary">
                  Mobilization Logistics Mode
                </label>
                <select
                  value={termsForm.subVendorDeliveryType}
                  onChange={(e) =>
                    setTermsForm({ ...termsForm, subVendorDeliveryType: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-brand-border rounded-xl font-semibold"
                >
                  <option value="DIRECT_TO_SITE">Direct to Project Site (توصيل للموقع)</option>
                  <option value="GCM_CENTRAL_YARD">Via GCM Central Yard (مستودع الشركة)</option>
                  <option value="CLIENT_PICKUP">Client Ex-Works Pickup (تسليم المصنع)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block font-bold text-brand-text-secondary">
                  Delivery Window (Min–Max Days)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="1"
                    value={termsForm.deliveryWindowMinDays}
                    onChange={(e) =>
                      setTermsForm({
                        ...termsForm,
                        deliveryWindowMinDays: Number(e.target.value),
                        clientFacingDeliveryMinDays: Number(e.target.value)
                      })
                    }
                    className="w-full px-2.5 py-2 bg-slate-50 border border-brand-border rounded-xl font-mono font-bold text-center"
                    title="Min Days"
                  />
                  <input
                    type="number"
                    min="1"
                    value={termsForm.deliveryWindowMaxDays}
                    onChange={(e) =>
                      setTermsForm({
                        ...termsForm,
                        deliveryWindowMaxDays: Number(e.target.value),
                        clientFacingDeliveryMaxDays: Number(e.target.value)
                      })
                    }
                    className="w-full px-2.5 py-2 bg-slate-50 border border-brand-border rounded-xl font-mono font-bold text-center"
                    title="Max Days"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block font-bold text-brand-text-secondary">
                Payment Terms & Milestone Schedule
              </label>
              <input
                type="text"
                value={termsForm.paymentTerms}
                onChange={(e) => setTermsForm({ ...termsForm, paymentTerms: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-brand-border rounded-xl font-semibold"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block font-bold text-brand-text-secondary">
                  Cancellation & Demobilization Policy
                </label>
                <textarea
                  rows={2}
                  value={termsForm.cancellationPolicy}
                  onChange={(e) =>
                    setTermsForm({ ...termsForm, cancellationPolicy: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-50 border border-brand-border rounded-xl font-medium"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-bold text-brand-text-secondary">
                  Commercial Notes & Clarifications
                </label>
                <textarea
                  rows={2}
                  value={termsForm.notes}
                  onChange={(e) => setTermsForm({ ...termsForm, notes: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-brand-border rounded-xl font-medium"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <ActionButton
                type="submit"
                variant="primary"
                icon={Save}
                loading={savingTerms}
              >
                Save Commercial Terms
              </ActionButton>
            </div>
          </form>
        </div>

        {/* Client Site Responsibilities & Exclusions (5 cols) */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-brand-border shadow-xs p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-brand-border pb-3">
              <div className="flex items-center gap-2">
                <ClipboardCheck size={18} className="text-brand-purple" />
                <div>
                  <h3 className="text-sm font-bold text-brand-text-primary">
                    Step 3B: Client Site Responsibilities
                  </h3>
                  <p className="text-[11px] text-brand-text-secondary">
                    Mandatory client obligations & site readiness conditions
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-bold bg-indigo-50 text-brand-purple px-2.5 py-0.5 rounded-full">
                {tx.responsibilities?.length || 0} Items
              </span>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {(!tx.responsibilities || tx.responsibilities.length === 0) ? (
                <p className="text-xs text-slate-400 italic py-4 text-center">
                  No client responsibilities specified yet.
                </p>
              ) : (
                tx.responsibilities.map((resp: any) => (
                  <div
                    key={resp.id}
                    className="p-2.5 rounded-xl border border-brand-border bg-slate-50/70 flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleResponsibility(resp)}
                        className={`mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase cursor-pointer shrink-0 ${
                          resp.isRequired
                            ? "bg-amber-100 text-amber-800 border border-amber-200"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {resp.isRequired ? "Mandatory" : "Optional"}
                      </button>
                      <span className="font-medium text-brand-text-primary leading-snug">
                        {resp.responsibilityText}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteResponsibility(resp.id)}
                      className="text-slate-400 hover:text-red-600 p-0.5 shrink-0 cursor-pointer"
                      title="Remove Responsibility"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <form onSubmit={handleAddResponsibility} className="pt-3 border-t border-brand-border space-y-2">
            <label className="block text-[11px] font-bold text-brand-text-secondary">
              + Add Client Site Obligation / Exclusion
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={newResponsibilityText}
                onChange={(e) => setNewResponsibilityText(e.target.value)}
                placeholder="e.g. Provide fuel, gate passes, and crane rigging permits..."
                className="flex-1 px-3 py-2 bg-slate-50 border border-brand-border rounded-xl text-xs font-medium"
              />
              <ActionButton
                type="submit"
                variant="outline"
                icon={Plus}
                loading={addingResponsibility}
              >
                Add
              </ActionButton>
            </div>
          </form>
        </div>
      </div>

      {/* Step 4: Proposal Handover, Contracting Parties & Revision Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Step 4: Proposal Binding & Conversion Card (6 cols) */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-brand-border shadow-xs p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-brand-border pb-3">
            <div className="flex items-center gap-2">
              <FileCode2 size={18} className="text-brand-purple" />
              <div>
                <h3 className="text-sm font-bold text-brand-text-primary">
                  Step 4: Commercial Proposal Handover & Binding
                </h3>
                <p className="text-[11px] text-brand-text-secondary">
                  Convert this BoQ quotation into a formal Proposal Dossier or sync with an existing Proposal
                </p>
              </div>
            </div>
          </div>

          {tx.proposal ? (
            <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-600 block">
                  Linked Commercial Proposal Dossier
                </span>
                <div className="flex items-center gap-2 mt-1">
                  <span className="font-mono font-black text-sm text-brand-purple">
                    {tx.proposal.code}
                  </span>
                  <StatusBadge status={tx.proposal.status} variant="purple" />
                </div>
                <p className="text-xs font-semibold text-slate-700 mt-1">{tx.proposal.title}</p>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                  Synced Proposal Value (Ex-VAT): SAR{" "}
                  {Number(tx.proposal.value || totalSell).toLocaleString(undefined, {
                    minimumFractionDigits: 2
                  })}
                </p>
              </div>
              <div className="flex flex-col gap-2 shrink-0">
                <Link
                  to={`/proposals/${tx.proposal.id}`}
                  className="px-4 py-2 bg-brand-purple hover:bg-indigo-700 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-colors"
                >
                  Open Proposal Dossier <ArrowRight size={13} />
                </Link>
                <ActionButton
                  variant="outline"
                  icon={RefreshCw}
                  loading={convertingProposal}
                  onClick={() => handleConvertOrBindProposal(true)}
                >
                  Sync Latest BoQ Totals
                </ActionButton>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-brand-border space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-bold text-brand-text-primary">
                      Option A: Auto-Generate New Proposal Dossier
                    </h4>
                    <p className="text-[11px] text-brand-text-secondary">
                      Creates a new Proposal for {tx.client?.name} pre-populated with SAR{" "}
                      {Number(totalSell).toLocaleString(undefined, { minimumFractionDigits: 2 })}{" "}
                      (Ex-VAT)
                    </p>
                  </div>
                  <ActionButton
                    variant="primary"
                    icon={Plus}
                    loading={convertingProposal}
                    onClick={() => handleConvertOrBindProposal(false)}
                  >
                    Generate New Proposal
                  </ActionButton>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-brand-border space-y-2">
                <h4 className="text-xs font-bold text-brand-text-primary">
                  Option B: Bind & Sync to Existing Proposal
                </h4>
                <div className="flex gap-2">
                  <select
                    value={selectedProposalToBind}
                    onChange={(e) => setSelectedProposalToBind(e.target.value)}
                    className="flex-1 px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-semibold"
                  >
                    <option value="">Select existing Proposal dossier...</option>
                    {proposals
                      .filter((p) => !tx.clientId || p.clientId === tx.clientId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.code}] {p.title} ({p.status})
                        </option>
                      ))}
                  </select>
                  <ActionButton
                    variant="outline"
                    disabled={!selectedProposalToBind}
                    loading={convertingProposal}
                    onClick={() => handleConvertOrBindProposal(true)}
                  >
                    Bind Proposal
                  </ActionButton>
                </div>
              </div>
            </div>
          )}

          {/* Version History Ledger */}
          <div className="pt-3 border-t border-brand-border space-y-2">
            <h4 className="text-xs font-bold text-brand-text-primary flex items-center gap-1.5">
              <GitBranch size={14} className="text-brand-purple" /> Quotation Revision & Audit Snapshot History
            </h4>
            <div className="overflow-x-auto border border-brand-border rounded-xl">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-brand-border text-brand-text-secondary uppercase">
                    <th className="px-3 py-2 font-extrabold">Version Code</th>
                    <th className="px-3 py-2 font-extrabold">Rev #</th>
                    <th className="px-3 py-2 font-extrabold">Status</th>
                    <th className="px-3 py-2 font-extrabold">Created By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {(!tx.versions || tx.versions.length === 0) ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-3 text-center text-slate-400">
                        Initial Draft Version (Rev 0)
                      </td>
                    </tr>
                  ) : (
                    tx.versions.map((v: any) => (
                      <tr key={v.id}>
                        <td className="px-3 py-2 font-mono font-bold text-brand-purple">
                          {v.versionCode}
                        </td>
                        <td className="px-3 py-2 font-mono">Rev {v.revisionNumber}</td>
                        <td className="px-3 py-2">
                          <span className="font-bold text-slate-700">{v.status}</span>
                          {v.isLocked && (
                            <span className="ml-1.5 text-[9px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                              Locked
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-500">{v.createdBy}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Contracting Parties & Stakeholders (6 cols) */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-brand-border shadow-xs p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-brand-border pb-3">
              <div className="flex items-center gap-2">
                <Users size={18} className="text-brand-purple" />
                <div>
                  <h3 className="text-sm font-bold text-brand-text-primary">
                    Contracting Parties & Sub-Vendor Entities
                  </h3>
                  <p className="text-[11px] text-brand-text-secondary">
                    Client, Seller (GCM), and nominated Sub-Vendor / Third-Party inspection stakeholders
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-bold bg-indigo-50 text-brand-purple px-2.5 py-0.5 rounded-full">
                {tx.parties?.length || 0} Parties
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(!tx.parties || tx.parties.length === 0) ? (
                <div className="sm:col-span-2 p-4 text-center text-xs text-slate-400 bg-slate-50 rounded-xl">
                  Primary Client: {tx.client?.name || "Corporate Client"}
                </div>
              ) : (
                tx.parties.map((party: any) => (
                  <div
                    key={party.id}
                    className="p-3.5 rounded-xl border border-brand-border bg-slate-50/70 space-y-1 relative"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-100 text-brand-purple">
                        {party.partyType}
                      </span>
                      {party.partyType !== "CLIENT" && party.partyType !== "SELLER" && (
                        <button
                          type="button"
                          onClick={() => handleDeleteParty(party.id)}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Remove Party"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                    <h4 className="text-xs font-bold text-brand-text-primary pt-1">{party.name}</h4>
                    {party.contactName && (
                      <p className="text-[11px] text-brand-text-secondary">
                        Attn: {party.contactName}
                      </p>
                    )}
                    {party.vatNumber && (
                      <p className="text-[10px] font-mono text-slate-500">
                        VAT: {party.vatNumber}
                      </p>
                    )}
                    {party.phone && (
                      <p className="text-[10px] font-mono text-slate-500">{party.phone}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <form onSubmit={handleAddParty} className="pt-3 border-t border-brand-border space-y-2.5">
            <label className="block text-[11px] font-bold text-brand-text-secondary">
              + Register Sub-Vendor / Consultant Stakeholder
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select
                value={newParty.partyType}
                onChange={(e) => setNewParty({ ...newParty, partyType: e.target.value })}
                className="px-2.5 py-2 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold"
              >
                <option value="SUB_VENDOR">SUB_VENDOR</option>
                <option value="CONSULTANT">CONSULTANT</option>
                <option value="LOGISTICS">LOGISTICS</option>
              </select>
              <input
                type="text"
                value={newParty.name}
                onChange={(e) => setNewParty({ ...newParty, name: e.target.value })}
                placeholder="Entity Name *"
                className="sm:col-span-2 px-3 py-2 bg-slate-50 border border-brand-border rounded-xl text-xs font-medium"
              />
              <ActionButton
                type="submit"
                variant="outline"
                icon={Plus}
                loading={addingParty}
              >
                Add Party
              </ActionButton>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
