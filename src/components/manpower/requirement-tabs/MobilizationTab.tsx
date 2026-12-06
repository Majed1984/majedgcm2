import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../../../lib/apiFetch";
import { isCheckpointClearedUi } from "../../../lib/manpower-money";
import { Truck, CheckCircle2, AlertCircle, HardHat, Car, FileCheck, Stethoscope } from "lucide-react";

export default function MobilizationTab({ requirementId, activeRole }: { requirementId: string, activeRole: string }) {
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [actionLoading, setActionLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    fetchMobilization();
  }, [requirementId]);

  const fetchMobilization = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/mobilization`, {
        headers: { "x-user-role": activeRole }
      });
      if (res.ok) {
        const data = await res.json();
        setRecords(data.items || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleBulkAction = async (action: string) => {
    if (selectedIds.length === 0 && action !== "MOBILIZE_ELIGIBLE") return;
    setActionLoading(true);
    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/mobilization/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-user-role": activeRole },
        body: JSON.stringify({ action, selectedIds })
      });
      if (res.ok) {
        fetchMobilization();
        setSelectedIds([]);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setActionLoading(false);
    }
  };

  const toggleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) setSelectedIds(records.map(r => r.id));
    else setSelectedIds([]);
  };

  if (loading) return <div className="p-8 text-center text-slate-500">Loading mobilization data...</div>;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white p-4 rounded-xl border border-slate-200 gap-4">
        <div>
          <h3 className="font-bold text-slate-800">Worker Mobilization</h3>
          <p className="text-sm text-slate-500">Manage site mobilization for assigned workers directly</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => handleBulkAction("MARK_MEDICAL")} disabled={actionLoading || selectedIds.length === 0} className="px-3 py-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-bold disabled:opacity-50 flex items-center gap-1"><Stethoscope size={12}/> Medical</button>
          <button onClick={() => handleBulkAction("MARK_SAFETY")} disabled={actionLoading || selectedIds.length === 0} className="px-3 py-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-bold disabled:opacity-50 flex items-center gap-1"><HardHat size={12}/> Safety</button>
          <button onClick={() => handleBulkAction("MARK_PPE")} disabled={actionLoading || selectedIds.length === 0} className="px-3 py-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-bold disabled:opacity-50 flex items-center gap-1"><CheckCircle2 size={12}/> PPE</button>
          <button onClick={() => handleBulkAction("MARK_GATE_PASS")} disabled={actionLoading || selectedIds.length === 0} className="px-3 py-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-bold disabled:opacity-50 flex items-center gap-1"><FileCheck size={12}/> Gate Pass</button>
          <button onClick={() => handleBulkAction("MARK_TRANSPORT")} disabled={actionLoading || selectedIds.length === 0} className="px-3 py-1.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-xs font-bold disabled:opacity-50 flex items-center gap-1"><Car size={12}/> Transport</button>
          <div className="w-px h-6 bg-slate-200 mx-1"></div>
          <button onClick={() => handleBulkAction("MOBILIZE_SELECTED")} disabled={actionLoading || selectedIds.length === 0} className="px-4 py-1.5 bg-emerald-600 text-white hover:bg-emerald-700 rounded-lg text-xs font-bold disabled:opacity-50 flex items-center gap-2"><Truck size={12} /> Mobilize Selected</button>
          <button onClick={() => handleBulkAction("MOBILIZE_ELIGIBLE")} disabled={actionLoading} className="px-4 py-1.5 bg-brand-purple text-white hover:bg-indigo-700 rounded-lg text-xs font-bold disabled:opacity-50 flex items-center gap-2"><Truck size={12} /> Mobilize All Eligible</button>
        </div>
      </div>
      
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-4 py-4"><input type="checkbox" checked={selectedIds.length === records.length && records.length > 0} onChange={toggleSelectAll} className="rounded border-slate-300" /></th>
              <th className="px-6 py-4 font-bold text-slate-700">Worker</th>
              <th className="px-6 py-4 font-bold text-slate-700">Trade</th>
              <th className="px-6 py-4 font-bold text-slate-700">Clearances</th>
              <th className="px-6 py-4 font-bold text-slate-700">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {records.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-6 py-12 text-center text-slate-500">
                  No mobilization records found. Workers must be registered first.
                </td>
              </tr>
            ) : (
              records.map(rec => (
                <tr key={rec.id} className="hover:bg-slate-50">
                  <td className="px-4 py-4"><input type="checkbox" checked={selectedIds.includes(rec.id)} onChange={(e) => { if (e.target.checked) setSelectedIds([...selectedIds, rec.id]); else setSelectedIds(selectedIds.filter(id => id !== rec.id)); }} className="rounded border-slate-300" /></td>
                  <td className="px-6 py-4">
                    <div className="font-bold text-slate-800">{rec.worker_assignment?.worker?.full_name}</div>
                    <div className="text-xs text-slate-500">{rec.worker_assignment?.worker?.code}</div>
                  </td>
                  <td className="px-6 py-4 text-slate-600">{rec.worker_assignment?.worker?.trade}</td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center ${isCheckpointClearedUi(rec.medical_clearance_status) ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-400'}`} title="Medical Check">
                        <CheckCircle2 size={12} />
                      </div>
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center ${isCheckpointClearedUi(rec.safety_induction_status) ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-400'}`} title="Safety Induction">
                        <CheckCircle2 size={12} />
                      </div>
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center ${isCheckpointClearedUi(rec.gate_pass_status) ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-400'}`} title="Gate Pass">
                        <CheckCircle2 size={12} />
                      </div>
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center ${isCheckpointClearedUi(rec.ppe_issue_status) ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-400'}`} title="PPE">
                        <CheckCircle2 size={12} />
                      </div>
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center ${isCheckpointClearedUi(rec.transport_status) ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-400'}`} title="Transport">
                        <CheckCircle2 size={12} />
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-1 border rounded-lg text-xs font-bold ${rec.status === 'DEPLOYED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-700'}`}>
                      {rec.status}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}