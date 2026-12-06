import React, { useEffect, useState } from 'react';
import AuthenticatorFlow, { mfaRequest } from './AuthenticatorFlow';
export default function AccountSecurity() {
  const token = localStorage.getItem('gcm_token') || '';
  const [status,setStatus] = useState<any>(null), [setup,setSetup] = useState(false), [password,setPassword] = useState(''), [code,setCode] = useState(''), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  useEffect(()=>{ mfaRequest('status',token).then(setStatus).catch(e=>setError(e.message)); },[token]);
  function finish(nextToken: string,user: any) { localStorage.setItem('gcm_token',nextToken); localStorage.setItem('gcm_user',JSON.stringify(user)); localStorage.setItem('gcm_user_role',user.role); localStorage.setItem('activeRole',user.role); window.location.assign('/account/security'); }
  async function disable(e: React.FormEvent) { e.preventDefault(); setBusy(true); setError(''); try { const data = await mfaRequest('disable',token,{password,code}); finish(data.token,data.user); } catch(e: any) { setError(e.message); } finally { setBusy(false); } }
  if (setup) return <AuthenticatorFlow token={token} enrollment requirePassword onComplete={finish} onCancel={()=>setSetup(false)} />;
  return (
    <section className="max-w-xl bg-white p-6 border border-brand-border rounded-xl shadow-xs space-y-4 animate-fade-in">
      <div className="border-b border-slate-100 pb-3">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">Account security</h1>
      </div>
      {error && (
        <p role="alert" className="px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm font-medium">
          {error}
        </p>
      )}
      {status && (
        <>
          <div className="p-4 rounded-xl bg-slate-50/80 border border-brand-border space-y-1.5">
            <p className="text-sm text-slate-700">
              Authenticator protection: <strong className="font-semibold text-slate-900">{status.enabled ? 'Enabled' : 'Not enabled'}</strong>
            </p>
            <p className="text-xs text-slate-500">
              {status.required ? 'MFA is required for your role.' : 'Enable MFA to protect your account with an authenticator and recovery codes.'}
            </p>
          </div>
          {!status.enabled ? (
            <button
              className="inline-flex items-center justify-center rounded-lg bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2.5 text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer"
              onClick={() => setSetup(true)}
            >
              Enable authenticator
            </button>
          ) : (
            <>
              <p className="text-xs sm:text-sm text-slate-600">
                {status.recoveryCodesRemaining} unused recovery codes remain. Use one to sign in if your authenticator is unavailable.
              </p>
              {!status.required && (
                <form onSubmit={disable} className="space-y-3 pt-3 border-t border-slate-100">
                  <h2 className="font-semibold text-sm text-slate-900">Disable authenticator</h2>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Confirm your password and a fresh authenticator or unused recovery code. Existing sessions will be invalidated.
                  </p>
                  <label className="block text-xs font-medium text-slate-700 space-y-1">
                    <span>Current password</span>
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      className="erp-input"
                      required
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700 space-y-1">
                    <span>Authenticator or recovery code</span>
                    <input
                      value={code}
                      onChange={e => setCode(e.target.value)}
                      autoComplete="one-time-code"
                      className="erp-input"
                      required
                    />
                  </label>
                  <button
                    disabled={busy}
                    className="inline-flex items-center justify-center rounded-lg border border-brand-border bg-white hover:bg-slate-50 text-slate-700 px-4 py-2 text-xs sm:text-sm font-semibold shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Disable MFA
                  </button>
                </form>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
