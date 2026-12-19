function isExplicitSimulationEnabled(): boolean {
  return process.env.ZATCA_SIMULATION_MODE === "true" || process.env.NODE_ENV === "test";
}

function requireSimulation() {
  if (process.env.ZATCA_SIMULATION_MODE === "false" || !isExplicitSimulationEnabled()) {
    throw new Error("Live QR generation requires a valid signing certificate and complete fiscal stamp (set ZATCA_SIMULATION_MODE=true only for explicit simulation).");
  }
}
import crypto from "crypto";
import QRCode from "qrcode";

export interface ZatcaPhase2TlvParams {
  sellerName: string;
  vatNumber: string;
  timestamp: string; // ISO 8601 (e.g., "2026-10-31T14:35:00Z")
  invoiceTotal: string; // Including VAT (e.g., "1150.00")
  vatTotal: string; // Total VAT (e.g., "150.00")
  invoiceHash: string | Buffer; // Tag 6: SHA-256 hash (32 bytes or base64/hex)
  digitalSignature?: string | Buffer; // Tag 7: ECDSA digital signature
  publicKey?: string | Buffer; // Tag 8: X.509 Certificate Public Key (SPKI DER)
  certificateSignature?: string | Buffer; // Tag 9: X.509 Certificate Signature bytes
  certificatePem?: string; // Optional: raw X.509 PEM certificate to extract Tag 8 and Tag 9
}

export interface ZatcaPhase2QrResult {
  base64Tlv: string;
  tlvBuffer: Buffer;
  svg: string;
  dataUrl: string;
  isSimulated: boolean;
  simulationMarker?: string;
  tags: {
    tag1_sellerName: string;
    tag2_vatNumber: string;
    tag3_timestamp: string;
    tag4_invoiceTotal: string;
    tag5_vatTotal: string;
    tag6_invoiceHash: string;
    tag7_digitalSignature: string;
    tag8_publicKey: string;
    tag9_certificateSignature: string;
  };
}

export interface ZatcaQrPayload {
  sellerName: string;
  vatNumber: string;
  timestamp: string; // ISO 8601 (e.g. "2026-10-31T14:35:00Z")
  totalWithVat: string | number; // Including VAT (e.g. "1150.00" or 1150)
  vatTotal: string | number; // Total VAT (e.g. "150.00" or 150)
  invoiceHash: string | Buffer; // Tag 6: SHA-256 hash (32 bytes or base64/hex)
  digitalSignature?: string | Buffer; // Tag 7: ECDSA digital signature
  publicKey?: string | Buffer; // Tag 8: X.509 Certificate Public Key (SPKI DER)
  certificateSignature?: string | Buffer; // Tag 9: X.509 Certificate Signature bytes
  certificatePem?: string; // Optional: raw X.509 PEM certificate
  certificateBase64?: string; // Optional: base64 certificate
}

/**
 * Standard ZATCA TLV Tag Encoder
 */
export function encodeTlvTag(tagNumber: number, value: string | Buffer): Buffer {
  const valueBuffer = Buffer.isBuffer(value)
    ? value
    : Buffer.from(value, "utf-8");
  const len = valueBuffer.length;

  // ZATCA Security Features v1.2 section 4.1: unsigned one-byte length,
  // including values 128..255 (these are not BER length prefixes).
  if (!Number.isInteger(tagNumber) || tagNumber < 1 || tagNumber > 255) {
    throw new Error("Invalid TLV tag: expected an integer between 1 and 255.");
  }
  if (len > 255) throw new Error("ZATCA TLV values cannot exceed 255 UTF-8 bytes.");
  return Buffer.concat([Buffer.from([tagNumber, len]), valueBuffer]);
}

/**
 * Strips PEM headers, footers, and whitespace, validating standard DER sequence.
 */
