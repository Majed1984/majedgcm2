import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import React, { useState, useRef, useEffect } from "react";
import { 
  Bot, Sparkles, Send, Loader2, ArrowRight, MessageSquare, Terminal, 
  Trash2, Download, FileText, CheckCircle2, ShieldCheck, Database, 
  Building2, Layers, Cpu, Lock
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  ActionButton, 
  ConfirmModal,
  SummaryCardGrid, 
  SummaryCard, 
  StatusBadge, 
  FormError, 
  FormSuccess 
} from "./SharedComponents";

interface ChatMessage {
  role: "user" | "model";
  text: string;
  timestamp?: string;
}

const INITIAL_GREETING: ChatMessage = {
  role: "model", 
  text: `Welcome to the Gulf Contracting & Manpower Co. (GCM) Executive AI Advisor.

I am securely grounded on active operational databases, including:
- **Civil Contracting & Projects Control** (WBS milestones, costs, Aramco/RC Yanbu sites)
- **Heavy Fleet Logistics & Machinery** (Cranes, excavators, lowbed trailers, Yanbu Depot)
- **Materials & Warehouse Inventory** (Rebar, Portland cement, structural steel, reorder thresholds)
- **ZATCA Phase 2 E-Invoicing & General Ledger** (Fatoorah clearance, AR aging, SAMA terms)
- **Manpower & WPS SIF Payroll** (Labor allocations, timesheets, Iqama statutory compliance)

How can I assist your operational decisions or cost estimations today?`,
  timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
};

