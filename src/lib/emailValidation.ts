/**
 * Client-side Email Identity Normalization & Validation Contract
 *
 * Mirrors `server/lib/email-identity.ts` so browser forms accept the exact same
 * set of internationalized / non-ASCII addresses (e.g. `Üser@Acme.test`) as the
 * backend without being blocked by HTML5's ASCII-only `<input type="email">` regex.
 *
 * Contract:
 *   normalized = raw.normalize("NFC").trim().toLowerCase().normalize("NFC")
 *   valid iff non-empty, length <= 180, matches /^[^\s@]+@[^\s@]+\.[^\s@]+$/
 */

export const CANONICAL_EMAIL_MAX_LENGTH = 180;
export const CANONICAL_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: string): string {
  return raw.normalize("NFC").trim().toLowerCase().normalize("NFC");
}

export function validateCanonicalEmail(raw: unknown): {
  valid: boolean;
  normalizedEmail: string;
  error?: string;
} {
  if (typeof raw !== "string") {
    return {
      valid: false,
      normalizedEmail: "",
      error: "A valid email address is required.",
    };
  }
  const normalizedEmail = normalizeEmail(raw);
  if (
    !normalizedEmail ||
    normalizedEmail.length > CANONICAL_EMAIL_MAX_LENGTH ||
    !CANONICAL_EMAIL_PATTERN.test(normalizedEmail)
  ) {
    return {
      valid: false,
      normalizedEmail,
      error: "A valid email address is required.",
    };
  }
  return { valid: true, normalizedEmail };
}
