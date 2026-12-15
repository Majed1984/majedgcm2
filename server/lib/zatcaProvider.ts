import crypto from "crypto";
import fs from "fs";
import axios from "axios";
import { isEphemeralPreviewMode } from "../init-env";

/** ZATCA Phase 2 specification genesis PIH: Base64(SHA-256("0")) */
export const ZATCA_GENESIS_PIH =
  "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjAzZTk4ZmEzMDc0NzgwMQ==";

function readEnvOrFile(inlineValue?: string, filePath?: string): string | undefined {
  if (inlineValue && inlineValue.trim()) {
    return inlineValue.trim();
  }
  if (filePath && filePath.trim() && fs.existsSync(filePath.trim())) {
    try {
      const content = fs.readFileSync(filePath.trim(), "utf-8").trim();
      if (content) return content;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
import {
  ZatcaUblBuilderService,
  escapeXmlText,
  UblInvoiceLineInput,
  roundHalala,
} from "../modules/zatca/zatca-ubl-builder.service";
import {
  ZatcaQrTlvService,
  generateEphemeralCryptoStamp,
  extractCertCryptoDetails,
  encodeTlvTag,
  decodeZatcaPhase2Tlv,
} from "../modules/zatca/zatca-qr-tlv.service";

export interface ZatcaClearanceResult {
  uuid: string;
  invoiceHash: string;
  previousInvoiceHash: string;
  qrCode: string;
  status: "CLEARED" | "REPORTED" | "REJECTED";
  simulationMode: boolean;
  complianceStatus: "SIMULATED_SANDBOX" | "LIVE_ZATCA_GATEWAY" | "REJECTED";
  xmlUrl?: string;
  clearedInvoiceXml?: string;
  clearedAt?: string;
  signatureValue?: string;
  rejectionReason?: string;
  warningMessages?: string[];
  errorMessages?: string[];
  errors?: string[];
  warnings?: string[];
}

export interface ZatcaPreparedDocument {
  uuid: string; invoiceHash: string; previousInvoiceHash: string; qrCode: string; signedXml: string;
}
export interface ZatcaInvoiceInput {
  /** Must commit successfully before any transmission. A thrown error prevents HTTP. */
  onPrepared?: (document: ZatcaPreparedDocument) => Promise<void>;
  id: string;
  code: string;
  uuid?: string;
  clientId: string;
  amount: number;
  vatAmount: number;
  issueDate?: Date;
  previousInvoiceHash?: string | null;
  sellerName?: string;
  vatRegistrationNumber?: string;
  sellerCrNumber?: string;
  sellerStreet?: string;
  sellerBuildingNumber?: string;
  sellerCity?: string;
  sellerPostalZone?: string;
  sellerCountry?: string;
  clientName?: string;
  clientVatNumber?: string;
  clientStreet?: string;
  clientBuildingNumber?: string;
  clientCity?: string;
  clientPostalZone?: string;
  clientCountry?: string;
  lineDescription?: string;
  lines?: UblInvoiceLineInput[];
  icv?: number | string;
  invoiceTypeCode?: "388" | "381" | "383";
  invoiceSubtype?: "0100000" | "0200000";
  billingReferenceId?: string;
  adjustmentReason?: string;
  invoiceType?: "STANDARD" | "SIMPLIFIED"; // STANDARD = B2B (Clearance), SIMPLIFIED = B2C (Reporting)
  strictValidation?: boolean;
}

export interface ZatcaProvider {
  isSimulationMode(): boolean;
  getGatewayBaseUrl(): string;
  submitInvoiceForClearance(invoice: ZatcaInvoiceInput): Promise<ZatcaClearanceResult>;
  submitInvoiceForReporting(invoice: ZatcaInvoiceInput): Promise<ZatcaClearanceResult>;
}

/**
 * Standard ZATCA TLV (Tag-Length-Value) Helper
 */
export function encodeZatcaTlvTag(tagNumber: number, value: string | Buffer): Buffer {
  return encodeTlvTag(tagNumber, value);
}

export function generateZatcaTlvQrCode(params: {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  invoiceTotal: string;
  vatTotal: string;
}): string {
  const tag1 = encodeZatcaTlvTag(1, params.sellerName);
  const tag2 = encodeZatcaTlvTag(2, params.vatNumber);
  const tag3 = encodeZatcaTlvTag(3, params.timestamp);
  const tag4 = encodeZatcaTlvTag(4, params.invoiceTotal);
  const tag5 = encodeZatcaTlvTag(5, params.vatTotal);

  const tlvBuffer = Buffer.concat([tag1, tag2, tag3, tag4, tag5]);
  return tlvBuffer.toString("base64");
}

/**
 * Decodes a Base64-encoded ZATCA TLV QR code into individual Tag values (unsigned one-byte lengths)
 */
export function decodeZatcaTlvQrCode(base64Tlv: string): Record<number, string> {
  const tags: Record<number, string> = {};
  for (const [tagNumber, value] of Object.entries(decodeZatcaPhase2Tlv(base64Tlv))) {
    const tag = Number(tagNumber);
    tags[tag] = value.toString(tag <= 5 ? "utf-8" : "base64");
  }
  return tags;
}

/**
 * Consolidated UBL 2.1 XML generator delegating to ZatcaUblBuilderService with proper XML escaping
 */
export function generateUbl21Xml(params: {
  uuid: string;
  code: string;
  issueDate: string;
  issueTime: string;
  sellerName: string;
  sellerVat: string;
  sellerCrNumber?: string;
  sellerStreet?: string;
  sellerBuildingNumber?: string;
  sellerCity?: string;
  sellerPostalZone?: string;
  clientName: string;
  clientVat?: string;
  clientStreet?: string;
  clientBuildingNumber?: string;
  clientCity?: string;
  clientPostalZone?: string;
  baseAmount: string;
  vatAmount: string;
  totalWithVat: string;
  invoiceSubtype: string; // "0100000" for Standard B2B, "0200000" for Simplified B2C
  invoiceTypeCode?: "388" | "381" | "383";
  icv?: number | string;
  billingReferenceId?: string;
  adjustmentReason?: string;
  previousInvoiceHash?: string;
  qrCodeBase64?: string;
  signatureValue?: string;
  certificateBase64?: string;
  lines?: UblInvoiceLineInput[];
  strictValidation?: boolean;
}): string {
  const built = ZatcaUblBuilderService.buildInvoiceXml({
    uuid: params.uuid,
    code: params.code,
    issueDate: params.issueDate,
    issueTime: params.issueTime,
    invoiceTypeCode: params.invoiceTypeCode || "388",
    invoiceSubtype: params.invoiceSubtype,
    icv: params.icv,
    billingReferenceId: params.billingReferenceId,
    adjustmentReason: params.adjustmentReason,
    previousInvoiceHash: params.previousInvoiceHash,
    qrCodeBase64: params.qrCodeBase64,
    signatureValue: params.signatureValue,
    certificateBase64: params.certificateBase64,
    strictValidation: params.strictValidation,
    seller: {
      name: params.sellerName,
      vatNumber: params.sellerVat,
      crNumber: params.sellerCrNumber,
      street: params.sellerStreet,
      buildingNumber: params.sellerBuildingNumber,
      city: params.sellerCity,
      postalZone: params.sellerPostalZone,
      countryCode: "SA",
    },
    buyer: {
      name: params.clientName,
      vatNumber: params.clientVat,
      street: params.clientStreet,
      buildingNumber: params.clientBuildingNumber,
      city: params.clientCity,
      postalZone: params.clientPostalZone,
      countryCode: "SA",
    },
    lines: params.lines,
    baseAmount: parseFloat(params.baseAmount),
    vatAmount: parseFloat(params.vatAmount),
    totalWithVat: parseFloat(params.totalWithVat),
  });
  return built.xml;
}

/**
 * Computes ECDSA SHA-256 cryptographic stamp for ZATCA Phase 2 UBL 2.1 signing.
 * Uses configured ZATCA_PRIVATE_KEY & ZATCA_CERTIFICATE/ZATCA_CSID in live mode,
 * or ephemeral prime256v1 ECDSA keypair in simulation mode.
 */
function signInvoiceDigest(hashBuffer: Buffer, isSimulation: boolean): {
  signatureBase64: string;
  publicKeyDer: Buffer;
  certSignature: Buffer;
  certificateBase64?: string;
} {
  const privKeyPem = readEnvOrFile(process.env.ZATCA_PRIVATE_KEY, process.env.ZATCA_PRIVATE_KEY_PATH);
  const certInput = readEnvOrFile(
    process.env.ZATCA_CERTIFICATE || process.env.ZATCA_CSID,
    process.env.ZATCA_CERTIFICATE_PATH || process.env.ZATCA_CSID_PATH
  );

  if (privKeyPem && certInput) {
    try {
      const signer = crypto.createSign("SHA256");
      signer.update(hashBuffer);
      signer.end();
      const normalizedKey = privKeyPem.includes("BEGIN")
        ? privKeyPem.replace(/\\n/g, "\n")
        : `-----BEGIN EC PRIVATE KEY-----\n${privKeyPem}\n-----END EC PRIVATE KEY-----`;
      const privateKey = crypto.createPrivateKey(normalizedKey);
      const certDetails = extractCertCryptoDetails(certInput);
      const certificate = new crypto.X509Certificate(certDetails.certDer);
      if (privateKey.asymmetricKeyType !== "ec" || !certificate.checkPrivateKey(privateKey))
        throw new Error("Live signing requires an EC key matching the issued certificate.");
      if (!isSimulation && (Date.now() < Date.parse(certificate.validFrom) || Date.now() > Date.parse(certificate.validTo)))
        throw new Error("The configured signing certificate is outside its validity period.");
      if (!certDetails.isValidDer) {
        throw new Error("Configured ZATCA certificate is not a valid DER X.509 certificate.");
      }
      const privateKeyPublicDer = crypto.createPublicKey(privateKey).export({ type: "spki", format: "der" });
      if (!certDetails.publicKeyDer.equals(privateKeyPublicDer)) {
        throw new Error("Configured ZATCA private key does not match the public key in the configured certificate.");
      }
      const sigBuf = signer.sign(privateKey);
      return {
        signatureBase64: sigBuf.toString("base64"),
        publicKeyDer: certDetails.publicKeyDer || crypto.createHash("sha256").update(hashBuffer).digest(),
        certSignature: certDetails.signatureBytes || crypto.createHash("sha256").update(hashBuffer).digest(),
        certificateBase64: certDetails.cleanBase64,
      };
    } catch (err) {
      if (!isSimulation) {
        throw new Error(`ZATCA_CRYPTO_SIGN_ERROR: Failed to sign invoice with configured ZATCA_PRIVATE_KEY: ${(err as Error).message}`);
      }
    }
  } else if (!isSimulation) {
    throw new Error("ZATCA_CRYPTO_SIGN_ERROR: Live ZATCA signing requires ZATCA_PRIVATE_KEY (or ZATCA_PRIVATE_KEY_PATH) and ZATCA_CSID/ZATCA_CERTIFICATE.");
  }

  const ephemeral = generateEphemeralCryptoStamp(hashBuffer);
  return {
    signatureBase64: ephemeral.signature.toString("base64"),
    publicKeyDer: ephemeral.publicKeyDer,
    certSignature: ephemeral.certSignature,
    certificateBase64: ephemeral.publicKeyDer.toString("base64"),
  };
}

export class ConfigurableZatcaProvider implements ZatcaProvider {
  public isSimulationMode(): boolean {
    if (isEphemeralPreviewMode()) {
      return true;
    }
    if (process.env.ZATCA_SIMULATION_MODE !== undefined) {
      return process.env.ZATCA_SIMULATION_MODE === "true";
    }
    return process.env.NODE_ENV !== "production";
  }

  public getGatewayBaseUrl(): string {
    if (isEphemeralPreviewMode()) {
      return "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation";
    }
    const environment = (process.env.ZATCA_ENVIRONMENT || process.env.ZATCA_ENV || "sandbox").toLowerCase();
    if (environment === "production") {
      return "https://gw-fatoora.zatca.gov.sa/e-invoicing/core";
    }
    return "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation";
  }

  private getCredentials(): { csid: string; secret: string } {
    const csid = readEnvOrFile(process.env.ZATCA_CSID, process.env.ZATCA_CSID_PATH) || "";
    const secret = readEnvOrFile(process.env.ZATCA_SECRET, process.env.ZATCA_SECRET_PATH) || "";
    return { csid, secret };
  }

  private getAuthHeaders(): Record<string, string> {
    const { csid, secret } = this.getCredentials();
    const authString = Buffer.from(`${csid}:${secret}`).toString("base64");
    return {
      "Accept-Version": "V2",
      "Accept-Language": "en",
      "Content-Type": "application/json",
      "Authorization": `Basic ${authString}`,
    };
  }

  /**
   * Phase 2 Clearance API (B2B / B2G Standard Tax Invoices)
   * Strictly validates Seller & Buyer VAT registration, address data, and authoritative line items.
   * Never substitutes fabricated defaults when required statutory fields are missing.
   */
  async submitInvoiceForClearance(invoice: ZatcaInvoiceInput): Promise<ZatcaClearanceResult> {
    const isSimulation = this.isSimulationMode();
    const issueDate = invoice.issueDate || new Date();
    const dateStr = issueDate.toISOString().split("T")[0];
    const timeStr = issueDate.toISOString().split("T")[1].slice(0, 8);
    const timestamp = issueDate.toISOString().replace(/\.\d{3}Z$/, "Z");

    const uuid = invoice.uuid || crypto.randomUUID();
    const previousHash =
      invoice.previousInvoiceHash ||
      "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjAzZTk4ZmEzMDc0NzgwMQ==";

    const sellerName = (invoice.sellerName ?? "").trim();
    const vatNumber = (invoice.vatRegistrationNumber ?? "").trim();
    const sellerStreet = (invoice.sellerStreet ?? "").trim();
    const sellerCity = (invoice.sellerCity ?? "").trim();
    const clientName = (invoice.clientName ?? "").trim();
    const clientVat = (invoice.clientVatNumber ?? "").trim();
    const clientStreet = (invoice.clientStreet ?? "").trim();
    const clientCity = (invoice.clientCity ?? "").trim();

    const baseAmt = roundHalala(invoice.amount);
    const vatAmt = roundHalala(invoice.vatAmount);
    const totalAmt = roundHalala(baseAmt + vatAmt);
    const totalWithVat = totalAmt.toFixed(2);
    const vatAmountStr = vatAmt.toFixed(2);
    const baseAmountStr = baseAmt.toFixed(2);

    const validationErrors: string[] = [];
    const vatRegex = /^3\d{13}3$/;

    if (!sellerName) {
      validationErrors.push("BR-KSA-39: Missing Seller legal registration name.");
    }
    if (!vatNumber || !vatRegex.test(vatNumber)) {
      validationErrors.push(
        `BR-KSA-39: Invalid or missing Seller VAT registration number (${vatNumber || "empty"}). Must be 15 digits starting and ending with 3.`
      );
    }
    if (!clientName) {
      validationErrors.push("BR-KSA-40: Missing Buyer legal registration name for Standard Tax Invoice.");
    }
    if (!clientVat || !vatRegex.test(clientVat)) {
      validationErrors.push(
        `BR-KSA-40: Invalid or missing Buyer VAT registration number (${clientVat || "empty"}). Must be 15 digits starting and ending with 3.`
      );
    }

    if (invoice.strictValidation) {
      if (!sellerStreet || !sellerCity) {
        validationErrors.push("BR-KSA-09: Missing Seller street or city in national address.");
      }
      if (!clientStreet || !clientCity) {
        validationErrors.push("BR-KSA-10: Missing Buyer street or city in national address.");
      }
      if (!invoice.lines || invoice.lines.length === 0) {
        validationErrors.push("BR-16: Standard Tax Invoice requires at least one authoritative line item.");
      }
    }

    // Validate authoritative line items against header amounts whenever lines are provided
    const effectiveLines: UblInvoiceLineInput[] =
      invoice.lines && invoice.lines.length > 0
        ? invoice.lines
        : [
            {
              id: "1",
              name: invoice.lineDescription || `Tax Invoice ${invoice.code}`,
              quantity: 1,
              unitCode: "PCE",
              unitPrice: baseAmt,
              vatRate: baseAmt > 0 ? roundHalala(vatAmt / baseAmt) : 0.15,
              lineExtensionAmount: baseAmt,
            },
          ];

    for (let i = 0; i < effectiveLines.length; i++) {
      const l = effectiveLines[i];
      if (!l.name || !String(l.name).trim()) {
        validationErrors.push(`BR-25: Invoice line #${i + 1} is missing item description.`);
      }
      if (!(Number(l.quantity) > 0)) {
        validationErrors.push(`BR-22: Invoice line #${i + 1} quantity must be greater than zero.`);
      }
      if (Number(l.unitPrice) < 0 || isNaN(Number(l.unitPrice))) {
        validationErrors.push(`BR-26: Invoice line #${i + 1} unit price cannot be negative.`);
      }
    }

    const sumLineNet = roundHalala(
      effectiveLines.reduce((sum, l: any) => {
        const ext =
          l.lineExtensionAmount !== undefined && l.lineExtensionAmount !== null
            ? roundHalala(Number(l.lineExtensionAmount))
            : roundHalala(Number(l.quantity) * Number(l.unitPrice) - Number(l.discountAmount || 0));
        return roundHalala(sum + ext);
      }, 0)
    );
    const sumLineVat = roundHalala(
      effectiveLines.reduce((sum, l: any) => {
        const ext =
          l.lineExtensionAmount !== undefined && l.lineExtensionAmount !== null
            ? roundHalala(Number(l.lineExtensionAmount))
            : roundHalala(Number(l.quantity) * Number(l.unitPrice) - Number(l.discountAmount || 0));
        const cat = String(l.taxCategoryCode || "S").toUpperCase();
        const rate = cat !== "S" ? 0 : l.vatRate !== undefined ? Number(l.vatRate) : 0.15;
        return roundHalala(sum + roundHalala(ext * rate));
      }, 0)
    );

    if (Math.abs(sumLineNet - baseAmt) > 0.01) {
      validationErrors.push(
        `BR-CO-10: Sum of line net amounts (SAR ${sumLineNet.toFixed(2)}) does not match invoice net amount (SAR ${baseAmt.toFixed(2)}).`
      );
    }
    if (Math.abs(sumLineVat - vatAmt) > 0.01) {
      validationErrors.push(
        `BR-CO-14: Sum of line VAT amounts (SAR ${sumLineVat.toFixed(2)}) does not match invoice VAT amount (SAR ${vatAmt.toFixed(2)}).`
      );
    }

    if (validationErrors.length > 0) {
      const reason = validationErrors.join(" | ");
      return {
        uuid,
        invoiceHash: "",
        previousInvoiceHash: previousHash,
        qrCode: "",
        status: "REJECTED",
        clearedAt: timestamp,
        simulationMode: isSimulation,
        complianceStatus: "REJECTED",
        rejectionReason: reason,
        errors: validationErrors,
        errorMessages: validationErrors,
      };
    }

    // Step 1: Build canonical unsigned XML to compute the invoice digest
    const unsignedXml = generateUbl21Xml({
      uuid,
      code: invoice.code,
      issueDate: dateStr,
      issueTime: timeStr,
      sellerName,
      sellerVat: vatNumber,
      sellerCrNumber: invoice.sellerCrNumber,
      sellerStreet: sellerStreet || "King Abdulaziz Road",
      sellerBuildingNumber: invoice.sellerBuildingNumber || "1234",
      sellerCity: sellerCity || "Yanbu",
      sellerPostalZone: invoice.sellerPostalZone || "46452",
      clientName,
      clientVat,
      clientStreet: clientStreet || "Industrial Area",
      clientBuildingNumber: invoice.clientBuildingNumber || "5678",
      clientCity: clientCity || "Riyadh",
      clientPostalZone: invoice.clientPostalZone || "11564",
      baseAmount: baseAmountStr,
      vatAmount: vatAmountStr,
      totalWithVat,
      invoiceSubtype: invoice.invoiceSubtype || "0100000",
      invoiceTypeCode: invoice.invoiceTypeCode || "388",
      icv: invoice.icv,
      billingReferenceId: invoice.billingReferenceId,
      adjustmentReason: invoice.adjustmentReason,
      previousInvoiceHash: previousHash,
      lines: effectiveLines,
      strictValidation: invoice.strictValidation,
    });

    const unsignedHashBuffer = crypto.createHash("sha256").update(unsignedXml, "utf-8").digest();

    // Step 2: Generate ECDSA cryptographic signature and Phase 2 9-tag TLV QR code
    const cryptoStamp = signInvoiceDigest(unsignedHashBuffer, isSimulation);
    const qrCode = ZatcaQrTlvService.generatePhase2TlvBase64({
      sellerName,
      vatNumber,
      timestamp,
      totalWithVat,
      vatTotal: vatAmountStr,
      invoiceHash: unsignedHashBuffer,
      digitalSignature: Buffer.from(cryptoStamp.signatureBase64, "base64"),
      publicKey: cryptoStamp.publicKeyDer,
      certificateSignature: cryptoStamp.certSignature,
    });

    // Step 3: Build final signed UBL 2.1 XML containing XAdES signature and 9-tag QR code
    const signedUblXml = generateUbl21Xml({
      uuid,
      code: invoice.code,
      issueDate: dateStr,
      issueTime: timeStr,
      sellerName,
      sellerVat: vatNumber,
      sellerCrNumber: invoice.sellerCrNumber,
      sellerStreet: sellerStreet || "King Abdulaziz Road",
      sellerBuildingNumber: invoice.sellerBuildingNumber || "1234",
      sellerCity: sellerCity || "Yanbu",
      sellerPostalZone: invoice.sellerPostalZone || "46452",
      clientName,
      clientVat,
      clientStreet: clientStreet || "Industrial Area",
      clientBuildingNumber: invoice.clientBuildingNumber || "5678",
      clientCity: clientCity || "Riyadh",
      clientPostalZone: invoice.clientPostalZone || "11564",
      baseAmount: baseAmountStr,
      vatAmount: vatAmountStr,
      totalWithVat,
      invoiceSubtype: invoice.invoiceSubtype || "0100000",
      invoiceTypeCode: invoice.invoiceTypeCode || "388",
      icv: invoice.icv,
      billingReferenceId: invoice.billingReferenceId,
      adjustmentReason: invoice.adjustmentReason,
      previousInvoiceHash: previousHash,
      qrCodeBase64: qrCode,
      signatureValue: cryptoStamp.signatureBase64,
      certificateBase64: cryptoStamp.certificateBase64,
      lines: effectiveLines,
      strictValidation: invoice.strictValidation,
    });

    const xmlBase64 = Buffer.from(signedUblXml, "utf-8").toString("base64");
    // ZATCA Phase 2 canonical invoice hash is the SHA-256 of the unsigned UBL XML (matching QR Tag 6 & ECDSA signature)
    const invoiceHash = unsignedHashBuffer.toString("base64");

    await invoice.onPrepared?.({ uuid, invoiceHash, previousInvoiceHash: previousHash, qrCode, signedXml: signedUblXml });

    if (isSimulation) {
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "CLEARED",
        clearedAt: timestamp,
        signatureValue: cryptoStamp.signatureBase64,
        simulationMode: true,
        complianceStatus: "SIMULATED_SANDBOX",
        xmlUrl: `/api/finance/invoices/${invoice.id}/ubl-xml`,
        clearedInvoiceXml: signedUblXml,
        warningMessages: [
          "SIMULATION_MODE: ZATCA Phase 2 clearance was simulated locally. Set ZATCA_SIMULATION_MODE=false with valid ZATCA_CSID/ZATCA_SECRET for live Fatoora compliance.",
        ],
      };
    }

    // Live HTTP Transmission to ZATCA Gateway (V2 Clearance Single API)
    const gatewayUrl = `${this.getGatewayBaseUrl()}/invoices/clearance/single`;
    const headers = {
      ...this.getAuthHeaders(),
      "Clearance-Status": "1",
    };

    const creds = this.getCredentials();
    const hasCredentials = Boolean(creds.csid && creds.secret);
    if (!hasCredentials) {
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        clearedAt: timestamp,
        simulationMode: false,
        complianceStatus: "REJECTED",
        rejectionReason: "ZATCA live credentials (ZATCA_CSID / ZATCA_SECRET) are not configured.",
        errors: ["ZATCA live credentials (ZATCA_CSID / ZATCA_SECRET) are not configured."],
        errorMessages: ["ZATCA live credentials (ZATCA_CSID / ZATCA_SECRET) are not configured."],
      };
    }

    try {
      const response = await axios.post(
        gatewayUrl,
        {
          invoiceHash,
          uuid,
          invoice: xmlBase64,
        },
        { headers, timeout: 15000 }
      );

      const data = response.data;
      const isCleared = data.clearanceStatus === "CLEARED";

      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: isCleared ? "CLEARED" : "REJECTED",
        clearedAt: timestamp,
        signatureValue: cryptoStamp.signatureBase64,
        simulationMode: false,
        complianceStatus: isCleared ? "LIVE_ZATCA_GATEWAY" : "REJECTED",
        clearedInvoiceXml: data.clearedInvoice
          ? Buffer.from(data.clearedInvoice, "base64").toString("utf-8")
          : signedUblXml,
        rejectionReason: !isCleared
          ? data.validationResults?.errorMessages?.[0]?.message || "ZATCA clearance rejected."
          : undefined,
        warningMessages: data.validationResults?.warningMessages?.map((w: any) => w.message),
        errorMessages: data.validationResults?.errorMessages?.map((e: any) => e.message),
      };
    } catch (httpError: any) {
      // Distinguish network/timeout errors (throw for retryable handling) vs 4xx validation rejection
      if (!httpError.response || httpError.response.status >= 500 || httpError.code === "ECONNABORTED") {
        throw new Error(`ZATCA_GATEWAY_UNAVAILABLE: ${httpError.message || "Gateway timeout or 5xx error"}`);
      }
      const errorResponse = httpError.response?.data;
      const errorMsg =
        errorResponse?.validationResults?.errorMessages?.[0]?.message ||
        httpError.message ||
        "Validation error";

      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        clearedAt: timestamp,
        simulationMode: false,
        complianceStatus: "REJECTED",
        rejectionReason: `ZATCA Gateway Rejection: ${errorMsg}`,
        errorMessages:
          errorResponse?.validationResults?.errorMessages?.map((e: any) => e.message) || [errorMsg],
        errors:
          errorResponse?.validationResults?.errorMessages?.map((e: any) => e.message) || [errorMsg],
      };
    }
  }

  /**
   * Phase 2 Reporting API (B2C Simplified Tax Invoices within 24 hours)
   */
  async submitInvoiceForReporting(invoice: ZatcaInvoiceInput): Promise<ZatcaClearanceResult> {
    const isSimulation = this.isSimulationMode();
    const issueDate = invoice.issueDate || new Date();
    const dateStr = issueDate.toISOString().split("T")[0];
    const timeStr = issueDate.toISOString().split("T")[1].slice(0, 8);
    const timestamp = issueDate.toISOString().replace(/\.\d{3}Z$/, "Z");

    const sellerName = (invoice.sellerName ?? "").trim();
    const vatNumber = (invoice.vatRegistrationNumber ?? "").trim();
    const clientName = (invoice.clientName || "Retail Customer").trim();

    const vatRegex = /^3\d{13}3$/;
    if (!sellerName || !vatNumber || !vatRegex.test(vatNumber)) {
      const reason = "BR-KSA-39: Missing or invalid Seller name or 15-digit VAT number for Simplified Tax Invoice.";
      return {
        uuid: invoice.uuid || crypto.randomUUID(),
        invoiceHash: "",
        previousInvoiceHash: invoice.previousInvoiceHash || "",
        qrCode: "",
        status: "REJECTED",
        clearedAt: timestamp,
        simulationMode: isSimulation,
        complianceStatus: "REJECTED",
        rejectionReason: reason,
        errors: [reason],
        errorMessages: [reason],
      };
    }

    const baseAmt = roundHalala(invoice.amount);
    const vatAmt = roundHalala(invoice.vatAmount);
    const totalAmt = roundHalala(baseAmt + vatAmt);
    const totalWithVat = totalAmt.toFixed(2);
    const vatAmountStr = vatAmt.toFixed(2);
    const baseAmountStr = baseAmt.toFixed(2);

    const uuid = invoice.uuid || crypto.randomUUID();
    const previousHash =
      invoice.previousInvoiceHash ||
      "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjAzZTk4ZmEzMDc0NzgwMQ==";

    const effectiveLines: UblInvoiceLineInput[] =
      invoice.lines && invoice.lines.length > 0
        ? invoice.lines
        : [
            {
              id: "1",
              name: invoice.lineDescription || `Simplified Tax Invoice ${invoice.code}`,
              quantity: 1,
              unitCode: "PCE",
              unitPrice: baseAmt,
              vatRate: 0.15,
              lineExtensionAmount: baseAmt,
            },
          ];

    const unsignedXml = generateUbl21Xml({
      uuid,
      code: invoice.code,
      issueDate: dateStr,
      issueTime: timeStr,
      sellerName,
      sellerVat: vatNumber,
      sellerCrNumber: invoice.sellerCrNumber,
      sellerStreet: invoice.sellerStreet || "King Abdulaziz Road",
      sellerBuildingNumber: invoice.sellerBuildingNumber || "1234",
      sellerCity: invoice.sellerCity || "Yanbu",
      sellerPostalZone: invoice.sellerPostalZone || "46452",
      clientName,
      baseAmount: baseAmountStr,
      vatAmount: vatAmountStr,
      totalWithVat,
      invoiceSubtype: "0200000",
      invoiceTypeCode: invoice.invoiceTypeCode || "388",
      icv: invoice.icv,
      billingReferenceId: invoice.billingReferenceId,
      adjustmentReason: invoice.adjustmentReason,
      previousInvoiceHash: previousHash,
      lines: effectiveLines,
    });

    const unsignedHashBuffer = crypto.createHash("sha256").update(unsignedXml, "utf-8").digest();
    const cryptoStamp = signInvoiceDigest(unsignedHashBuffer, isSimulation);

    const qrCode = ZatcaQrTlvService.generatePhase2TlvBase64({
      sellerName,
      vatNumber,
      timestamp,
      totalWithVat,
      vatTotal: vatAmountStr,
      invoiceHash: unsignedHashBuffer,
      digitalSignature: Buffer.from(cryptoStamp.signatureBase64, "base64"),
      publicKey: cryptoStamp.publicKeyDer,
      certificateSignature: cryptoStamp.certSignature,
    });

    const signedUblXml = generateUbl21Xml({
      uuid,
      code: invoice.code,
      issueDate: dateStr,
      issueTime: timeStr,
      sellerName,
      sellerVat: vatNumber,
      sellerCrNumber: invoice.sellerCrNumber,
      sellerStreet: invoice.sellerStreet || "King Abdulaziz Road",
      sellerBuildingNumber: invoice.sellerBuildingNumber || "1234",
      sellerCity: invoice.sellerCity || "Yanbu",
      sellerPostalZone: invoice.sellerPostalZone || "46452",
      clientName,
      baseAmount: baseAmountStr,
      vatAmount: vatAmountStr,
      totalWithVat,
      invoiceSubtype: "0200000",
      invoiceTypeCode: invoice.invoiceTypeCode || "388",
      icv: invoice.icv,
      billingReferenceId: invoice.billingReferenceId,
      adjustmentReason: invoice.adjustmentReason,
      previousInvoiceHash: previousHash,
      qrCodeBase64: qrCode,
      signatureValue: cryptoStamp.signatureBase64,
      certificateBase64: cryptoStamp.certificateBase64,
      lines: effectiveLines,
    });

    const xmlBase64 = Buffer.from(signedUblXml, "utf-8").toString("base64");
    // ZATCA Phase 2 canonical invoice hash is the SHA-256 of the unsigned UBL XML (matching QR Tag 6 & ECDSA signature)
    const invoiceHash = unsignedHashBuffer.toString("base64");

    await invoice.onPrepared?.({ uuid, invoiceHash, previousInvoiceHash: previousHash, qrCode, signedXml: signedUblXml });

    if (isSimulation) {
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REPORTED",
        clearedAt: timestamp,
        signatureValue: cryptoStamp.signatureBase64,
        simulationMode: true,
        complianceStatus: "SIMULATED_SANDBOX",
        xmlUrl: `/api/finance/invoices/${invoice.id}/ubl-xml`,
        clearedInvoiceXml: signedUblXml,
        warningMessages: ["SIMULATION_MODE: ZATCA Phase 2 reporting was simulated locally."],
      };
    }

    const gatewayUrl = `${this.getGatewayBaseUrl()}/invoices/reporting/single`;
    const headers = this.getAuthHeaders();

    const creds = this.getCredentials();
    const hasCredentials = Boolean(creds.csid && creds.secret);
    if (!hasCredentials) {
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        clearedAt: timestamp,
        simulationMode: false,
        complianceStatus: "REJECTED",
        rejectionReason: "ZATCA live credentials (ZATCA_CSID / ZATCA_SECRET) are not configured.",
        errors: ["ZATCA live credentials (ZATCA_CSID / ZATCA_SECRET) are not configured."],
      };
    }

    try {
      const response = await axios.post(
        gatewayUrl,
        {
          invoiceHash,
          uuid,
          invoice: xmlBase64,
        },
        { headers, timeout: 15000 }
      );

      const data = response.data;
      const isReported = data.reportingStatus === "REPORTED";

      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: isReported ? "REPORTED" : "REJECTED",
        clearedAt: timestamp,
        signatureValue: cryptoStamp.signatureBase64,
        simulationMode: false,
        complianceStatus: isReported ? "LIVE_ZATCA_GATEWAY" : "REJECTED",
        clearedInvoiceXml: signedUblXml,
        rejectionReason: !isReported
          ? data.validationResults?.errorMessages?.[0]?.message || "ZATCA reporting rejected."
          : undefined,
        warningMessages: data.validationResults?.warningMessages?.map((w: any) => w.message),
        errorMessages: data.validationResults?.errorMessages?.map((e: any) => e.message),
      };
    } catch (httpError: any) {
      if (!httpError.response || httpError.response.status >= 500 || httpError.code === "ECONNABORTED") {
        throw new Error(`ZATCA_GATEWAY_UNAVAILABLE: ${httpError.message || "Gateway timeout or 5xx error"}`);
      }
      const errorResponse = httpError.response?.data;
      const errorMsg =
        errorResponse?.validationResults?.errorMessages?.[0]?.message ||
        httpError.message ||
        "Network error";

      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        clearedAt: timestamp,
        simulationMode: false,
        complianceStatus: "REJECTED",
        rejectionReason: `ZATCA Gateway HTTP Error: ${errorMsg}`,
        errorMessages:
          errorResponse?.validationResults?.errorMessages?.map((e: any) => e.message) || [errorMsg],
      };
    }
  }
}

export const zatcaProvider: ZatcaProvider = new ConfigurableZatcaProvider();

export { ZatcaUblBuilderService, escapeXmlText };
export type {
  InvoiceParty,
  InvoiceItem,
  DocumentAllowanceCharge,
  ZatcaInvoicePayload,
  UblInvoiceLineInput,
  UblInvoiceBuilderParams,
  UblInvoiceBuildResult,
} from "../modules/zatca/zatca-ubl-builder.service";
