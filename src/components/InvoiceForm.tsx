import { useState, useEffect } from "react";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Save, ShieldAlert, CheckCircle } from "lucide-react";
import axios from "axios";

export default function InvoiceForm() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  
  const initialRequestId = searchParams.get("requestId") || "";
  const initialInvoiceReadyId = searchParams.get("invoiceReadyId") || "";
  const initialClientId = searchParams.get("clientId") || "";
  const initialAmount = searchParams.get("amount") || "";
  const initialDescription = searchParams.get("description") || "";
  const initialSourceCode = searchParams.get("sourceCode") || "";
  
  const [clients, setClients] = useState<any[]>([]);
  const [clientTypeFilter, setClientTypeFilter] = useState("CLIENT");
  const [formData, setFormData] = useState({
    clientId: initialClientId,
    requestId: initialRequestId,
    invoiceReadyRecordId: initialInvoiceReadyId,
    amount: initialAmount ? parseFloat(initialAmount) : 0
  });
  
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const getActiveRole = () => localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "Admin";

  useEffect(() => {
    const activeRole = getActiveRole();
    axios.get("/api/clients", {
      headers: { "x-user-role": activeRole }
    }).then((res) => {
      const clientList = Array.isArray(res.data) ? res.data : [];
      setClients(clientList);
      if (initialClientId) {
        const client = clientList.find((c: any) => c.id === initialClientId);
        if (client) {
          setClientTypeFilter(client.type || "CLIENT");
        }
      }
    });

    if (initialInvoiceReadyId) {
      axios.get("/api/invoice-ready", {
        headers: { "x-user-role": activeRole }
      }).then((res) => {
        const list = Array.isArray(res.data) ? res.data : [];
        const rec = list.find((r: any) => r.id === initialInvoiceReadyId);
        if (rec) {
          const resolvedClientId = rec.clientId || rec.client_id || initialClientId || "";
          const resolvedAmount = Number(rec.amount || rec.total_billing || rec.billing_amount || initialAmount || 0);
          setFormData((prev) => ({
            ...prev,
            clientId: prev.clientId || resolvedClientId,
            amount: prev.amount || resolvedAmount
          }));
        }
      }).catch(() => {});
    }
  }, [initialClientId, initialInvoiceReadyId, initialAmount]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!formData.clientId) {
      setError("Please select a client.");
      return;
    }
    if (formData.amount <= 0) {
      setError("Please specify an invoice amount greater than 0.");
      return;
    }
    
    setSaving(true);
    try {
      const activeRole = getActiveRole();
      const res = await axios.post("/api/finance/invoices", formData, {
        headers: { "x-user-role": activeRole }
      });
      navigate(`/finance/invoices/${res.data.id}`);
    } catch (err: any) {
      console.warn(err);
      const errMsg = err.response?.data?.error || "Failed to create Invoice.";
      setError(errMsg);
      setSaving(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <div className="flex items-center gap-4 text-sm text-slate-500">
        <Link to="/finance" className="hover:text-slate-900 flex items-center gap-1 transition-colors">
          <ArrowLeft size={16} /> Back to Finance Dashboard
        </Link>
      </div>

      <div className="bg-white p-8 rounded-xl border border-slate-200 shadow-sm">
        <div className="border-b border-slate-100 pb-4 mb-6">
          <h2 className="text-2xl font-bold text-slate-900">Create Official Customer Invoice</h2>
          <p className="text-slate-500 text-sm mt-1">Generate a compliant draft customer invoice. Invoices start as DRAFT and must be explicitly issued to enter Accounts Receivable.</p>
        </div>
        
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3 text-red-800">
            <ShieldAlert size={20} className="text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-sm">Action Blocked</p>
              <p className="text-xs text-red-700 mt-1">{error}</p>
            </div>
          </div>
        )}

        {initialInvoiceReadyId && (
          <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg text-sm flex gap-3">
            <CheckCircle className="text-emerald-600 shrink-0 mt-0.5" size={20} />
            <div>
              <p className="font-semibold text-emerald-800">Linked Operational Record: {initialSourceCode}</p>
              <p className="text-xs text-emerald-700 mt-1">
                Amount: <span className="font-mono font-bold">SAR {parseFloat(initialAmount).toLocaleString()}</span>
              </p>
              {initialDescription && <p className="text-xs text-slate-600 mt-2 bg-white/60 p-2 rounded border border-emerald-100">{initialDescription}</p>}
              <p className="text-[11px] text-emerald-600 font-medium mt-2">
                This invoice will be permanently linked to this record. Duplicates will be strictly blocked by the system.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2 md:col-span-1">
              <label className="block text-sm font-medium text-slate-700">Partner Type</label>
              <select 
                value={clientTypeFilter}
                onChange={(e) => {
                  setClientTypeFilter(e.target.value);
                  setFormData({ ...formData, clientId: "" });
                }}
                disabled={!!initialClientId}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/50 text-slate-800 disabled:opacity-75 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium"
              >
                <option value="CLIENT">Client</option>
                <option value="VENDOR">Vendor</option>
              </select>
            </div>
            <div className="space-y-2 md:col-span-1">
              <label className="block text-sm font-medium text-slate-700">{clientTypeFilter === "VENDOR" ? "Vendor" : "Client"} *</label>
              <select 
                name="clientId" 
                required 
                value={formData.clientId} 
                onChange={e => setFormData({...formData, clientId: e.target.value})}
                disabled={!!initialClientId}
                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/50 text-slate-800 disabled:opacity-75 disabled:bg-slate-100 disabled:cursor-not-allowed font-medium"
              >
                <option value="" disabled>Select a {clientTypeFilter === "VENDOR" ? "vendor" : "client"}</option>
                {(Array.isArray(clients) ? clients : []).filter(c => c.type === clientTypeFilter).map(c => (
                  <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-medium text-slate-700">Invoice Amount (SR) *</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 font-medium">SR</span>
                <input 
                  type="number" 
                  name="amount" 
                  required
                  min="0.01"
                  step="0.01"
                  value={formData.amount || ""} 
                  onChange={e => setFormData({...formData, amount: parseFloat(e.target.value) || 0})}
                  disabled={!!initialAmount}
                  className="w-full pl-8 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/50 font-mono text-slate-900 text-lg font-semibold disabled:bg-slate-100 disabled:opacity-75"
                  placeholder="0.00"
                />
              </div>
              <p className="text-xs text-slate-500">VAT (15%) and total amounts will be calculated on official invoice issuance.</p>
            </div>
            
            <div className="space-y-2">
              <label className="block text-sm font-medium text-slate-700">Initial Status</label>
              <div className="px-4 py-2.5 bg-slate-100 border border-slate-200 rounded-lg font-medium text-slate-600 text-sm">
                DRAFT
              </div>
              <p className="text-xs text-slate-500">Draft invoices do not affect Accounts Receivable ledger until issued.</p>
            </div>
          </div>
          
          <div className="pt-6 border-t border-slate-100 flex justify-end gap-3">
            <Link to="/finance" className="px-5 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 font-medium transition-colors text-sm">
              Cancel
            </Link>
            <button 
              type="submit" 
              disabled={saving}
              className="px-5 py-2.5 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-medium flex items-center gap-2 transition-all shadow-sm shadow-emerald-600/10 hover:shadow-emerald-600/20 disabled:opacity-50 text-sm cursor-pointer"
            >
              <Save size={18} />
              {saving ? "Creating Invoice..." : "Save Invoice Draft"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