export function extractCertCryptoDetails(certificateBase64: string): {
  cleanBase64: string;
  certDer: Buffer;
  isValidDer: boolean;
  isSimulated: boolean;
  publicKeyDer?: Buffer;
  signatureBytes?: Buffer;
} {
  const cleanBase64 = certificateBase64
    .replace(/-----BEGIN[^-]+-----/g, '')
    .replace(/-----END[^-]+-----/g, '')
    .replace(/\s+/g, '');
  const certDer = Buffer.from(cleanBase64, 'base64');
  const isValidDer = certDer.length > 0 && certDer[0] === 0x30;

  try {
    const pemWrapped = `-----BEGIN CERTIFICATE-----\n${cleanBase64}\n-----END CERTIFICATE-----`;
    const details = extractX509CertDetails(pemWrapped);
    return {
      cleanBase64,
      certDer,
      isValidDer,
      isSimulated: details.isSimulated,
      publicKeyDer: details.publicKeyDer,
      signatureBytes: details.signatureBytes,
    };
  } catch {
    requireSimulation();
    const hash = crypto.createHash("sha256").update(certDer).digest();
    return {
      cleanBase64,
      certDer,
      isValidDer,
      isSimulated: true,
      publicKeyDer: hash,
      signatureBytes: hash,
    };
  }
}

/**
 * Extracts Public Key DER (Tag 8) and Certificate Signature Bytes (Tag 9) from an X.509 PEM certificate
 */
export function extractX509CertDetails(certificatePem: string): {
  publicKeyDer: Buffer;
  signatureBytes: Buffer;
  isSimulated: boolean;
} {
  try {
    const cert = new crypto.X509Certificate(certificatePem);
    const publicKeyDer = cert.publicKey.export({ type: "spki", format: "der" });

    const rawDer = cert.raw;
    // Walk the three top-level X.509 elements. A signature may itself contain 0x03.
    function element(offset: number, expected: number) {
      if (rawDer[offset++] !== expected) throw new Error("Invalid certificate element");
      let length = rawDer[offset++];
      if (length >= 128) {
        const count = length - 128;
        if (!count || count > 4) throw new Error("Invalid DER length");
        length = rawDer.readUIntBE(offset, count);
        offset += count;
      }
      if (!length || offset + length > rawDer.length) throw new Error("Truncated certificate");
      return { offset, end: offset + length };
    }
    const root = element(0, 0x30);
    const tbs = element(root.offset, 0x30);
    const algorithm = element(tbs.end, 0x30);
    const signature = element(algorithm.end, 0x03);
    if (signature.end !== root.end || rawDer[signature.offset] !== 0 || signature.end <= signature.offset + 1)
      throw new Error("Invalid certificate signature");
    const signatureBytes = rawDer.subarray(signature.offset + 1, signature.end);

    return { publicKeyDer, signatureBytes, isSimulated: false };
  } catch {
    requireSimulation();
    const hash = crypto.createHash("sha256").update(certificatePem).digest();
    return {
      publicKeyDer: hash,
      signatureBytes: hash,
      isSimulated: true,
    };
  }
}

/**
 * Generates an ephemeral compliant ECDSA keypair and signature for testing / simulation
 */
export function generateEphemeralCryptoStamp(payloadToSign: Buffer): {
  signature: Buffer;
  publicKeyDer: Buffer;
  certSignature: Buffer;
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const signer = crypto.createSign("SHA256");
  signer.update(payloadToSign);
  signer.end();
  const signature = signer.sign(privateKey);

  const publicKeyDer = publicKey.export({ type: "spki", format: "der" });
  const certSignature = crypto.createHash("sha256").update(publicKeyDer).digest();

  return { signature, publicKeyDer, certSignature };
}

/**
 * Decodes a ZATCA TLV Base64 string into individual Tag Buffers / Strings
 */
export function decodeZatcaPhase2Tlv(base64Tlv: string): Record<number, Buffer> {
  const buf = Buffer.from(base64Tlv, "base64");
  const tags: Record<number, Buffer> = {};
  let i = 0;

  while (i < buf.length) {
    if (i + 2 > buf.length) throw new Error("Truncated TLV header.");
    const tag = buf[i];
    const len = buf[i + 1];
    if (tag === 0 || Object.hasOwn(tags, tag)) throw new Error("Invalid or duplicate TLV tag.");
    if (i + 2 + len > buf.length) throw new Error("Truncated TLV value.");
    tags[tag] = buf.subarray(i + 2, i + 2 + len);
    i += 2 + len;
  }

  return tags;
}

