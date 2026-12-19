import {useSessionRole} from "../lib/roleContext";
import React, { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import { ArrowLeft, MessageSquare, Send } from "lucide-react";
import axios from "axios";
import { formatSafe } from "../lib/dateUtils";
import { PageBreadcrumb, ActionButton, WorkflowStepper, FormError, getRfqWorkflowSteps } from "./SharedComponents";

export default function RfqChat() {
  const { id } = useParams<{ id: string }>();
  const [rfq, setRfq] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchMessages = async () => {
    if (!id) return;
    try {
      const [rRes, mRes] = await Promise.all([
        axios.get(`/api/rfqs/${id}`),
        axios.get(`/api/rfqs/${id}/messages`)
      ]);
      setRfq(rRes.data);
      setMessages(Array.isArray(mRes.data) ? mRes.data : []);
      setLoading(false);
    } catch (err) {
      console.warn(err);
      setError("Failed to retrieve chat transcript.");
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMessages();
  }, [id]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageText.trim() || !id) return;
    setSending(true);
    setError(null);
    try {
      await axios.post(`/api/rfqs/${id}/messages`, { message: messageText.trim() });
      setMessageText("");
      fetchMessages();
    } catch (err: any) {
      console.warn(err);
      setError("Failed to dispatch message to operations room.");
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Connecting to secure operations collaboration channel...
        </div>
      </div>
    );
  }

  const currentRole = useSessionRole();

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16 flex flex-col min-h-[75vh]">
      <FormError message={error} />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <PageBreadcrumb items={[
          { label: "Sales & CRM", href: "/rfqs" },
          { label: "Enquiries & RFQs", href: "/rfqs" },
          { label: rfq?.code || "Enquiry", href: `/rfqs/${id}` },
          { label: "Operations Room" }
        ]} />
        <Link 
          to={`/rfqs/${id}`} 
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Dossier
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      {rfq && (
        <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs shrink-0">
          <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">
                Commercial Lifecycle
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                Step 6 of 6: Operations Collaboration
              </span>
            </div>
            <span className="text-xs font-medium text-slate-500">
              Dossier: {rfq.code}
            </span>
          </div>
          <WorkflowStepper 
            steps={getRfqWorkflowSteps(rfq.id, rfq.status, "handover")} 
          />
        </div>
      )}

      {/* Chat Container */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs flex flex-col flex-1 overflow-hidden">
        <div className="flex items-center gap-3 border-b border-slate-100 p-4 shrink-0 bg-slate-50/70">
          <div className="w-9 h-9 bg-indigo-50 border border-indigo-100 rounded-lg flex items-center justify-center text-brand-purple shrink-0">
            <MessageSquare size={18} />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 tracking-tight">Enquiry Operations Room</h2>
            <p className="text-xs text-slate-500">
              Encrypted collaboration log for <strong className="font-mono text-slate-700">{rfq?.code}</strong> between Sales, Estimators, and Management.
            </p>
          </div>
        </div>

        <div className="flex-1 p-5 sm:p-6 overflow-y-auto space-y-4 bg-slate-50/40 min-h-[300px]">
          {messages.length === 0 ? (
            <div className="text-center text-slate-500 text-xs font-medium py-16">
              No communication logged in this room yet. Post directives or scope clarifications below.
            </div>
          ) : (
            messages.map((msg) => {
              const isMe = msg.senderRole === currentRole;
              return (
                <div key={msg.id} className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                  <div className="text-[11px] font-medium text-slate-500 mb-1 flex items-center gap-2">
                    <span className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono text-[11px]">{msg.senderRole}</span>
                    <span>•</span>
                    <span>{formatSafe(msg.createdAt, "MMM d, HH:mm")}</span>
                  </div>
                  <div className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm max-w-[80%] leading-relaxed ${
                    isMe 
                      ? "bg-brand-purple text-white shadow-xs" 
                      : "bg-white border border-brand-border text-slate-800 shadow-xs"
                  }`}>
                    {msg.message}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Input Bar */}
        <form onSubmit={handleSend} className="p-4 border-t border-brand-border bg-white flex gap-3 shrink-0">
          <input
            type="text"
            required
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            placeholder="Type message, specification clarification, or pricing note..."
            className="flex-1 h-10 px-3.5 bg-slate-50/70 border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 focus:bg-white focus:border-brand-purple focus:ring-2 focus:ring-indigo-500/20 focus:outline-none transition-all"
          />
          <ActionButton
            type="submit"
            variant="primary"
            loading={sending}
            icon={Send}
          >
            Dispatch
          </ActionButton>
        </form>
      </div>
    </div>
  );
}
