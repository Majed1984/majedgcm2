import {createPrivateKey, X509Certificate} from 'node:crypto';
import {readFileSync} from 'node:fs';

export function liveFiscalError(env: NodeJS.ProcessEnv): string | null {
  if (env.ZATCA_ENVIRONMENT?.toLowerCase() !== 'production' || env.ZATCA_SIMULATION_MODE !== 'false')
    return 'Live issuance requires ZATCA_ENVIRONMENT=production and ZATCA_SIMULATION_MODE=false.';
  const read = (key: string) => env[key]?.trim() || (env[key+'_PATH'] ? readFileSync(env[key+'_PATH']!, 'utf8').trim() : '');
  try {
    const csid = read('ZATCA_CSID');
    const signing = env.ZATCA_CERTIFICATE?.trim() || env.ZATCA_CSID?.trim() ||
      readFileSync(env.ZATCA_CERTIFICATE_PATH || env.ZATCA_CSID_PATH!, 'utf8').trim();
    const raw = read('ZATCA_PRIVATE_KEY');
    if (!csid || !raw || !read('ZATCA_SECRET')) return 'Missing live fiscal credentials.';
    const cert = new X509Certificate(signing.includes('BEGIN') ? signing : Buffer.from(signing,'base64'));
    const key = createPrivateKey(raw.includes('BEGIN') ? raw.replace(/\\n/g,'\n') :
      '-----BEGIN EC PRIVATE KEY-----\n'+raw+'\n-----END EC PRIVATE KEY-----');
    if (key.asymmetricKeyType !== 'ec' || !cert.checkPrivateKey(key) ||
        Date.now() < Date.parse(cert.validFrom) || Date.now() >= Date.parse(cert.validTo))
      return 'Live signing certificate is outside its validity period or does not match the key.';
    return null;
  } catch { return 'Live fiscal credentials are missing, unreadable or invalid.'; }
}
