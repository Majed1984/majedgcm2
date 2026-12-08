import React, { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";

export const ERROR_RECOVERY_STORAGE_KEY = "gcm_error_recovery_v1";
export const MAX_AUTO_RECOVERY_ATTEMPTS_PER_SIGNATURE = 1;
export const MAX_AUTO_RECOVERY_ATTEMPTS_PER_BUILD = 2;
export const MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB = 3;

export interface ErrorRecoveryStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface BuildRecoveryState {
  totalAttempts: number;
  signatures: Record<string, number>;
}

export interface ErrorRecoveryRecord {
  buildId: string;
  totalAttempts: number;
  signatures: Record<string, number>;
  tabTotalAttempts: number;
  builds: Record<string, BuildRecoveryState>;
}

export function getActiveBuildId(doc: Document | undefined = typeof document !== "undefined" ? document : undefined): string {
  if (!doc) return "unknown-build";
  try {
    const moduleScripts = Array.from(doc.querySelectorAll('script[type="module"][src]'))
      .map((el) => (el.getAttribute("src") || "").split("?")[0].trim())
      .filter(Boolean)
      .sort();
    if (moduleScripts.length > 0) {
      return moduleScripts.join("|");
    }
    const preloads = Array.from(doc.querySelectorAll('link[rel="modulepreload"][href]'))
      .map((el) => (el.getAttribute("href") || "").split("?")[0].trim())
      .filter(Boolean)
      .sort();
    if (preloads.length > 0) {
      return preloads.join("|");
    }
  } catch {
    // Fall back to deterministic non-empty build identifier
  }
  return "dev-build";
}

function normalizeErrorFragment(input: string): string {
  return input
    .replace(/\?[^)\s'"]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

/**
 * Classifies errors eligible for bounded one-time automatic reload recovery
 * (stale dynamic-import chunks or hook-dispatcher mismatches after bundle update).
 * Returns a stable signature string, or null for ordinary application errors.
 */
export function computeRecoverableErrorSignature(error: unknown): string | null {
  const errStr = String((error as any)?.message || error || "");
  if (!errStr) return null;

  const isStaleChunkError =
    errStr.includes("Failed to fetch dynamically imported module") ||
    errStr.includes("Importing a module script failed") ||
    errStr.includes("ChunkLoadError") ||
    /Loading chunk\s+\S+\s+failed/i.test(errStr) ||
    /The requested module\s+['"][^'"]+['"]\s+does not provide an export named/i.test(errStr);

  if (isStaleChunkError) {
    const urlMatch = errStr.match(/https?:\/\/[^\s'"]+|\/(?:assets|src)\/[^\s'"]+/i);
    if (urlMatch) {
      try {
        const parsed = urlMatch[0].startsWith("http")
          ? new URL(urlMatch[0]).pathname
          : urlMatch[0].split("?")[0];
        return `chunk:${normalizeErrorFragment(parsed)}`;
      } catch {
        return `chunk:${normalizeErrorFragment(urlMatch[0])}`;
      }
    }
    return `chunk:${normalizeErrorFragment(errStr)}`;
  }

  const isHookDispatcherMismatch =
    errStr.includes("Invalid hook call") ||
    (errStr.includes("Cannot read properties of null") &&
      (errStr.includes("useState") ||
        errStr.includes("useContext") ||
        errStr.includes("useEffect") ||
        errStr.includes("useRef") ||
        errStr.includes("useMemo") ||
        errStr.includes("useCallback") ||
        errStr.includes("useReducer")));

  if (isHookDispatcherMismatch) {
    return `hooks:${normalizeErrorFragment(errStr)}`;
  }

  return null;
}

function parseNonNegativeInt(val: unknown): number | null {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
    return null;
  }
  return Math.floor(val);
}

function sanitizeBuildRecoveryState(raw: unknown): BuildRecoveryState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const totalAttempts = parseNonNegativeInt(obj.totalAttempts);
  if (totalAttempts === null) return null;
  if (!obj.signatures || typeof obj.signatures !== "object" || Array.isArray(obj.signatures)) {
    return null;
  }
  const signatures: Record<string, number> = {};
  for (const [sigKey, sigVal] of Object.entries(obj.signatures as Record<string, unknown>)) {
    const parsedCount = parseNonNegativeInt(sigVal);
    if (parsedCount === null) return null;
    signatures[sigKey] = parsedCount;
  }
  return { totalAttempts, signatures };
}

/**
 * Consumes at most one automatic reload attempt per (buildId, signature), a
 * finite total per buildId, and a persisted tab-wide total across alternating or
 * rotating builds. Never resets on a timer/cooldown or build oscillation, so slow
 * reloads or alternating CDN origins cannot trigger repeated refresh loops.
 * Returns false if storage is unavailable or corrupt.
 */
export function consumeAutoRecoveryBudget(
  signature: string,
  buildId: string,
  storage: ErrorRecoveryStorageLike | null | undefined
): boolean {
  if (!signature || !buildId || !storage) {
    return false;
  }

  try {
    let tabTotalAttempts = 0;
    const builds: Record<string, BuildRecoveryState> = {};

    const raw = storage.getItem(ERROR_RECOVERY_STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return false;
        }
        const parsedObj = parsed as Record<string, unknown>;

        if (parsedObj.builds !== undefined) {
          if (!parsedObj.builds || typeof parsedObj.builds !== "object" || Array.isArray(parsedObj.builds)) {
            return false;
          }
          let summedBuildAttempts = 0;
          for (const [bKey, bVal] of Object.entries(parsedObj.builds as Record<string, unknown>)) {
            const sanitized = sanitizeBuildRecoveryState(bVal);
            if (!sanitized) return false;
            builds[bKey] = sanitized;
            summedBuildAttempts += sanitized.totalAttempts;
          }
          const parsedTabTotal = parseNonNegativeInt(parsedObj.tabTotalAttempts);
          if (parsedTabTotal === null) return false;
          tabTotalAttempts = Math.max(parsedTabTotal, summedBuildAttempts);
        } else {
          // Migrate legacy single-build record cleanly without losing prior attempts
          if (typeof parsedObj.buildId !== "string" || !parsedObj.buildId) {
            return false;
          }
          const legacyState = sanitizeBuildRecoveryState({
            totalAttempts: parsedObj.totalAttempts,
            signatures: parsedObj.signatures,
          });
          if (!legacyState) return false;
          builds[parsedObj.buildId] = legacyState;
          tabTotalAttempts = legacyState.totalAttempts;
        }
      } catch {
        // Corrupt stored payload: conservatively fall back to UI without auto-reloading
        return false;
      }
    }

    const activeBuildState: BuildRecoveryState = builds[buildId]
      ? {
          totalAttempts: builds[buildId].totalAttempts,
          signatures: { ...builds[buildId].signatures },
        }
      : { totalAttempts: 0, signatures: {} };

    const priorForSignature = Number(activeBuildState.signatures[signature] || 0);
    if (
      priorForSignature >= MAX_AUTO_RECOVERY_ATTEMPTS_PER_SIGNATURE ||
      activeBuildState.totalAttempts >= MAX_AUTO_RECOVERY_ATTEMPTS_PER_BUILD ||
      tabTotalAttempts >= MAX_AUTO_RECOVERY_ATTEMPTS_PER_TAB
    ) {
      return false;
    }

    activeBuildState.signatures[signature] = priorForSignature + 1;
    activeBuildState.totalAttempts += 1;
    tabTotalAttempts += 1;
    builds[buildId] = activeBuildState;

    const updatedRecord: ErrorRecoveryRecord = {
      buildId,
      totalAttempts: activeBuildState.totalAttempts,
      signatures: activeBuildState.signatures,
      tabTotalAttempts,
      builds,
    };

    storage.setItem(ERROR_RECOVERY_STORAGE_KEY, JSON.stringify(updatedRecord));
    return true;
  } catch {
    // Storage unavailable (SecurityError / QuotaExceededError / private mode): do not loop
    return false;
  }
}

function isThirdPartyBrowserExtensionError(error: Error, componentStack?: string | null): boolean {
  const errStr = String(error?.message || error || "");
  const stackStr = String(error?.stack || componentStack || "");
  return (
    errStr.includes("MetaMask") ||
    errStr.includes("Failed to connect to MetaMask") ||
    stackStr.includes("chrome-extension://") ||
    stackStr.includes("moz-extension://") ||
    stackStr.includes("inpage.js")
  );
}

interface Props {
  children: ReactNode;
  buildId?: string;
  storage?: ErrorRecoveryStorageLike | null;
  onReload?: () => void;
  onNavigateHome?: () => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    if (isThirdPartyBrowserExtensionError(error)) {
      return { hasError: false, error: null, errorInfo: null };
    }
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    if (isThirdPartyBrowserExtensionError(error, errorInfo?.componentStack)) {
      console.warn(
        "[ErrorBoundary] Ignored spurious third-party browser extension error:",
        String(error?.message || error || "")
      );
      this.setState({ hasError: false, error: null, errorInfo: null });
      return;
    }

    const recoverySignature = computeRecoverableErrorSignature(error);
    if (recoverySignature) {
      let activeStorage: ErrorRecoveryStorageLike | null | undefined = this.props.storage;
      if (activeStorage === undefined) {
        try {
          activeStorage = typeof window !== "undefined" ? window.sessionStorage : null;
        } catch {
          activeStorage = null;
        }
      }
      const activeBuildId = this.props.buildId || getActiveBuildId();
      if (consumeAutoRecoveryBudget(recoverySignature, activeBuildId, activeStorage)) {
        if (this.props.onReload) {
          this.props.onReload();
        } else if (typeof window !== "undefined") {
          window.location.reload();
        }
        return;
      }
    }

    console.error("[ErrorBoundary] Uncaught application error:", error, errorInfo);
    this.setState({ error, errorInfo });
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    if (this.props.onReload) {
      this.props.onReload();
    } else if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    if (this.props.onNavigateHome) {
      this.props.onNavigateHome();
    } else if (typeof window !== "undefined") {
      window.location.href = "/";
    }
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="error-boundary-fallback"
          className="min-h-screen bg-slate-900 text-slate-100 flex items-center justify-center p-6"
        >
          <div className="max-w-lg w-full bg-slate-800/80 border border-slate-700/60 rounded-2xl p-8 shadow-2xl backdrop-blur-xl">
            <div className="w-14 h-14 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-6">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <h1 className="text-xl font-bold text-white mb-2">
              Something went wrong
            </h1>
            <p className="text-sm text-slate-300 mb-6 leading-relaxed">
              An unexpected issue occurred in the interface. Your ERP session and database records remain safe and unaffected.
            </p>

            {this.state.error?.message && (
              <div className="mb-6 p-3.5 bg-slate-950/60 border border-slate-800 rounded-lg text-xs font-mono text-slate-400 overflow-x-auto max-h-36">
                {this.state.error.message}
              </div>
            )}

            <div className="flex items-center gap-3">
              <button
                data-testid="error-boundary-reload"
                onClick={this.handleReset}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors shadow-lg shadow-blue-600/20"
              >
                <RefreshCw className="w-4 h-4" />
                Reload Application
              </button>
              <button
                data-testid="error-boundary-home"
                onClick={this.handleGoHome}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-200 text-sm font-medium transition-colors"
              >
                <Home className="w-4 h-4" />
                Return to Dashboard
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
