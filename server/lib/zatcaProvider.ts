import crypto from "crypto";
import axios from "axios";

export interface ZatcaClearanceResult {
  uuid: string;
  invoiceHash: string;
  previousInvoiceHash: string;
  qrCode: string;
  status: "CLEARED" | "REPORTED" | "REJECTED";
  xmlUrl?: string;
  clearedInvoiceXml?: string;
  rejectionReason?: string;
  warningMessages?: string[];
  errorMessages?: string[];
}

export interface ZatcaInvoiceInput {
  id: string;
  code: string;
  clientId: string;
  amount: number;
  vatAmount: number;
  issueDate?: Date;
  previousInvoiceHash?: string | null;
  sellerName?: string;
  vatRegistrationNumber?: string;
  clientName?: string;
  clientVatNumber?: string;
  invoiceType?: "STANDARD" | "SIMPLIFIED"; // STANDARD = B2B (Clearance), SIMPLIFIED = B2C (Reporting)
}

export interface ZatcaProvider {
  submitInvoiceForClearance(invoice: ZatcaInvoiceInput): Promise<ZatcaClearanceResult>;
  submitInvoiceForReporting(invoice: ZatcaInvoiceInput): Promise<ZatcaClearanceResult>;
}

/**
 * Standard ZATCA TLV (Tag-Length-Value) Helper
 * Tag 1: Seller Name
 * Tag 2: VAT Registration Number
 * Tag 3: Timestamp (ISO 8601)
 * Tag 4: Invoice Total (with VAT)
 * Tag 5: VAT Total
 */
