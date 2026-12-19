import type { AxiosInstance } from "axios";
import { clearAuthStorage, isTokenExpired } from "./authUtils";

export interface AuthLogoutEventDetail {
  source?: "explicit" | "response" | string;
  token?: string | null;
}

export function isPublicAuthUrl(rawUrl: unknown): boolean {
  const reqUrl = String(rawUrl || "");
  return (
    reqUrl.includes("/api/auth/login") ||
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
 *   React session token and the current `localStorage` `gcm_token`.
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
 * 2. Protected requests are tagged with the exact nonempty bearer token they used.
 * 3. Automatic logout on 401 / 403 (TOKEN_EXPIRED | SESSION_REVOKED) only fires when
 *    the failing request carried a nonempty token matching the currently active session.
 */
export function installAuthAxiosInterceptors(axiosInstance: AxiosInstance): {
  eject: () => void;
} {
  const reqId = axiosInstance.interceptors.request.use((config) => {
    config.withCredentials = true;
    const method = String(config.method || "GET").toUpperCase();
    if (!["GET", "HEAD", "OPTIONS"].includes(method) && typeof document !== "undefined") {
      const prefix = "gcm_csrf=";
      for (const part of document.cookie.split(";")) {
        const trimmed = part.trim();
        if (trimmed.startsWith(prefix)) {
          const csrfToken = decodeURIComponent(trimmed.slice(prefix.length));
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
    const isPublicAuthRoute = isPublicAuthUrl(config.url);
    const rawActiveToken = typeof localStorage !== "undefined" ? localStorage.getItem("gcm_token") : null;
    const activeToken = rawActiveToken && rawActiveToken.trim().length > 0 ? rawActiveToken.trim() : null;

    if (isPublicAuthRoute) {
      if (activeToken && isTokenExpired(activeToken)) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("gcm:auth_logout", {
              detail: { source: "response", token: activeToken },
            })
          );
        }
        clearAuthStorage();
      }
      clearAuthorizationHeader(config.headers);
      (config as any).__isPublicAuthRoute = true;
      delete (config as any).__authToken;
      return config;
    }

    const headerToken = extractBearerToken(config.headers);
    const effectiveToken = headerToken || activeToken;

    if (effectiveToken) {
      if (isTokenExpired(effectiveToken)) {
        if (activeToken && effectiveToken === activeToken) {
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("gcm:auth_logout", {
                detail: { source: "response", token: effectiveToken },
              })
            );
          }
          clearAuthStorage();
        }
        return Promise.reject(new Error("Session expired"));
      }
      setAuthorizationHeader(config.headers, effectiveToken);
      (config as any).__authToken = effectiveToken;
    } else {
      clearAuthorizationHeader(config.headers);
      delete (config as any).__authToken;
    }

    return config;
  });

  const resId = axiosInstance.interceptors.response.use(
    (response) => response,
    (error) => {
      const reqConfig = error?.config as any;
      const isPublic = reqConfig?.__isPublicAuthRoute === true || isPublicAuthUrl(reqConfig?.url);
      const taggedToken = typeof reqConfig?.__authToken === "string" ? reqConfig.__authToken.trim() : "";
      const reqToken = taggedToken || extractBearerToken(reqConfig?.headers) || "";
      const currentToken =
        typeof localStorage !== "undefined" ? (localStorage.getItem("gcm_token") || "").trim() : "";
      const ownsCurrentSession =
        reqToken.length > 0 && currentToken.length > 0 && reqToken === currentToken;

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
