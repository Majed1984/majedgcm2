import { useState } from "react";
import { formatSafe } from "../../../lib/dateUtils";
import { Receipt, Plus, X, CheckCircle2, AlertCircle, FileText, DollarSign } from "lucide-react";
import { ActionButton, EmptyState, StatusBadge } from "../../SharedComponents";
import { shouldMask } from "../../../lib/erp-engines";
import { apiFetch } from "../../../lib/apiFetch";

const getRole = () => localStorage.getItem("gcm_user_role") || "Admin";

export default function BillingTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const role = getRole();
  const isFinancialMasked = shouldMask(role, "projects");

  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    milestoneId: "",
    stageId: "",
    requestType: "PROGRESS_BILLING",
    amount: "",
    progressPercent: "",
    description: "",
  });

  // Flatten stages for selection
  const allMilestones = project.milestones || [];
  const selectedMilestone = allMilestones.find((m: any) => m.id === formData.milestoneId);
  const availableStages = selectedMilestone?.stages || [];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!formData.amount || Number(formData.amount) <= 0) {
      setError("Please enter a valid billing amount.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch("/api/invoice-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          milestoneId: formData.milestoneId || undefined,
          stageId: formData.stageId || undefined,
          requestType: formData.requestType,
          amount: parseFloat(formData.amount),
          progressPercent: formData.progressPercent ? parseFloat(formData.progressPercent) : 0,
          description: formData.description || "Progress Billing Request",
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to create invoice request");
      }

      setShowForm(false);
      setFormData({
        milestoneId: "",
        stageId: "",
        requestType: "PROGRESS_BILLING",
        amount: "",
        progressPercent: "",
        description: "",
      });
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Failed to submit invoice request");
    } finally {
      setSubmitting(false);
    }
  };

  const invoiceRequests = project.invoiceRequests || [];
  const totalBilled = invoiceRequests.reduce((sum: number, r: any) => sum + (r.amount || 0), 0);
  const approvedBilled = invoiceRequests
    .filter((r: any) => r.status === "APPROVED" || r.status === "INVOICED")
    .reduce((sum: number, r: any) => sum + (r.amount || 0), 0);
  const pendingBilled = invoiceRequests
    .filter((r: any) => r.status === "PENDING")
    .reduce((sum: number, r: any) => sum + (r.amount || 0), 0);

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
            <Receipt size={18} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Requested</p>
            <h4 className="text-lg font-black font-mono text-slate-900 mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${totalBilled.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-100 text-amber-600 flex items-center justify-center shrink-0">
            <AlertCircle size={18} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Pending Review</p>
            <h4 className="text-lg font-black font-mono text-amber-700 mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${pendingBilled.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 size={18} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Approved for Invoicing</p>
            <h4 className="text-lg font-black font-mono text-emerald-700 mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${approvedBilled.toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-100 text-brand-purple flex items-center justify-center shrink-0">
            <DollarSign size={18} />
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Contract Commitment</p>
            <h4 className="text-lg font-black font-mono text-brand-purple mt-0.5">
              {isFinancialMasked ? "***" : `SAR ${(project.contractValue || project.budget || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
            </h4>
          </div>
        </div>
      </div>

      {/* Header and Add Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-black text-slate-800 flex items-center gap-2">
            <Receipt size={18} className="text-brand-purple" />
            <span>Billing Claims & Operational Invoicing</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Submit milestone and progress payment claims for executive approval and ZATCA clearance</p>
        </div>
        <ActionButton
          icon={showForm ? X : Plus}
          variant={showForm ? "outline" : "primary"}
          onClick={() => setShowForm(!showForm)}
        >
          {showForm ? "Cancel" : "Create Invoice Request"}
        </ActionButton>
      </div>

      {/* Inline Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="bg-slate-50 border border-indigo-200 rounded-xl p-6 space-y-4 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <h4 className="text-sm font-bold text-brand-purple flex items-center gap-1.5">
              <Plus size={14} /> New Progress Billing Request
            </h4>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs text-slate-400 hover:text-slate-600 font-bold"
            >
              ✕
            </button>
          </div>
          
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Request Type</label>
              <select
                value={formData.requestType}
                onChange={(e) => setFormData({ ...formData, requestType: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                <option value="PROGRESS_BILLING">Progress Billing</option>
                <option value="MILESTONE_COMPLETION">Milestone Completion</option>
                <option value="ADVANCE_PAYMENT">Advance Payment</option>
                <option value="RETENTION_RELEASE">Retention Release</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Associated Milestone (Optional)</label>
              <select
                value={formData.milestoneId}
                onChange={(e) => setFormData({ ...formData, milestoneId: e.target.value, stageId: "" })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                <option value="">-- General Project Billing --</option>
                {allMilestones.map((m: any) => (
                  <option key={m.id} value={m.id}>{m.code} - {m.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Associated Stage (Optional)</label>
              <select
                value={formData.stageId}
                onChange={(e) => setFormData({ ...formData, stageId: e.target.value })}
                disabled={!availableStages.length}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple disabled:bg-slate-100 disabled:opacity-60"
              >
                <option value="">-- No specific stage --</option>
                {availableStages.map((s: any) => (
                  <option key={s.id} value={s.id}>{s.code} - {s.name} ({s.progress}%)</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Billing Amount (SAR) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                placeholder="e.g. 50000"
                value={formData.amount}
                onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Claimed Physical Progress %</label>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                placeholder="e.g. 25"
                value={formData.progressPercent}
                onChange={(e) => setFormData({ ...formData, progressPercent: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Description / Notes</label>
              <input
                type="text"
                placeholder="e.g. Earthworks & foundation completion billing"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <ActionButton
              variant="outline"
              onClick={() => setShowForm(false)}
            >
              Cancel
            </ActionButton>
            <ActionButton
              icon={CheckCircle2}
              variant="primary"
              loading={submitting}
            >
              {submitting ? "Submitting..." : "Submit Billing Request"}
            </ActionButton>
          </div>
        </form>
      )}

      {/* Invoice Requests Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {invoiceRequests.length === 0 ? (
          <EmptyState
            title="No Billing Requests Logged"
            description="Create your first milestone or stage billing request to initiate the invoicing process."
            icon={Receipt}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => setShowForm(true)}
              >
                Create Invoice Request
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-5 py-3.5">Code</th>
                  <th className="px-5 py-3.5">Description</th>
                  <th className="px-5 py-3.5">Stage / Milestone</th>
                  <th className="px-5 py-3.5">Date</th>
                  <th className="px-5 py-3.5 text-right">Amount (SAR)</th>
                  <th className="px-5 py-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoiceRequests.map((r: any) => (
                  <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-5 py-3.5 font-mono font-bold text-brand-purple">{r.code || "INV-REQ"}</td>
                    <td className="px-5 py-3.5 text-slate-800 font-medium">
                      {r.description || "Progress Billing"}
                      {r.progressPercent ? (
                        <span className="ml-2 text-[10px] text-slate-400 font-mono">({r.progressPercent}% progress)</span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {r.stage?.name || r.milestone?.name || "General Project"}
                    </td>
                    <td className="px-5 py-3.5 text-slate-500">{formatSafe(r.createdAt, "MMM d, yyyy")}</td>
                    <td className="px-5 py-3.5 text-slate-900 font-bold font-mono text-right">
                      {isFinancialMasked ? "***" : `SAR ${Number(r.amount || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}`}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge
                        status={r.status || "PENDING"}
                        variant={
                          r.status === "APPROVED" || r.status === "INVOICED"
                            ? "success"
                            : r.status === "PENDING"
                            ? "warning"
                            : "neutral"
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
