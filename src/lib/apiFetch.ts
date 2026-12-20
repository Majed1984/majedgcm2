import {
  getAuthenticatedUser,
  getInMemoryAuthToken,
  hasSessionCsrfCookie,
  sameOriginApi,
  sessionEpoch,
  triggerGlobalLogout,
} from "./authUtils";

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const prefix = `${name}=`;
  let cookies: string;
  try { cookies = document.cookie; } catch { return ""; }
  for (const part of cookies.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try { return decodeURIComponent(trimmed.slice(prefix.length)); } catch { return ""; }
    }
  }
  return "";
}

export const apiFetch = async (...args: Parameters<typeof fetch>): Promise<Response> => {
  let [resource, config] = args;

  const rawUrl = typeof resource === "string" ? resource : resource instanceof Request ? resource.url : String(resource);
  const isLogoutRoute = rawUrl.includes("/api/auth/logout");
  const isPublicAuthRoute =
    rawUrl.includes("/api/auth/login") ||
    isLogoutRoute ||
    rawUrl.includes("/api/auth/setup-status") ||
    rawUrl.includes("/api/auth/bootstrap-admin");

  const local = sameOriginApi(rawUrl);
  config = {...config};
  const headers: Record<string, string> = {
    'Accept': 'application/json, text/plain, */*',
    ...(config.headers as Record<string, string> || {})
  };

  // 4f: Cookie-based HttpOnly session with double-submit CSRF protection
  config.credentials = local ? "include" : "same-origin";
  const method = String(config.method || "GET").toUpperCase();
  if (local && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrfToken = readCookie("gcm_csrf");
    if (csrfToken && !headers["X-CSRF-Token"] && !headers["x-csrf-token"]) {
      headers["X-CSRF-Token"] = csrfToken;
    }
  }

  // Fallback for cross-site iframe previews where browsers block SameSite=Strict cookies
  if (local && (!isPublicAuthRoute || isLogoutRoute) && !hasSessionCsrfCookie()) {
    const fallbackToken = getInMemoryAuthToken();
    if (fallbackToken && !headers["Authorization"] && !headers["authorization"]) {
      headers["Authorization"] = `Bearer ${fallbackToken}`;
    }
  }

  // Ensure client-side role impersonation headers are never sent
  delete headers['x-user-role'];
  delete headers['X-User-Role'];

  config.headers = headers;
  const owner = sessionEpoch();
  const response = await fetch(resource, config);

  if (local && !isPublicAuthRoute && response.status === 401 && getAuthenticatedUser()) {
    triggerGlobalLogout(String(owner));
  }

  // Safe wrapper around json() to guard against HTML 404/500 responses
  response.json = async () => {
    try {
      const text = await response.text();
      if (!text || text.trim() === "") {
        return {};
      }
      return JSON.parse(text);
    } catch {
      return {
        error: response.ok
          ? "Invalid JSON format received from server"
          : `Server returned HTTP ${response.status}: ${response.statusText || "Request failed"}`,
        status: response.status
      };
    }
  };

  return response;
};
