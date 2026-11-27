import { useState, useEffect } from "react";
import { useLocation, useNavigate, useParams, Link } from "react-router-dom";
import { 
  FileText, ShieldCheck, ClipboardCheck, ArrowLeft, Plus, Trash2,
  Check, CheckCircle2, AlertCircle, EyeOff, Building, ShoppingBag, Truck, Download,
  Receipt, AlertTriangle
} from "lucide-react";
import axios from "axios";
import { format } from "date-fns";
import { formatSafe } from "../lib/dateUtils";
import { downloadAuthenticatedFile } from "../lib/apiFetch";
import { FormError, WorkflowStepper, getPoWorkflowSteps, WorkflowPrerequisiteBanner } from "./SharedComponents";

export default function ProcurementModule() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentRole = localStorage.getItem("gcm_user_role") || "Admin";

  const [pos, setPos] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const isCostMasked = !(
    currentRole === "Admin" || 
    currentRole === "System Admin" ||
    currentRole === "MD / Executive Director" || 
    currentRole === "Finance Manager" || 
    currentRole === "Procurement Manager"
  );

  useEffect(() => {
    fetchData();
  }, [location.pathname, currentRole]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [posRes, projectsRes] = await Promise.all([
        axios.get("/api/procurement/pos"),
        axios.get("/api/projects?pageSize=500").catch(() => ({ data: [] }))
      ]);
      setPos(posRes.data || []);
      const rawProjects = projectsRes.data;
      const projectList = Array.isArray(rawProjects) ? rawProjects : (rawProjects?.items || []);
      setProjects(projectList);
    } catch (err) {
      console.warn(err);
    } finally {
      setLoading(false);
    }
  };

  const path = location.pathname;
  if (path === "/procurement/pos/new") {
    return <NewPoForm projects={projects} onDone={() => { navigate("/procurement"); fetchData(); }} />;
  }
  if (path.startsWith("/procurement/pos/") && path.endsWith("/grn")) {
    const poId = path.split("/")[3];
    return <LogGrnView id={poId} onDone={() => { navigate("/procurement"); fetchData(); }} />;
  }
  if (path.startsWith("/procurement/pos/") && path.endsWith("/approval")) {
    const poId = path.split("/")[3];
    return <PoApprovalView id={poId} currentRole={currentRole} onDone={() => { navigate("/procurement"); fetchData(); }} />;
  }
  if (path.startsWith("/procurement/pos/")) {
    const poId = path.split("/")[3];
    return <PoDetailsView id={poId} projects={projects} isCostMasked={isCostMasked} onDone={() => navigate("/procurement")} />;
  }

  // Dashboard Stats
  const totalPOAmount = pos
    .filter(p => p.status !== "REJECTED")
    .reduce((sum, p) => sum + (Number(p.totalAmount) || 0), 0);

  const pendingPOs = pos.filter(p => p.status === "PENDING_APPROVAL").length;
  const orderedPOs = pos.filter(p => p.status === "ORDERED").length;

  return (
    <div className="space-y-6 animate-fade-in">
      <FormError message={formError} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <nav className="flex items-center gap-2 text-xs font-medium text-brand-text-secondary mb-2">
            <Link to="/" className="hover:text-brand-purple">ERP</Link>
            <span>/</span>
            <span className="text-brand-text-primary font-semibold">Procurement Logistics</span>
          </nav>
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">Commercial Procurement</h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Issue formal Purchase Orders, manage executive approvals, and log structural site GRNs.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <Link
            to="/procurement/pos/new"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold bg-brand-purple hover:bg-indigo-700 text-white shadow-sm cursor-pointer"
          >
            <Plus size={14} /> Design Purchase Order (PO)
          </Link>
        </div>
      </div>

      {/* KPI Panel */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Aggregate PO Volume</span>
            <div className="text-2xl font-bold text-brand-text-primary">
              {isCostMasked ? "SR [MASKED]" : `SR ${totalPOAmount.toLocaleString()}`}
            </div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Approved & Active purchases</p>
          </div>
          <div className="p-2.5 rounded-lg border border-indigo-100 bg-indigo-50 text-brand-purple">
            <ShoppingBag size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Awaiting Approval</span>
            <div className="text-2xl font-bold text-amber-600">{pendingPOs} POs</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Requires Executive signoff</p>
          </div>
          <div className="p-2.5 rounded-lg border border-amber-100 bg-amber-50 text-amber-600">
            <ShieldCheck size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Issued / Ordered</span>
            <div className="text-2xl font-bold text-brand-blue">{orderedPOs} active</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Dispatched to suppliers</p>
          </div>
          <div className="p-2.5 rounded-lg border border-blue-100 bg-blue-50 text-brand-blue">
            <Truck size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Total POs Created</span>
            <div className="text-2xl font-bold text-brand-text-primary">{pos.length} POs</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Lifecycle purchase history</p>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-600">
            <FileText size={20} />
          </div>
        </div>
      </div>

      {/* Main PO Grid */}
      <div className="bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs">
        <div className="border-b border-brand-border pb-4 mb-4 flex items-center justify-between">
          <h3 className="font-bold text-sm text-brand-text-primary flex items-center gap-2">
            <ClipboardCheck size={16} className="text-brand-purple" /> Purchase Orders Ledger
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[9px] tracking-wider">
                <th className="p-3">PO Number</th>
                <th className="p-3">Vendor / Project</th>
                <th className="p-3">Items / Fulfillment</th>
                <th className="p-3">Total Amount</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pos.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-brand-text-secondary">No purchase orders found.</td>
                </tr>
              ) : (
                pos.map(p => (
                  <tr key={p.id} className="hover:bg-slate-50/50">
                    <td className="p-3">
                      <Link to={`/procurement/pos/${p.id}`} className="font-mono font-bold text-brand-purple hover:underline">
                        {p.code}
                      </Link>
                      <span className="block text-[9px] text-brand-text-secondary font-mono mt-0.5">
                        {formatSafe(p.createdAt, "yyyy-MM-dd")}
                      </span>
                    </td>
                    <td className="p-3">
                      <span className="font-bold text-brand-text-primary flex items-center gap-1">
                        <Building size={12} className="text-slate-400" /> {p.supplierName || p.supplier}
                      </span>
                      <span className="text-[10px] text-brand-text-secondary font-semibold block mt-0.5">
                        {p.project?.code || "Operational Cost"}
                      </span>
                    </td>
                    <td className="p-3">
                      <span className="text-brand-text-primary font-semibold">{p.items?.length || 0} line items</span>
                      <span className="block text-[9px] text-brand-text-secondary mt-0.5 uppercase font-mono font-semibold">
                        Receipt: {p.status === "FULLY_RECEIVED" ? "Complete" : p.status === "GRN_PENDING" ? "Partial" : "Unfulfilled"}
                      </span>
                    </td>
                    <td className="p-3 font-mono font-bold text-slate-800">
                      {isCostMasked || p.totalAmount === "Restricted" ? "SR [MASKED]" : `SR ${(Number(p.totalAmount) || 0).toLocaleString()}`}
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full font-bold text-[9px] font-mono uppercase ${
                        p.status === "DRAFT" ? "bg-slate-100 text-slate-600" :
                        p.status === "PENDING_APPROVAL" ? "bg-amber-50 text-amber-600" :
                        p.status === "APPROVED" ? "bg-blue-50 text-blue-700" :
                        p.status === "ORDERED" ? "bg-indigo-50 text-indigo-700" : "bg-emerald-50 text-emerald-700"
                      }`}>
                        {p.status?.replace("_", " ") || ""}
                      </span>
                    </td>
                    <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                      <Link
                        to={`/procurement/pos/${p.id}/approval`}
                        className="bg-white border border-brand-border text-brand-purple hover:bg-slate-50 font-bold text-[10px] px-2 py-1 rounded inline-block shadow-2xs"
                      >
                        Review PO
                      </Link>
                      <Link
                        to={`/procurement/pos/${p.id}/grn`}
                        className="bg-indigo-50 border border-indigo-100 text-brand-purple hover:bg-indigo-100 font-bold text-[10px] px-2.5 py-1 rounded inline-block shadow-2xs"
                      >
                        Log GRN
                      </Link>
                      <Link
                        to={`/procurement/pos/${p.id}`}
                        className="bg-slate-100 text-slate-700 hover:bg-slate-200 font-bold text-[10px] px-2 py-1 rounded inline-block"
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
  );
}

// Subcomponent: New PO Form with dynamic item rows
function NewPoForm({ projects, onDone }: any) {
  const [supplier, setSupplier] = useState("Saudi Iron & Steel Co.");
  const [projectId, setProjectId] = useState("");
  const [items, setItems] = useState<any[]>([{ description: "Deformed Steel Bars 12mm", quantity: 100, unitPrice: 12 }]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleAddItemRow = () => {
    setItems([...items, { description: "", quantity: 1, unitPrice: 0 }]);
  };

  const handleRemoveRow = (index: number) => {
    if (items.length > 1) {
      setItems(items.filter((_, i) => i !== index));
    }
  };

  const handleItemChange = (index: number, field: string, val: any) => {
    const updated = [...items];
    updated[index][field] = val;
    setItems(updated);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!supplier) {
      setFormError("Supplier name is required.");
      return;
    }
    setSubmitting(true);
    try {
      await axios.post("/api/procurement/pos", {
        supplierName: supplier,
        supplier,
        projectId: projectId || null,
        items
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to create Purchase Order.");
    } finally {
      setSubmitting(false);
    }
  };

  const grandTotal = items.reduce((sum, item) => sum + (item.quantity * item.unitPrice || 0), 0);

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <FormError message={formError} />
      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">Draft New Purchase Order (PO)</h2>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-brand-text-secondary uppercase">Supplier / Vendor</label>
            <input
              type="text"
              required
              value={supplier}
              onChange={e => setSupplier(e.target.value)}
              className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
              placeholder="e.g. Al-Rashed Cement"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-brand-text-secondary uppercase">Charge to Project</label>
            <select
              value={projectId}
              onChange={e => setProjectId(e.target.value)}
              className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            >
              <option value="">Operational General Overhead</option>
              {projects.map((p: any) => (
                <option key={p.id} value={p.id}>{p.code} - {p.title}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Dynamic Items Builder */}
        <div className="space-y-3">
          <div className="flex justify-between items-center border-b pb-2">
            <h4 className="text-xs font-bold text-brand-text-primary uppercase">Purchase Line Items</h4>
            <button
              type="button"
              onClick={handleAddItemRow}
              className="text-brand-purple hover:underline text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus size={12} /> Add Item Row
            </button>
          </div>

          <div className="space-y-2 max-h-[250px] overflow-y-auto pr-1">
            {items.map((it, idx) => (
              <div key={idx} className="flex gap-2 items-center">
                <div className="flex-1">
                  <input
                    type="text"
                    required
                    value={it.description}
                    onChange={e => handleItemChange(idx, "description", e.target.value)}
                    className="w-full border border-brand-border bg-slate-50/50 rounded-lg px-3 py-1.5 text-xs focus:bg-white focus:outline-none"
                    placeholder="Material description / item code..."
                  />
                </div>
                <div className="w-20">
                  <input
                    type="number"
                    required
                    value={it.quantity}
                    onChange={e => handleItemChange(idx, "quantity", parseFloat(e.target.value))}
                    className="w-full border border-brand-border bg-slate-50/50 rounded-lg px-3 py-1.5 text-xs focus:bg-white focus:outline-none"
                    placeholder="Qty"
                    min="1"
                  />
                </div>
                <div className="w-24">
                  <input
                    type="number"
                    required
                    value={it.unitPrice}
                    onChange={e => handleItemChange(idx, "unitPrice", parseFloat(e.target.value))}
                    className="w-full border border-brand-border bg-slate-50/50 rounded-lg px-3 py-1.5 text-xs focus:bg-white focus:outline-none"
                    placeholder="Unit Price"
                    min="0"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveRow(idx)}
                  className="p-2 text-slate-400 hover:text-red-500 rounded"
                  title="Remove Item"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between p-3.5 bg-indigo-50 border border-indigo-100 rounded-lg">
          <div>
            <span className="text-xs font-bold text-brand-text-secondary uppercase">Estimated grand total:</span>
            <span className="block text-base font-extrabold text-indigo-900 font-mono">SAR {grandTotal.toLocaleString()}</span>
          </div>
          <p className="text-[10px] text-indigo-950 font-semibold max-w-sm text-right leading-normal">
            New purchase drafts are logged with PENDING_APPROVAL status. PO cannot be issued or ordered until formal executive authorization is granted.
          </p>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-brand-border">
          <button
            type="button"
            onClick={onDone}
            className="border border-brand-border hover:bg-slate-50 text-brand-text-primary px-4 py-2 rounded-lg text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-bold"
          >
            {submitting ? "Submitting..." : "Draft Purchase Order"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Subcomponent: Log GRN View
function LogGrnView({ id, onDone }: any) {
  const [po, setPo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [grnQuantities, setGrnQuantities] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    axios.get(`/api/procurement/pos`).then(res => {
      const list = Array.isArray(res.data) ? res.data : [];
      const found = list.find((x: any) => x.id === id);
      setPo(found);
      const qtys: Record<string, number> = {};
      if (found && found.items) {
        found.items.forEach((item: any) => {
          qtys[item.id] = item.quantity - item.receivedQuantity; // default to remaining
        });
      }
      setGrnQuantities(qtys);
      setLoading(false);
    });
  }, [id]);

  const handleQtyChange = (itemId: string, val: number) => {
    setGrnQuantities(prev => ({
      ...prev,
      [itemId]: val
    }));
  };

  const handleSubmitGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const itemsPayload = Object.entries(grnQuantities).map(([itemId, receivedQty]) => ({
        itemId,
        receivedQuantity: receivedQty
      }));
      await axios.post(`/api/procurement/pos/${id}/grn`, { items: itemsPayload });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to log GRN.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="text-center text-xs py-8">Loading Purchase Order...</div>;
  if (!po) return <div className="text-center text-xs py-8 text-red-500 font-bold">PO not found.</div>;

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <WorkflowStepper steps={getPoWorkflowSteps(po.id, po.status, "grn")} />

      {po.status !== "ORDERED" && po.status !== "GRN_PENDING" && po.status !== "FULLY_RECEIVED" && (
        <WorkflowPrerequisiteBanner
          stageTitle="PO Pending Supplier Dispatch"
          message={`This Purchase Order is currently in ${po.status} status. Formal supplier dispatch typically precedes goods delivery, but warehouse intake line verification remains open.`}
          actionLabel="View Purchase Order Details"
          actionHref={`/procurement/pos/${po.id}`}
        />
      )}

      <FormError message={formError} />
      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">Goods Received Note (GRN): {po.code}</h2>
      </div>

      <div className="p-3 bg-slate-50 border rounded text-xs font-mono">
        <p><strong>Supplier:</strong> {po.supplierName || po.supplier}</p>
        <p><strong>Status:</strong> {po.status}</p>
      </div>

      <form onSubmit={handleSubmitGrn} className="space-y-4">
        <div className="space-y-3">
          <h4 className="text-xs font-bold text-brand-text-primary uppercase border-b pb-1">Specify Quantities Received</h4>
          {po.items?.map((item: any) => (
            <div key={item.id} className="p-3 bg-slate-50 rounded-lg border flex items-center justify-between text-xs">
              <div className="flex-1">
                <span className="font-bold block text-slate-800">{item.description}</span>
                <span className="font-mono text-brand-text-secondary text-[10px]">
                  Ordered: {item.quantity} | Already Received: {item.receivedQuantity}
                </span>
              </div>
              <div className="w-24">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Received Now</label>
                <input
                  type="number"
                  required
                  value={grnQuantities[item.id] || 0}
                  onChange={e => handleQtyChange(item.id, parseFloat(e.target.value))}
                  className="w-full border border-brand-border bg-white rounded px-2.5 py-1 font-mono text-xs focus:outline-none"
                  min="0"
                  max={item.quantity - item.receivedQuantity}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-brand-border">
          <button
            type="button"
            onClick={onDone}
            className="border border-brand-border hover:bg-slate-50 text-brand-text-primary px-4 py-2 rounded-lg text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-bold"
          >
            {submitting ? "Saving..." : "Generate Goods Received Note"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Subcomponent: PO Approval View
function PoApprovalView({ id, currentRole, onDone }: any) {
  const [po, setPo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    axios.get(`/api/procurement/pos`).then(res => {
      const list = Array.isArray(res.data) ? res.data : [];
      const found = list.find((x: any) => x.id === id);
      setPo(found);
      setLoading(false);
    });
  }, [id]);

  const handleApprove = async () => {
    setFormError(null);
    try {
      await axios.put(`/api/procurement/pos/${id}`, { status: "APPROVED" });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "PO approval failed.");
    }
  };

  const handleReject = async () => {
    setFormError(null);
    try {
      await axios.put(`/api/procurement/pos/${id}`, { status: "REJECTED" });
      onDone();
    } catch (err) {
      setFormError("PO rejection failed.");
    }
  };

  if (loading) return <div className="text-center text-xs py-8">Loading PO details...</div>;
  if (!po) return <div className="text-center text-xs py-8 text-red-500 font-bold">PO not found.</div>;

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <WorkflowStepper steps={getPoWorkflowSteps(po.id, po.status, "approval")} />

      {po.status === "APPROVED" && (
        <WorkflowPrerequisiteBanner
          stageTitle="Purchase Order Already Approved"
          message="This PO has already received executive approval. It is ready for supplier dispatch or goods receipt."
          actionLabel="View Purchase Order Details"
          actionHref={`/procurement/pos/${po.id}`}
        />
      )}

      <FormError message={formError} />
      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">Executive Review: {po.code}</h2>
      </div>

      <div className="p-4 bg-slate-50 border border-slate-100 rounded-lg space-y-2 text-xs">
        <div className="flex justify-between"><span>Vendor:</span> <span className="font-bold">{po.supplierName || po.supplier}</span></div>
        <div className="flex justify-between"><span>Grand Total PO value:</span> <span className="font-bold font-mono text-brand-purple">SAR {po.totalAmount.toLocaleString()}</span></div>
        <div className="flex justify-between"><span>Items count:</span> <span className="font-bold font-mono">{po.items?.length || 0} items</span></div>
      </div>

      <div className="flex justify-end gap-2.5">
        <button
          onClick={handleReject}
          className="bg-red-50 hover:bg-red-100 text-red-600 border border-red-100 px-4 py-2 rounded-lg text-xs font-bold cursor-pointer"
        >
          Reject Order
        </button>
        <button
          onClick={handleApprove}
          className="bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1"
        >
          <Check size={14} /> Approve Purchase Order
        </button>
      </div>
    </div>
  );
}

// Subcomponent: PO Details View
function PoDetailsView({ id, projects, isCostMasked, onDone }: any) {
  const [po, setPo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // 3-Way Matching State
  const [invoiceNumber, setInvoiceNumber] = useState<string>("");
  const [lineOverrides, setLineOverrides] = useState<Record<string, { quantity: number; unitPrice: number }>>({});
  const [verifying, setVerifying] = useState(false);
  const [approving, setApproving] = useState(false);
  const [matchResult, setMatchResult] = useState<any>(null);
  const [approvalSuccess, setApprovalSuccess] = useState<any>(null);

  const fetchPo = async () => {
    try {
      const res = await axios.get(`/api/procurement/pos`);
      const list = Array.isArray(res.data) ? res.data : [];
      const found = list.find((x: any) => x.id === id);
      setPo(found);
      if (found) {
        if (!invoiceNumber) {
          const suffix = (found.code || "").replace(/[^0-9]/g, "").slice(-4) || "001";
          setInvoiceNumber(`VINV-2026-${suffix}`);
        }
        const initialOverrides: Record<string, { quantity: number; unitPrice: number }> = {};
        (found.items || []).forEach((item: any) => {
          initialOverrides[item.id] = {
            quantity: item.receivedQuantity > 0 ? item.receivedQuantity : item.quantity,
            unitPrice: item.unitPrice
          };
        });
        setLineOverrides(initialOverrides);
      }
    } catch (err: any) {
      console.warn("Failed to fetch PO details:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPo();
  }, [id]);

  const handleDispatchOrder = async () => {
    setFormError(null);
    try {
      await axios.put(`/api/procurement/pos/${id}`, { status: "ORDERED" });
      await fetchPo();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to dispatch PO.");
    }
  };

  const handleLineChange = (itemId: string, field: "quantity" | "unitPrice", val: number) => {
    setLineOverrides(prev => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [field]: val
      }
    }));
    setMatchResult(null);
  };

  const buildInvoiceItemsPayload = () => {
    return (po.items || []).map((it: any) => {
      const override = lineOverrides[it.id] || { quantity: it.receivedQuantity || it.quantity, unitPrice: it.unitPrice };
      return {
        poItemId: it.id,
        description: it.description,
        quantity: Number(override.quantity),
        unitPrice: Number(override.unitPrice)
      };
    });
  };

  const handleVerifyMatch = async () => {
    setFormError(null);
    setApprovalSuccess(null);
    setVerifying(true);
    try {
      const payload = { items: buildInvoiceItemsPayload() };
      const res = await axios.post(`/api/procurement/pos/${id}/verify-3way-match`, payload);
      setMatchResult(res.data);
    } catch (err: any) {
      const errData = err.response?.data;
      setMatchResult(errData || { passed: false, error: "Failed to evaluate 3-way match" });
    } finally {
      setVerifying(false);
    }
  };

  const handleApproveInvoice = async () => {
    setFormError(null);
    setApproving(true);
    try {
      const payload = {
        invoiceNumber: invoiceNumber.trim() || `VINV-${Date.now().toString().slice(-6)}`,
        items: buildInvoiceItemsPayload()
      };
      const res = await axios.post(`/api/procurement/pos/${id}/vendor-invoices/approve`, payload);
      setApprovalSuccess(res.data);
      setMatchResult({ passed: true });
      await fetchPo();
    } catch (err: any) {
      const errData = err.response?.data;
      setMatchResult(errData || { passed: false, error: err.response?.data?.error || "Failed to approve vendor invoice." });
    } finally {
      setApproving(false);
    }
  };

  if (loading) return <div className="text-center text-xs py-8">Loading Purchase Order...</div>;
  if (!po) return <div className="text-center text-xs py-8 text-red-500 font-bold">PO not found.</div>;

  const activeStep = po.status === "DRAFT" ? "draft" :
    po.status === "PENDING_APPROVAL" ? "approval" :
    po.status === "APPROVED" ? "dispatch" :
    po.status === "ORDERED" ? "dispatch" :
    po.status === "GRN_PENDING" ? "grn" : "matching";

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <WorkflowStepper steps={getPoWorkflowSteps(po.id, po.status, activeStep)} />

      <FormError message={formError} />
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-4">
        <div className="flex items-center gap-3">
          <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
          <div>
            <h2 className="text-base font-bold text-brand-text-primary">Purchase Order Details: {po.code}</h2>
            <span className="text-[10px] text-brand-text-secondary font-mono">Created {formatSafe(po.createdAt, "yyyy-MM-dd HH:mm")}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              setFormError(null);
              try {
                await downloadAuthenticatedFile(`/api/procurement/pos/${po.id}/pdf`, `GCM_PO_${po.code}.pdf`);
              } catch (err: any) {
                setFormError(err?.message || "Failed to download PO PDF.");
              }
            }}
            className="border border-brand-border bg-white hover:bg-slate-50 text-brand-text-primary font-bold text-xs px-3 py-2 rounded-lg flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Download size={14} className="text-brand-purple" /> Download Official PDF
          </button>

          <Link
            to={`/procurement/pos/${po.id}/approval`}
            className="border border-brand-border bg-white hover:bg-slate-50 text-brand-text-primary font-bold text-xs px-3 py-2 rounded-lg flex items-center gap-1.5"
          >
            <ShieldCheck size={14} className="text-brand-purple" /> Review / Approval
          </Link>

          {po.status === "APPROVED" && (
            <button
              onClick={handleDispatchOrder}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2 rounded-lg cursor-pointer flex items-center gap-1.5"
            >
              <Truck size={14} /> Dispatch/Order to Supplier
            </button>
          )}

          <Link
            to={`/procurement/pos/${po.id}/grn`}
            className="bg-brand-purple hover:bg-indigo-700 text-white font-bold text-xs px-3 py-2 rounded-lg flex items-center gap-1.5"
          >
            <ClipboardCheck size={14} /> Goods Received Note (GRN)
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 text-xs bg-slate-50 p-4 border border-slate-100 rounded-lg">
        <div className="space-y-1">
          <span className="text-[10px] text-brand-text-secondary uppercase font-bold block">Vendor Info</span>
          <span className="font-bold text-slate-800 block">{po.supplierName || po.supplier}</span>
        </div>
        <div className="space-y-1">
          <span className="text-[10px] text-brand-text-secondary uppercase font-bold block">Project Allocation</span>
          <span className="font-bold text-slate-800 block">{po.project?.title || "Operational Overheads"}</span>
        </div>
      </div>

      <div className="space-y-3">
        <h4 className="text-xs font-bold text-brand-text-primary uppercase border-b pb-1">PO Line Items</h4>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-brand-text-secondary font-bold uppercase text-[9px]">
                <th className="p-2.5">Item Description</th>
                <th className="p-2.5">Ordered Qty</th>
                <th className="p-2.5">Received Qty</th>
                <th className="p-2.5">Unit Price</th>
                <th className="p-2.5 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {po.items?.map((item: any) => (
                <tr key={item.id} className="hover:bg-slate-50/20">
                  <td className="p-2.5 font-semibold text-slate-700">{item.description}</td>
                  <td className="p-2.5 font-mono">{item.quantity}</td>
                  <td className="p-2.5 font-mono text-brand-purple font-bold">{item.receivedQuantity}</td>
                  <td className="p-2.5 font-mono text-slate-600">
                    {isCostMasked ? "•.••" : `SR ${item.unitPrice}`}
                  </td>
                  <td className="p-2.5 font-mono text-right font-bold text-slate-800">
                    {isCostMasked ? "•.••" : `SR ${(item.quantity * item.unitPrice).toLocaleString()}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3-Way Matching & Vendor Invoice Approval Section */}
      <div className="bg-slate-50/70 rounded-xl border border-brand-border p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-brand-border pb-3">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple">
              <Receipt size={18} />
            </div>
            <div>
              <h3 className="font-bold text-sm text-brand-text-primary flex items-center gap-2">
                Step 5: 3-Way Matching & Vendor Invoice Approval
                <span className="px-2 py-0.5 rounded text-[10px] font-bold font-mono bg-blue-100 text-blue-800 border border-blue-200">
                  0% Price / 5% Qty Tolerance
                </span>
              </h3>
              <p className="text-xs text-brand-text-secondary mt-0.5">
                Automated cross-reconciliation of Purchase Order, Goods Received Notes (GRN), and Vendor Invoices prior to Accounts Payable GL posting.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-brand-text-secondary whitespace-nowrap">Invoice #:</label>
            <input
              type="text"
              value={invoiceNumber}
              onChange={e => setInvoiceNumber(e.target.value)}
              placeholder="e.g. VINV-2026-001"
              className="px-3 py-1.5 border border-brand-border bg-white rounded-lg text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>
        </div>

        {/* 3-Way Reconciliation Comparison Grid */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs bg-white rounded-lg border border-brand-border overflow-hidden">
            <thead>
              <tr className="bg-slate-100/70 text-brand-text-secondary font-bold uppercase text-[9px] border-b border-brand-border">
                <th className="p-2.5">Line Description</th>
                <th className="p-2.5 text-center">1. PO Ordered Qty</th>
                <th className="p-2.5 text-center">2. GRN Received Qty</th>
                <th className="p-2.5 text-center">3. Vendor Invoice Qty</th>
                <th className="p-2.5 text-center">PO Price (SAR)</th>
                <th className="p-2.5 text-center">Invoice Price (SAR)</th>
                <th className="p-2.5 text-center">Variances</th>
                <th className="p-2.5 text-right">Invoice Line Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {po.items?.map((item: any) => {
                const override = lineOverrides[item.id] || { quantity: item.receivedQuantity || item.quantity, unitPrice: item.unitPrice };
                const priceDiff = Math.abs(Number(override.unitPrice) - Number(item.unitPrice));
                const priceVariance = item.unitPrice > 0 ? (priceDiff / item.unitPrice) : 0;

                const grnQty = Number(item.receivedQuantity || 0);
                const invQty = Number(override.quantity);
                const qtyDiff = Math.abs(invQty - grnQty);
                const qtyVariance = grnQty > 0 ? (qtyDiff / grnQty) : (invQty === 0 ? 0 : 1);

                const priceExceeded = priceVariance > 0.0001;
                const qtyExceeded = qtyVariance > 0.05;

                return (
                  <tr key={item.id} className="hover:bg-slate-50/50">
                    <td className="p-2.5 font-semibold text-slate-800">{item.description}</td>
                    <td className="p-2.5 text-center font-mono text-slate-600">{item.quantity}</td>
                    <td className="p-2.5 text-center font-mono font-bold text-indigo-700 bg-indigo-50/30">
                      {item.receivedQuantity}
                    </td>
                    <td className="p-2.5 text-center">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={override.quantity}
                        onChange={e => handleLineChange(item.id, "quantity", parseFloat(e.target.value) || 0)}
                        className={`w-20 px-2 py-1 text-center font-mono text-xs border rounded ${
                          qtyExceeded ? "border-red-400 bg-red-50 text-red-700" : "border-brand-border bg-white"
                        }`}
                      />
                    </td>
                    <td className="p-2.5 text-center font-mono text-slate-600">
                      {isCostMasked ? "•.••" : `SR ${item.unitPrice}`}
                    </td>
                    <td className="p-2.5 text-center">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={override.unitPrice}
                        onChange={e => handleLineChange(item.id, "unitPrice", parseFloat(e.target.value) || 0)}
                        className={`w-24 px-2 py-1 text-center font-mono text-xs border rounded ${
                          priceExceeded ? "border-red-400 bg-red-50 text-red-700" : "border-brand-border bg-white"
                        }`}
                      />
                    </td>
                    <td className="p-2.5 text-center">
                      {priceExceeded || qtyExceeded ? (
                        <div className="flex flex-col gap-0.5 items-center">
                          {priceExceeded && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-red-100 text-red-700">
                              Price: +{(priceVariance * 100).toFixed(1)}% (&gt;0%)
                            </span>
                          )}
                          {qtyExceeded && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800">
                              Qty vs GRN: +{(qtyVariance * 100).toFixed(1)}% (&gt;5%)
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-100 text-emerald-800 inline-flex items-center gap-1">
                          <Check size={10} /> Tolerance Match
                        </span>
                      )}
                    </td>
                    <td className="p-2.5 text-right font-mono font-bold text-slate-800">
                      {isCostMasked ? "•.••" : `SR ${(override.quantity * override.unitPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Verification / Match Results Banner */}
        {matchResult && (
          <div className={`p-4 rounded-lg border text-xs space-y-2 ${
            matchResult.passed
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : "bg-red-50 border-red-200 text-red-900"
          }`}>
            <div className="flex items-center gap-2 font-bold">
              {matchResult.passed ? (
                <>
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  <span>3-Way Match Verified: 0% Price Variance and 5% Quantity Tolerance Passed</span>
                </>
              ) : (
                <>
                  <AlertTriangle size={16} className="text-red-600" />
                  <span>{matchResult.error || "3-Way Match Failed"}</span>
                </>
              )}
            </div>

            {matchResult.discrepancies && matchResult.discrepancies.length > 0 && (
              <div className="space-y-1.5 pl-6 pt-1">
                <span className="font-semibold block">Identified Discrepancies:</span>
                {matchResult.discrepancies.map((d: any, idx: number) => (
                  <div key={idx} className="bg-white/70 p-2 rounded border border-red-200 text-[11px] font-mono">
                    <span className="font-bold text-slate-800">{d.itemDescription}:</span> {d.reason} (PO Qty: {d.poQty}, GRN Received: {d.grnQty}, Inv Qty: {d.invoiceQty}; PO Price: SR {d.poPrice}, Inv Price: SR {d.invoicePrice})
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Approval Success Banner with GL Confirmation */}
        {approvalSuccess && (
          <div className="p-4 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-900 text-xs space-y-1">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 size={16} className="text-emerald-600" />
              <span>Vendor Invoice {approvalSuccess.invoiceNumber} Approved & Cleared!</span>
            </div>
            <p className="text-[11px] text-emerald-800">
              {approvalSuccess.message}
            </p>
            <p className="text-[10px] text-emerald-700 font-mono mt-1">
              General Ledger Entry Auto-Posted: Debit Operating Cost (COGS 5010) & Credit Accounts Payable (Trade Vendors 2010).
            </p>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-[11px] text-brand-text-secondary flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-brand-purple" />
            <span>Strict SOCPA audit trail: vendor payments cannot be initiated without 3-way match validation.</span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleVerifyMatch}
              disabled={verifying}
              className="bg-white border border-brand-border hover:bg-slate-50 text-brand-text-primary px-4 py-2 rounded-lg text-xs font-bold cursor-pointer shadow-2xs"
            >
              {verifying ? "Verifying Rules..." : "Verify 3-Way Match (Dry Run)"}
            </button>

            <button
              type="button"
              onClick={handleApproveInvoice}
              disabled={approving}
              className="bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1.5 shadow-sm"
            >
              <Check size={14} />
              {approving ? "Posting to GL..." : "Approve Vendor Invoice & Post to GL"}
            </button>
          </div>
        </div>
      </div>

      {/* Compliance Rule Info */}
      {po.status === "DRAFT" && (
        <div className="p-3 bg-amber-50 border border-amber-100 rounded-lg flex gap-2.5 text-xs text-amber-800">
          <AlertCircle className="shrink-0" size={16} />
          <p>
            This Purchase Order is awaiting review. <strong>Rule compliance constraint:</strong> Purchase orders cannot be sent or dispatched to vendors until approved by authorized managers.
          </p>
        </div>
      )}
    </div>
  );
}