export function encodeZatcaTlvTag(tagNumber: number, value: string): Buffer {
  const valueBuffer = Buffer.from(value, "utf-8");
  const lengthBuffer = Buffer.from([valueBuffer.length]);
  const tagBuffer = Buffer.from([tagNumber]);
  return Buffer.concat([tagBuffer, lengthBuffer, valueBuffer]);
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
 * Decodes a Base64-encoded ZATCA TLV QR code into individual Tag values
 */
export function decodeZatcaTlvQrCode(base64Tlv: string): Record<number, string> {
  const buf = Buffer.from(base64Tlv, "base64");
  const tags: Record<number, string> = {};
  let i = 0;
  while (i < buf.length) {
    const tag = buf[i];
    const len = buf[i + 1];
    const val = buf.subarray(i + 2, i + 2 + len).toString("utf-8");
    tags[tag] = val;
    i += 2 + len;
  }
  return tags;
}

function escapeXml(str: string | undefined | null): string {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Generates compliant UBL 2.1 XML structure matching ZATCA Phase 2 specifications
 */
export function generateUbl21Xml(params: {
  uuid: string;
  code: string;
  issueDate: string;
  issueTime: string;
  sellerName: string;
  sellerVat: string;
  clientName: string;
  clientVat?: string;
  baseAmount: string;
  vatAmount: string;
  totalWithVat: string;
  invoiceSubtype: string; // "0100000" for Standard B2B, "0200000" for Simplified B2C
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
    <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
    <cbc:ID>${escapeXml(params.code)}</cbc:ID>
    <cbc:UUID>${escapeXml(params.uuid)}</cbc:UUID>
    <cbc:IssueDate>${escapeXml(params.issueDate)}</cbc:IssueDate>
    <cbc:IssueTime>${escapeXml(params.issueTime)}</cbc:IssueTime>
    <cbc:InvoiceTypeCode name="${escapeXml(params.invoiceSubtype)}">388</cbc:InvoiceTypeCode>
    <cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>
    <cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>
    <cac:AccountingSupplierParty>
        <cac:Party>
            <cac:PartyIdentification>
                <cbc:ID schemeID="CRN">2050012345</cbc:ID>
            </cac:PartyIdentification>
            <cac:PartyPostalAddress>
                <cbc:StreetName>King Abdulaziz Road</cbc:StreetName>
                <cbc:CityName>Yanbu</cbc:CityName>
                <cac:Country>
                    <cbc:IdentificationCode>SA</cbc:IdentificationCode>
                </cac:Country>
            </cac:PartyPostalAddress>
            <cac:PartyTaxScheme>
                <cbc:CompanyID>${escapeXml(params.sellerVat)}</cbc:CompanyID>
                <cac:TaxScheme>
                    <cbc:ID>VAT</cbc:ID>
                </cac:TaxScheme>
            </cac:PartyTaxScheme>
            <cac:PartyLegalEntity>
                <cbc:RegistrationName>${escapeXml(params.sellerName)}</cbc:RegistrationName>
            </cac:PartyLegalEntity>
        </cac:Party>
    </cac:AccountingSupplierParty>
    <cac:AccountingCustomerParty>
        <cac:Party>
            <cac:PartyTaxScheme>
                <cbc:CompanyID>${escapeXml(params.clientVat || "300000000000003")}</cbc:CompanyID>
                <cac:TaxScheme>
                    <cbc:ID>VAT</cbc:ID>
                </cac:TaxScheme>
            </cac:PartyTaxScheme>
            <cac:PartyLegalEntity>
                <cbc:RegistrationName>${escapeXml(params.clientName)}</cbc:RegistrationName>
            </cac:PartyLegalEntity>
        </cac:Party>
    </cac:AccountingCustomerParty>
    <cac:TaxTotal>
        <cbc:TaxAmount currencyID="SAR">${escapeXml(params.vatAmount)}</cbc:TaxAmount>
    </cac:TaxTotal>
    <cac:LegalMonetaryTotal>
        <cbc:LineExtensionAmount currencyID="SAR">${escapeXml(params.baseAmount)}</cbc:LineExtensionAmount>
        <cbc:TaxExclusiveAmount currencyID="SAR">${escapeXml(params.baseAmount)}</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount currencyID="SAR">${escapeXml(params.totalWithVat)}</cbc:TaxInclusiveAmount>
        <cbc:PayableAmount currencyID="SAR">${escapeXml(params.totalWithVat)}</cbc:PayableAmount>
    </cac:LegalMonetaryTotal>
</Invoice>`.trim();
}

export class ConfigurableZatcaProvider implements ZatcaProvider {
  private isSimulationMode(): boolean {
    if (process.env.ZATCA_SIMULATION_MODE !== undefined) {
      return process.env.ZATCA_SIMULATION_MODE === "true";
    }
    return process.env.NODE_ENV !== "production";
  }

  private getGatewayBaseUrl(): string {
    const environment = (process.env.ZATCA_ENVIRONMENT || "sandbox").toLowerCase();
    if (environment === "production") {
      return "https://gw-fatoora.zatca.gov.sa/e-invoicing/core";
    }
    return "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation";
  }

  private getAuthHeaders(): Record<string, string> {
    const csid = process.env.ZATCA_CSID || "";
    const secret = process.env.ZATCA_SECRET || "";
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
   */
  async submitInvoiceForClearance(invoice: ZatcaInvoiceInput): Promise<ZatcaClearanceResult> {
    const isSimulation = this.isSimulationMode();
    const issueDate = invoice.issueDate || new Date();
    const dateStr = issueDate.toISOString().split("T")[0];
    const timeStr = issueDate.toTimeString().split(" ")[0];
    const timestamp = issueDate.toISOString();

    const sellerName = invoice.sellerName || process.env.COMPANY_NAME || "Gulf Contracting & Manpower Co.";
    const vatNumber = invoice.vatRegistrationNumber || process.env.COMPANY_VAT_NUMBER || "310123456700003";
    const clientName = invoice.clientName || "Corporate Client";
    const clientVat = invoice.clientVatNumber || "300098765400003";

    const totalWithVat = (invoice.amount + invoice.vatAmount).toFixed(2);
    const vatAmountStr = invoice.vatAmount.toFixed(2);
    const baseAmountStr = invoice.amount.toFixed(2);

    const uuid = crypto.randomUUID();
    const previousHash = invoice.previousInvoiceHash || "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjAzZTk4ZmEzMDc0NzgwMQ==";

    // Compute standard ZATCA TLV Base64 QR code
    const qrCode = generateZatcaTlvQrCode({
      sellerName,
      vatNumber,
      timestamp,
      invoiceTotal: totalWithVat,
      vatTotal: vatAmountStr,
    });

    // Build standard UBL 2.1 XML
    const ublXml = generateUbl21Xml({
      uuid,
      code: invoice.code,
      issueDate: dateStr,
      issueTime: timeStr,
      sellerName,
      sellerVat: vatNumber,
      clientName,
      clientVat,
      baseAmount: baseAmountStr,
      vatAmount: vatAmountStr,
      totalWithVat,
      invoiceSubtype: "0100000", // Standard B2B
    });

    const xmlBase64 = Buffer.from(ublXml, "utf-8").toString("base64");
    const invoiceHash = crypto.createHash("sha256").update(ublXml).digest("base64");

    if (isSimulation) {
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "CLEARED",
        xmlUrl: `https://zatca.internal/clearance/${invoice.code}.xml`,
        clearedInvoiceXml: ublXml,
      };
    }

    // Live HTTP Transmission to ZATCA Gateway
    const gatewayUrl = `${this.getGatewayBaseUrl()}/invoices/clearance`;
    const headers = {
      ...this.getAuthHeaders(),
      "Clearance-Status": "1",
    };

    const hasCredentials = Boolean(process.env.ZATCA_CSID && process.env.ZATCA_SECRET);
    if (!hasCredentials) {
      console.warn(`[ZATCA WARNING] Live ZATCA credentials (ZATCA_CSID / ZATCA_SECRET) are missing for invoice ${invoice.code}.`);
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        rejectionReason: "ZATCA live credentials (ZATCA_CSID / ZATCA_SECRET) are not configured.",
      };
    }

    try {
      console.log(`[ZATCA] Transmitting Standard Invoice ${invoice.code} to Clearance API: ${gatewayUrl}`);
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
        clearedInvoiceXml: data.clearedInvoice ? Buffer.from(data.clearedInvoice, "base64").toString("utf-8") : undefined,
        rejectionReason: !isCleared ? (data.validationResults?.errorMessages?.[0]?.message || "ZATCA clearance rejected.") : undefined,
        warningMessages: data.validationResults?.warningMessages?.map((w: any) => w.message),
        errorMessages: data.validationResults?.errorMessages?.map((e: any) => e.message),
      };
    } catch (httpError: any) {
      const errorResponse = httpError.response?.data;
      const errorMsg = errorResponse?.validationResults?.errorMessages?.[0]?.message || httpError.message || "Network error";
      console.error(`[ZATCA ERROR] Clearance API call failed for invoice ${invoice.code}:`, errorMsg);

      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        rejectionReason: `ZATCA Gateway HTTP Error: ${errorMsg}`,
        errorMessages: errorResponse?.validationResults?.errorMessages?.map((e: any) => e.message) || [errorMsg],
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
    const timeStr = issueDate.toTimeString().split(" ")[0];
    const timestamp = issueDate.toISOString();

    const sellerName = invoice.sellerName || process.env.COMPANY_NAME || "Gulf Contracting & Manpower Co.";
    const vatNumber = invoice.vatRegistrationNumber || process.env.COMPANY_VAT_NUMBER || "310123456700003";
    const clientName = invoice.clientName || "Retail Customer";

    const totalWithVat = (invoice.amount + invoice.vatAmount).toFixed(2);
    const vatAmountStr = invoice.vatAmount.toFixed(2);
    const baseAmountStr = invoice.amount.toFixed(2);

    const uuid = crypto.randomUUID();
    const previousHash = invoice.previousInvoiceHash || "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjAzZTk4ZmEzMDc0NzgwMQ==";

    const qrCode = generateZatcaTlvQrCode({
      sellerName,
      vatNumber,
      timestamp,
      invoiceTotal: totalWithVat,
      vatTotal: vatAmountStr,
    });

    const ublXml = generateUbl21Xml({
      uuid,
      code: invoice.code,
      issueDate: dateStr,
      issueTime: timeStr,
      sellerName,
      sellerVat: vatNumber,
      clientName,
      baseAmount: baseAmountStr,
      vatAmount: vatAmountStr,
      totalWithVat,
      invoiceSubtype: "0200000", // Simplified B2C
    });

    const xmlBase64 = Buffer.from(ublXml, "utf-8").toString("base64");
    const invoiceHash = crypto.createHash("sha256").update(ublXml).digest("base64");

    if (isSimulation) {
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REPORTED",
        xmlUrl: `https://zatca.internal/reporting/${invoice.code}.xml`,
        clearedInvoiceXml: ublXml,
      };
    }

    const gatewayUrl = `${this.getGatewayBaseUrl()}/invoices/reporting`;
    const headers = this.getAuthHeaders();

    const hasCredentials = Boolean(process.env.ZATCA_CSID && process.env.ZATCA_SECRET);
    if (!hasCredentials) {
      console.warn(`[ZATCA WARNING] Live ZATCA credentials are missing for reporting invoice ${invoice.code}.`);
      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        rejectionReason: "ZATCA live credentials (ZATCA_CSID / ZATCA_SECRET) are not configured.",
      };
    }

    try {
      console.log(`[ZATCA] Transmitting Simplified Invoice ${invoice.code} to Reporting API: ${gatewayUrl}`);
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
        rejectionReason: !isReported ? (data.validationResults?.errorMessages?.[0]?.message || "ZATCA reporting rejected.") : undefined,
        warningMessages: data.validationResults?.warningMessages?.map((w: any) => w.message),
        errorMessages: data.validationResults?.errorMessages?.map((e: any) => e.message),
      };
    } catch (httpError: any) {
      const errorResponse = httpError.response?.data;
      const errorMsg = errorResponse?.validationResults?.errorMessages?.[0]?.message || httpError.message || "Network error";
      console.error(`[ZATCA ERROR] Reporting API call failed for invoice ${invoice.code}:`, errorMsg);

      return {
        uuid,
        invoiceHash,
        previousInvoiceHash: previousHash,
        qrCode,
        status: "REJECTED",
        rejectionReason: `ZATCA Gateway HTTP Error: ${errorMsg}`,
        errorMessages: errorResponse?.validationResults?.errorMessages?.map((e: any) => e.message) || [errorMsg],
      };
    }
  }
}

export const zatcaProvider: ZatcaProvider = new ConfigurableZatcaProvider();
