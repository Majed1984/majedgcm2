import { isTokenExpired, triggerGlobalLogout } from "./authUtils";

export const apiFetch = async (...args: Parameters<typeof fetch>): Promise<Response> => {
  let [resource, config] = args;
  const token = typeof window !== "undefined" ? localStorage.getItem("gcm_token") : null;

  config = config || {};
  const headers: Record<string, string> = {
    'Accept': 'application/json, text/plain, */*',
    ...(config.headers as Record<string, string> || {})
  };

  if (token) {
    if (isTokenExpired(token)) {
      triggerGlobalLogout();
      return new Response(JSON.stringify({ error: "Session expired", code: "TOKEN_EXPIRED" }), {
        status: 401,
        headers: { "Content-Type": "application/json" }
      });
    }
    headers['Authorization'] = `Bearer ${token}`;
  }

  const activeRole = typeof window !== "undefined"
    ? (localStorage.getItem("gcm_user_role") || localStorage.getItem("activeRole") || "")
    : "";
  if (activeRole && !headers['x-user-role']) {
    headers['x-user-role'] = activeRole;
  }

  config.headers = headers;
  const response = await fetch(resource, config);

  if (response.status === 401) {
    triggerGlobalLogout();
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

export async function downloadAuthenticatedFile(url: string, fallbackFilename: string = "download.pdf"): Promise<void> {
  const res = await apiFetch(url);
  if (!res.ok) {
    let errMsg = `Download failed (HTTP ${res.status})`;
    try {
      const errData = await res.json();
      if (errData?.error) errMsg = errData.error;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }
  const disposition = res.headers.get("content-disposition") || "";
  let filename = fallbackFilename;
  const match = disposition.match(/filename="?([^";]+)"?/i);
  if (match && match[1]) {
    filename = match[1];
  }
  const blob = await res.blob();
  const blobUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(blobUrl);
}
