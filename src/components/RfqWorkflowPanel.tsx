import { useState } from "react";
import { CheckCircle, XCircle, ArrowRight, Upload, ThumbsUp, RotateCcw, Building, Users, Play, UploadCloud } from "lucide-react";
import axios from "axios";
import { clsx } from "clsx";
import { FormError } from "./SharedComponents";

export default function RfqWorkflowPanel({ rfq, onUpdate }: { rfq: any, onUpdate: () => void }) {
  const [loading, setLoading] = useState(false);
  const [chatMessage, setChatMessage] = useState("");
  const [chatMessages, setChatMessages] = useState<{sender: string, text: string, time: string}[]>([
    { sender: "Admin", text: "Please review the requirements for this Enquiry carefully.", time: "10:00 AM" }
  ]);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSendMessage = () => {
    if (!chatMessage.trim()) return;
    setChatMessages([...chatMessages, { sender: "You", text: chatMessage, time: new Date().toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) }]);
    setChatMessage("");
  };
  const [assignedTeam, setAssignedTeam] = useState("");
  const [declineReason, setDeclineReason] = useState("");
  const [showDeclineForm, setShowDeclineForm] = useState(false);
  const [showAssignForm, setShowAssignForm] = useState(false);

  const updateStatus = async (status: string, extraData: any = {}) => {
    setFormError(null);
    setLoading(true);
    try {
      await axios.put(`/api/rfqs/${rfq.id}`, { status, ...extraData });
      onUpdate();
    } catch (e) {
      setFormError("Failed to update status");
    } finally {
      setLoading(false);
      setShowDeclineForm(false);
      setShowAssignForm(false);
    }
  };

  const handleApprove = async (role: "admin" | "teamLead") => {
    setFormError(null);
    setLoading(true);
    try {
      const field = role === "admin" ? "adminApproved" : "teamLeadApproved";
      const newRfq = { ...rfq, [field]: true };
      let newStatus = rfq.status;
      if (newRfq.adminApproved && newRfq.teamLeadApproved) {
        newStatus = "Ready for Submission";
      }
      await axios.put(`/api/rfqs/${rfq.id}`, { [field]: true, status: newStatus });
      onUpdate();
    } catch (e) {
      setFormError("Failed to approve");
    } finally {
      setLoading(false);
    }
  };

  const status = rfq.status;

  const showChat = !["Pending Review", "Declined"].includes(status);

  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-200/60 shadow-sm mt-6">
      <FormError message={formError} />
      <h3 className="text-sm font-extrabold text-slate-800 uppercase tracking-wider mb-4 flex items-center gap-2">
        <ArrowRight size={16} className="text-indigo-500" /> Workflow Manager
      </h3>

      <div className="space-y-4">
        {status === "Pending Review" && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600 font-medium">Stage 1: Enquiry Intake & Initial Screening</p>
            {!showDeclineForm && !showAssignForm && (
              <div className="flex gap-3">
                <button 
                  onClick={() => setShowAssignForm(true)}
                  className="flex-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 py-2.5 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <CheckCircle size={16} /> Accept & Assign
                </button>
                <button 
                  onClick={() => setShowDeclineForm(true)}
                  className="flex-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 py-2.5 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <XCircle size={16} /> Decline
                </button>
              </div>
            )}

            {showAssignForm && (
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                <label className="block text-xs font-bold text-slate-500 mb-2">Assign to Team</label>
                <select 
                  className="w-full p-2 border border-slate-200 rounded-lg mb-3 text-sm focus:outline-none focus:border-indigo-500"
                  value={assignedTeam}
                  onChange={(e) => setAssignedTeam(e.target.value)}
                >
                  <option value="">Select Team...</option>
                  <option value="Commercial Team A">Commercial Team A</option>
                  <option value="Commercial Team B">Commercial Team B</option>
                  <option value="Engineering Team">Engineering Team</option>
                </select>
                <div className="flex justify-end gap-2">
                  <button onClick={() => setShowAssignForm(false)} className="px-3 py-1.5 text-slate-500 hover:text-slate-700 text-sm font-bold">Cancel</button>
                  <button 
                    disabled={!assignedTeam || loading}
                    onClick={() => updateStatus("Assigned", { assignedTeam })}
                    className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-sm font-bold hover:bg-indigo-700 disabled:opacity-50"
                  >Confirm Assignment</button>
                </div>
              </div>
            )}

            {showDeclineForm && (
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                <label className="block text-xs font-bold text-slate-500 mb-2">Reason for Decline</label>
                <textarea 
                  className="w-full p-2 border border-slate-200 rounded-lg mb-3 text-sm focus:outline-none focus:border-indigo-500 resize-none h-20"
                  placeholder="Explain why this Enquiry is declined..."
                  value={declineReason}
                  onChange={(e) => setDeclineReason(e.target.value)}
                ></textarea>
                <div className="flex justify-end gap-2">
                  <button onClick={() => setShowDeclineForm(false)} className="px-3 py-1.5 text-slate-500 hover:text-slate-700 text-sm font-bold">Cancel</button>
                  <button 
                    disabled={!declineReason || loading}
                    onClick={() => updateStatus("Declined", { declineReason })}
                    className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-sm font-bold hover:bg-rose-700 disabled:opacity-50"
                  >Confirm Decline</button>
                </div>
              </div>
            )}
          </div>
        )}

        {status === "Assigned" && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600 font-medium">Assigned to: <strong className="text-slate-800">{rfq.assignedTeam}</strong></p>
            <button 
              onClick={() => updateStatus("On Sourcing")}
              disabled={loading}
              className="w-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 py-2.5 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2"
            >
              <Play size={16} /> Start Sourcing & Prep
            </button>
          </div>
        )}

        {(status === "On Sourcing" || status === "Proposal Preparation" || status === "Revision Stage") && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600 font-medium">Stage 2: Preparation & Upload</p>
            <div className="p-4 border border-dashed border-slate-300 rounded-xl bg-slate-50 text-center hover:bg-slate-100 transition-colors">
               <UploadCloud size={24} className="text-indigo-400 mx-auto mb-2" />
               <p className="text-sm font-medium text-slate-700 mb-1">Upload Final Proposal</p>
               <p className="text-xs text-slate-500 mb-3">PDF or DOCX (Max 20MB)</p>
               <button 
                  onClick={() => updateStatus("Internal Approval Pending")}
                  disabled={loading}
                  className="bg-white border border-slate-200 text-indigo-600 font-bold px-4 py-2 rounded-lg text-sm hover:border-indigo-300"
               >
                 Simulate Upload & Submit for Approval
               </button>
            </div>
          </div>
        )}

        {status === "Internal Approval Pending" && (
          <div className="space-y-3">
            <p className="text-sm text-slate-600 font-medium">Stage 3: Internal Approvals</p>
            <div className="flex gap-3">
               <button 
                  onClick={() => handleApprove("admin")}
                  disabled={rfq.adminApproved || loading}
                  className={clsx(
                    "flex-1 py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors border",
                    rfq.adminApproved 
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 cursor-default" 
                      : "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200"
                  )}
                >
                  <ThumbsUp size={16} /> {rfq.adminApproved ? "Admin Approved" : "Admin Approve"}
                </button>
                <button 
                  onClick={() => handleApprove("teamLead")}
                  disabled={rfq.teamLeadApproved || loading}
                  className={clsx(
                    "flex-1 py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors border",
                    rfq.teamLeadApproved 
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200 cursor-default" 
                      : "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200"
                  )}
                >
                  <ThumbsUp size={16} /> {rfq.teamLeadApproved ? "Lead Approved" : "Lead Approve"}
                </button>
            </div>
          </div>
        )}

        {status === "Ready for Submission" && (
          <div className="space-y-3">
             <p className="text-sm text-slate-600 font-medium text-emerald-700 bg-emerald-50 p-3 rounded-lg border border-emerald-200">
               <CheckCircle size={16} className="inline mr-1" /> All internal approvals secured.
             </p>
             <button 
                onClick={() => updateStatus("Submitted")}
                disabled={loading}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white border border-indigo-700 py-3 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2"
              >
                <Upload size={16} /> Submit to Client
              </button>
          </div>
        )}

        {status === "Submitted" && (
          <div className="space-y-4">
             <div className="bg-blue-50 border border-blue-200 p-4 rounded-xl flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-blue-700 uppercase">Days Elapsed</p>
                  <p className="text-2xl font-black text-blue-900 font-mono">
                    {Math.floor((new Date().getTime() - new Date(rfq.updatedAt).getTime()) / (1000 * 3600 * 24))} Days
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-bold text-blue-700 uppercase">Follow-up Freq</p>
                  <p className="text-sm font-bold text-blue-900">Every {rfq.followUpFrequencyDays || 7} days</p>
                </div>
             </div>
             
             <p className="text-sm text-slate-600 font-medium">Stage 5: Post-Submission & Revision Handling</p>
             <div className="flex gap-3">
               <button 
                  onClick={() => updateStatus("Revision Stage", { 
                    revisionCount: (rfq.revisionCount || 0) + 1, 
                    adminApproved: false, 
                    teamLeadApproved: false 
                  })}
                  disabled={loading}
                  className="flex-1 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 py-2.5 rounded-xl font-bold text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <RotateCcw size={16} /> Client Requested Revision
                </button>
             </div>
             <div className="flex gap-3 pt-2 border-t border-slate-100">
                <button 
                  onClick={() => updateStatus("Closed Won")}
                  disabled={loading}
                  className="flex-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 py-2 rounded-lg font-bold text-sm transition-colors"
                >Mark Won</button>
                <button 
                  onClick={() => updateStatus("Closed Lost")}
                  disabled={loading}
                  className="flex-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 py-2 rounded-lg font-bold text-sm transition-colors"
                >Mark Lost</button>
             </div>
          </div>
        )}

        {(status === "Closed Won" || status === "Closed Lost" || status === "Declined") && (
          <div className="text-center p-4 bg-slate-50 border border-slate-200 rounded-xl">
             <p className="text-sm font-bold text-slate-500">This Enquiry is closed.</p>
             {status === "Declined" && rfq.declineReason && (
               <p className="text-xs text-slate-400 mt-2">Reason: {rfq.declineReason}</p>
             )}
          </div>
        )}
      </div>

      {showChat && (
        <div className="mt-8 border-t border-slate-200 pt-6">
          <h4 className="text-xs font-extrabold text-slate-800 uppercase tracking-wider mb-4 flex items-center gap-2">
            <Users size={14} className="text-indigo-500" /> Team Collaboration
          </h4>
          <div className="bg-slate-50 border border-slate-200 rounded-xl flex flex-col h-64 overflow-hidden">
            <div className="flex-1 p-4 overflow-y-auto space-y-3">
              {chatMessages.map((msg, idx) => (
                <div key={idx} className={`flex flex-col ${msg.sender === 'You' ? 'items-end' : 'items-start'}`}>
                  <span className="text-[10px] font-bold text-slate-400 mb-0.5">{msg.sender} • {msg.time}</span>
                  <div className={`px-3 py-2 rounded-lg text-sm max-w-[80%] ${msg.sender === 'You' ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}>
                    {msg.text}
                  </div>
                </div>
              ))}
            </div>
            <div className="p-3 bg-white border-t border-slate-200 flex gap-2">
              <input 
                type="text" 
                placeholder="Type a message or drop a file..." 
                className="flex-1 text-sm px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                value={chatMessage}
                onChange={(e) => setChatMessage(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
              />
              <button 
                onClick={handleSendMessage}
                className="px-3 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors"
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
