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

export function clearAuthStorage() {
  localStorage.removeItem("gcm_token");
  localStorage.removeItem("gcm_user");
  localStorage.removeItem("gcm_user_role");
  localStorage.removeItem("activeRole");
}

export function triggerGlobalLogout() {
  clearAuthStorage();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("gcm:auth_logout"));
  }
}
