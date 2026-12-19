import {apiFetch} from "../lib/apiFetch";
import React, { useState } from 'react';
export async function mfaRequest(path: string, token: string, body?: any) {
  const response = await (token ? fetch : apiFetch)('/api/auth/mfa/' + path, { method: body ? 'POST' : 'GET', credentials: 'include', headers: { ...(token ? {Authorization: `Bearer ${token}`} : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Authenticator action failed.'); return data;
}
export default function AuthenticatorFlow({ token, enrollment, requirePassword = false, onComplete, onCancel }: { token: string; enrollment: boolean; requirePassword?: boolean; onComplete: (token: string,user: any) => void; onCancel: () => void }) {
  const [setup,setSetup] = useState<any>(null), [qr,setQr] = useState(''), [password,setPassword] = useState(''), [code,setCode] = useState(''), [result,setResult] = useState<any>(null), [saved,setSaved] = useState(false), [busy,setBusy] = useState(false), [error,setError] = useState('');
  async function start() { setBusy(true); setError(''); try { const data = await mfaRequest('enroll',token,{password}); setSetup(data); const {default:QRCode}=await import('qrcode'); setQr(await QRCode.toDataURL(data.otpauthUri)); } catch(e: any) { setError(e.message); } finally { setBusy(false); } }
  async function verify(e: React.FormEvent) { e.preventDefault(); setBusy(true); setError(''); try { const data = await mfaRequest(enrollment ? 'confirm' : 'verify',token,{code}); if (data.recoveryCodes) setResult(data); else onComplete(data.token,data.user); } catch(e: any) { setError(e.message); } finally { setBusy(false); } }
  return (
    <section className="max-w-lg mx-auto bg-white border border-brand-border rounded-xl p-6 shadow-xs space-y-4 animate-fade-in" aria-labelledby="authenticator-heading">
      <h1 id="authenticator-heading" className="text-xl font-semibold tracking-tight text-slate-900">
        {result ? 'Save your recovery codes' : enrollment ? 'Set up your authenticator' : 'Verify your sign-in'}
      </h1>
      {error && (
        <p role="alert" className="px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm font-medium">
          {error}
        </p>
      )}
      {result ? (
        <>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Each recovery code works once. Store these privately before continuing. They will not be shown again.
          </p>
          <pre className="p-3.5 bg-slate-50 border border-brand-border rounded-lg font-mono text-xs text-slate-800 select-all whitespace-pre-wrap">
            {result.recoveryCodes.join('\n')}
          </pre>
          <label className="flex items-center gap-2.5 text-xs sm:text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={saved}
              onChange={e => setSaved(e.target.checked)}
              className="rounded border-slate-300 text-brand-purple focus:ring-brand-purple"
            />
            I saved my recovery codes privately.
          </label>
          <button
            className="inline-flex items-center justify-center rounded-lg bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2.5 text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            disabled={!saved}
            onClick={() => onComplete(result.token, result.user)}
          >
            Continue securely
          </button>
        </>
      ) : enrollment && !setup ? (
        <>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Use an authenticator app. A password alone will no longer complete sign-in once MFA is enabled.
          </p>
          {requirePassword && (
            <label className="block text-xs font-medium text-slate-700 space-y-1">
              <span>Current password</span>
              <input
                type="password"
                autoComplete="current-password"
                className="erp-input"
                value={password}
                onChange={e => setPassword(e.target.value)}
              />
            </label>
          )}
          <button
            disabled={busy || (requirePassword && !password)}
            onClick={start}
            className="inline-flex items-center justify-center rounded-lg bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2.5 text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            Create authenticator setup
          </button>
        </>
      ) : (
        <form onSubmit={verify} className="space-y-4">
          {setup && (
            <div className="space-y-3 p-4 rounded-xl bg-slate-50/70 border border-brand-border">
              <p className="text-xs sm:text-sm text-slate-600">
                Scan this QR code with your authenticator app, or enter the setup key manually.
              </p>
              <img src={qr} alt="Authenticator setup QR code" className="w-48 h-48 rounded-lg border border-brand-border bg-white p-2" />
              <code className="block px-3 py-2 rounded-lg bg-white border border-brand-border text-xs font-mono text-slate-800 break-all select-all">
                {setup.secret}
              </code>
              <p className="text-xs text-slate-500">Enter a current six-digit code to confirm setup.</p>
            </div>
          )}
          <label className="block text-xs font-medium text-slate-700 space-y-1">
            <span>{enrollment ? 'Authenticator code' : 'Authenticator or recovery code'}</span>
            <input
              aria-label="Authenticator code"
              value={code}
              onChange={e => setCode(e.target.value)}
              autoComplete="one-time-code"
              maxLength={80}
              className="erp-input py-2.5"
              required
            />
          </label>
          <button
            disabled={busy || !code.trim()}
            type="submit"
            className="inline-flex items-center justify-center rounded-lg bg-brand-purple hover:bg-indigo-700 text-white px-4 py-2.5 text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Verifying…' : 'Verify authenticator'}
          </button>
        </form>
      )}
      {!result && (
        <div>
          <button
            disabled={busy}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 underline cursor-pointer disabled:opacity-50"
            onClick={onCancel}
          >
            Cancel and return
          </button>
        </div>
      )}
    </section>
  );
}
