import AuthenticatorFlow from "./AuthenticatorFlow";
import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { ShieldCheck, Loader2, KeyRound, UserCheck, Globe, AlertTriangle, Lock, Terminal, Eye, EyeOff, Check } from "lucide-react";
import { useLanguage, translateTerm } from "../lib/i18n";
import { normalizeEmail, validateCanonicalEmail } from "../lib/emailValidation";

const DEMO_ACCOUNTS = [
  { label: "Admin", email: "admin@gcm.com", role: "Admin" },
  { label: "Executive Director", email: "director@gcm.com", role: "MD / Executive Director" },
  { label: "Finance Manager", email: "finance@gcm.com", role: "Finance Manager" },
  { label: "HR / Payroll", email: "hr@gcm.com", role: "HR / Payroll" },
  { label: "Procurement", email: "procurement@gcm.com", role: "Procurement Manager" },
  { label: "Manpower Lead", email: "manpower@gcm.com", role: "Manpower Manager" },
];

export default function Login({ onLogin }: { onLogin: (token: string, user: any, preview: boolean) => void }) {
  const isProdBundle = Boolean((import.meta as any)?.env?.PROD);
  const [mfaStep,setMfaStep] = useState<any>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const [setupToken, setSetupToken] = useState("");
  const [setupName, setSetupName] = useState("System Administrator");
  const [setupEmail, setSetupEmail] = useState("");
  const [setupPassword, setSetupPassword] = useState("");
  const [setupConfirmPassword, setSetupConfirmPassword] = useState("");
  const [needsInitialAdmin, setNeedsInitialAdmin] = useState(false);
  const [browserBootstrapEnabled, setBrowserBootstrapEnabled] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [demoAccountsEnabled, setDemoAccountsEnabled] = useState(!isProdBundle);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { language, toggleLanguage, isRtl } = useLanguage();

  const isTransientAuthConnectivityError = (err: any): boolean => {
    const status = err?.response?.status;
    const code = err?.response?.data?.code;
    if (code === "PREVIEW_DB_QUARANTINED") return false;
    return !err?.response || status === 502 || status === 503 || status === 504;
  };

  useEffect(() => {
    let active = true;
    const loadSetupStatus = async () => {
      const delays = [0, 1000, 2000, 3000];
      for (let attempt = 0; attempt < delays.length; attempt++) {
        if (delays[attempt] > 0) {
          await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        }
        if (!active) return;
        try {
          const res = await axios.get("/api/auth/setup-status");
          if (!active) return;
          const data = res.data || {};
          setNeedsInitialAdmin(data.needsInitialAdmin === true);
          setBrowserBootstrapEnabled(data.browserBootstrapEnabled === true);
          setPreviewMode(data.previewMode === true);
          setDemoAccountsEnabled(
            !isProdBundle &&
              data.demoAccountsEnabled === true &&
              data.previewMode !== true &&
              data.needsInitialAdmin !== true
          );
          return;
        } catch (err: any) {
          if (!active) return;
          if (!isTransientAuthConnectivityError(err) || attempt === delays.length - 1) {
            setDemoAccountsEnabled(false);
            return;
          }
        }
      }
    };
    void loadSetupStatus();
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const emailCheck = validateCanonicalEmail(email);
    if (!emailCheck.valid) {
      setError(
        isRtl
          ? "يرجى إدخال بريد إلكتروني صحيح."
          : "Please enter a valid email address."
      );
      return;
    }
    if (!password) {
      setError(
        isRtl
          ? "يرجى إدخال كلمة المرور لتسجيل الدخول."
          : "Please enter your password to sign in."
      );
      passwordInputRef.current?.focus();
      return;
    }
    setLoading(true);
    try {
      const retryDelays = [0, 1200, 2400];
      let res: any;
      for (let attempt = 0; attempt < retryDelays.length; attempt++) {
        if (retryDelays[attempt] > 0) {
          await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
        }
        try {
          res = await axios.post("/api/auth/login", {
            email: email.trim(),
            password,
          });
          break;
        } catch (attemptErr: any) {
          if (!isTransientAuthConnectivityError(attemptErr) || attempt === retryDelays.length - 1) {
            throw attemptErr;
          }
        }
      }
      if (res.data.mfaRequired) setMfaStep(res.data); else onLogin(res.data.token, res.data.user, allowIframeFallback);
    } catch (err: any) {
      const serverMsg = typeof err.response?.data?.error === "string" ? err.response.data.error : "";
      const serverCode = err.response?.data?.code;
      if (serverCode === "INVALID_LOGIN_INPUT") {
        setError(
          isRtl
            ? "يرجى إدخال بريد إلكتروني صحيح وكلمة مرور صالحة."
            : serverMsg || "Please enter a valid email address and password."
        );
      } else if (serverCode === "PREVIEW_DB_QUARANTINED") {
        setError(
          err.response?.data?.message ||
            serverMsg ||
            "Preview database is quarantined and requires operator recovery."
        );
      } else if (err.response?.status === 401 || serverMsg === "Invalid credentials") {
        setError(
          isRtl
            ? "بيانات الدخول غير صحيحة. يرجى التحقق من البريد الإلكتروني وكلمة المرور."
            : "Invalid credentials"
        );
      } else if (err.response?.status === 429) {
        setError(
          isRtl
            ? "تم تجاوز الحد الأقصى لمحاولات تسجيل الدخول. يرجى المحاولة لاحقاً."
            : serverMsg || "Too many login attempts. Please try again later."
        );
      } else if (!err.response || err.response.status >= 500) {
        setError(
          isRtl
            ? "تعذر الاتصال بخادم النظام حالياً. يرجى المحاولة بعد لحظات."
            : "Unable to reach the authentication server right now. Please retry in a moment."
        );
      } else if (serverMsg) {
        setError(serverMsg);
      } else {
        setError(
          isRtl ? "فشل تسجيل الدخول. يرجى التحقق من صحة البيانات." : "Login failed. Please verify credentials."
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!setupToken.trim()) {
      setError(
        isRtl
          ? "رمز الإعداد المصرح به من المشغّل مطلوب لإنشاء حساب المدير الأولي."
          : "Operator-configured setup credential is required to provision the initial administrator."
      );
      return;
    }
    if (!setupName.trim() || setupName.trim().length < 2) {
      setError(
        isRtl
          ? "يرجى إدخال الاسم الكامل للمدير (حرفان على الأقل)."
          : "Administrator full name must be at least 2 characters."
      );
      return;
    }
    const setupEmailCheck = validateCanonicalEmail(setupEmail);
    if (!setupEmailCheck.valid) {
      setError(
        isRtl
          ? "يرجى إدخال بريد إلكتروني صحيح لحساب المدير."
          : "Please enter a valid administrator email address."
      );
      return;
    }
    if (setupPassword.length < 12) {
      setError(
        isRtl
          ? "يجب أن تتكون كلمة المرور من 12 حرفاً على الأقل وتحتوي على أحرف كبيرة وصغيرة وأرقام ورموز."
          : "Password must be at least 12 characters with uppercase, lowercase, numeric, and special characters."
      );
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setError(
        isRtl
          ? "كلمة المرور وتأكيدها غير متطابقتين."
          : "Passwords do not match."
      );
      return;
    }
    setLoading(true);
    try {
      const res = await axios.post("/api/auth/bootstrap-admin", {
        setupToken: setupToken.trim(),
        name: setupName,
        email: setupEmail,
        password: setupPassword,
      });
      setSetupToken("");
      setSetupPassword("");
      setSetupConfirmPassword("");
      if (res.data.mfaRequired) setMfaStep(res.data); else onLogin(res.data.token, res.data.user, allowIframeFallback);
    } catch (err: any) {
      const code = err.response?.data?.code;
      if (err.response?.status === 409) {
        setNeedsInitialAdmin(false);
        setBrowserBootstrapEnabled(false);
      } else if (code === "BOOTSTRAP_DISABLED") {
        setBrowserBootstrapEnabled(false);
      }

      if (code === "INVALID_SETUP_CREDENTIAL") {
        setError(
          isRtl
            ? "رمز الإعداد غير صالح أو مفقود. تحقق من متغير INITIAL_ADMIN_SETUP_TOKEN لدى مشغّل النشر."
            : "Invalid or missing administrator setup credential. Verify INITIAL_ADMIN_SETUP_TOKEN with the deployment operator."
        );
      } else if (code === "BOOTSTRAP_DISABLED") {
        setError(
          isRtl
            ? "الإعداد الأولي عبر المتصفح معطّل في هذا النشر. استخدم سطر الأوامر (npm run init-admin) أو فعّل الإعداد المصرح به."
            : "Browser initial administrator setup is disabled on this deployment. Run `npm run init-admin` or explicitly enable authorized setup."
        );
      } else if (code === "ADMIN_ALREADY_PROVISIONED") {
        setError(
          isRtl
            ? "تم إعداد حساب المدير الأولي مسبقاً. يرجى تسجيل الدخول بحسابك."
            : "Initial administrator has already been provisioned. Please sign in with your account."
        );
      } else if (code === "BOOTSTRAP_RATE_LIMITED") {
        setError(
          isRtl
            ? "تم تجاوز الحد الأقصى لمحاولات الإعداد الأولي. يرجى المحاولة لاحقاً."
            : err.response?.data?.error || "Too many initial administrator setup attempts. Please try again later."
        );
      } else {
        setError(
          err.response?.data?.error ||
            (isRtl
              ? "تعذر إنشاء حساب المدير الأولي. يرجى التحقق من البيانات والمحاولة مرة أخرى."
              : "Could not provision the initial administrator account.")
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const selectDemoAccount = (acc: typeof DEMO_ACCOUNTS[0]) => {
    setEmail(acc.email);
    setPassword("");
    setShowPassword(false);
    setError("");
    requestAnimationFrame(() => passwordInputRef.current?.focus());
  };

  const normalizedInputEmail = email ? normalizeEmail(email) : "";
  const selectedDemoAccount = DEMO_ACCOUNTS.find((acc) => acc.email === normalizedInputEmail) || null;
  const allowIframeFallback = previewMode || (!isProdBundle && demoAccountsEnabled);
  const showAuthorizedBootstrapForm = needsInitialAdmin && browserBootstrapEnabled;
  const showBootstrapDisabledNotice = needsInitialAdmin && !browserBootstrapEnabled;
  const showDemoQuickPicker = demoAccountsEnabled && !previewMode && !needsInitialAdmin;

  if (mfaStep) return <div className="min-h-screen bg-brand-bg p-6 flex items-center justify-center" dir={isRtl ? "rtl" : "ltr"}><AuthenticatorFlow token={mfaStep.mfaToken} enrollment={mfaStep.enrollmentRequired} onComplete={(token, user) => onLogin(token, user, allowIframeFallback)} onCancel={()=>setMfaStep(null)} /></div>;

  return (
    <div
      className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#EEF2FF_0%,_#F8FAFC_55%,_#F8FAFC_100%)] flex items-center justify-center p-4 sm:p-6"
      dir={isRtl ? "rtl" : "ltr"}
    >
      <div className="bg-white p-6 sm:p-8 rounded-2xl shadow-sm w-full max-w-[520px] border border-brand-border relative animate-fade-in">
        {/* Top Corner Language Toggle */}
        <div className={`absolute top-4 sm:top-5 ${isRtl ? "left-4 sm:left-5" : "right-4 sm:right-5"}`}>
          <button
            type="button"
            data-testid="login-language-toggle"
            onClick={toggleLanguage}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-brand-border bg-slate-50/80 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
            title={language === "en" ? "التبديل إلى اللغة العربية" : "Switch to English"}
          >
            <Globe size={14} className="text-brand-purple" />
            <span>{language === "en" ? "العربية" : "English"}</span>
          </button>
        </div>

        <div className="flex flex-col items-center mb-6 pt-8 sm:pt-2">
          <div className="w-11 h-11 bg-brand-purple rounded-xl flex items-center justify-center mb-3 shadow-xs">
            <ShieldCheck size={22} className="text-white" />
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">GCM Smart ERP</h1>
          <p className="text-xs text-slate-500 mt-1 font-medium text-center">
            {showAuthorizedBootstrapForm
              ? isRtl
                ? "الإعداد المصرح به لمدير النظام الأولي (لمرة واحدة)"
                : "Authorized One-Time Initial System Administrator Setup"
              : showBootstrapDisabledNotice
                ? isRtl
                  ? "يتطلب تهيئة مدير النظام من قِبل المشغّل"
                  : "Operator Administrator Provisioning Required"
                : isRtl
                  ? "نظام الإدارة المؤسسية • تسجيل الدخول"
                  : "Enterprise Management System • Sign In"}
          </p>
        </div>

        {/* Explicit Ephemeral Preview Mode Banner */}
        {previewMode && (
          <div
            data-testid="login-preview-banner"
            className="mb-4 p-3.5 bg-amber-50/90 border border-amber-200 rounded-xl text-xs text-amber-950 leading-relaxed"
          >
            <div className="flex items-center gap-2 font-semibold text-amber-900 mb-1">
              <AlertTriangle size={15} className="text-amber-600 shrink-0" />
              <span>
                {isRtl
                  ? "وضع المعاينة المؤقتة (Ephemeral Preview Mode)"
                  : "Ephemeral Preview Mode (Non-Production)"}
              </span>
            </div>
            <p className="text-[11px] text-amber-900/90">
              {isRtl
                ? "التخزين مؤقت (SQLite محلي يتم فقده عند إعادة التشغيل)، الجلسات محلية للنسخة فقط، وإرسال فواتير زاتكا (ZATCA) في وضع المحاكاة حصراً."
                : "Data uses temporary SQLite storage (not persistent across restarts), sessions are instance-local, and ZATCA submissions are restricted to simulation only."}
            </p>
          </div>
        )}

        {error && (
          <div
            data-testid="login-error-alert"
            role="alert"
            className="mb-4 p-3 bg-rose-50 text-rose-700 text-xs font-medium rounded-xl border border-rose-200"
          >
            {error}
          </div>
        )}

        {showAuthorizedBootstrapForm ? (
          <form onSubmit={handleBootstrapAdmin} noValidate data-testid="authorized-bootstrap-form" className="space-y-3.5">
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-200/80 rounded-xl text-xs text-indigo-950 leading-relaxed">
              <div className="flex items-center gap-1.5 font-semibold text-indigo-900 mb-1">
                <Lock size={14} className="text-brand-purple shrink-0" />
                <span>
                  {isRtl ? "التحقق من صلاحية المشغّل مطلوب" : "Operator Authorization Required"}
                </span>
              </div>
              <p className="text-[11px] text-indigo-900/90">
                {isRtl
                  ? "أدخل رمز الإعداد المكوّن من قِبل المشغّل لإنشاء حساب مدير النظام الأولي لمرة واحدة فقط."
                  : "Enter the operator-configured setup credential to claim the single initial System Admin account. Browser setup closes permanently after creation."}
              </p>
            </div>
            <div>
              <label htmlFor="bootstrap-setup-token" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isRtl ? "رمز الإعداد المصرح به (Setup Credential)" : "Operator Setup Credential"}
              </label>
              <input
                id="bootstrap-setup-token"
                type="password"
                name="setupToken"
                data-testid="bootstrap-setup-token"
                required
                autoComplete="off"
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                className="w-full h-10 px-3.5 text-sm border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple bg-white transition-all"
                placeholder={isRtl ? "أدخل رمز الإعداد من بيئة النشر" : "Enter deployment setup credential"}
              />
            </div>
            <div>
              <label htmlFor="bootstrap-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isRtl ? "الاسم الكامل" : "Full Name"}
              </label>
              <input
                id="bootstrap-name"
                type="text"
                name="name"
                data-testid="bootstrap-name"
                required
                value={setupName}
                onChange={(e) => setSetupName(e.target.value)}
                className="w-full h-10 px-3.5 text-sm border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple bg-white transition-all"
              />
            </div>
            <div>
              <label htmlFor="bootstrap-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isRtl ? "البريد الإلكتروني للمدير" : "Administrator Email"}
              </label>
              <input
                id="bootstrap-email"
                type="email"
                name="email"
                data-testid="bootstrap-email"
                required
                autoComplete="email"
                value={setupEmail}
                onChange={(e) => setSetupEmail(e.target.value)}
                className="w-full h-10 px-3.5 text-sm border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple bg-white transition-all"
                placeholder="director@company.sa"
              />
            </div>
            <div>
              <label htmlFor="bootstrap-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isRtl
                  ? "كلمة المرور (12 حرفاً على الأقل: كبير، صغير، رقم، رمز)"
                  : "Strong Password (12+ chars: upper, lower, digit, symbol)"}
              </label>
              <input
                id="bootstrap-password"
                type="password"
                name="password"
                data-testid="bootstrap-password"
                required
                minLength={12}
                autoComplete="new-password"
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                className="w-full h-10 px-3.5 text-sm border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple bg-white transition-all"
              />
            </div>
            <div>
              <label htmlFor="bootstrap-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isRtl ? "تأكيد كلمة المرور" : "Confirm Password"}
              </label>
              <input
                id="bootstrap-confirm-password"
                type="password"
                name="confirmPassword"
                data-testid="bootstrap-confirm-password"
                required
                minLength={12}
                autoComplete="new-password"
                value={setupConfirmPassword}
                onChange={(e) => setSetupConfirmPassword(e.target.value)}
                className="w-full h-10 px-3.5 text-sm border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple bg-white transition-all"
              />
            </div>
            <button
              type="submit"
              data-testid="bootstrap-submit-btn"
              disabled={loading}
              className="w-full h-10 px-4 bg-brand-purple hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 shadow-xs cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>{isRtl ? "جاري الإنشاء..." : "Provisioning Admin Account..."}</span>
                </>
              ) : (
                <>
                  <ShieldCheck size={16} />
                  <span>{isRtl ? "إنشاء حساب مدير النظام والدخول" : "Provision System Admin & Sign In"}</span>
                </>
              )}
            </button>
          </form>
        ) : (
          <>
            {showBootstrapDisabledNotice && (
              <div
                data-testid="bootstrap-disabled-notice"
                className="mb-5 p-4 bg-slate-50 border border-brand-border rounded-xl text-xs text-slate-800 space-y-2 leading-relaxed"
              >
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <Terminal size={15} className="text-brand-purple shrink-0" />
                  <span>
                    {isRtl
                      ? "الإعداد الأولي عبر المتصفح معطّل افتراضياً"
                      : "Browser Initial Setup Is Disabled by Default"}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  {isRtl
                    ? "لم يتم إنشاء حساب مدير النظام الأولي بعد. لحماية النشر من الاستيلاء غير المصرح به، يجب على المشغّل تهيئة المدير عبر سطر الأوامر أو تفعيل الإعداد المصرح به:"
                    : "No initial administrator has been provisioned yet. To prevent unauthorized account takeover, the deployment operator must provision the initial administrator via CLI or explicitly enable authorized setup:"}
                </p>
                <div className="bg-slate-900 text-slate-100 font-mono text-[11px] rounded-lg p-2.5 overflow-x-auto" dir="ltr">
                  <div>npm run init-admin</div>
                </div>
                <p className="text-[11px] text-slate-600">
                  {isRtl
                    ? "أو لتمكين الإعداد لمرة واحدة عبر المتصفح، اضبط INITIAL_ADMIN_BOOTSTRAP_ENABLED=true ورمزاً قوياً في INITIAL_ADMIN_SETUP_TOKEN ثم أعد التشغيل."
                    : "Or to enable one-time browser setup, set INITIAL_ADMIN_BOOTSTRAP_ENABLED=true with a strong INITIAL_ADMIN_SETUP_TOKEN and restart the server."}
                </p>
              </div>
            )}

            {/* Demo Credentials Quick Picker (local development only) */}
            {showDemoQuickPicker && (
              <div
                data-testid="quick-demo-accounts-panel"
                className="mb-5 p-3.5 bg-slate-50/90 rounded-xl border border-brand-border overflow-hidden"
              >
                <div className="mb-2.5 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5 min-w-0">
                      <KeyRound size={13} className="text-brand-purple shrink-0" />
                      <span>{isRtl ? "حسابات تجريبية سريعة (انقر للتعبئة)" : "Quick Demo Accounts (Click to Fill)"}</span>
                    </span>
                    <span className="text-[10px] font-medium text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200/80 shrink-0">
                      {isRtl ? "بيئة التطوير فقط" : "Local Dev Only"}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">
                    {selectedDemoAccount ? (
                      <>
                        {isRtl ? "تم اختيار " : "Selected "}
                        <span dir="ltr" className="font-mono font-medium text-slate-800 inline-block">
                          {selectedDemoAccount.email}
                        </span>
                        {isRtl
                          ? " — أدخل كلمة المرور أدناه لتسجيل الدخول."
                          : " — enter its password below to sign in."}
                      </>
                    ) : isRtl ? (
                      "انقر على أي حساب لتعبئة البريد الإلكتروني، ثم أدخل كلمة المرور أدناه."
                    ) : (
                      "Click an account to fill its email, then enter its password below."
                    )}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {DEMO_ACCOUNTS.map((acc) => {
                    const isSelected = normalizedInputEmail === acc.email;
                    return (
                      <button
                        key={acc.email}
                        type="button"
                        data-testid={`demo-account-${acc.email.split("@")[0]}`}
                        aria-pressed={isSelected}
                        onClick={() => selectDemoAccount(acc)}
                        className={`min-w-0 text-start px-3 py-2 rounded-lg text-xs border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/30 ${
                          isSelected
                            ? "bg-brand-purple text-white border-brand-purple shadow-2xs"
                            : "bg-white text-slate-700 border-brand-border hover:border-indigo-300 hover:bg-indigo-50/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <span className="font-semibold leading-snug truncate">
                            {isRtl ? translateTerm(acc.label, language) : acc.label}
                          </span>
                          {isSelected && <Check size={13} className="shrink-0 text-indigo-100" aria-hidden="true" />}
                        </div>
                        <div
                          dir="ltr"
                          className={`text-[11px] mt-0.5 font-mono truncate ${isRtl ? "text-right" : "text-left"} ${isSelected ? "text-indigo-100" : "text-slate-500"}`}
                        >
                          {acc.email}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate data-testid="standard-login-form" className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {isRtl ? "البريد الإلكتروني" : "Email Address"}
                </label>
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-10 px-3.5 text-sm border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple bg-white transition-all"
                  placeholder={isRtl ? "مثال: director@company.sa" : "e.g. director@company.sa"}
                />
              </div>
              <div>
                <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {isRtl ? "كلمة المرور" : "Password"}
                </label>
                <div className="relative">
                  <input
                    ref={passwordInputRef}
                    id="login-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`w-full h-10 text-sm border border-brand-border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple bg-white transition-all ${
                      isRtl ? "pr-3.5 pl-10" : "pl-3.5 pr-10"
                    }`}
                    placeholder={isRtl ? "أدخل كلمة المرور" : "Enter your password"}
                  />
                  <button
                    type="button"
                    data-testid="toggle-password-visibility"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword
                        ? isRtl ? "إخفاء كلمة المرور" : "Hide password"
                        : isRtl ? "إظهار كلمة المرور" : "Show password"
                    }
                    className={`absolute top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 transition-colors cursor-pointer ${
                      isRtl ? "left-2" : "right-2"
                    }`}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full h-10 px-4 bg-brand-purple hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 shadow-xs cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>{isRtl ? "جاري الدخول..." : "Signing in..."}</span>
                  </>
                ) : (
                  <>
                    <UserCheck size={16} />
                    <span>{isRtl ? "تسجيل الدخول إلى النظام" : "Sign In to ERP"}</span>
                  </>
                )}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
