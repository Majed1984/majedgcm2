import { isTokenExpired, triggerGlobalLogout } from "./authUtils";

export const apiFetch = async (...args: Parameters<typeof fetch>): Promise<Response> => {
  let [resource, config] = args;
  const token = typeof window !== "undefined" ? localStorage.getItem("gcm_token") : null;

  const rawUrl = typeof resource === "string" ? resource : resource instanceof Request ? resource.url : String(resource);
  const isPublicAuthRoute =
    rawUrl.includes("/api/auth/login") ||
    rawUrl.includes("/api/auth/setup-status") ||
    rawUrl.includes("/api/auth/bootstrap-admin");

  config = config || {};
  const headers: Record<string, string> = {
    'Accept': 'application/json, text/plain, */*',
    ...(config.headers as Record<string, string> || {})
  };

  const requestToken = !isPublicAuthRoute && token ? token.trim() : "";

  if (requestToken) {
    if (isTokenExpired(requestToken)) {
      triggerGlobalLogout(requestToken);
      return new Response(JSON.stringify({ error: "Session expired", code: "TOKEN_EXPIRED" }), {
        status: 401,
        headers: { "Content-Type": "application/json" }
      });
    }
    headers['Authorization'] = `Bearer ${requestToken}`;
  }

  // Ensure client-side role impersonation headers are never sent
  delete headers['x-user-role'];
  delete headers['X-User-Role'];

  config.headers = headers;
  const response = await fetch(resource, config);

  if (!isPublicAuthRoute && requestToken && response.status === 401) {
    triggerGlobalLogout(requestToken);
  }

  // Safe wrapper around json() to guard against HTML 404/500 responses
  const originalJson = response.json.bind(response);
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