export default function AiCopilotModule() {
  const [query, setQuery] = useState("");
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([INITIAL_GREETING]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory, loading]);

  const handleAskAdvisor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || loading) return;

    const userMessage = query.trim();
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setQuery("");
    setError(null);
    setChatHistory(prev => [...prev, { role: "user", text: userMessage, timestamp: timeStr }]);
    setLoading(true);

    try {
      const res = await axios.post("/api/gemini/advisor", {
        message: userMessage,
        history: chatHistory.map(m => ({ role: m.role, text: m.text }))
      });
      const responseTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setChatHistory(prev => [...prev, { role: "model", text: res.data.text || "Report generated.", timestamp: responseTime }]);
    } catch (err: any) {
      console.warn(err);
      const responseTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const errMsg = err.response?.data?.error || "GCM Advisory Engine encountered an unexpected synchronization interruption. Please retry.";
      setChatHistory(prev => [...prev, { role: "model", text: errMsg, timestamp: responseTime }]);
    } finally {
      setLoading(false);
    }
  };

  const handleClearConversation = () => {
    setConfirmClearOpen(true);
  };
  const executeClearConversation = () => {
    setChatHistory([INITIAL_GREETING]);
    setConfirmClearOpen(false);
  };

  const handleExportTranscript = () => {
    const textContent = [
      `================================================================`,
      `GULF CONTRACTING & MANPOWER CO. (AMOAGC) - GCM SMART ERP`,
      `EXECUTIVE AI ADVISOR SESSION TRANSCRIPT`,
      `Exported: ${new Date().toLocaleString()}`,
      `Operational Hub: Yanbu Industrial City, Kingdom of Saudi Arabia`,
      `Compliance: SOCPA & ZATCA Phase 2 Operational Grounding`,
      `================================================================\n`,
      ...chatHistory.map((m, idx) => {
        const sender = m.role === 'user' ? 'EXECUTIVE USER' : 'GCM AI ADVISOR';
        return `[#${idx + 1}] ${sender} (${m.timestamp || ''}):\n${m.text}\n----------------------------------------------------------------\n`;
      })
    ].join("\n");

    const blob = new Blob([textContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `GCM_AI_Advisor_Transcript_${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const quickPrompts = [
    "Estimate BoQ for 500m concrete boundary wall in Yanbu Industrial City",
    "Review overdue accounts receivable and ZATCA clearance status",
    "Check available heavy cranes in Yanbu Yard for mobilization",
    "Verify unbilled project milestones ready for invoice generation",
  ];

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* 1. Header & Navigation */}
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[
            { label: "System & Governance" },
            { label: "ERP AI Copilot & Advisory" }
          ]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Sparkles size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                ERP AI Copilot & Advisory
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Real-time operational intelligence, automated BoQ estimation, and natural-language query resolution grounded across active database schemas.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <ActionButton
            variant="outline"
            icon={Download}
            onClick={handleExportTranscript}
          >
            Download Session Transcript
          </ActionButton>
          <ActionButton
            variant="outline"
            icon={Trash2}
            onClick={handleClearConversation}
          >
            Clear Conversation
          </ActionButton>
        </div>
      </div>

      <FormError message={error} />

      {/* 2. 4-Card KPI SummaryCardGrid */}
      <SummaryCardGrid>
        <SummaryCard 
          title="Connected Modules" 
          value="11 / 11 Live" 
          icon={Layers} 
          color="purple" 
        />
        <SummaryCard 
          title="Operational Context" 
          value="Yanbu Projects & Depots" 
          icon={Building2} 
          color="blue" 
        />
        <SummaryCard 
          title="Model Engine" 
          value="Gemini Enterprise Advisor" 
          icon={Cpu} 
          color="green" 
        />
        <SummaryCard 
          title="Session Status" 
          value="Encrypted & Logged" 
          icon={Lock} 
          color="amber" 
        />
      </SummaryCardGrid>

      {/* 3. Interactive Chat & Estimation Interface */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        {/* Left Suggestions & Context Panel */}
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary flex items-center gap-1.5">
              <Terminal size={14} className="text-brand-purple" />
              Quick Advisory Scenarios
            </h3>
            <p className="text-[11px] text-brand-text-secondary">
              Click a scenario to formulate rapid operational estimations or audit active resources:
            </p>
            <div className="space-y-2 pt-1">
              {quickPrompts.map((p, idx) => (
                <button
                  key={idx}
                  onClick={() => setQuery(p)}
                  className="w-full text-left p-3 rounded-xl border border-brand-border text-xs font-semibold text-brand-text-primary hover:border-brand-purple hover:bg-slate-50 transition-all cursor-pointer"
                >
                  <div className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-brand-purple mt-1.5 shrink-0" />
                    <span>{p}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-brand-border p-5 shadow-xs space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-brand-text-secondary flex items-center gap-1.5">
              <Database size={14} className="text-brand-blue" />
              Grounding Integrity
            </h3>
            <div className="space-y-2 text-xs text-brand-text-secondary">
              <div className="flex items-center justify-between pb-1.5 border-b border-brand-border">
                <span>Database Engine:</span>
                <span className="font-mono font-bold text-slate-800">PostgreSQL (Prisma)</span>
              </div>
              <div className="flex items-center justify-between pb-1.5 border-b border-brand-border">
                <span>ZATCA Phase 2:</span>
                <span className="font-bold text-emerald-600">Active EGS Telemetry</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Currency Protocol:</span>
                <span className="font-mono font-bold text-brand-purple">SAR (15% VAT)</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Chat Window */}
        <div className="lg:col-span-3 bg-white rounded-xl border border-brand-border shadow-xs flex flex-col h-[650px] overflow-hidden">
          {/* Chat Header */}
          <div className="border-b border-brand-border px-5 py-3.5 bg-slate-50 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple">
                <Bot size={18} />
              </div>
              <div>
                <span className="text-xs font-bold text-brand-text-primary block">Gulf AI Executive Advisor</span>
                <span className="text-[11px] text-emerald-600 font-semibold uppercase tracking-wider block">Online • Grounded on PostgreSQL & Yanbu Hub</span>
              </div>
            </div>
            <span className="text-[11px] text-brand-text-secondary font-mono">
              Role: <strong className="text-brand-purple">{sessionRoleValue()}</strong>
            </span>
          </div>

          {/* Chat History Messages */}
          <div className="flex-1 p-5 overflow-y-auto space-y-4 bg-slate-50/30">
            {chatHistory.map((m, idx) => {
              const isUser = m.role === "user";
              return (
                <div key={idx} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-2xl rounded-xl p-4 text-xs leading-relaxed ${
                    isUser
                      ? "bg-brand-purple text-white shadow-xs rounded-br-none"
                      : "bg-white border border-brand-border text-brand-text-primary shadow-xs rounded-bl-none space-y-2"
                  }`}>
                    <div className="flex items-center justify-between gap-4 mb-1">
                      <span className={`text-[11px] font-semibold uppercase tracking-wider ${
                        isUser ? "text-indigo-200" : "text-brand-purple"
                      }`}>
                        {isUser ? "Executive Request" : "GCM Advisory System"}
                      </span>
                      {m.timestamp && (
                        <span className={`text-[11px] font-mono ${isUser ? "text-indigo-200" : "text-slate-400"}`}>
                          {m.timestamp}
                        </span>
                      )}
                    </div>
                    <div className="whitespace-pre-wrap select-text font-normal font-sans">
                      {m.text}
                    </div>
                  </div>
                </div>
              );
            })}

            {loading && (
              <div className="flex justify-start">
                <div className="bg-white border border-brand-border rounded-xl rounded-bl-none p-4 text-xs text-brand-text-secondary flex items-center gap-2.5 shadow-xs">
                  <Loader2 size={16} className="animate-spin text-brand-purple" />
                  <span>Synthesizing enterprise records & running estimation calculations...</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Chat Input Box */}
          <form onSubmit={handleAskAdvisor} className="p-3.5 bg-white border-t border-brand-border flex items-center gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask for cost calculations, material stock alerts, fleet dispatch, or AR aging in SAR..."
              disabled={loading}
              className="flex-1 px-4 py-2.5 bg-slate-50 border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary placeholder-brand-text-secondary focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
            <ActionButton
              type="submit"
              variant="primary"
              icon={Send}
              disabled={!query.trim() || loading}
              className="px-5 py-2.5"
            >
              Ask Advisor
            </ActionButton>
          </form>
        </div>
      </div>
      <ConfirmModal
        open={confirmClearOpen}
        onClose={() => setConfirmClearOpen(false)}
        onConfirm={executeClearConversation}
        title="Clear Advisory Session"
        message="Are you sure you want to clear the active advisory session?"
        confirmLabel="Clear Session"
      />
    </div>
  );
}
