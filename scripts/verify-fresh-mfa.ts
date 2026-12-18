import {readFileSync} from 'node:fs';
import {totp} from '../server/services/totp';

async function verifyFreshAdmin() {
  const [port, file] = process.argv.slice(2);
  const challenge = JSON.parse(readFileSync(file, 'utf8'));
  if (!/^\d+$/.test(port) || !challenge.mfaRequired || !challenge.enrollmentRequired ||
      !challenge.mfaToken || challenge.token) throw new Error('Expected initial MFA challenge');
  async function post(action: string, body: object) {
    const result = await fetch(`http://127.0.0.1:${port}/api/auth/mfa/${action}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + challenge.mfaToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!result.ok) throw new Error(`MFA ${action} failed (${result.status})`);
    return result.json();
  }
  const setup = await post('enroll', {});
  const verified = await post('confirm', {code: totp(setup.secret)});
  if (!verified.token || verified.user?.role !== 'System Admin') throw new Error('Admin verification failed');
  process.stdout.write(verified.token);
}
void verifyFreshAdmin();
