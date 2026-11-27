import { useState, useEffect } from "react";
import { useLocation, useNavigate, useParams, Link } from "react-router-dom";
import { 
  Package, TrendingUp, AlertTriangle, Clipboard, Plus, ArrowLeft, 
  ArrowUpRight, ArrowDownLeft, Calendar, FileText, Check, AlertCircle
} from "lucide-react";
import axios from "axios";
import { format } from "date-fns";
import { FormError, Pagination, WorkflowStepper, getMaterialWorkflowSteps } from "./SharedComponents";
import { formatSafe } from "../lib/dateUtils";

export default function MaterialsModule() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentRole = localStorage.getItem("gcm_user_role") || "Admin";

  const [materials, setMaterials] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  
  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const pageSize = 25;

  const isCostMasked = !(
    currentRole === "Admin" || 
    currentRole === "MD / Executive Director" || 
    currentRole === "Finance Manager" || 
    currentRole === "Finance Manager" ||
    currentRole === "Procurement Manager"
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchData();
    }, 350);
    return () => clearTimeout(timer);
  }, [location.pathname, currentRole, currentPage, searchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`/api/materials?page=${currentPage}&pageSize=${pageSize}&search=${encodeURIComponent(searchQuery)}`);
      if (res.data && res.data.items) {
        setMaterials(res.data.items);
        setTotalItems(res.data.total || 0);
      } else {
        setMaterials(Array.isArray(res.data) ? res.data : []);
      }
    } catch (err) {
      console.warn(err);
    } finally {
      setLoading(false);
    }
  };

  const path = location.pathname;
  if (path === "/materials/new") {
    return <NewMaterialForm onDone={() => { navigate("/materials"); fetchData(); }} />;
  }
  if (path.startsWith("/materials/") && path.endsWith("/receive")) {
    const materialId = path.split("/")[2];
    return <StockIntakeForm id={materialId} onDone={() => { navigate("/materials"); fetchData(); }} />;
  }
  if (path.startsWith("/materials/") && path.endsWith("/issue")) {
    const materialId = path.split("/")[2];
    return <StockOuttakeForm id={materialId} onDone={() => { navigate("/materials"); fetchData(); }} />;
  }
  if (path.startsWith("/materials/")) {
    const materialId = path.split("/")[2];
    return <MaterialDetailsView id={materialId} isCostMasked={isCostMasked} onDone={() => navigate("/materials")} />;
  }

  // Dashboard Stats
  const totalStockItems = totalItems;
  const lowStockItems = (Array.isArray(materials) ? materials : []).filter(m => m.quantity <= m.minStock).length;
  const totalValuation = (Array.isArray(materials) ? materials : []).reduce((sum, m) => sum + (m.quantity * (m.unitCost || 0)), 0);

  return (
    <div className="space-y-6 animate-fade-in">
      <FormError message={formError} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-brand-border pb-5">
        <div>
          <nav className="flex items-center gap-2 text-xs font-medium text-brand-text-secondary mb-2">
            <Link to="/" className="hover:text-brand-purple">ERP</Link>
            <span>/</span>
            <span className="text-brand-text-primary font-semibold">Materials Logistics</span>
          </nav>
          <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary">Materials & Stock</h1>
          <p className="text-sm text-brand-text-secondary mt-1">
            Track structural raw materials, manage inventory balances, and issue stock under strict append-only constraints.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <Link
            to="/materials/new"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold bg-brand-purple hover:bg-indigo-700 text-white shadow-sm cursor-pointer"
          >
            <Plus size={14} /> Register Material Item
          </Link>
        </div>
      </div>

      {/* KPI Panel */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Catalogued Items</span>
            <div className="text-2xl font-bold text-brand-text-primary">{totalStockItems} SKUs</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Managed store items</p>
          </div>
          <div className="p-2.5 rounded-lg border border-indigo-100 bg-indigo-50 text-brand-purple">
            <Package size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Low Stock Warnings</span>
            <div className="text-2xl font-bold text-red-600">{lowStockItems} SKUs</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">Below minimum threshold</p>
          </div>
          <div className="p-2.5 rounded-lg border border-red-100 bg-red-50 text-red-600">
            <AlertTriangle size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Stock Valuation</span>
            <div className="text-2xl font-bold text-emerald-600">
              {isCostMasked ? "SR [MASKED]" : `SR ${totalValuation.toLocaleString()}`}
            </div>
            <p className="text-[10px] text-brand-text-secondary mt-1">On-hand raw inventory sum</p>
          </div>
          <div className="p-2.5 rounded-lg border border-emerald-100 bg-emerald-50 text-emerald-600">
            <TrendingUp size={20} />
          </div>
        </div>

        <div className="bg-brand-card rounded-xl border border-brand-border p-5 flex items-start justify-between shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary">Logistics State</span>
            <div className="text-2xl font-bold text-brand-blue">Active</div>
            <p className="text-[10px] text-brand-text-secondary mt-1">All yards online</p>
          </div>
          <div className="p-2.5 rounded-lg border border-blue-100 bg-blue-50 text-brand-blue">
            <Clipboard size={20} />
          </div>
        </div>
      </div>

      {/* Main Material Ledger Grid */}
      <div className="bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs">
        <div className="border-b border-brand-border pb-4 mb-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <h3 className="font-bold text-sm text-brand-text-primary flex items-center gap-2">
            <Package size={16} className="text-brand-purple" /> Material Inventory Directory
          </h3>
          <div className="relative w-full sm:w-64">
            <input 
              type="text" 
              placeholder="Search materials..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-3 pr-4 py-1.5 text-xs bg-slate-50 border border-brand-border rounded-lg focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border text-brand-text-secondary font-bold uppercase text-[9px] tracking-wider">
                <th className="p-3">Material Code</th>
                <th className="p-3">Material Name & Spec</th>
                <th className="p-3">Current Balance</th>
                <th className="p-3">Min Threshold</th>
                <th className="p-3">Est Valuation</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Inventory Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {materials.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-brand-text-secondary">No catalogued materials found.</td>
                </tr>
              ) : (
                materials.map(m => {
                  const isLow = m.quantity <= m.minStock;
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/50">
                      <td className="p-3">
                        <Link to={`/materials/${m.id}`} className="font-mono font-bold text-brand-purple hover:underline">
                          {m.code}
                        </Link>
                      </td>
                      <td className="p-3">
                        <span className="font-bold text-brand-text-primary block">{m.name}</span>
                        <span className="text-[10px] text-brand-text-secondary block mt-0.5">{m.description || "No description"}</span>
                      </td>
                      <td className="p-3">
                        <span className={`font-mono font-bold text-xs ${isLow ? "text-red-600" : "text-brand-text-primary"}`}>
                          {m.quantity} {m.unit}
                        </span>
                        {isLow && (
                          <span className="ml-2 inline-flex items-center gap-0.5 text-[9px] bg-red-50 text-red-700 px-1.5 py-0.5 rounded font-bold font-sans uppercase">
                            <AlertTriangle size={10} /> Low Stock
                          </span>
                        )}
                      </td>
                      <td className="p-3 font-mono text-brand-text-secondary">{m.minStock} {m.unit}</td>
                      <td className="p-3 font-mono font-bold text-slate-700">
                        {isCostMasked ? "SR [MASKED]" : `SR ${(m.quantity * (m.unitCost || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                      </td>
                      <td className="p-3">
                        <span className="text-[10px] bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full font-bold uppercase">{m.status}</span>
                      </td>
                      <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                        <Link
                          to={`/materials/${m.id}/receive`}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] px-2.5 py-1 rounded inline-block cursor-pointer"
                        >
                          Receive Intake
                        </Link>
                        <Link
                          to={`/materials/${m.id}/issue`}
                          className="bg-indigo-50 border border-indigo-100 text-brand-purple hover:bg-indigo-100 font-bold text-[10px] px-2.5 py-1 rounded inline-block cursor-pointer"
                        >
                          Issue Outtake
                        </Link>
                        <Link
                          to={`/materials/${m.id}`}
                          className="bg-slate-100 text-slate-600 hover:bg-slate-200 font-bold text-[10px] px-2.5 py-1 rounded inline-block"
                        >
                          Logs
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        {!loading && (
          <Pagination 
            currentPage={currentPage} 
            totalPages={Math.ceil(totalItems / pageSize)} 
            totalItems={totalItems} 
            pageSize={pageSize} 
            onPageChange={setCurrentPage} 
          />
        )}
        </div>
      </div>
    </div>
  );
}

// Subcomponent: New Material Form
function NewMaterialForm({ onDone }: any) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [unit, setUnit] = useState("TONS");
  const [minStock, setMinStock] = useState(10);
  const [initialQuantity, setInitialQuantity] = useState(0);
  const [unitCost, setUnitCost] = useState(120);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name) return;
    setSubmitting(true);
    try {
      await axios.post("/api/materials", {
        name,
        description,
        unit,
        minStock,
        quantity: initialQuantity,
        unitCost
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to register material.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <FormError message={formError} />
      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">Register New Inventory Material</h2>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Material Name / Specification</label>
          <input
            type="text"
            required
            value={name}
            onChange={e => setName(e.target.value)}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            placeholder="e.g. Portland Cement Grade 42.5"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Description</label>
          <input
            type="text"
            value={description}
            onChange={e => setDescription(e.target.value)}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            placeholder="e.g. High early strength cement for foundation piling"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-brand-text-secondary uppercase">Unit of Measure</label>
            <select
              value={unit}
              onChange={e => setUnit(e.target.value)}
              className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none cursor-pointer"
            >
              <option value="TONS">TONS</option>
              <option value="BAGS">BAGS</option>
              <option value="METERS">METERS</option>
              <option value="PCS">PCS</option>
              <option value="LITERS">LITERS</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-brand-text-secondary uppercase">Minimum Alert Stock</label>
            <input
              type="number"
              required
              value={minStock}
              onChange={e => setMinStock(parseFloat(e.target.value))}
              className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
              min="0"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-brand-text-secondary uppercase">Initial On-hand Stock</label>
            <input
              type="number"
              required
              value={initialQuantity}
              onChange={e => setInitialQuantity(parseFloat(e.target.value))}
              className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
              min="0"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-brand-text-secondary uppercase">Unit Purchase Cost (SR)</label>
            <input
              type="number"
              required
              value={unitCost}
              onChange={e => setUnitCost(parseFloat(e.target.value))}
              className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
              min="0"
            />
          </div>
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
            {submitting ? "Creating..." : "Save Material SKU"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Subcomponent: Stock Intake Form (Receive)
function StockIntakeForm({ id, onDone }: any) {
  const [material, setMaterial] = useState<any>(null);
  const [quantity, setQuantity] = useState(10);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("Direct Delivery");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    axios.get(`/api/materials/${id}`).then(res => setMaterial(res.data));
  }, [id]);

  const handleSubmitIntake = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await axios.post(`/api/materials/${id}/receive`, {
        quantity,
        reference,
        notes
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Intake failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!material) return <div className="text-center text-xs py-8">Loading SKU...</div>;

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <WorkflowStepper steps={getMaterialWorkflowSteps(id, "receive")} />

      <FormError message={formError} />
      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">Record Append-Only Stock Intake</h2>
      </div>

      <div className="p-3 bg-slate-50 border rounded text-xs">
        <p><strong>Item Name:</strong> {material.name}</p>
        <p><strong>Current In-Stock:</strong> {material.quantity} {material.unit}</p>
      </div>

      <form onSubmit={handleSubmitIntake} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Quantity to Receive</label>
          <input
            type="number"
            required
            value={quantity}
            onChange={e => setQuantity(parseFloat(e.target.value))}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            min="1"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Vendor / PO Reference Number</label>
          <input
            type="text"
            value={reference}
            onChange={e => setReference(e.target.value)}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            placeholder="e.g. PO-2026-0001 or Delivery Note ID"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Intake Comments / Notes</label>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={2}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            placeholder="Describe dispatch location, carrier, or quality check..."
          />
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
            {submitting ? "Processing..." : "Complete Stock Intake"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Subcomponent: Stock Outtake Form (Issue)
function StockOuttakeForm({ id, onDone }: any) {
  const [material, setMaterial] = useState<any>(null);
  const [quantity, setQuantity] = useState(5);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("Project Dispatch");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    axios.get(`/api/materials/${id}`).then(res => setMaterial(res.data));
  }, [id]);

  const handleSubmitOuttake = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (quantity > material.quantity) {
      setFormError(`Error: Cannot issue ${quantity} ${material.unit}. Maximum available stock is ${material.quantity} ${material.unit}.`);
      return;
    }
    setSubmitting(true);
    try {
      await axios.post(`/api/materials/${id}/issue`, {
        quantity,
        reference,
        notes
      });
      onDone();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Issuance failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!material) return <div className="text-center text-xs py-8">Loading SKU...</div>;

  return (
    <div className="w-full bg-brand-card rounded-xl border border-brand-border p-6 shadow-sm space-y-6 animate-fade-in">
      <WorkflowStepper steps={getMaterialWorkflowSteps(id, "issue")} />

      <FormError message={formError} />
      <div className="flex items-center gap-3 border-b border-brand-border pb-3">
        <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
        <h2 className="text-base font-bold text-brand-text-primary">Record Append-Only Stock Outtake</h2>
      </div>

      <div className="p-3 bg-red-50/50 border border-red-100 rounded-lg text-xs text-red-950">
        <p><strong>Item Name:</strong> {material.name}</p>
        <p className="font-bold">Current In-Stock Available: {material.quantity} {material.unit}</p>
      </div>

      <form onSubmit={handleSubmitOuttake} className="space-y-4">
        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Quantity to Dispatch / Issue</label>
          <input
            type="number"
            required
            value={quantity}
            onChange={e => setQuantity(parseFloat(e.target.value))}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            min="1"
            max={material.quantity}
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Project Worksite / Phase Code</label>
          <input
            type="text"
            required
            value={reference}
            onChange={e => setReference(e.target.value)}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            placeholder="e.g. Zone-B Concrete Pours"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-brand-text-secondary uppercase">Outtake Job Remarks</label>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={2}
            className="w-full mt-1 border border-brand-border bg-slate-50/50 rounded-lg px-3 py-2 text-xs focus:bg-white focus:outline-none"
            placeholder="Specify foreman name, crane ID, or concrete batch parameters..."
          />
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
            disabled={submitting || material.quantity === 0}
            className="bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-bold"
          >
            {submitting ? "Processing..." : "Complete Stock Issuance"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Subcomponent: Material Details View & History
function MaterialDetailsView({ id, isCostMasked, onDone }: any) {
  const [material, setMaterial] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    axios.get(`/api/materials/${id}`).then(res => {
      setMaterial(res.data);
      setLoading(false);
    });
  }, [id]);

  if (loading) return <div className="text-center text-xs py-8">Loading Material SKU Details...</div>;
  if (!material) return <div className="text-center text-xs py-8 text-red-500 font-bold">Material not found.</div>;

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <WorkflowStepper steps={getMaterialWorkflowSteps(id, "master")} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-brand-border pb-4">
        <div className="flex items-center gap-3">
          <button onClick={onDone} className="p-1.5 hover:bg-slate-100 rounded-lg"><ArrowLeft size={16} /></button>
          <div>
            <h2 className="text-lg font-bold text-brand-text-primary">{material.name}</h2>
            <span className="text-[10px] text-brand-text-secondary font-mono">Catalogued SKU: {material.code}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/materials/${material.id}/receive`}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors"
          >
            <ArrowDownLeft size={14} /> Receive Stock Intake
          </Link>
          <Link
            to={`/materials/${material.id}/issue`}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-brand-purple hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors"
          >
            <ArrowUpRight size={14} /> Issue Stock Outtake
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-brand-card rounded-xl border p-5 space-y-4">
          <h3 className="text-xs font-bold text-brand-text-primary uppercase border-b pb-2">Stock Inventory Parameters</h3>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between"><span className="text-brand-text-secondary">Category Unit:</span> <span className="font-bold">{material.unit}</span></div>
            <div className="flex justify-between"><span className="text-brand-text-secondary font-semibold">In-Stock Balance:</span> <span className="font-mono font-bold text-brand-purple">{material.quantity} {material.unit}</span></div>
            <div className="flex justify-between"><span className="text-brand-text-secondary">Unit cost:</span> <span className="font-mono font-bold">{isCostMasked ? "[$MASKED]" : `SR ${material.unitCost}`}</span></div>
            <div className="flex justify-between"><span className="text-brand-text-secondary">Low-Stock Alert:</span> <span className="font-mono font-semibold">{material.minStock} {material.unit}</span></div>
          </div>
        </div>

        {/* Append-Only History of Movements */}
        <div className="md:col-span-2 bg-brand-card rounded-xl border p-5">
          <h3 className="text-xs font-bold text-brand-text-primary uppercase border-b pb-2 mb-3">Append-Only Stock Movement Ledger</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-brand-text-secondary font-bold border-b border-brand-border pb-2 text-[9px] uppercase tracking-wider">
                  <th className="py-2">Movement Code</th>
                  <th className="py-2">Type</th>
                  <th className="py-2">Quantity</th>
                  <th className="py-2">Worksite Reference</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {(!material.movements || material.movements.length === 0) ? (
                  <tr><td colSpan={5} className="text-center py-6 text-brand-text-secondary">No recorded stock movements.</td></tr>
                ) : (
                  material.movements.map((m: any) => (
                    <tr key={m.id} className="border-b border-slate-100 hover:bg-slate-50/50">
                      <td className="py-2.5 font-mono font-bold text-brand-purple">{m.code}</td>
                      <td className="py-2.5">
                        {m.type === "RECEIVE" ? (
                          <span className="inline-flex items-center gap-0.5 text-[9px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-extrabold uppercase font-mono">
                            <ArrowDownLeft size={10} /> INTAKE
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-[9px] bg-indigo-50 text-brand-purple px-1.5 py-0.5 rounded font-extrabold uppercase font-mono">
                            <ArrowUpRight size={10} /> OUTTAKE
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 font-mono font-bold text-slate-800">{m.quantity} {material.unit}</td>
                      <td className="py-2.5">
                        <span className="font-bold text-slate-700 block">{m.reference || "N/A"}</span>
                        {m.notes && <span className="text-[10px] text-brand-text-secondary block mt-0.5 italic">{m.notes}</span>}
                      </td>
                      <td className="py-2.5 text-brand-text-secondary font-mono">{formatSafe(m.createdAt, "yyyy-MM-dd HH:mm")}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
