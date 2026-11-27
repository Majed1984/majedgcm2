import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch } from "../../../lib/apiFetch";
import { Users, Search, Plus, CheckCircle, ShieldAlert } from "lucide-react";
import RequirementWorkerRegister from "./RequirementWorkerRegister";

export default function WorkersTab({ requirementId, lines, activeRole }: { requirementId: string, lines: any[], activeRole: string }) {
  const [workers, setWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showRegister, setShowRegister] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    fetchWorkers();
  }, [requirementId]);

  const fetchWorkers = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/manpower/requirements/${requirementId}/workers`, {
        headers: { "x-user-role": activeRole }
      });
      if (res.ok) {
        const data = await res.json();
        setWorkers(data.items || []);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <div className="p-8 text-center text-slate-500">Loading assigned workers...</div>;

  return (
    <div className="space-y-6">
      
      {showRegister ? (
        <RequirementWorkerRegister 
          requirementId={requirementId} 
          lines={lines} 
          onClose={() => setShowRegister(false)} 
          onRegistered={fetchWorkers} 
        />
      ) : (
        <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200">
          <div>
            <h3 className="font-bold text-slate-800">Assigned Workers</h3>
            <p className="text-sm text-slate-500">Manage all workers assigned to this requirement</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => navigate(`/manpower/requirements/${requirementId}/matching`)} className="px-4 py-2 border border-slate-200 text-slate-700 bg-white hover:bg-slate-50 rounded-xl text-sm font-bold flex items-center gap-2">
              <Search size={14} /> Select from Master
            </button>
            <button onClick={() => setShowRegister(true)} className="px-4 py-2 bg-indigo-600 text-white hover:bg-indigo-700 rounded-xl text-sm font-bold flex items-center gap-2">
              <Plus size={14} /> Register Worker
            </button>
          </div>
        </div>
      )}

      
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="px-6 py-4 font-bold text-slate-700">Worker</th>
              <th className="px-6 py-4 font-bold text-slate-700">Trade</th>
              <th className="px-6 py-4 font-bold text-slate-700">Group</th>
              <th className="px-6 py-4 font-bold text-slate-700">Status</th>
              <th className="px-6 py-4 font-bold text-slate-700 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {workers.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-6 py-12 text-center text-slate-500">
                  No workers assigned yet.
                </td>
              </tr>
            ) : (
              workers.map(wa => (
                <tr key={wa.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4">
                    <div className="font-bold text-slate-800">{wa.worker?.full_name}</div>
                    <div className="text-xs text-slate-500">{wa.worker?.code}</div>
                  </td>
                  <td className="px-6 py-4 text-slate-600">{wa.worker?.trade}</td>
                  <td className="px-6 py-4 text-slate-600">{wa.deployment_group?.name || "Unassigned"}</td>
                  <td className="px-6 py-4">
                    <span className="px-2 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-xs font-bold">
                      {wa.status}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <button onClick={() => navigate(`/manpower/workers/${wa.worker_id}`)} className="text-indigo-600 font-bold hover:underline">Manage</button>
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
