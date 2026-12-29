import {
  sameOriginApi,
  sessionEpoch,
  getAuthenticatedUser,
  getInMemoryAuthToken,
  hasSessionCsrfCookie,
} from "./authUtils";
import { markRateLimited } from "./clientRequestCache";
import type { AxiosInstance } from "axios";

export interface AuthLogoutEventDetail {
  source?: "explicit" | "response" | string;
  token?: string | null;
}

export function isPublicAuthUrl(rawUrl: unknown): boolean {
  const reqUrl = String(rawUrl || "");
  return (
    reqUrl.includes("/api/auth/login") ||
    reqUrl.includes("/api/auth/logout") ||
    reqUrl.includes("/api/auth/setup-status") ||
    reqUrl.includes("/api/auth/bootstrap-admin")
  );
}

export function extractBearerToken(headers: any): string | null {
  if (!headers) return null;
  const rawHeader =
    typeof headers.get === "function"
      ? headers.get("Authorization") ?? headers.get("authorization")
      : headers.Authorization ?? headers.authorization;
  if (typeof rawHeader !== "string") return null;
  const trimmed = rawHeader.trim();
  if (!/^Bearer\s+/i.test(trimmed)) return null;
  const token = trimmed.replace(/^Bearer\s+/i, "").trim();
  return token.length > 0 ? token : null;
}

function clearAuthorizationHeader(headers: any) {
  if (!headers) return;
  if (typeof headers.delete === "function") {
    headers.delete("Authorization");
    headers.delete("authorization");
  } else {
    delete headers.Authorization;
    delete headers.authorization;
  }
}

function setAuthorizationHeader(headers: any, token: string) {
  if (!headers) return;
  if (typeof headers.set === "function") {
    headers.set("Authorization", `Bearer ${token}`);
  } else {
    headers.Authorization = `Bearer ${token}`;
  }
}

/**
 * Evaluates whether an incoming `gcm:auth_logout` CustomEvent is authorized
 * to terminate the currently active browser session.
 *
 * - Explicit user sign-out (`detail.source === "explicit"`) is always honored.
 * - Any other event (including response-originated 401/403 events, null/empty tokens,
 *   or missing detail) MUST carry a nonempty `detail.token` matching BOTH the active
 *   provided session markers. Cookie sessions use the request generation below.
 */
export function shouldHandleAuthLogoutEvent(
  detail: AuthLogoutEventDetail | null | undefined,
  activeToken: string | null | undefined,
  storedToken: string | null | undefined
): boolean {
  if (detail?.source === "explicit") {
    return true;
  }
  const eventToken = typeof detail?.token === "string" ? detail.token.trim() : "";
  const currentActive = (activeToken || "").trim();
  const currentStored = (storedToken || "").trim();
  if (!eventToken || !currentActive || !currentStored) {
    return false;
  }
  return eventToken === currentActive && eventToken === currentStored;
}

/**
 * Installs request and response interceptors on the given Axios instance so that:
 * 1. Public auth endpoints never attach bearer tokens and never trigger session logout.
 * 2. Protected requests capture the current session generation synchronously.
 * 3. Automatic logout on 401 / 403 (TOKEN_EXPIRED | SESSION_REVOKED) only fires when
 *    the failing request belongs to the active generation.
 */
export function installAuthAxiosInterceptors(axiosInstance: AxiosInstance): {
  eject: () => void;
} {
  const reqId = axiosInstance.interceptors.request.use((config) => {
    const local = sameOriginApi(axiosInstance.getUri(config));
    config.withCredentials = local;
    const method = String(config.method || "GET").toUpperCase();
    if (local && hasSessionCsrfCookie() && !["GET", "HEAD", "OPTIONS"].includes(method) && typeof document !== "undefined") {
      const prefix = "gcm_csrf=";
      for (const part of document.cookie.split(";")) {
        const trimmed = part.trim();
        if (trimmed.startsWith(prefix)) {
          let csrfToken = "";
          try { csrfToken = decodeURIComponent(trimmed.slice(prefix.length)); } catch { break; }
          if (csrfToken) {
            if (config.headers && typeof (config.headers as any).set === "function") {
              (config.headers as any).set("X-CSRF-Token", csrfToken);
            } else {
              config.headers = { ...(config.headers as any), "X-CSRF-Token": csrfToken } as any;
            }
          }
          break;
        }
      }
    }
    const isPublicAuthRoute = !local || isPublicAuthUrl(config.url);
    (config as any).__isPublicAuthRoute = isPublicAuthRoute;
    (config as any).__sessionEpoch = sessionEpoch();
    if (local && isPublicAuthRoute && !String(config.url || "").includes("/api/auth/logout")) {
      clearAuthorizationHeader(config.headers);
    } else if (local && !hasSessionCsrfCookie()) {
      const fallbackToken = getInMemoryAuthToken();
      if (fallbackToken && !extractBearerToken(config.headers)) {
        config.headers = (config.headers || {}) as any;
        setAuthorizationHeader(config.headers, fallbackToken);
      }
    }
    return config;
  }, undefined, { synchronous: true });

  const resId = axiosInstance.interceptors.response.use(
    (response) => response,
    (error) => {
      const reqConfig = error?.config as any;
      const isPublic = reqConfig?.__isPublicAuthRoute === true || isPublicAuthUrl(reqConfig?.url);
      const ownsCurrentSession =
        Boolean(getAuthenticatedUser()) && reqConfig?.__sessionEpoch === sessionEpoch();
      const reqToken = String(reqConfig?.__sessionEpoch);

      if (error?.response?.status === 429) {
        const retryAfter =
          typeof error.response.headers?.get === "function"
            ? error.response.headers.get("retry-after")
            : error.response.headers?.["retry-after"];
        markRateLimited(retryAfter);
      }

      if (
        !isPublic &&
        ownsCurrentSession &&
        error?.response &&
        (error.response.status === 401 ||
          (error.response.status === 403 &&
            (error.response.data?.code === "TOKEN_EXPIRED" || error.response.data?.code === "SESSION_REVOKED")))
      ) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("gcm:auth_logout", {
              detail: { source: "response", token: reqToken },
            })
          );
        }
      }
      return Promise.reject(error);
    }
  );

  return {
    eject: () => {
      axiosInstance.interceptors.request.eject(reqId);
      axiosInstance.interceptors.response.eject(resId);
    },
  };
}
