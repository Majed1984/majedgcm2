import crypto from 'node:crypto';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes: Buffer) {
  let bits = 0, value = 0, result = '';
  for (const byte of bytes) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { result += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) result += alphabet[(value << (5 - bits)) & 31]; return result;
}
function unbase32(text: string) {
  let bits = 0, value = 0; const bytes: number[] = [];
  for (const char of text) { const n = alphabet.indexOf(char); if (n < 0) throw new Error('Invalid authenticator secret.'); value = (value << 5) | n; bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(bytes);
}
export function totp(secret: string, counter = BigInt(Math.floor(Date.now() / 30000))) {
  const buffer = Buffer.alloc(8); buffer.writeBigUInt64BE(counter);
  const digest = crypto.createHmac('sha1', unbase32(secret)).update(buffer).digest(), offset = digest[19] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}
