import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Search,
  FileUp,
  CheckCircle2,
  Truck,
  Users,
  Package,
  Plus,
  Award,
  Sparkles,
  Building2,
} from "lucide-react";
import axios from "axios";
import {
  PageBreadcrumb,
  ActionButton,
  WorkflowStepper,
  FormError,
  FormSuccess,
  getRfqWorkflowSteps,
} from "./SharedComponents";

export default function RfqSourcing() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [rfq, setRfq] = useState<any>(null);
  const [bids, setBids] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [materials, setMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [addingBid, setAddingBid] = useState(false);
  const [buildingQuote, setBuildingQuote] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [markupPct, setMarkupPct] = useState<number>(20);
  const [newBid, setNewBid] = useState({
    materialId: "",
    description: "",
    quantity: 1,
    unit: "PCS",
    vendorId: "",
    unitCost: 0,
    leadTimeDays: 7,
    notes: "",
  });

  const loadData = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [rfqRes, bidsRes, supRes, matRes] = await Promise.all([
        axios.get(`/api/rfqs/${id}`),
        axios.get(`/api/rfqs/${id}/vendor-bids`).catch(() => ({ data: [] })),
        axios.get("/api/procurement/suppliers").catch(() => ({ data: [] })),
        axios.get("/api/sales/catalogue").catch(() => ({ data: [] })),
      ]);
      setRfq(rfqRes.data);
      setBids(Array.isArray(bidsRes.data) ? bidsRes.data : []);
      setSuppliers(Array.isArray(supRes.data) ? supRes.data : []);
      setMaterials(Array.isArray(matRes.data) ? matRes.data : []);
    } catch (err) {
      console.warn(err);
      setError("Failed to retrieve commercial enquiry sourcing parameters.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  const handleMaterialPick = (materialId: string) => {
    const mat = materials.find((m) => m.id === materialId);
    setNewBid((prev) => ({
      ...prev,
      materialId,
      description: mat ? mat.name : prev.description,
      unit: mat?.unit || prev.unit,
      unitCost: mat && Number(mat.unitCost) > 0 ? Number(mat.unitCost) : prev.unitCost,
    }));
  };

  const handleAddBid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setError(null);
    setSuccess(null);
    setAddingBid(true);
    try {
      await axios.post(`/api/rfqs/${id}/vendor-bids`, {
        materialId: newBid.materialId || undefined,
        description: newBid.description.trim(),
        quantity: Number(newBid.quantity),
        unit: newBid.unit || "PCS",
        vendorId: newBid.vendorId,
        unitCost: Number(newBid.unitCost),
        leadTimeDays: Number(newBid.leadTimeDays) || undefined,
        notes: newBid.notes.trim() || undefined,
      });
      setNewBid({
        materialId: "",
        description: "",
        quantity: 1,
        unit: "PCS",
        vendorId: "",
        unitCost: 0,
        leadTimeDays: 7,
        notes: "",
      });
      setSuccess("Supplier quote recorded in the Bids Matrix.");
      await loadData();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to record supplier quote bid.");
    } finally {
      setAddingBid(false);
    }
  };

  const handleSelectWinner = async (bidId: string) => {
    if (!id) return;
    setError(null);
    setSuccess(null);
    try {
      await axios.post(`/api/rfqs/${id}/vendor-bids/${bidId}/select`);
      setSuccess("Winning supplier bid selected for BoQ quotation.");
      await loadData();
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to select winning vendor bid.");
    }
  };

  const handleBuildQuoteFromBids = async () => {
    if (!id) return;
    setError(null);
    setSuccess(null);
    setBuildingQuote(true);
    try {
      const res = await axios.post(`/api/rfqs/${id}/build-quote-from-bids`, {
        markupPct: Number(markupPct) || 0,
      });
      navigate(`/transactions/${res.data.id}`);
    } catch (err: any) {
      setError(err.response?.data?.error || "Failed to build BoQ quote from selected supplier bids.");
      setBuildingQuote(false);
    }
  };

  const handleStartSourcing = async () => {
    setSaving(true);
    setError(null);
    try {
      await axios.put(`/api/rfqs/${id}`, { status: "Proposal Preparation" });
      navigate(`/rfqs/${id}`);
    } catch (err: any) {
      console.warn(err);
      setError(err.response?.data?.error || "Failed to update pipeline stage to Proposal Preparation.");
      setSaving(false);
    }
  };

  const selectedCount = bids.filter((b) => b.isSelected).length;

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Loading sourcing &amp; supplier bids matrix...
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={error} />
      <FormSuccess message={success} />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <PageBreadcrumb
          items={[
            { label: "Sales & CRM", href: "/rfqs" },
            { label: "Enquiries & RFQs", href: "/rfqs" },
            { label: rfq?.code || "Enquiry", href: `/rfqs/${id}` },
            { label: "Sourcing & Supplier Bids Matrix" },
          ]}
        />
        <Link
          to={`/rfqs/${id}`}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Dossier
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      {rfq && (
        <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Commercial Lifecycle
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                Step 4 of 6: Vendor Sourcing &amp; Bids Matrix
              </span>
            </div>
            <span className="text-xs font-medium text-slate-500">
              Dossier: {rfq.code}
            </span>
          </div>
          <WorkflowStepper steps={getRfqWorkflowSteps(rfq.id, rfq.status, "sourcing")} />
        </div>
      )}

      {/* Supplier Bids Comparison Matrix Card */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs p-5 sm:p-6 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-indigo-50 border border-indigo-100 rounded-lg flex items-center justify-center text-brand-purple shrink-0">
              <Award size={18} />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 tracking-tight">
                Supplier Quotes &amp; Bids Comparison Matrix
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Compare competing supplier quotes for <strong className="font-mono text-slate-700">{rfq?.code}</strong>, pick winning vendors per material item, and build your client BoQ quotation in 1 click.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-indigo-50/70 border border-indigo-100 rounded-xl p-2 shrink-0 flex-wrap">
            <label className="text-xs font-semibold text-indigo-900 ps-1">Markup %</label>
            <input
              type="number"
              min="0"
              max="500"
              step="1"
              value={markupPct}
              onChange={(e) => setMarkupPct(Number(e.target.value))}
              className="w-16 h-9 px-2 bg-white border border-indigo-200 rounded-lg text-xs font-mono font-semibold text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
            />
            <ActionButton
              type="button"
              variant="primary"
              icon={Sparkles}
              loading={buildingQuote}
              disabled={selectedCount === 0}
              onClick={handleBuildQuoteFromBids}
            >
              Build BoQ Quote ({selectedCount} Selected) →
            </ActionButton>
          </div>
        </div>

        {/* Add Supplier Bid Form */}
        <form onSubmit={handleAddBid} className="p-4 bg-slate-50/70 border border-brand-border rounded-xl space-y-3">
          <div className="text-xs font-semibold text-slate-700">
            + Record Supplier Quotation Bid
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Material SKU (Optional)</label>
              <select
                value={newBid.materialId}
                onChange={(e) => handleMaterialPick(e.target.value)}
                className="w-full h-9 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              >
                <option value="">Custom / Non-Catalog Item</option>
                {materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} — {m.name} (Stock: {m.availableQuantity})
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Item Description *</label>
              <input
                required
                value={newBid.description}
                onChange={(e) => setNewBid({ ...newBid, description: e.target.value })}
                placeholder="e.g. Steel Rebar 16mm Grade 60"
                className="w-full h-9 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Supplier / Vendor *</label>
              <select
                required
                value={newBid.vendorId}
                onChange={(e) => setNewBid({ ...newBid, vendorId: e.target.value })}
                className="w-full h-9 px-2.5 bg-white border border-brand-border rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              >
                <option value="">Select Supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-1">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Qty *</label>
              <input
                type="number"
                required
                min="0.01"
                step="any"
                value={newBid.quantity}
                onChange={(e) => setNewBid({ ...newBid, quantity: Number(e.target.value) })}
                className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-semibold text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              />
            </div>
            <div className="md:col-span-1">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Unit Cost *</label>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={newBid.unitCost}
                onChange={(e) => setNewBid({ ...newBid, unitCost: Number(e.target.value) })}
                className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono font-semibold text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              />
            </div>
            <div className="md:col-span-1">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Lead (d)</label>
              <input
                type="number"
                min="0"
                value={newBid.leadTimeDays}
                onChange={(e) => setNewBid({ ...newBid, leadTimeDays: Number(e.target.value) })}
                className="w-full h-9 px-2 bg-white border border-brand-border rounded-lg text-xs font-mono text-end focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple"
              />
            </div>
            <div className="md:col-span-1">
              <ActionButton type="submit" variant="primary" icon={Plus} loading={addingBid} className="w-full h-9 justify-center">
                Add
              </ActionButton>
            </div>
          </div>
        </form>

        {/* Bids Matrix Table */}
        <div className="overflow-x-auto border border-brand-border rounded-xl">
          <table className="w-full text-start text-xs sm:text-sm">
            <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-start whitespace-nowrap">Bid #</th>
                <th className="px-4 py-3 text-start whitespace-nowrap">Material / Description</th>
                <th className="px-4 py-3 text-start whitespace-nowrap">Supplier</th>
                <th className="px-4 py-3 text-end whitespace-nowrap">Qty / Unit</th>
                <th className="px-4 py-3 text-end whitespace-nowrap">Unit Cost (SAR)</th>
                <th className="px-4 py-3 text-end whitespace-nowrap">Total Cost (SAR)</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">Lead Time</th>
                <th className="px-4 py-3 text-end whitespace-nowrap">Selection</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {bids.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-xs text-slate-500">
                    No supplier quotes recorded yet. Add 2+ competing vendor bids above to compare rates and select the winning supplier.
                  </td>
                </tr>
              ) : (
                bids.map((bid) => (
                  <tr key={bid.id} className={bid.isSelected ? "bg-emerald-50/50" : "hover:bg-slate-50/70 transition-colors"}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-600">{bid.code}</td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{bid.description}</div>
                      {bid.material && (
                        <span className="inline-block mt-0.5 text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-100">
                          SKU: {bid.material.code}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                        <Building2 size={12} className="text-slate-400 shrink-0" />
                        {bid.vendor?.name || "—"}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">{bid.vendor?.code || ""}</div>
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs">
                      {bid.quantity} <span className="text-slate-400">{bid.unit}</span>
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      SAR {Number(bid.unitCost || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      {bid.isLowestBid && (
                        <span className="block text-[11px] font-semibold text-emerald-700 font-sans">
                          ★ Lowest Cost
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-end font-mono text-xs font-semibold text-brand-purple tabular-nums">
                      SAR {Number(bid.totalCost || bid.quantity * bid.unitCost).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-center font-mono text-xs text-slate-600">
                      {bid.leadTimeDays ? `${bid.leadTimeDays}d` : "—"}
                    </td>
                    <td className="px-4 py-3 text-end whitespace-nowrap">
                      {bid.isSelected ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold text-xs border border-emerald-200">
                          <CheckCircle2 size={13} /> Selected Winner
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleSelectWinner(bid.id)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-brand-purple hover:bg-indigo-50 font-semibold text-xs cursor-pointer transition-colors"
                        >
                          Select Winner
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Sourcing Directives Reference Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-1.5">
            <div className="flex items-center gap-2 text-brand-purple font-semibold text-xs">
              <Truck size={15} /> Heavy Fleet &amp; Mobilization
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Verify lowbed transport, crane mobilization, and delivery lead-time commitments from Yanbu / Jubail hubs.
            </p>
          </div>
          <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-1.5">
            <div className="flex items-center gap-2 text-blue-700 font-semibold text-xs">
              <Users size={15} /> Certified Manpower Logistics
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Confirm Aramco-certified crews, scaffolding supervisors, and shift rate cards before quotation lock.
            </p>
          </div>
          <div className="p-4 bg-slate-50/80 border border-brand-border rounded-xl space-y-1.5">
            <div className="flex items-center gap-2 text-emerald-700 font-semibold text-xs">
              <Package size={15} /> Back-to-Back Material Supply
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Selected supplier bids automatically carry Material SKU &amp; Preferred Vendor into BoQ Quotes → Sales Orders → Back-to-Back POs.
            </p>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <Link to={`/rfqs/${id}/transaction`}>
            <button
              type="button"
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-brand-border rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Open Existing Quotation Sheet
            </button>
          </Link>

          <ActionButton
            type="button"
            variant="primary"
            loading={saving}
            icon={FileUp}
            onClick={handleStartSourcing}
          >
            Transition to Proposal Prep →
          </ActionButton>
        </div>
      </div>
    </div>
  );
}