/**
 * Generates Base64 ZATCA Phase 2 TLV string from ZatcaQrPayload with ISO timestamp and 2-decimal formatting
 */
export function generatePhase2TlvBase64(payload: ZatcaQrPayload): string {
  const sanitizedTimestamp = String(payload.timestamp).replace(/\.\d{3}Z$/, 'Z');
  const formattedInvoiceTotal = Number(payload.totalWithVat).toFixed(2);
  const formattedVatTotal = Number(payload.vatTotal).toFixed(2);

  const tlvBuffer = ZatcaQrTlvService.generatePhase2Tlv({
    sellerName: payload.sellerName,
    vatNumber: payload.vatNumber,
    timestamp: sanitizedTimestamp,
    invoiceTotal: formattedInvoiceTotal,
    vatTotal: formattedVatTotal,
    invoiceHash: payload.invoiceHash,
    digitalSignature: payload.digitalSignature,
    publicKey: payload.publicKey,
    certificateSignature: payload.certificateSignature,
    certificatePem: payload.certificatePem || (payload.certificateBase64 ? `-----BEGIN CERTIFICATE-----\n${extractCertCryptoDetails(payload.certificateBase64).cleanBase64}\n-----END CERTIFICATE-----` : undefined),
  });

  return tlvBuffer.toString("base64");
}

export class ZatcaQrTlvService {
  public static extractCertCryptoDetails = extractCertCryptoDetails;
  public static generatePhase2TlvBase64 = generatePhase2TlvBase64;

  /**
   * Generates standard Tag 1 through 9 TLV Buffer and Base64 string for ZATCA Phase 2
   */
  public static generatePhase2Tlv(params: ZatcaPhase2TlvParams): Buffer {
    const {
      sellerName,
      vatNumber,
      timestamp,
      invoiceTotal,
      vatTotal,
      certificatePem,
    } = params;

    // 1. Timestamp Uniformity: Standardize Tag 3 timestamps to UTC ISO format (YYYY-MM-DDTHH:mm:ssZ) without millisecond offsets
    let formattedTimestamp = timestamp;
    try {
      const parsedDate = new Date(timestamp);
      if (!isNaN(parsedDate.getTime())) {
        formattedTimestamp = parsedDate.toISOString().replace(/\.\d{3}Z$/, "Z");
      }
    } catch {
      // keep original if parsing fails
    }

    // 2. Currency Formatting: Ensure Tags 4 and 5 always output fixed 2-decimal strings (e.g. "1150.00" instead of "1150")
    const formattedInvoiceTotal = !isNaN(Number(invoiceTotal))
      ? Number(invoiceTotal).toFixed(2)
      : invoiceTotal;

    const formattedVatTotal = !isNaN(Number(vatTotal))
      ? Number(vatTotal).toFixed(2)
      : vatTotal;

    // Normalizing Tag 6 (SHA-256 Invoice Hash)
    let hashBuf: Buffer;
    if (Buffer.isBuffer(params.invoiceHash)) {
      hashBuf = params.invoiceHash;
    } else if (params.invoiceHash.length === 64) {
      hashBuf = Buffer.from(params.invoiceHash, "hex");
    } else {
      hashBuf = Buffer.from(params.invoiceHash, "base64");
      if (hashBuf.length !== 32) {
        hashBuf = crypto.createHash("sha256").update(params.invoiceHash).digest();
      }
    }

    // Determine Tag 7, 8, 9
    let signatureBuf: Buffer | undefined;
    let publicKeyBuf: Buffer | undefined;
    let certSigBuf: Buffer | undefined;
    let simulated = false;

    if (certificatePem) {
      const extracted = extractX509CertDetails(certificatePem);
      publicKeyBuf = extracted.publicKeyDer;
      certSigBuf = extracted.signatureBytes;
      if (extracted.isSimulated) simulated = true;
    }

    if (params.publicKey) {
      publicKeyBuf = Buffer.isBuffer(params.publicKey)
        ? params.publicKey
        : Buffer.from(params.publicKey, "base64");
    }
    if (params.digitalSignature) {
      signatureBuf = Buffer.isBuffer(params.digitalSignature)
        ? params.digitalSignature
        : Buffer.from(params.digitalSignature, "base64");
    }
    if (params.certificateSignature) {
      certSigBuf = Buffer.isBuffer(params.certificateSignature)
        ? params.certificateSignature
        : Buffer.from(params.certificateSignature, "base64");
    }

    // If any cryptographic field is absent, generate simulation ECDSA stamp
    if (!signatureBuf || !publicKeyBuf || !certSigBuf) {
      requireSimulation();
      simulated = true;
      const sim = generateEphemeralCryptoStamp(hashBuf);
      signatureBuf = signatureBuf || sim.signature;
      publicKeyBuf = publicKeyBuf || sim.publicKeyDer;
      certSigBuf = certSigBuf || sim.certSignature;
    }

    // Build the 9 Tags (marking simulated seller name when simulation stamp was used)
    const markedSellerName =
      simulated && !sellerName.includes("[SIMULATED]") ? `${sellerName} [SIMULATED]` : sellerName;
    const tag1 = encodeTlvTag(1, markedSellerName);
    const tag2 = encodeTlvTag(2, vatNumber);
    const tag3 = encodeTlvTag(3, formattedTimestamp);
    const tag4 = encodeTlvTag(4, formattedInvoiceTotal);
    const tag5 = encodeTlvTag(5, formattedVatTotal);
    const tag6 = encodeTlvTag(6, hashBuf);
    const tag7 = encodeTlvTag(7, signatureBuf);
    const tag8 = encodeTlvTag(8, publicKeyBuf);
    const tag9 = encodeTlvTag(9, certSigBuf);

    return Buffer.concat([
      tag1,
      tag2,
      tag3,
      tag4,
      tag5,
      tag6,
      tag7,
      tag8,
      tag9,
    ]);
  }

