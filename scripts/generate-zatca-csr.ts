/**
 * ZATCA Fatoora Onboarding & CSR Generation Tool
 * 
 * Generates an ECDSA P-256 (prime256v1 / secp256r1) private key and Certificate
 * Signing Request (CSR) matching the Saudi ZATCA Phase 2 E-Invoicing specification
 * for Gulf Contracting & Manpower Co. (AMOAGC).
 * 
 * Output:
 *   - certs/zatca/private-key.pem (ECDSA P-256)
 *   - certs/zatca/zatca-csr.pem (X.509 CSR with ZATCA SAN extension)
 *   - certs/zatca/zatca-openssl.cnf
 * 
 * Usage:
 *   npm run zatca-csr
 *   npx tsx scripts/generate-zatca-csr.ts --curve prime256v1
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import crypto from 'crypto';

export interface ZATCADetails {
  commonName: string;
  organization: string;
  organizationalUnit: string;
  country: string;
  vatNumber: string;
  invoiceType: string;
  businessCategory: string;
  registeredAddress: string;
  curve: string;
}

export function parseArgs(): Record<string, string> {
  const args = process.argv.slice(2);
  const result: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const key = args[i].replace(/^--/, '');
      const nextVal = args[i + 1];
      if (nextVal && !nextVal.startsWith('--')) {
        result[key] = nextVal;
        i++;
      } else {
        result[key] = 'true';
      }
    }
  }
  return result;
}

export function buildZatcaOpenSslConfig(details: ZATCADetails): string {
  return `
# OpenSSL configuration for Saudi ZATCA Phase 2 E-Invoicing CSR Generation
# Organization: Gulf Contracting & Manpower Co. (AMOAGC)
oid_section = OIDs

[ OIDs ]
certificateTemplateName = 1.3.6.1.4.1.311.20.2

[ req ]
default_bits        = 256
default_md          = sha256
prompt              = no
string_mask         = nombstr
distinguished_name  = req_distinguished_name
req_extensions      = req_ext

[ req_distinguished_name ]
C                   = ${details.country}
OU                  = ${details.organizationalUnit}
O                   = ${details.organization}
CN                  = ${details.commonName}
UID                 = ${details.vatNumber}
title               = ${details.invoiceType}
businessCategory    = ${details.businessCategory}

[ req_ext ]
basicConstraints    = CA:FALSE
keyUsage            = digitalSignature, nonRepudiation, keyEncipherment
certificateTemplateName = ASN1:PRINTABLESTRING:PREZATCA-Code-Signing
subjectAltName      = @alt_names

[ alt_names ]
dirName             = alt_dir_name

[ alt_dir_name ]
registeredAddress   = ${details.registeredAddress}
`.trim();
}

export async function generateZatcaCsr(customDetails: Partial<ZATCADetails> = {}): Promise<{
  privateKeyPath: string;
  csrPath: string;
  configPath: string;
  csrContent: string;
  curve: string;
}> {
  console.log("================================================================================");
  console.log("🇸🇦  GCM SMART ERP3 — ZATCA FATOORA ECDSA P-256 CSR GENERATOR");
  console.log("================================================================================");
  console.log("Organization: Gulf Contracting & Manpower Co. (AMOAGC)");
  console.log("Specification: Saudi ZATCA Phase 2 / Fatoora E-Invoicing Standard\n");

  const curve = customDetails.curve || process.env.ZATCA_ECDSA_CURVE || "prime256v1"; // Standard NIST P-256

  const details: ZATCADetails = {
    commonName: customDetails.commonName || process.env.ZATCA_COMMON_NAME || "GCM-ERP-YANBU-01",
    organization: customDetails.organization || process.env.COMPANY_NAME || "Gulf Contracting & Manpower Co. (AMOAGC)",
    organizationalUnit: customDetails.organizationalUnit || "Headquarters - Yanbu Industrial City",
    country: customDetails.country || "SA",
    vatNumber: customDetails.vatNumber || process.env.COMPANY_VAT_NUMBER || "310123456700003",
    invoiceType: customDetails.invoiceType || "1100", // 1100 = Standard Tax Invoice & Simplified Tax Invoice
    businessCategory: customDetails.businessCategory || "Construction & Manpower Supply",
    registeredAddress: customDetails.registeredAddress || process.env.COMPANY_ADDRESS || "Yanbu Industrial City, Al Madinah Province, Kingdom of Saudi Arabia",
    curve,
  };

  const certsDir = path.join(process.cwd(), 'certs', 'zatca');
  if (!fs.existsSync(certsDir)) {
    fs.mkdirSync(certsDir, { recursive: true });
  }

  const keyPath = path.join(certsDir, 'private-key.pem');
  const configPath = path.join(certsDir, 'zatca-openssl.cnf');
  const csrPath = path.join(certsDir, 'zatca-csr.pem');

  // 1. Generate ECDSA P-256 Private Key
  console.log(`[1/3] Generating ECDSA P-256 keypair (Named Curve: ${details.curve})...`);
  try {
    const { privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: details.curve,
      privateKeyEncoding: {
        type: 'sec1',
        format: 'pem',
      },
      publicKeyEncoding: {
        type: 'spki',
        format: 'pem',
      }
    });
    fs.writeFileSync(keyPath, privateKey, { mode: 0o600 });
    console.log(`✅ Private key (ECDSA P-256) written to: ${keyPath}`);
  } catch (err: any) {
    console.warn(`Node crypto curve fallback to openssl ecparam:`, err.message);
    execFileSync('openssl', ['ecparam', '-name', details.curve, '-genkey', '-noout', '-out', keyPath]);
    fs.chmodSync(keyPath, 0o600);
    console.log(`✅ Private key generated via OpenSSL ecparam: ${keyPath}`);
  }

  // 2. Generate OpenSSL Configuration
  console.log("\n[2/3] Generating ZATCA-compliant OpenSSL config with Saudi X.509 fields...");
  const configContent = buildZatcaOpenSslConfig(details);
  fs.writeFileSync(configPath, configContent);
  console.log(`✅ OpenSSL configuration written to: ${configPath}`);

  // 3. Generate CSR using OpenSSL with SHA-256
  console.log("\n[3/3] Generating Certificate Signing Request (CSR) with SHA-256 digest...");
  execFileSync('openssl', [
    'req',
    '-new',
    '-sha256',
    '-key', keyPath,
    '-config', configPath,
    '-out', csrPath
  ]);
  console.log(`✅ ZATCA CSR written to: ${csrPath}`);

  const csrContent = fs.readFileSync(csrPath, 'utf-8');

  console.log("\n================================================================================");
  console.log("📋 ZATCA SUBJECT DISTINGUISHED NAME (DN) METADATA:");
  console.log("================================================================================");
  console.log(`  • Key Type / Curve:         ECDSA P-256 (${details.curve})`);
  console.log(`  • Common Name (CN):         ${details.commonName}`);
  console.log(`  • Organization (O):         ${details.organization}`);
  console.log(`  • Organizational Unit (OU): ${details.organizationalUnit}`);
  console.log(`  • Country (C):              ${details.country}`);
  console.log(`  • VAT / UID:                ${details.vatNumber}`);
  console.log(`  • Invoice Type Flag:        ${details.invoiceType} (Standard B2B + Simplified B2C)`);
  console.log(`  • Industry Category:        ${details.businessCategory}`);
  console.log(`  • Registered Address:       ${details.registeredAddress}`);
  console.log(`  • Certificate Template:     1.3.6.1.4.1.311.20.2 (PREZATCA-Code-Signing)`);
  console.log("================================================================================");

  console.log("\n================================================================================");
  console.log("🚀 ZATCA FATOORA PORTAL ONBOARDING INSTRUCTIONS:");
  console.log("================================================================================");
  console.log("1. Log in to the ZATCA Fatoora Portal (Production or Sandbox):");
  console.log("   • Sandbox:    https://fatoora.zatca.gov.sa/sandbox");
  console.log("   • Production: https://fatoora.zatca.gov.sa/");
  console.log("2. Navigate to 'Onboarding Solution Units' and generate a 6-digit OTP.");
  console.log("3. Call ZATCA Compliance CSID API with this CSR and OTP to retrieve your CSID.");
  console.log(`4. Save the returned CSID certificate to 'certs/zatca/csid.pem'.`);
  console.log("5. Ensure your .env.production specifies:");
  console.log(`   ZATCA_PRIVATE_KEY_PATH="${keyPath}"`);
  console.log(`   ZATCA_CSID_PATH="${path.join(certsDir, 'csid.pem')}"`);
  console.log("================================================================================\n");

  return {
    privateKeyPath: keyPath,
    csrPath,
    configPath,
    csrContent,
    curve: details.curve
  };
}

// Execute if run directly
if (process.argv[1]?.includes('generate-zatca-csr')) {
  const cliArgs = parseArgs();
  generateZatcaCsr({
    curve: cliArgs.curve,
    commonName: cliArgs.cn,
    vatNumber: cliArgs.vat,
    organization: cliArgs.org
  })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("❌ CSR Generation failed:", err);
      process.exit(1);
    });
}
