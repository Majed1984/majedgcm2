import { useState } from "react";
import axios from "axios";
import { ShieldCheck, Loader2, KeyRound, UserCheck } from "lucide-react";

const DEMO_ACCOUNTS = [
  { label: "Admin", email: "admin@gcm.com", password: "Password123!", role: "Admin" },
  { label: "Executive Director", email: "director@gcm.com", password: "Password123!", role: "MD / Executive Director" },
  { label: "Finance Manager", email: "finance@gcm.com", password: "Password123!", role: "Finance Manager" },
  { label: "HR / Payroll", email: "hr@gcm.com", password: "Password123!", role: "HR / Payroll" },
  { label: "Procurement", email: "procurement@gcm.com", password: "Password123!", role: "Procurement Manager" },
  { label: "Manpower Lead", email: "manpower@gcm.com", password: "Password123!", role: "Manpower Manager" },
];

export default function Login({ onLogin }: { onLogin: (token: string, user: any) => void }) {
  const [email, setEmail] = useState("admin@gcm.com");
  const [password, setPassword] = useState("Password123!");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await axios.post("/api/auth/login", { email, password });
      onLogin(res.data.token, res.data.user);
    } catch (err: any) {
      setError(err.response?.data?.error || "Login failed. Please verify credentials.");
    } finally {
      setLoading(false);
    }
  };

  const selectDemoAccount = (acc: typeof DEMO_ACCOUNTS[0]) => {
    setEmail(acc.email);
    setPassword(acc.password);
    setError("");
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="bg-white p-8 rounded-2xl shadow-xl w-full max-w-lg border border-slate-200">
        <div className="flex flex-col items-center mb-6">
          <div className="w-12 h-12 bg-indigo-600 rounded-xl flex items-center justify-center mb-3 shadow-md shadow-indigo-200">
            <ShieldCheck size={24} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">GCM Smart ERP</h1>
          <p className="text-xs text-slate-500 mt-1 font-medium">Enterprise Management System • Sign In</p>
        </div>

        {/* Demo Credentials Quick Picker */}
        <div className="mb-6 p-4 bg-indigo-50/70 rounded-xl border border-indigo-100">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
              <KeyRound size={13} className="text-indigo-600" />
              Quick Demo Accounts (Click to Fill)
            </span>
            <span className="text-[11px] font-medium text-indigo-600 bg-white px-2 py-0.5 rounded border border-indigo-200">
              Password: Password123!
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mt-2">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => selectDemoAccount(acc)}
                className={`text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                  email === acc.email
                    ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50"
                }`}
              >
                <div className="truncate font-bold">{acc.label}</div>
                <div className={`text-[10px] truncate ${email === acc.email ? "text-indigo-100" : "text-slate-500"}`}>
                  {acc.email}
                </div>
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-50 text-red-700 text-xs font-semibold rounded-lg border border-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Email Address</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 bg-slate-50/50 focus:bg-white"
              placeholder="e.g. admin@gcm.com"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 bg-slate-50/50 focus:bg-white"
              placeholder="Enter your password"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 shadow-sm"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : <><UserCheck size={16} /> Sign In to ERP</>}
          </button>
        </form>
      </div>
    </div>
  );
}
