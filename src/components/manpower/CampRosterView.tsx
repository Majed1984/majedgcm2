import React, { useEffect, useState } from "react";
import { Building2, Plus, BedDouble, UserPlus, LogOut, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch } from "../../lib/apiFetch";
import { formatManpowerMoney, getSafeActiveRole } from "../../lib/manpower-money";

export default function CampRosterView() {
  const activeRole = getSafeActiveRole();
  const [camps, setCamps] = useState<any[]>([]);
  const [workers, setWorkers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [campForm, setCampForm] = useState({ name: "", location: "", campManager: "", dailyRatePerBed: "35", cateringDailyRate: "25" });
  const [roomForm, setRoomForm] = useState<Record<string, { roomNumber: string; building: string; capacity: string }>>({});
  const [checkInSelection, setCheckInSelection] = useState<Record<string, string>>({});

  const loadData = async () => {
    setLoading(true);
    try {
      const [cRes, wRes] = await Promise.all([
        apiFetch("/api/manpower/camps", { headers: { "x-user-role": activeRole } }),
        apiFetch("/api/manpower/workers?page=1&pageSize=200", { headers: { "x-user-role": activeRole } }),
      ]);
      if (cRes.ok) setCamps(await cRes.json());
      if (wRes.ok) {
        const wData = await wRes.json();
        setWorkers(wData.items || []);
      }
    } catch (e: any) {
      setError(e?.message || "Failed to load camp roster");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateCamp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const res = await apiFetch("/api/manpower/camps", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-role": activeRole },
      body: JSON.stringify(campForm),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || "Failed to create camp");
      return;
    }
    setSuccess(`Camp ${body.name} created.`);
    setCampForm({ name: "", location: "", campManager: "", dailyRatePerBed: "35", cateringDailyRate: "25" });
    loadData();
  };

  const handleAddRoom = async (campId: string) => {
    setError(null);
    const rf = roomForm[campId] || { roomNumber: "", building: "", capacity: "4" };
    if (!rf.roomNumber.trim()) {
      setError("Enter a room number first.");
      return;
    }
    const res = await apiFetch(`/api/manpower/camps/${campId}/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-role": activeRole },
      body: JSON.stringify(rf),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || "Failed to add room");
      return;
    }
    setSuccess(`Room ${body.roomNumber} added.`);
    setRoomForm((prev) => ({ ...prev, [campId]: { roomNumber: "", building: "", capacity: "4" } }));
    loadData();
  };

  const handleCheckIn = async (roomId: string) => {
    setError(null);
    const workerId = checkInSelection[roomId];
    if (!workerId) return;
    const res = await apiFetch(`/api/manpower/camps/rooms/${roomId}/check-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-role": activeRole },
      body: JSON.stringify({ workerId }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error || "Failed to check in worker");
      return;
    }
    setSuccess(`Checked in ${body.worker?.full_name || "worker"}.`);
    setCheckInSelection((prev) => ({ ...prev, [roomId]: "" }));
    loadData();
  };

  const handleCheckOut = async (assignmentId: string) => {
    setError(null);
    const res = await apiFetch(`/api/manpower/camps/assignments/${assignmentId}/check-out`, {
      method: "POST",
      headers: { "x-user-role": activeRole },
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error || "Failed to check out worker");
      return;
    }
    setSuccess("Worker checked out of bed assignment.");
    loadData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <BedDouble className="text-brand-purple" size={20} />
            Labor Camps &amp; Bed Roster
          </h2>
          <p className="text-xs text-slate-500">
            Track camp rooms, bed capacity, check-ins, and per-manday accommodation &amp; catering cost allocation
          </p>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold">
          <CheckCircle2 size={15} />
          <span>{success}</span>
        </div>
      )}

      {/* New Camp Form */}
      <form onSubmit={handleCreateCamp} className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Camp Name</label>
          <input
            type="text"
            required
            placeholder="e.g. Yanbu Camp A"
            value={campForm.name}
            onChange={(e) => setCampForm({ ...campForm, name: e.target.value })}
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Location</label>
          <input
            type="text"
            required
            placeholder="Industrial City Zone 3"
            value={campForm.location}
            onChange={(e) => setCampForm({ ...campForm, location: e.target.value })}
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Camp Manager</label>
          <input
            type="text"
            placeholder="Optional"
            value={campForm.campManager}
            onChange={(e) => setCampForm({ ...campForm, campManager: e.target.value })}
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Bed / Day (SAR)</label>
          <input
            type="number"
            min="0"
            step="0.5"
            value={campForm.dailyRatePerBed}
            onChange={(e) => setCampForm({ ...campForm, dailyRatePerBed: e.target.value })}
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Catering / Day (SAR)</label>
          <input
            type="number"
            min="0"
            step="0.5"
            value={campForm.cateringDailyRate}
            onChange={(e) => setCampForm({ ...campForm, cateringDailyRate: e.target.value })}
            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
          />
        </div>
        <button
          type="submit"
          className="px-4 py-2 bg-brand-purple text-white rounded-lg text-xs font-bold hover:opacity-95 inline-flex items-center justify-center gap-1.5"
        >
          <Plus size={14} /> Add Camp
        </button>
      </form>

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500">Loading labor camps...</div>
      ) : camps.length === 0 ? (
        <div className="py-12 text-center border border-dashed border-slate-300 rounded-xl text-xs text-slate-500">
          No labor camps registered yet. Create your first accommodation camp above.
        </div>
      ) : (
        <div className="space-y-4">
          {camps.map((camp) => {
            const rf = roomForm[camp.id] || { roomNumber: "", building: "", capacity: "4" };
            return (
              <div key={camp.id} className="border border-slate-200 rounded-xl bg-white overflow-hidden">
                <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Building2 size={16} className="text-brand-purple" />
                      <h3 className="font-bold text-sm text-slate-900">{camp.name}</h3>
                      <span className="text-[11px] font-mono px-2 py-0.5 bg-white border border-slate-200 rounded text-slate-600">
                        {camp.code}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {camp.location} • Bed: {formatManpowerMoney(camp.dailyRatePerBed)}/d • Catering: {formatManpowerMoney(camp.cateringDailyRate)}/d
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-bold text-slate-800">
                      {camp.occupiedBeds} / {camp.effectiveCapacity} Beds ({camp.occupancyPct}%)
                    </div>
                    <div className="w-36 h-2 bg-slate-200 rounded-full overflow-hidden mt-1">
                      <div
                        className={`h-full ${camp.occupancyPct >= 95 ? "bg-rose-500" : "bg-emerald-500"}`}
                        style={{ width: `${Math.min(100, camp.occupancyPct)}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Add Room Inline */}
                <div className="p-3 bg-white border-b border-slate-100 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Room # (e.g. B-104)"
                    value={rf.roomNumber}
                    onChange={(e) => setRoomForm({ ...roomForm, [camp.id]: { ...rf, roomNumber: e.target.value } })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs w-36"
                  />
                  <input
                    type="text"
                    placeholder="Building"
                    value={rf.building}
                    onChange={(e) => setRoomForm({ ...roomForm, [camp.id]: { ...rf, building: e.target.value } })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs w-28"
                  />
                  <input
                    type="number"
                    min="1"
                    max="24"
                    value={rf.capacity}
                    onChange={(e) => setRoomForm({ ...roomForm, [camp.id]: { ...rf, capacity: e.target.value } })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs w-20"
                  />
                  <button
                    type="button"
                    onClick={() => handleAddRoom(camp.id)}
                    className="px-3 py-1.5 bg-slate-800 text-white rounded-lg text-xs font-bold hover:bg-slate-700"
                  >
                    + Add Room
                  </button>
                </div>

                <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(camp.rooms || []).map((room: any) => (
                    <div key={room.id} className="border border-slate-200 rounded-xl p-3 space-y-2.5 bg-slate-50/40">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-slate-800">
                          Room {room.roomNumber} {room.building ? `(${room.building})` : ""}
                        </span>
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                            room.assignments.length >= room.capacity
                              ? "bg-rose-100 text-rose-700"
                              : "bg-emerald-100 text-emerald-700"
                          }`}
                        >
                          {room.assignments.length}/{room.capacity} Occupied
                        </span>
                      </div>

                      <div className="space-y-1">
                        {room.assignments.map((asg: any) => (
                          <div key={asg.id} className="flex items-center justify-between text-xs bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
                            <div>
                              <span className="font-semibold text-slate-800">{asg.worker?.full_name}</span>
                              <span className="text-[11px] text-slate-400 ml-1.5">{asg.bedNumber}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCheckOut(asg.id)}
                              className="text-rose-600 hover:text-rose-800 p-1"
                              title="Check Out"
                            >
                              <LogOut size={13} />
                            </button>
                          </div>
                        ))}
                      </div>

                      {room.assignments.length < room.capacity && (
                        <div className="flex gap-1.5 pt-1">
                          <select
                            value={checkInSelection[room.id] || ""}
                            onChange={(e) => setCheckInSelection({ ...checkInSelection, [room.id]: e.target.value })}
                            className="flex-1 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-[11px]"
                          >
                            <option value="">Select worker to check in...</option>
                            {workers.map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.code} — {w.full_name} ({w.trade || "General"})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => handleCheckIn(room.id)}
                            className="px-2.5 py-1.5 bg-brand-purple text-white rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                          >
                            <UserPlus size={12} /> In
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