  /**
   * Generates full Phase 2 QR Code including Base64, SVG, and DataURL
   */
  public static async generatePhase2Qr(
    params: ZatcaPhase2TlvParams
  ): Promise<ZatcaPhase2QrResult> {
    const tlvBuffer = this.generatePhase2Tlv(params);
    const base64Tlv = tlvBuffer.toString("base64");

    const [svg, dataUrl] = await Promise.all([
      QRCode.toString(base64Tlv, {
        type: "svg",
        errorCorrectionLevel: "L",
        margin: 1,
      }),
      QRCode.toDataURL(base64Tlv, {
        errorCorrectionLevel: "L",
        margin: 1,
      }),
    ]);

    const decoded = decodeZatcaPhase2Tlv(base64Tlv);
    const decodedSeller = decoded[1]?.toString("utf-8") || params.sellerName;
    const isSimulated = decodedSeller.includes("[SIMULATED]");

    return {
      base64Tlv,
      tlvBuffer,
      svg,
      dataUrl,
      isSimulated,
      ...(isSimulated ? { simulationMarker: "SIMULATED_ZATCA_QR" } : {}),
      tags: {
        tag1_sellerName: decodedSeller,
        tag2_vatNumber: decoded[2]?.toString("utf-8") || params.vatNumber,
        tag3_timestamp: decoded[3]?.toString("utf-8") || params.timestamp,
        tag4_invoiceTotal: decoded[4]?.toString("utf-8") || params.invoiceTotal,
        tag5_vatTotal: decoded[5]?.toString("utf-8") || params.vatTotal,
        tag6_invoiceHash: decoded[6]?.toString("base64") || "",
        tag7_digitalSignature: decoded[7]?.toString("base64") || "",
        tag8_publicKey: decoded[8]?.toString("base64") || "",
        tag9_certificateSignature: decoded[9]?.toString("base64") || "",
      },
    };
  }
}
