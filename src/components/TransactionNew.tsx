import React, { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Save, Receipt, Building2, Truck } from "lucide-react";
import axios from "axios";
import {
  PageBreadcrumb,
  WorkflowStepper,
  WorkflowStep,
  ActionButton,
  FormError
} from "./SharedComponents";

export default function TransactionNew() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialRfqId = searchParams.get("rfqId") || "";
  const initialProposalId = searchParams.get("proposalId") || "";

  const [clients, setClients] = useState<any[]>([]);
  const [rfqs, setRfqs] = useState<any[]>([]);
  const [proposals, setProposals] = useState<any[]>([]);
  const [clientTypeFilter, setClientTypeFilter] = useState("CLIENT");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState({
    clientId: "",
    subject: "",
    transactionType: "Proposal",
    currency: "SAR",
    rfqId: initialRfqId,
    proposalId: initialProposalId,
    quoteValidityDays: 30,
    paymentTerms: "30% Advance Mobilization, 70% Progress IPC within 30 Days of Invoice",
    deliveryWindowMinDays: 7,
    deliveryWindowMaxDays: 14,
    subVendorDeliveryType: "DIRECT_TO_SITE"
  });

  useEffect(() => {
    Promise.all([
      axios.get("/api/clients").then((res) => (Array.isArray(res.data) ? res.data : [])),
      axios
        .get("/api/rfqs")
        .then((res) => (Array.isArray(res.data) ? res.data : res.data?.items || [])),
      axios
        .get("/api/proposals")
        .then((res) => (Array.isArray(res.data) ? res.data : res.data?.items || []))
    ])
      .then(([clientsData, rfqsData, proposalsData]) => {
        setClients(clientsData);
        setRfqs(rfqsData);
        setProposals(proposalsData);

        if (initialRfqId) {
          const foundRfq = rfqsData.find((r: any) => r.id === initialRfqId);
          if (foundRfq) {
            setForm((prev) => ({
              ...prev,
              clientId: foundRfq.clientId || prev.clientId,
              subject: `Quotation for ${foundRfq.title}`
            }));
          }
        } else if (initialProposalId) {
          const foundProp = proposalsData.find((p: any) => p.id === initialProposalId);
          if (foundProp) {
            setForm((prev) => ({
              ...prev,
              clientId: foundProp.clientId || prev.clientId,
              rfqId: foundProp.rfqId || prev.rfqId,
              subject: `Quotation for ${foundProp.title}`
            }));
          }
        }
      })
      .catch((err) => {
        console.warn("Error pre-populating transaction:", err);
      });
  }, [initialRfqId, initialProposalId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.clientId) {
      setFormError("Please select a valid Client Partner entity.");
      return;
    }
    if (!form.subject.trim()) {
      setFormError("Please enter a Subject / Scope for this quotation.");
      return;
    }

    setSaving(true);
    try {
      const res = await axios.post("/api/transactions", form);
      navigate(`/transactions/${res.data.id}`);
    } catch (err: any) {
      console.warn(err);
      setFormError(err.response?.data?.error || "Failed to create commercial quotation.");
      setSaving(false);
    }
  };

  const workflowSteps: WorkflowStep[] = [
    {
      id: "quote-header",
      stepNumber: 1,
      label: "Quotation Header",
      subtitle: "Customer & Scope",
      state: "current"
    },
    {
      id: "boq-lines",
      stepNumber: 2,
      label: "BoQ Line Items",
      subtitle: "Labour & Equipment Rates",
      state: "upcoming"
    },
    {
      id: "margin-vat",
      stepNumber: 3,
      label: "Margin & 15% VAT",
      subtitle: "Terms & Approval",
      state: "upcoming"
    },
    {
      id: "proposal-link",
      stepNumber: 4,
      label: "Link to Proposal",
      subtitle: "Binding Handover",
      state: "upcoming"
    }
  ];

  const filteredClients = clients.filter((c) => {
    if (clientTypeFilter === "ALL") return true;
    return c.type === clientTypeFilter;
  });

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <PageBreadcrumb
        items={[
          { label: "Commercial & Contracts" },
          { label: "Enterprise Quotes & Costing", href: "/transactions" },
          { label: "New Commercial Quotation" }
        ]}
      />

      <WorkflowStepper
        title="Commercial Quotation Formulation • صياغة عرض سعر جديد"
        steps={workflowSteps}
      />

      <FormError message={formError} />

      <form onSubmit={handleSave} className="space-y-6">
        {/* Section 1: Customer Partner & Classification */}
        <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-brand-border pb-3">
            <Building2 size={18} className="text-brand-purple" />
            <h2 className="text-sm font-bold text-brand-text-primary">
              1. Customer Partner & Account Allocation
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Partner Entity Filter
              </label>
              <select
                value={clientTypeFilter}
                onChange={(e) => setClientTypeFilter(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="CLIENT">Clients Only (العملاء)</option>
                <option value="VENDOR">Vendors / Suppliers (الموردين)</option>
                <option value="ALL">All Partner Accounts</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Assigned Business Partner *
              </label>
              <select
                required
                value={form.clientId}
                onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="" disabled>
                  Select partner organization
                </option>
                {filteredClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code ? `[${c.code}] ` : ""}
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Section 2: Quotation Scope & RFQ / Proposal Link */}
        <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-brand-border pb-3">
            <Receipt size={18} className="text-brand-purple" />
            <h2 className="text-sm font-bold text-brand-text-primary">
              2. Quotation Scope & Linked Commercial Dossiers
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5 md:col-span-3">
              <label className="block text-xs font-bold text-brand-text-primary">
                Quotation Subject / Description *
              </label>
              <input
                type="text"
                required
                value={form.subject}
                onChange={(e) => setForm({ ...form, subject: e.target.value })}
                placeholder="e.g. Crane Mobilization & Heavy Haulage for Riyadh Metro Phase 2"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Linked Enquiry / RFQ (Optional)
              </label>
              <select
                value={form.rfqId}
                onChange={(e) => setForm({ ...form, rfqId: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="">No linked RFQ (Standalone Quote)</option>
                {rfqs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code ? `[${r.code}] ` : ""}
                    {r.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Linked Proposal Dossier (Optional)
              </label>
              <select
                value={form.proposalId}
                onChange={(e) => setForm({ ...form, proposalId: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="">Generate or link later in Step 4</option>
                {proposals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code ? `[${p.code}] ` : ""}
                    {p.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Commercial Currency
              </label>
              <input
                type="text"
                disabled
                value="SAR (Saudi Riyal) - 15% VAT Applicable"
                className="w-full px-3.5 py-2.5 bg-slate-100 border border-brand-border rounded-xl text-xs font-bold font-mono text-brand-text-secondary cursor-not-allowed"
              />
            </div>
          </div>
        </div>

        {/* Section 3: Initial Commercial Terms & Validity */}
        <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs space-y-4">
          <div className="flex items-center gap-2 border-b border-brand-border pb-3">
            <Truck size={18} className="text-brand-purple" />
            <h2 className="text-sm font-bold text-brand-text-primary">
              3. Baseline Commercial Terms & Delivery Window
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Quote Validity Period (Days)
              </label>
              <input
                type="number"
                min="1"
                value={form.quoteValidityDays}
                onChange={(e) =>
                  setForm({ ...form, quoteValidityDays: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-mono font-bold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Delivery Lead Window (Min–Max Days)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min="1"
                  value={form.deliveryWindowMinDays}
                  onChange={(e) =>
                    setForm({ ...form, deliveryWindowMinDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-mono font-bold text-center"
                />
                <input
                  type="number"
                  min="1"
                  value={form.deliveryWindowMaxDays}
                  onChange={(e) =>
                    setForm({ ...form, deliveryWindowMaxDays: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-mono font-bold text-center"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-brand-text-primary">
                Mobilization Delivery Mode
              </label>
              <select
                value={form.subVendorDeliveryType}
                onChange={(e) =>
                  setForm({ ...form, subVendorDeliveryType: e.target.value })
                }
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary"
              >
                <option value="DIRECT_TO_SITE">Direct to Site (توصيل للموقع)</option>
                <option value="GCM_CENTRAL_YARD">GCM Central Yard (مستودع الشركة)</option>
                <option value="CLIENT_PICKUP">Client Ex-Works Pickup (تسليم المصنع)</option>
              </select>
            </div>

            <div className="space-y-1.5 md:col-span-3">
              <label className="block text-xs font-bold text-brand-text-primary">
                Standard Payment Terms
              </label>
              <input
                type="text"
                value={form.paymentTerms}
                onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={() => navigate("/transactions")}
            className="px-4 py-2 text-xs font-bold text-brand-text-secondary hover:text-brand-text-primary transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <ActionButton type="submit" variant="primary" icon={Save} loading={saving}>
            Save Header & Formulate BoQ Items →
          </ActionButton>
        </div>
      </form>
    </div>
  );
}
