import { useState, useRef, useEffect } from "react";
import { 
  ModulePage, SummaryCardGrid, SummaryCard, ActionButton, LoadingSkeleton
} from "./SharedComponents";
import { 
  Bot, Sparkles, Send, Loader2, ArrowRight, MessageSquare, Terminal, 
  Trash2, Download, FileText, CheckCircle2 
} from "lucide-react";
import axios from "axios";
import clsx from "clsx";

const INITIAL_GREETING = {
  role: "model", 
  text: "Welcome to Gulf Contracting & Manpower AI Copilot (Yanbu Operations Hub). I have access to active system database schemas, contracts, Yanbu materials inventory, ZATCA tax invoices, and workforce mobilization records. Ask me to perform estimations or retrieve live operational insights."
};

export default function AiCopilotModule() {
  const [query, setQuery] = useState("");
  const [chatHistory, setChatHistory] = useState<any[]>([INITIAL_GREETING]);
  const [loading, setLoading] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory, loading]);

  const handleAskAdvisor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;

    const userMessage = query;
    setQuery("");
    setChatHistory(prev => [...prev, { role: "user", text: userMessage }]);
    setLoading(true);

    try {
      const res = await axios.post("/api/gemini/advisor", {
        message: userMessage,
        history: chatHistory
      });
      setChatHistory(prev => [...prev, { role: "model", text: res.data.text }]);
    } catch (err: any) {
      console.warn(err);
      setChatHistory(prev => [...prev, { role: "model", text: err.response?.data?.error || "Sorry, I experienced an error connecting to GCM Advisor." }]);
    } finally {
      setLoading(false);
    }
  };

  const handleClearConversation = () => {
    if (window.confirm("Are you sure you want to clear the advisory session?")) {
      setChatHistory([INITIAL_GREETING]);
    }
  };

  const handleExportTranscript = () => {
    const textContent = [
      `================================================================`,
      `GULF CONTRACTING & MANPOWER ERP (GCM Smart ERP3)`,
      `EXECUTIVE AI ADVISOR SESSION TRANSCRIPT`,
      `Exported: ${new Date().toLocaleString()}`,
      `Operational Hub: Yanbu Industrial City, Kingdom of Saudi Arabia`,
      `================================================================\n`,
      ...chatHistory.map((m, idx) => {
        const sender = m.role === 'user' ? 'EXECUTIVE USER' : 'GCM AI ADVISOR';
        return `[#${idx + 1}] ${sender}:\n${m.text}\n----------------------------------------------------------------\n`;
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

  const presetPrompts = [
    "Check Yanbu Central Yard materials inventory and low-stock alerts.",
    "Summarize ZATCA Phase 2 invoice clearance status and pending AR balances in SAR.",
    "Analyze active project cost variance and stage progress in Yanbu Sector 4.",
    "Audit manpower mobilization readiness and WPS payroll batch totals."
  ];

  return (
    <ModulePage
      title="ERP Intelligent AI Copilot"
      subtitle="Direct natural-language querying of GCM contracting records, material estimations, and automated client feedback replies."
      breadcrumb={[
        { label: "Systems" },
        { label: "AI Copilot" }
      ]}
    >
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        {/* Left Side Info Panel */}
        <div className="space-y-6">
          <div className="bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs space-y-4">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-secondary flex items-center gap-1.5">
              <Bot size={14} className="text-brand-purple" /> Capabilities
            </h3>
            <div className="space-y-3">
              <div className="text-xs space-y-1">
                <p className="font-bold text-brand-text-primary">Database Knowledge Grounding</p>
                <p className="text-brand-text-secondary">Fully grounded on PostgreSQL tables (Clients, Enquiries, Proposals, Contracts, Projects, Timesheets, Materials, Fleet).</p>
              </div>
              <div className="text-xs space-y-1">
                <p className="font-bold text-brand-text-primary">Operational Forecasting</p>
                <p className="text-brand-text-secondary">Perform rapid estimations on required labor headcount or materials thresholds based on Enquiry descriptions.</p>
              </div>
              <div className="text-xs space-y-1">
                <p className="font-bold text-brand-text-primary">Contract Summarization</p>
                <p className="text-brand-text-secondary">Extract key risk terms, liability clauses, and milestone deadlines instantly.</p>
              </div>
            </div>
          </div>

          <div className="bg-brand-card rounded-xl border border-brand-border p-5 shadow-xs space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-brand-text-secondary flex items-center gap-1.5">
              <Terminal size={14} className="text-brand-blue" /> Suggested Queries (Saudi / Yanbu)
            </h3>
            <div className="space-y-2">
              {presetPrompts.map((p, idx) => (
                <button
                  key={idx}
                  onClick={() => setQuery(p)}
                  className="w-full text-left p-2.5 rounded-lg border border-brand-border text-xs font-semibold text-brand-text-primary hover:border-brand-purple hover:bg-slate-50 transition-all cursor-pointer"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Side Chat Window */}
        <div className="lg:col-span-3 bg-brand-card rounded-xl border border-brand-border shadow-xs flex flex-col h-[600px] overflow-hidden">
          {/* Chat Header with Session Controls */}
          <div className="border-b border-brand-border px-5 py-3.5 bg-slate-50 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple">
                <Sparkles size={16} />
              </div>
              <div>
                <span className="text-xs font-bold text-brand-text-primary block">Gulf AI Executive Advisor</span>
                <span className="text-[10px] text-emerald-600 font-extrabold uppercase tracking-wider block">Online • Grounded on PostgreSQL DB</span>
              </div>
            </div>

            {/* Session Action Controls */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportTranscript}
                title="Export Advisory Transcript (.txt)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold rounded-lg transition-colors cursor-pointer shadow-2xs"
              >
                <Download size={13} className="text-slate-500" />
                <span className="hidden sm:inline">Export Advisory Transcript (.txt)</span>
                <span className="sm:hidden">Export</span>
              </button>

              <button
                type="button"
                onClick={handleClearConversation}
                title="Clear Conversation"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-50 text-rose-600 text-xs font-bold rounded-lg transition-colors cursor-pointer shadow-2xs"
              >
                <Trash2 size={13} />
                <span className="hidden sm:inline">Clear Conversation</span>
                <span className="sm:hidden">Clear</span>
              </button>
            </div>
          </div>

          {/* Messages Area */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/50">
            {chatHistory.map((msg, idx) => (
              <div 
                key={idx}
                className={clsx(
                  "flex flex-col max-w-[80%] space-y-1",
                  msg.role === "user" ? "self-end items-end ml-auto" : "self-start items-start"
                )}
              >
                <div 
                  className={clsx(
                    "px-4 py-3 rounded-2xl text-xs leading-relaxed font-semibold shadow-xs",
                    msg.role === "user" 
                      ? "bg-brand-purple text-white rounded-br-none" 
                      : "bg-white text-brand-text-primary border border-brand-border rounded-bl-none"
                  )}
                >
                  <div className="whitespace-pre-wrap">{msg.text}</div>
                </div>
                <span className="text-[9px] text-brand-text-secondary font-mono font-bold">
                  {msg.role === "user" ? "You" : "Advisor"}
                </span>
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2.5 bg-white p-3.5 rounded-2xl border border-brand-border self-start max-w-[75%] shadow-xs">
                <Loader2 className="animate-spin text-brand-purple" size={14} />
                <span className="text-xs font-semibold text-brand-text-secondary">Advisor is compiling insights...</span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Input Form */}
          <form onSubmit={handleAskAdvisor} className="p-3 bg-white border-t border-brand-border flex gap-2">
            <input 
              type="text" 
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask anything about Yanbu yard materials, ZATCA invoices, or contracts..."
              className="flex-1 border border-brand-border rounded-xl px-4 py-2.5 text-xs text-brand-text-primary placeholder-brand-text-secondary bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand-purple"
            />
            <button 
              type="submit"
              disabled={!query.trim() || loading}
              className="bg-brand-purple hover:bg-indigo-700 text-white p-3 rounded-xl transition-all disabled:opacity-40 cursor-pointer flex items-center justify-center shrink-0"
            >
              <Send size={14} />
            </button>
          </form>
        </div>
      </div>
    </ModulePage>
  );
}
