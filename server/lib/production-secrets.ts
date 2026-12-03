/** Pure secret checks. Importing this module never initializes application environment or databases. */
const KNOWN_WEAK_SECRET_PATTERNS = [
  "gcm-erp3-jwt-production-grade-secret-key-2026-auth",
  "gcm-cron-production-token-2026-auth",
  "gcm-erp-secret-key-2025",
  "gcm-secret-key",
  "super-secret",
  "changeme",
  "placeholder",
  "your-secure-random",
  "your_jwt_secret",
  "your_cron_secret",
  "password",
  "defaultsecret",
  "testsecret",
  "replace_me",
  "replace-me",
  "12345678",
  "abcdefgh",
  "qwertyui",
  "example",
  "dummy",
];

export function calculateShannonEntropy(str: string): number {
  if (!str) return 0;
  const len = str.length;
  const frequencies: Record<string, number> = {};
  for (let i = 0; i < len; i++) {
    const ch = str[i];
    frequencies[ch] = (frequencies[ch] || 0) + 1;
  }
  let entropy = 0;
  for (const count of Object.values(frequencies)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export function validateProductionSecret(name: string, rawValue: string | undefined): string | null {
  if (!rawValue || !rawValue.trim()) {
    return `${name} (missing or empty)`;
  }
  const value = rawValue.trim();
  if (value.length < 32) {
    return `${name} (too short: ${value.length} chars, minimum 32 required)`;
  }
  const lower = value.toLowerCase();
  for (const pattern of KNOWN_WEAK_SECRET_PATTERNS) {
    if (lower.includes(pattern)) {
      return `${name} (contains known default, placeholder, or weak pattern '${pattern}')`;
    }
  }
  if (/(.)\1{5,}/.test(value)) {
    return `${name} (contains repeated character sequence)`;
  }
  const uniqueChars = new Set(value).size;
  if (uniqueChars < 10) {
    return `${name} (insufficient character diversity: ${uniqueChars} distinct chars, minimum 10 required)`;
  }
  const entropy = calculateShannonEntropy(value);
  if (entropy < 3.2) {
    return `${name} (insufficient Shannon entropy: ${entropy.toFixed(2)} bits/char, minimum 3.2 required)`;
  }
  return null;
}

