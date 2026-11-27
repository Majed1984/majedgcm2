export function isTokenExpired(token: string | null | undefined): boolean {
  if (!token) return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const payload = JSON.parse(atob(parts[1]));
    if (!payload.exp) return false;
    // Check if expired or within 10 seconds of expiration
    return (payload.exp * 1000) <= (Date.now() + 10000);
  } catch {
    return true;
  }
}

export function getAuthenticatedRole(): string {
  if (typeof window === "undefined") return "Viewer";
  try {
    const rawUser = localStorage.getItem("gcm_user");
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      if (parsed && typeof parsed.role === "string" && parsed.role.trim()) {
        return parsed.role.trim();
      }
    }
  } catch {
    // ignore parse errors
  }
  return "Viewer";
}

export function clearAuthStorage() {
  localStorage.removeItem("gcm_token");
  localStorage.removeItem("gcm_user");
  localStorage.removeItem("gcm_user_role");
  localStorage.removeItem("activeRole");
}

export function triggerGlobalLogout(owningToken?: string) {
  if (typeof window === "undefined") {
    clearAuthStorage();
    return;
  }
  if (owningToken !== undefined) {
    const reqToken = owningToken.trim();
    const currentToken = (localStorage.getItem("gcm_token") || "").trim();
    if (!reqToken || !currentToken || reqToken !== currentToken) {
      return;
    }
    window.dispatchEvent(
      new CustomEvent("gcm:auth_logout", { detail: { source: "response", token: reqToken } })
    );
    if ((localStorage.getItem("gcm_token") || "").trim() === reqToken) {
      clearAuthStorage();
    }
    return;
  }
  window.dispatchEvent(new CustomEvent("gcm:auth_logout", { detail: { source: "explicit" } }));
  clearAuthStorage();
}
