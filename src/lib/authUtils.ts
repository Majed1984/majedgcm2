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

let currentUser: {id:string;role:string;name?:string;email?:string}|null = null;
let inMemoryAuthToken: string | null = null;
let epoch = 0;
export const sessionEpoch = () => epoch;
export function sameOriginApi(raw: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const url = new URL(raw, window.location.href);
    return url.origin === window.location.origin && url.pathname.startsWith("/api/");
  } catch { return false; }
}
export function hasSessionCsrfCookie(): boolean {
  if (typeof document === "undefined") return false;
  try { return document.cookie.split(";").some(part => /^gcm_csrf=.+/.test(part.trim())); }
  catch { return false; }
}
export function beginPreviewSession(token: string | null, preview: boolean) {
  inMemoryAuthToken = null;
  if (!preview || typeof window === "undefined" || window.self === window.top || hasSessionCsrfCookie()) return;
  inMemoryAuthToken = typeof token === "string" && token.trim() ? token.trim() : null;
}
export function getInMemoryAuthToken(): string | null {
  return inMemoryAuthToken;
}
export function bindUser(user:typeof currentUser) {
  if (currentUser?.id !== user?.id || currentUser?.role !== user?.role) epoch++;
  currentUser = user;
}
export function getAuthenticatedRole() { return currentUser?.role || "Viewer"; }
export function getAuthenticatedUser() { return currentUser; }
export function clearAuthStorage() {
  inMemoryAuthToken = null;
  bindUser(null);
  try {
  if(typeof localStorage==="undefined") return;
  localStorage.removeItem("gcm_token");
  localStorage.removeItem("gcm_user");
  localStorage.removeItem("gcm_user_role");
  localStorage.removeItem("activeRole");
  } catch { /* Third-party storage may be disabled by the host. */ }
}

export function triggerGlobalLogout(owningToken?: string) {
  if (typeof window === "undefined") {
    clearAuthStorage();
    return;
  }
  if (owningToken !== undefined) {
    if (!currentUser) {
      return;
    }
    const reqToken = owningToken.trim();
    const currentToken = String(sessionEpoch());
    if (!reqToken || !currentToken || reqToken !== currentToken) {
      return;
    }
    window.dispatchEvent(
      new CustomEvent("gcm:auth_logout", { detail: { source: "response", token: reqToken } })
    );
    if (String(sessionEpoch()) === reqToken) {
      clearAuthStorage();
    }
    return;
  }
  window.dispatchEvent(new CustomEvent("gcm:auth_logout", { detail: { source: "explicit" } }));
  clearAuthStorage();
}
