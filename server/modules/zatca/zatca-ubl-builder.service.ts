import crypto from 'crypto';
import { create } from 'xmlbuilder2';
import { accountingDate, accountingTime } from '../../lib/accounting-date';

export function roundHalala(val: number): number {
  const num = Number(val) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function escapeXmlText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface InvoiceParty {
  vatRegistrationNumber?: string; // 15 digits starting and ending with 3 (optional for simplified retail customer)
  crn?: string; // Commercial Registration Number (optional for simplified retail customer)
  legalName: string;
  streetName?: string;
  buildingNumber?: string;
  citySubdivisionName?: string;
  cityName?: string;
  postalZone?: string;
  countryCode?: string; // defaults to 'SA'
}

export interface InvoiceItem {
  id: string;
  name: string;
  quantity: number;
  unitCode: string; // e.g., 'PCE', 'MTR', 'DAY'
  unitPrice: number;
  vatRate: number; // 0.15 for 15%
}

export interface DocumentAllowanceCharge {
  chargeIndicator: boolean; // false for discount/allowance, true for surcharge
  allowanceChargeReason: string;
  amount: number;
  taxCategory: string; // 'S'
  taxPercent: number; // 15.0
}

export interface ZatcaInvoicePayload {
  uuid: string;
  invoiceNumber: string;
  issueDate: string; // YYYY-MM-DD
  issueTime: string; // HH:mm:ss
  previousInvoiceHash: string; // Base64 SHA-256
  lineExtensionAmount: number;
  taxExclusiveAmount: number;
  taxInclusiveAmount: number;
  allowanceTotalAmount?: number; // Optional; defaults strictly to 0
  payableAmount: number;
  supplier: InvoiceParty;
  customer: InvoiceParty;
  items: InvoiceItem[];
  allowanceCharges?: DocumentAllowanceCharge[];
  invoiceTypeCode?: string; // e.g. "388" (Tax Invoice), "381" (Credit Note), "383" (Debit Note)
  invoiceSubtype?: string; // "0100000" (Standard B2B) or "0200000" (Simplified B2C)
  qrCodeBase64?: string; // Base64 TLV QR code string
  billingReferenceId?: string; // Original invoice ID if this is a credit/debit note
  originalInvoiceNumber?: string; // Original invoice ID for Credit Note (381) / Debit Note (383) [BR-KSA-51/52]
  signatureValue?: string; // Base64 ECDSA signature
  certificateBase64?: string; // Base64 X.509 Certificate
}

export interface UblInvoiceLineInput {
  id: string;
  name: string;
  quantity: number;
  unitCode?: string;
  unitPrice: number;
  taxCategoryCode?: string; // "S" | "Z" | "E" | "O"
  vatRate?: number; // Default 15% for S, 0% for Z/E/O
  taxExemptionReasonCode?: string | null; // e.g. VATEX-SA-32, VATEX-SA-29
  taxExemptionReason?: string | null;
  lineExtensionAmount?: number;
  taxAmount?: number;
  roundingAmount?: number;
}

export interface UblInvoiceBuilderParams {
  uuid: string;
  code: string;
  issueDate?: string | Date; // YYYY-MM-DD
  issueTime?: string; // HH:mm:ss
  invoiceTypeCode?: string; // Default: "388" ("381" Credit Note, "383" Debit Note)
  billingReferenceId?: string; // Original invoice code for 381/383
  adjustmentReason?: string; // Mandatory BR-KSA-17 reason for 381/383
  previousInvoiceHash?: string; // PIH (base64 or hex)
  qrCodeBase64?: string; // QR code TLV base64
  signatureValue?: string; // Base64 ECDSA signature
  certificateBase64?: string; // Base64 X.509 Certificate
  strictValidation?: boolean; // Reject missing required seller/buyer/line data instead of defaults
  seller: {
    name: string;
    vatNumber: string;
    crNumber?: string;
    street?: string;
    buildingNumber?: string;
    city?: string;
    postalZone?: string;
    countryCode?: string;
  };
  buyer: {
    name: string;
    vatNumber?: string;
    street?: string;
    buildingNumber?: string;
    city?: string;
    postalZone?: string;
    countryCode?: string;
  };
  lines?: UblInvoiceLineInput[];
  baseAmount?: number;
  vatAmount?: number;
  totalWithVat?: number;
}

export interface UblInvoiceBuildResult {
  xml: string;
  invoiceHash: string; // SHA-256 hash in base64
  invoiceHashHex: string; // SHA-256 hash in hex
  uuid: string;
  code: string;
  baseAmount: number;
  vatAmount: number;
  totalWithVat: number;
}

export class ZatcaUblBuilderService {
  /**
   * Helper to build XAdES UBL Extensions envelope
   */
  private buildUblExtensions(doc: any, payload: { signatureValue?: string; certificateBase64?: string }) {
    const ext = doc.ele('ext:UBLExtensions').ele('ext:UBLExtension');
    ext.ele('ext:ExtensionURI').txt('urn:oasis:names:specification:ubl:dsig:enveloped:xades').up();
    const content = ext.ele('ext:ExtensionContent');
    const sigDoc = content.ele('sig:UBLDocumentSignatures', {
      'xmlns:sig': 'urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2',
      'xmlns:sac': 'urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2',
      'xmlns:sbc': 'urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2',
    });

    if (payload.signatureValue) {
      const sigInfo = sigDoc.ele('sac:SignatureInformation');
      sigInfo.ele('cbc:ID').txt('urn:oasis:names:specification:ubl:signature:1').up();
      sigInfo.ele('sbc:ReferencedSignatureID').txt('urn:oasis:names:specification:ubl:signature:Invoice').up();
      const dsSig = sigInfo.ele('ds:Signature', {
        'xmlns:ds': 'http://www.w3.org/2000/09/xmldsig#',
        Id: 'signature',
      });
      dsSig.ele('ds:SignedInfo')
        .ele('ds:CanonicalizationMethod', { Algorithm: 'http://www.w3.org/2006/12/xml-c14n11' }).up()
        .ele('ds:SignatureMethod', { Algorithm: 'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256' }).up()
      .up();
      dsSig.ele('ds:SignatureValue').txt(payload.signatureValue).up();
      if (payload.certificateBase64) {
        dsSig.ele('ds:KeyInfo')
          .ele('ds:X509Data')
            .ele('ds:X509Certificate').txt(payload.certificateBase64).up()
          .up()
        .up();
      }
    }
  }

  /**
   * Builds Standard Tax Invoice (B2B subtype 0100000, code 388/381/383) XML compliant with ZATCA Phase 2
   * using xmlbuilder2. Enforces ZATCA BR-CO-21 / BR-O-01 for AllowanceCharges.
   */
  public buildStandardTaxInvoiceXml(payload: ZatcaInvoicePayload): string {
    if (!payload.supplier?.legalName?.trim() || !payload.supplier?.vatRegistrationNumber?.trim()) {
      throw new Error("ZATCA Compliance Error [BR-KSA-39]: Supplier legalName and vatRegistrationNumber are required.");
    }
    if (!payload.customer?.legalName?.trim() || !payload.customer?.vatRegistrationNumber?.trim()) {
      throw new Error("ZATCA Compliance Error [BR-KSA-40]: Customer legalName and vatRegistrationNumber are required for Standard Tax Invoices.");
    }
    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      throw new Error("ZATCA Compliance Error [BR-16]: An Invoice shall have at least one Invoice line.");
    }

    const doc = create({ version: '1.0', encoding: 'UTF-8' })
      .ele('Invoice', {
        xmlns: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
        'xmlns:cac': 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
        'xmlns:cbc': 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
        'xmlns:ext': 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
      });

    this.buildUblExtensions(doc, payload);

    doc.ele('cbc:ProfileID').txt('reporting:1.0').up()
      .ele('cbc:ID').txt(escapeXmlText(payload.invoiceNumber)).up()
      .ele('cbc:UUID').txt(escapeXmlText(payload.uuid)).up()
      .ele('cbc:IssueDate').txt(escapeXmlText(payload.issueDate)).up()
      .ele('cbc:IssueTime').txt(escapeXmlText(payload.issueTime)).up()
      // Subtype 0100000 = Standard Tax Invoice (B2B)
      .ele('cbc:InvoiceTypeCode', { name: payload.invoiceSubtype || '0100000' }).txt(payload.invoiceTypeCode || '388').up()
      .ele('cbc:DocumentCurrencyCode').txt('SAR').up()
      .ele('cbc:TaxCurrencyCode').txt('SAR').up();

    // Enforce ZATCA Rule BR-KSA-51 / BR-KSA-52: Credit (381) and Debit (383) Notes strictly require original invoice reference
    if (!payload.originalInvoiceNumber && payload.billingReferenceId) {
      payload.originalInvoiceNumber = payload.billingReferenceId;
    }
    if ((payload.invoiceTypeCode === '381' || payload.invoiceTypeCode === '383') && !payload.originalInvoiceNumber?.trim()) {
      throw new Error(`ZATCA Compliance Error [BR-KSA-51]: Credit (381) and Debit (383) Notes strictly require 'originalInvoiceNumber' referencing the adjusted invoice.`);
    }

    // BillingReference for Credit Notes (381) or Debit Notes (383)
    if (payload.originalInvoiceNumber?.trim()) {
      doc.ele('cac:BillingReference')
        .ele('cac:InvoiceDocumentReference')
          .ele('cbc:ID').txt(escapeXmlText(payload.originalInvoiceNumber.trim())).up()
        .up()
      .up();
    }

    // Previous Invoice Hash (PIH)
    doc.ele('cac:AdditionalDocumentReference')
      .ele('cbc:ID').txt('PIH').up()
      .ele('cac:Attachment')
        .ele('cac:EmbeddedDocumentBinaryObject', { mimeCode: 'text/plain' })
        .txt(payload.previousInvoiceHash).up()
      .up()
    .up();

    // Embedded QR Code if provided
    if (payload.qrCodeBase64) {
      doc.ele('cac:AdditionalDocumentReference')
        .ele('cbc:ID').txt('QR').up()
        .ele('cac:Attachment')
          .ele('cac:EmbeddedDocumentBinaryObject', { mimeCode: 'text/plain' })
          .txt(payload.qrCodeBase64).up()
        .up()
      .up();
    }

    // Supplier (AccountingSupplierParty)
    const supplierParty = doc.ele('cac:AccountingSupplierParty').ele('cac:Party');
    if (payload.supplier.crn) {
      supplierParty.ele('cac:PartyIdentification')
        .ele('cbc:ID', { schemeID: 'CRN' }).txt(escapeXmlText(payload.supplier.crn)).up()
      .up();
    }
    const sPostal = supplierParty.ele('cac:PostalAddress');
    sPostal.ele('cbc:StreetName').txt(escapeXmlText(payload.supplier.streetName || '')).up();
    sPostal.ele('cbc:BuildingNumber').txt(escapeXmlText(payload.supplier.buildingNumber || '')).up();
    sPostal.ele('cbc:CitySubdivisionName').txt(escapeXmlText(payload.supplier.citySubdivisionName || '')).up();
    sPostal.ele('cbc:CityName').txt(escapeXmlText(payload.supplier.cityName || '')).up();
    sPostal.ele('cbc:PostalZone').txt(escapeXmlText(payload.supplier.postalZone || '')).up();
    sPostal.ele('cac:Country').ele('cbc:IdentificationCode').txt(escapeXmlText(payload.supplier.countryCode || 'SA')).up().up();
    supplierParty.ele('cac:PartyTaxScheme')
      .ele('cbc:CompanyID').txt(escapeXmlText(payload.supplier.vatRegistrationNumber)).up()
      .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
    .up();
    supplierParty.ele('cac:PartyLegalEntity')
      .ele('cbc:RegistrationName').txt(escapeXmlText(payload.supplier.legalName)).up()
    .up();

    // Customer (AccountingCustomerParty)
    const customerParty = doc.ele('cac:AccountingCustomerParty').ele('cac:Party');
    if (payload.customer.crn) {
      customerParty.ele('cac:PartyIdentification')
        .ele('cbc:ID', { schemeID: 'CRN' }).txt(escapeXmlText(payload.customer.crn)).up()
      .up();
    }
    const cPostal = customerParty.ele('cac:PostalAddress');
    cPostal.ele('cbc:StreetName').txt(escapeXmlText(payload.customer.streetName || '')).up();
    cPostal.ele('cbc:BuildingNumber').txt(escapeXmlText(payload.customer.buildingNumber || '')).up();
    cPostal.ele('cbc:CitySubdivisionName').txt(escapeXmlText(payload.customer.citySubdivisionName || '')).up();
    cPostal.ele('cbc:CityName').txt(escapeXmlText(payload.customer.cityName || '')).up();
    cPostal.ele('cbc:PostalZone').txt(escapeXmlText(payload.customer.postalZone || '')).up();
    cPostal.ele('cac:Country').ele('cbc:IdentificationCode').txt(escapeXmlText(payload.customer.countryCode || 'SA')).up().up();
    if (payload.customer.vatRegistrationNumber) {
      customerParty.ele('cac:PartyTaxScheme')
        .ele('cbc:CompanyID').txt(escapeXmlText(payload.customer.vatRegistrationNumber)).up()
        .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
      .up();
    }
    customerParty.ele('cac:PartyLegalEntity')
      .ele('cbc:RegistrationName').txt(escapeXmlText(payload.customer.legalName)).up()
    .up();

    // Enforce ZATCA BR-CO-21 / BR-O-01: Document-level AllowanceCharges
    const hasAllowanceCharges = Array.isArray(payload.allowanceCharges) && payload.allowanceCharges.length > 0;
    let computedAllowanceTotal = 0;

    if (hasAllowanceCharges) {
      for (const ac of payload.allowanceCharges!) {
        const acAmt = roundHalala(ac.amount);
        computedAllowanceTotal = roundHalala(computedAllowanceTotal + acAmt);
        const acNode = doc.ele('cac:AllowanceCharge');
        acNode.ele('cbc:ChargeIndicator').txt(String(ac.chargeIndicator)).up();
        acNode.ele('cbc:AllowanceChargeReason').txt(escapeXmlText(ac.allowanceChargeReason)).up();
        acNode.ele('cbc:Amount', { currencyID: 'SAR' }).txt(acAmt.toFixed(2)).up();
        acNode.ele('cac:TaxCategory')
          .ele('cbc:ID').txt(ac.taxCategory || 'S').up()
          .ele('cbc:Percent').txt((ac.taxPercent || 15.0).toFixed(2)).up()
          .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
        .up();
      }
    }

    // Tax Total Calculations (ZATCA BR-KSA-DEC-01: sum of halala-rounded line-item VAT amounts)
    const totalVat = roundHalala(
      payload.items.reduce((acc, item) => {
        const lineExtension = roundHalala(item.quantity * item.unitPrice);
        const lineTax = roundHalala(lineExtension * item.vatRate);
        return roundHalala(acc + lineTax);
      }, 0)
    );
    const taxExclusiveAmt = roundHalala(payload.taxExclusiveAmount);
    const lineExtAmt = roundHalala(payload.lineExtensionAmount);
    const taxInclusiveAmt = roundHalala(payload.taxInclusiveAmount);
    const payableAmt = roundHalala(payload.payableAmount);

    const taxTotal = doc.ele('cac:TaxTotal');
    taxTotal.ele('cbc:TaxAmount', { currencyID: 'SAR' }).txt(totalVat.toFixed(2)).up();
    const taxSubtotal = taxTotal.ele('cac:TaxSubtotal');
    taxSubtotal.ele('cbc:TaxableAmount', { currencyID: 'SAR' }).txt(taxExclusiveAmt.toFixed(2)).up();
    taxSubtotal.ele('cbc:TaxAmount', { currencyID: 'SAR' }).txt(totalVat.toFixed(2)).up();
    taxSubtotal.ele('cac:TaxCategory')
      .ele('cbc:ID').txt('S').up()
      .ele('cbc:Percent').txt('15.00').up()
      .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
    .up();

    // Legal Monetary Total
    const finalAllowanceTotal = hasAllowanceCharges
      ? roundHalala(payload.allowanceTotalAmount ?? computedAllowanceTotal)
      : 0.0;

    const monetaryTotal = doc.ele('cac:LegalMonetaryTotal');
    monetaryTotal.ele('cbc:LineExtensionAmount', { currencyID: 'SAR' }).txt(lineExtAmt.toFixed(2)).up();
    monetaryTotal.ele('cbc:TaxExclusiveAmount', { currencyID: 'SAR' }).txt(taxExclusiveAmt.toFixed(2)).up();
    monetaryTotal.ele('cbc:TaxInclusiveAmount', { currencyID: 'SAR' }).txt(taxInclusiveAmt.toFixed(2)).up();
    monetaryTotal.ele('cbc:AllowanceTotalAmount', { currencyID: 'SAR' }).txt(finalAllowanceTotal.toFixed(2)).up();
    monetaryTotal.ele('cbc:PayableAmount', { currencyID: 'SAR' }).txt(payableAmt.toFixed(2)).up();

    // Invoice Lines
    payload.items.forEach((item, index) => {
      const lineExtension = roundHalala(item.quantity * item.unitPrice);
      const lineTax = roundHalala(lineExtension * item.vatRate);
      const lineRounding = roundHalala(lineExtension + lineTax);

      const line = doc.ele('cac:InvoiceLine');
      line.ele('cbc:ID').txt(String(index + 1)).up();
      line.ele('cbc:InvoicedQuantity', { unitCode: item.unitCode || 'PCE' }).txt(item.quantity.toFixed(2)).up();
      line.ele('cbc:LineExtensionAmount', { currencyID: 'SAR' }).txt(lineExtension.toFixed(2)).up();

      const lineTaxTotal = line.ele('cac:TaxTotal');
      lineTaxTotal.ele('cbc:TaxAmount', { currencyID: 'SAR' }).txt(lineTax.toFixed(2)).up();
      lineTaxTotal.ele('cbc:RoundingAmount', { currencyID: 'SAR' }).txt(lineRounding.toFixed(2)).up();

      const itemEle = line.ele('cac:Item');
      itemEle.ele('cbc:Name').txt(escapeXmlText(item.name)).up();
      itemEle.ele('cac:ClassifiedTaxCategory')
        .ele('cbc:ID').txt('S').up()
        .ele('cbc:Percent').txt(((item.vatRate ?? 0.15) * 100).toFixed(2)).up()
        .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
      .up();

      line.ele('cac:Price')
        .ele('cbc:PriceAmount', { currencyID: 'SAR' }).txt(roundHalala(item.unitPrice).toFixed(2)).up()
      .up();
    });

    return doc.end({ prettyPrint: true });
  }

  /**
   * Builds Simplified Tax Invoice (B2C subtype 0200000, code 388/381/383) XML compliant with ZATCA Phase 2.
   * Includes mandatory QR code reference in cac:AdditionalDocumentReference.
   */
  public buildSimplifiedTaxInvoiceXml(payload: ZatcaInvoicePayload): string {
    if (!payload.supplier?.legalName?.trim() || !payload.supplier?.vatRegistrationNumber?.trim()) {
      throw new Error("ZATCA Compliance Error [BR-KSA-39]: Supplier legalName and vatRegistrationNumber are required.");
    }
    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      throw new Error("ZATCA Compliance Error [BR-16]: An Invoice shall have at least one Invoice line.");
    }

    const doc = create({ version: '1.0', encoding: 'UTF-8' })
      .ele('Invoice', {
        xmlns: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
        'xmlns:cac': 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
        'xmlns:cbc': 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
        'xmlns:ext': 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
      });

    this.buildUblExtensions(doc, payload);

    doc.ele('cbc:ProfileID').txt('reporting:1.0').up()
      .ele('cbc:ID').txt(escapeXmlText(payload.invoiceNumber)).up()
      .ele('cbc:UUID').txt(escapeXmlText(payload.uuid)).up()
      .ele('cbc:IssueDate').txt(escapeXmlText(payload.issueDate)).up()
      .ele('cbc:IssueTime').txt(escapeXmlText(payload.issueTime)).up()
      // Subtype 0200000 = Simplified Tax Invoice (B2C)
      .ele('cbc:InvoiceTypeCode', { name: '0200000' }).txt(payload.invoiceTypeCode || '388').up()
      .ele('cbc:DocumentCurrencyCode').txt('SAR').up()
      .ele('cbc:TaxCurrencyCode').txt('SAR').up();

    // Enforce ZATCA Rule BR-KSA-51 / BR-KSA-52: Credit (381) and Debit (383) Notes strictly require original invoice reference
    if (!payload.originalInvoiceNumber && payload.billingReferenceId) {
      payload.originalInvoiceNumber = payload.billingReferenceId;
    }
    if ((payload.invoiceTypeCode === '381' || payload.invoiceTypeCode === '383') && !payload.originalInvoiceNumber?.trim()) {
      throw new Error(`ZATCA Compliance Error [BR-KSA-51]: Credit (381) and Debit (383) Notes strictly require 'originalInvoiceNumber' referencing the adjusted invoice.`);
    }

    // BillingReference for Credit Notes (381) or Debit Notes (383)
    if (payload.originalInvoiceNumber?.trim()) {
      doc.ele('cac:BillingReference')
        .ele('cac:InvoiceDocumentReference')
          .ele('cbc:ID').txt(escapeXmlText(payload.originalInvoiceNumber.trim())).up()
        .up()
      .up();
    }

    // Previous Invoice Hash (PIH)
    doc.ele('cac:AdditionalDocumentReference')
      .ele('cbc:ID').txt('PIH').up()
      .ele('cac:Attachment')
        .ele('cac:EmbeddedDocumentBinaryObject', { mimeCode: 'text/plain' })
        .txt(payload.previousInvoiceHash).up()
      .up()
    .up();

    // Mandatory QR code attachment in Simplified Tax Invoices
    if (payload.qrCodeBase64) {
      doc.ele('cac:AdditionalDocumentReference')
        .ele('cbc:ID').txt('QR').up()
        .ele('cac:Attachment')
          .ele('cac:EmbeddedDocumentBinaryObject', { mimeCode: 'text/plain' })
          .txt(payload.qrCodeBase64).up()
        .up()
      .up();
    }

    // Supplier (AccountingSupplierParty)
    const supplierParty = doc.ele('cac:AccountingSupplierParty').ele('cac:Party');
    if (payload.supplier.crn) {
      supplierParty.ele('cac:PartyIdentification')
        .ele('cbc:ID', { schemeID: 'CRN' }).txt(escapeXmlText(payload.supplier.crn)).up()
      .up();
    }
    const sPostal = supplierParty.ele('cac:PostalAddress');
    sPostal.ele('cbc:StreetName').txt(escapeXmlText(payload.supplier.streetName || '')).up();
    sPostal.ele('cbc:BuildingNumber').txt(escapeXmlText(payload.supplier.buildingNumber || '')).up();
    sPostal.ele('cbc:CitySubdivisionName').txt(escapeXmlText(payload.supplier.citySubdivisionName || '')).up();
    sPostal.ele('cbc:CityName').txt(escapeXmlText(payload.supplier.cityName || '')).up();
    sPostal.ele('cbc:PostalZone').txt(escapeXmlText(payload.supplier.postalZone || '')).up();
    sPostal.ele('cac:Country').ele('cbc:IdentificationCode').txt(escapeXmlText(payload.supplier.countryCode || 'SA')).up().up();
    supplierParty.ele('cac:PartyTaxScheme')
      .ele('cbc:CompanyID').txt(escapeXmlText(payload.supplier.vatRegistrationNumber)).up()
      .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
    .up();
    supplierParty.ele('cac:PartyLegalEntity')
      .ele('cbc:RegistrationName').txt(escapeXmlText(payload.supplier.legalName)).up()
    .up();

    // Customer (AccountingCustomerParty) - Minimal/Consumer
    const customerParty = doc.ele('cac:AccountingCustomerParty').ele('cac:Party');
    if (payload.customer?.legalName) {
      customerParty.ele('cac:PartyLegalEntity')
        .ele('cbc:RegistrationName').txt(escapeXmlText(payload.customer.legalName)).up()
      .up();
    }

    // Allowance Charges
    const hasAllowanceCharges = Array.isArray(payload.allowanceCharges) && payload.allowanceCharges.length > 0;
    let computedAllowanceTotal = 0;

    if (hasAllowanceCharges) {
      for (const ac of payload.allowanceCharges!) {
        const acAmt = roundHalala(ac.amount);
        computedAllowanceTotal = roundHalala(computedAllowanceTotal + acAmt);
        const acNode = doc.ele('cac:AllowanceCharge');
        acNode.ele('cbc:ChargeIndicator').txt(String(ac.chargeIndicator)).up();
        acNode.ele('cbc:AllowanceChargeReason').txt(escapeXmlText(ac.allowanceChargeReason)).up();
        acNode.ele('cbc:Amount', { currencyID: 'SAR' }).txt(acAmt.toFixed(2)).up();
        acNode.ele('cac:TaxCategory')
          .ele('cbc:ID').txt(ac.taxCategory || 'S').up()
          .ele('cbc:Percent').txt((ac.taxPercent || 15.0).toFixed(2)).up()
          .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
        .up();
      }
    }

    // Tax Total Calculations (ZATCA BR-KSA-DEC-01: sum of halala-rounded line-item VAT amounts)
    const totalVat = roundHalala(
      payload.items.reduce((acc, item) => {
        const lineExtension = roundHalala(item.quantity * item.unitPrice);
        const lineTax = roundHalala(lineExtension * item.vatRate);
        return roundHalala(acc + lineTax);
      }, 0)
    );
    const taxExclusiveAmt = roundHalala(payload.taxExclusiveAmount);
    const lineExtAmt = roundHalala(payload.lineExtensionAmount);
    const taxInclusiveAmt = roundHalala(payload.taxInclusiveAmount);
    const payableAmt = roundHalala(payload.payableAmount);

    const taxTotal = doc.ele('cac:TaxTotal');
    taxTotal.ele('cbc:TaxAmount', { currencyID: 'SAR' }).txt(totalVat.toFixed(2)).up();
    const taxSubtotal = taxTotal.ele('cac:TaxSubtotal');
    taxSubtotal.ele('cbc:TaxableAmount', { currencyID: 'SAR' }).txt(taxExclusiveAmt.toFixed(2)).up();
    taxSubtotal.ele('cbc:TaxAmount', { currencyID: 'SAR' }).txt(totalVat.toFixed(2)).up();
    taxSubtotal.ele('cac:TaxCategory')
      .ele('cbc:ID').txt('S').up()
      .ele('cbc:Percent').txt('15.00').up()
      .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
    .up();

    // Legal Monetary Total
    const finalAllowanceTotal = hasAllowanceCharges
      ? roundHalala(payload.allowanceTotalAmount ?? computedAllowanceTotal)
      : 0.0;

    const monetaryTotal = doc.ele('cac:LegalMonetaryTotal');
    monetaryTotal.ele('cbc:LineExtensionAmount', { currencyID: 'SAR' }).txt(lineExtAmt.toFixed(2)).up();
    monetaryTotal.ele('cbc:TaxExclusiveAmount', { currencyID: 'SAR' }).txt(taxExclusiveAmt.toFixed(2)).up();
    monetaryTotal.ele('cbc:TaxInclusiveAmount', { currencyID: 'SAR' }).txt(taxInclusiveAmt.toFixed(2)).up();
    monetaryTotal.ele('cbc:AllowanceTotalAmount', { currencyID: 'SAR' }).txt(finalAllowanceTotal.toFixed(2)).up();
    monetaryTotal.ele('cbc:PayableAmount', { currencyID: 'SAR' }).txt(payableAmt.toFixed(2)).up();

    // Invoice Lines
    payload.items.forEach((item, index) => {
      const lineExtension = roundHalala(item.quantity * item.unitPrice);
      const lineTax = roundHalala(lineExtension * item.vatRate);
      const lineRounding = roundHalala(lineExtension + lineTax);

      const line = doc.ele('cac:InvoiceLine');
      line.ele('cbc:ID').txt(String(index + 1)).up();
      line.ele('cbc:InvoicedQuantity', { unitCode: item.unitCode || 'PCE' }).txt(item.quantity.toFixed(2)).up();
      line.ele('cbc:LineExtensionAmount', { currencyID: 'SAR' }).txt(lineExtension.toFixed(2)).up();

      const lineTaxTotal = line.ele('cac:TaxTotal');
      lineTaxTotal.ele('cbc:TaxAmount', { currencyID: 'SAR' }).txt(lineTax.toFixed(2)).up();
      lineTaxTotal.ele('cbc:RoundingAmount', { currencyID: 'SAR' }).txt(lineRounding.toFixed(2)).up();

      const itemEle = line.ele('cac:Item');
      itemEle.ele('cbc:Name').txt(escapeXmlText(item.name)).up();
      itemEle.ele('cac:ClassifiedTaxCategory')
        .ele('cbc:ID').txt('S').up()
        .ele('cbc:Percent').txt(((item.vatRate ?? 0.15) * 100).toFixed(2)).up()
        .ele('cac:TaxScheme').ele('cbc:ID').txt('VAT').up().up()
      .up();

      line.ele('cac:Price')
        .ele('cbc:PriceAmount', { currencyID: 'SAR' }).txt(roundHalala(item.unitPrice).toFixed(2)).up()
      .up();
    });

    return doc.end({ prettyPrint: true });
  }

  /**
   * Static helper for buildStandardTaxInvoiceXml
   */
  public static buildStandardTaxInvoiceXml(payload: ZatcaInvoicePayload): string {
    const service = new ZatcaUblBuilderService();
    return service.buildStandardTaxInvoiceXml(payload);
  }

  /**
   * Static helper for buildSimplifiedTaxInvoiceXml
   */
  public static buildSimplifiedTaxInvoiceXml(payload: ZatcaInvoicePayload): string {
    const service = new ZatcaUblBuilderService();
    return service.buildSimplifiedTaxInvoiceXml(payload);
  }

  /**
   * Helper function to safely escape free-text inputs for XML serialization
   */
  public static escapeXmlText(value: string | null | undefined): string {
    return escapeXmlText(value);
  }

  /**
   * Generates SHA-256 hash of invoice XML
   */
  public static hashInvoiceXml(xml: string): { hashBase64: string; hashHex: string } {
    const hash = crypto.createHash('sha256').update(xml, 'utf-8').digest();
    return {
      hashBase64: hash.toString('base64'),
      hashHex: hash.toString('hex'),
    };
  }

  /**
   * Consolidated UBL 2.1 XML builder with full XML character escaping, halala rounding,
   * XAdES signature envelope, and strict registration/address/line-item validation.
   */
  public static buildInvoiceXml(params: UblInvoiceBuilderParams & { invoiceSubtype?: string; lineDescription?: string; icv?: number | string }): UblInvoiceBuildResult {
    const uuid = params.uuid || crypto.randomUUID();
    const code = params.code;
    const now = new Date();

    const issueDate = params.issueDate
      ? typeof params.issueDate === "string"
        ? params.issueDate
        : accountingDate(params.issueDate)
      : accountingDate(now);

    const issueTime =
      params.issueTime ||
      (params.issueDate instanceof Date ? accountingTime(params.issueDate) : accountingTime(now));
    const invoiceTypeCode = params.invoiceTypeCode || "388";
    const invoiceSubtype = params.invoiceSubtype || "0100000";
    const icv = params.icv !== undefined && params.icv !== null ? String(params.icv) : "1";
    const pih = params.previousInvoiceHash || "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjAzZTk4ZmEzMDc0NzgwMQ==";
    const qr = params.qrCodeBase64 || "";

    if (!params.seller?.name?.trim()) {
      throw new Error("ZATCA Compliance Error [BR-KSA-39]: Seller registration name is required.");
    }
    if (!params.seller?.vatNumber?.trim()) {
      throw new Error("ZATCA Compliance Error [BR-KSA-39]: Seller VAT registration number is required.");
    }
    if (!params.buyer?.name?.trim()) {
      throw new Error("ZATCA Compliance Error [BR-KSA-40]: Buyer registration name is required.");
    }
    if (invoiceSubtype === "0100000" && !params.buyer?.vatNumber?.trim()) {
      throw new Error("ZATCA Compliance Error [BR-KSA-40]: Buyer VAT registration number is required for Standard B2B Tax Invoices.");
    }

    if (params.strictValidation) {
      if (!params.seller.street?.trim() || !params.seller.city?.trim()) {
        throw new Error("ZATCA Compliance Error [BR-KSA-09]: Seller street and city address fields are required.");
      }
      if (invoiceSubtype === "0100000" && (!params.buyer.street?.trim() || !params.buyer.city?.trim())) {
        throw new Error("ZATCA Compliance Error [BR-KSA-10]: Buyer street and city address fields are required for Standard B2B Tax Invoices.");
      }
      if (!params.lines || params.lines.length === 0) {
        throw new Error("ZATCA Compliance Error [BR-16]: Authoritative invoice line items are required.");
      }
    }

    let baseAmount = params.baseAmount;
    let vatAmount = params.vatAmount;
    let totalWithVat = params.totalWithVat;

    const lines: UblInvoiceLineInput[] = params.lines && params.lines.length > 0
      ? params.lines
      : [
          {
            id: "1",
            name: (params as any).lineDescription || "Contracting Services & Supply",
            quantity: 1,
            unitCode: "PCE",
            unitPrice: baseAmount || 1000,
            vatRate: 0.15,
            lineExtensionAmount: baseAmount || 1000,
          },
        ];

    // Use exactly the same authoritative net/tax amounts in headers and lines.
    // Persisted discounted lines must not be validated against the gross price.
    const lineAmounts = lines.map((line) => {
      const net = roundHalala(line.lineExtensionAmount ?? (line.quantity * line.unitPrice));
      const category = String(line.taxCategoryCode || ((line.vatRate ?? 0.15) === 0 ? "Z" : "S")).toUpperCase();
      const rate = ["Z", "E", "O"].includes(category) ? 0 : (line.vatRate ?? 0.15);
      const expectedTax = roundHalala(net * rate);
      const tax = roundHalala(line.taxAmount ?? expectedTax);
      if (![line.quantity, line.unitPrice, line.lineExtensionAmount ?? 0, line.taxAmount ?? 0].every(Number.isFinite)) {
        throw new Error("ZATCA Compliance Error: Invoice line amounts must be finite numbers.");
      }
      if (!Number.isFinite(rate) || Math.abs(tax - expectedTax) > 0.01) {
        throw new Error("ZATCA Compliance Error: Invoice line tax does not match its net amount and VAT rate.");
      }
      return { net, tax, adjustment: roundHalala(line.quantity * line.unitPrice - net) };
    });
    const computedNetFromLines = roundHalala(lineAmounts.reduce((sum, line) => sum + line.net, 0));
    const computedVatFromLines = roundHalala(lineAmounts.reduce((sum, line) => sum + line.tax, 0));

    if (baseAmount === undefined) {
      baseAmount = computedNetFromLines;
    } else {
      baseAmount = roundHalala(baseAmount);
      if (params.lines && params.lines.length > 0 && Math.abs(computedNetFromLines - baseAmount) > 0.01) {
        throw new Error(
          `ZATCA Compliance Error [BR-CO-10]: Sum of invoice line net amounts (${computedNetFromLines.toFixed(2)}) does not match invoice net total (${baseAmount.toFixed(2)}).`
        );
      }
    }

    if (vatAmount === undefined) {
      vatAmount = computedVatFromLines;
    } else {
      vatAmount = roundHalala(vatAmount);
      if (params.lines && params.lines.length > 0 && Math.abs(computedVatFromLines - vatAmount) > 0.01) {
        throw new Error(
          `ZATCA Compliance Error [BR-CO-14]: Sum of invoice line VAT amounts (${computedVatFromLines.toFixed(2)}) does not match invoice VAT total (${vatAmount.toFixed(2)}).`
        );
      }
    }

    if (totalWithVat === undefined) {
      totalWithVat = roundHalala(baseAmount + vatAmount);
    } else {
      totalWithVat = roundHalala(totalWithVat);
      if (Math.abs(roundHalala(baseAmount + vatAmount) - totalWithVat) > 0.01) {
        throw new Error(
          `ZATCA Compliance Error [BR-CO-15]: Invoice gross total (${totalWithVat.toFixed(2)}) does not equal net (${baseAmount.toFixed(2)}) + VAT (${vatAmount.toFixed(2)}).`
        );
      }
    }

    const seller = {
      name: escapeXmlText(params.seller.name.trim()),
      vatNumber: escapeXmlText(params.seller.vatNumber.trim()),
      crNumber: escapeXmlText(params.seller.crNumber?.trim() || ""),
      street: escapeXmlText(params.seller.street?.trim() || ""),
      buildingNumber: escapeXmlText(params.seller.buildingNumber?.trim() || ""),
      city: escapeXmlText(params.seller.city?.trim() || ""),
      postalZone: escapeXmlText(params.seller.postalZone?.trim() || ""),
      countryCode: escapeXmlText(params.seller.countryCode?.trim() || "SA"),
    };

    const buyer = {
      name: escapeXmlText(params.buyer.name.trim()),
      vatNumber: escapeXmlText(params.buyer.vatNumber?.trim() || ""),
      street: escapeXmlText(params.buyer.street?.trim() || ""),
      buildingNumber: escapeXmlText(params.buyer.buildingNumber?.trim() || ""),
      city: escapeXmlText(params.buyer.city?.trim() || ""),
      postalZone: escapeXmlText(params.buyer.postalZone?.trim() || ""),
      countryCode: escapeXmlText(params.buyer.countryCode?.trim() || "SA"),
    };

    const ublExtensionsXml = params.signatureValue
      ? `
    <ext:UBLExtensions>
        <ext:UBLExtension>
            <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>
            <ext:ExtensionContent>
                <sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2"
                                           xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2"
                                           xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">
                    <sac:SignatureInformation>
                        <cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>
                        <sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>
                        <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Id="signature">
                            <ds:SignedInfo>
                                <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>
                                <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"/>
                            </ds:SignedInfo>
                            <ds:SignatureValue>${escapeXmlText(params.signatureValue)}</ds:SignatureValue>${
                              params.certificateBase64
                                ? `
                            <ds:KeyInfo>
                                <ds:X509Data>
                                    <ds:X509Certificate>${escapeXmlText(params.certificateBase64)}</ds:X509Certificate>
                                </ds:X509Data>
                            </ds:KeyInfo>`
                                : ""
                            }
                        </ds:Signature>
                    </sac:SignatureInformation>
                </sig:UBLDocumentSignatures>
            </ext:ExtensionContent>
        </ext:UBLExtension>
    </ext:UBLExtensions>`
      : "";

    // Group tax subtotals by (taxCategoryCode, vatRate, taxExemptionReasonCode) for ZATCA multi-category compliance
    const taxGroups = new Map<string, {
      category: string;
      percent: number;
      taxableAmount: number;
      taxAmount: number;
      exemptionCode?: string;
      exemptionReason?: string;
    }>();

    const xmlLines = lines
      .map((line, idx) => {
        const cat = String(line.taxCategoryCode || ((line.vatRate ?? 0.15) === 0 ? "Z" : "S")).toUpperCase();
        const validCat = ["S", "Z", "E", "O"].includes(cat) ? cat : "S";
        const rate = validCat === "S" ? (line.vatRate ?? 0.15) : 0;
        const unitCode = escapeXmlText(line.unitCode || "PCE");
        const { net: lineExt, tax: lineTax, adjustment } = lineAmounts[idx];
        const allowanceXml = adjustment === 0 ? "" : `
        <cac:AllowanceCharge>
            <cbc:ChargeIndicator>${adjustment < 0}</cbc:ChargeIndicator>
            <cbc:AllowanceChargeReason>${adjustment > 0 ? "Line discount" : "Line charge"}</cbc:AllowanceChargeReason>
            <cbc:Amount currencyID="SAR">${Math.abs(adjustment).toFixed(2)}</cbc:Amount>
        </cac:AllowanceCharge>`;
        const lineRounding = roundHalala(lineExt + lineTax);

        const grpKey = `${validCat}|${(rate * 100).toFixed(2)}|${line.taxExemptionReasonCode || ""}`;
        const existingGrp = taxGroups.get(grpKey);
        if (existingGrp) {
          existingGrp.taxableAmount = roundHalala(existingGrp.taxableAmount + lineExt);
          existingGrp.taxAmount = roundHalala(existingGrp.taxAmount + lineTax);
        } else {
          taxGroups.set(grpKey, {
            category: validCat,
            percent: Number((rate * 100).toFixed(2)),
            taxableAmount: lineExt,
            taxAmount: lineTax,
            exemptionCode: line.taxExemptionReasonCode || (validCat === "Z" ? "VATEX-SA-32" : validCat === "E" ? "VATEX-SA-29" : validCat === "O" ? "VATEX-SA-OOS" : undefined),
            exemptionReason: line.taxExemptionReason || (validCat !== "S" ? "Statutory KSA VAT Category Exemption" : undefined),
          });
        }

        return `
    <cac:InvoiceLine>
        <cbc:ID>${escapeXmlText(String(line.id || idx + 1))}</cbc:ID>
        <cbc:InvoicedQuantity unitCode="${unitCode}">${line.quantity.toFixed(2)}</cbc:InvoicedQuantity>
        <cbc:LineExtensionAmount currencyID="SAR">${lineExt.toFixed(2)}</cbc:LineExtensionAmount>${allowanceXml}
        <cac:TaxTotal>
            <cbc:TaxAmount currencyID="SAR">${lineTax.toFixed(2)}</cbc:TaxAmount>
            <cbc:RoundingAmount currencyID="SAR">${lineRounding.toFixed(2)}</cbc:RoundingAmount>
        </cac:TaxTotal>
        <cac:Item>
            <cbc:Name>${escapeXmlText(line.name)}</cbc:Name>
            <cac:ClassifiedTaxCategory>
                <cbc:ID>${escapeXmlText(validCat)}</cbc:ID>
                <cbc:Percent>${(rate * 100).toFixed(2)}</cbc:Percent>
                <cac:TaxScheme>
                    <cbc:ID>VAT</cbc:ID>
                </cac:TaxScheme>
            </cac:ClassifiedTaxCategory>
        </cac:Item>
        <cac:Price>
            <cbc:PriceAmount currencyID="SAR">${roundHalala(line.unitPrice).toFixed(2)}</cbc:PriceAmount>
        </cac:Price>
    </cac:InvoiceLine>`;
      })
      .join("");

    const taxSubtotalsXml = Array.from(taxGroups.values())
      .map((grp) => `
        <cac:TaxSubtotal>
            <cbc:TaxableAmount currencyID="SAR">${grp.taxableAmount.toFixed(2)}</cbc:TaxableAmount>
            <cbc:TaxAmount currencyID="SAR">${grp.taxAmount.toFixed(2)}</cbc:TaxAmount>
            <cac:TaxCategory>
                <cbc:ID>${escapeXmlText(grp.category)}</cbc:ID>
                <cbc:Percent>${grp.percent.toFixed(2)}</cbc:Percent>${
                  grp.category !== "S" && grp.exemptionCode
                    ? `
                <cbc:TaxExemptionReasonCode>${escapeXmlText(grp.exemptionCode)}</cbc:TaxExemptionReasonCode>
                <cbc:TaxExemptionReason>${escapeXmlText(grp.exemptionReason || "Statutory Exemption")}</cbc:TaxExemptionReason>`
                    : ""
                }
                <cac:TaxScheme>
                    <cbc:ID>VAT</cbc:ID>
                </cac:TaxScheme>
            </cac:TaxCategory>
        </cac:TaxSubtotal>`)
      .join("");

    const billingReferenceXml =
      (invoiceTypeCode === "381" || invoiceTypeCode === "383") && params.billingReferenceId
        ? `
    <cac:BillingReference>
        <cac:InvoiceDocumentReference>
            <cbc:ID>${escapeXmlText(params.billingReferenceId)}</cbc:ID>
        </cac:InvoiceDocumentReference>
    </cac:BillingReference>`
        : "";

    const paymentMeansXml =
      (invoiceTypeCode === "381" || invoiceTypeCode === "383") && params.adjustmentReason
        ? `
    <cac:PaymentMeans>
        <cbc:PaymentMeansCode>30</cbc:PaymentMeansCode>
        <cbc:InstructionNote>${escapeXmlText(params.adjustmentReason)}</cbc:InstructionNote>
    </cac:PaymentMeans>`
        : "";

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
         xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">${ublExtensionsXml}
    <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
    <cbc:ID>${escapeXmlText(code)}</cbc:ID>
    <cbc:UUID>${escapeXmlText(uuid)}</cbc:UUID>
    <cbc:IssueDate>${escapeXmlText(issueDate)}</cbc:IssueDate>
    <cbc:IssueTime>${escapeXmlText(issueTime)}</cbc:IssueTime>
    <cbc:InvoiceTypeCode name="${escapeXmlText(invoiceSubtype)}">${escapeXmlText(invoiceTypeCode)}</cbc:InvoiceTypeCode>
    <cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>
    <cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>${billingReferenceXml}
    <cac:AdditionalDocumentReference>
        <cbc:ID>ICV</cbc:ID>
        <cbc:UUID>${escapeXmlText(icv)}</cbc:UUID>
    </cac:AdditionalDocumentReference>
    <cac:AdditionalDocumentReference>
        <cbc:ID>PIH</cbc:ID>
        <cac:Attachment>
            <cac:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXmlText(pih)}</cac:EmbeddedDocumentBinaryObject>
        </cac:Attachment>
    </cac:AdditionalDocumentReference>
    <cac:AdditionalDocumentReference>
        <cbc:ID>QR</cbc:ID>
        <cac:Attachment>
            <cac:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXmlText(qr)}</cac:EmbeddedDocumentBinaryObject>
        </cac:Attachment>
    </cac:AdditionalDocumentReference>
    <cac:AccountingSupplierParty>
        <cac:Party>
            <cac:PartyIdentification>
                <cbc:ID schemeID="CRN">${seller.crNumber}</cbc:ID>
            </cac:PartyIdentification>
            <cac:PostalAddress>
                <cbc:StreetName>${seller.street}</cbc:StreetName>
                <cbc:BuildingNumber>${seller.buildingNumber}</cbc:BuildingNumber>
                <cbc:CityName>${seller.city}</cbc:CityName>
                <cbc:PostalZone>${seller.postalZone}</cbc:PostalZone>
                <cac:Country>
                    <cbc:IdentificationCode>${seller.countryCode}</cbc:IdentificationCode>
                </cac:Country>
            </cac:PostalAddress>
            <cac:PartyTaxScheme>
                <cbc:CompanyID>${seller.vatNumber}</cbc:CompanyID>
                <cac:TaxScheme>
                    <cbc:ID>VAT</cbc:ID>
                </cac:TaxScheme>
            </cac:PartyTaxScheme>
            <cac:PartyLegalEntity>
                <cbc:RegistrationName>${seller.name}</cbc:RegistrationName>
            </cac:PartyLegalEntity>
        </cac:Party>
    </cac:AccountingSupplierParty>
    <cac:AccountingCustomerParty>
        <cac:Party>
            <cac:PostalAddress>
                <cbc:StreetName>${buyer.street}</cbc:StreetName>
                <cbc:BuildingNumber>${buyer.buildingNumber}</cbc:BuildingNumber>
                <cbc:CityName>${buyer.city}</cbc:CityName>
                <cbc:PostalZone>${buyer.postalZone}</cbc:PostalZone>
                <cac:Country>
                    <cbc:IdentificationCode>${buyer.countryCode}</cbc:IdentificationCode>
                </cac:Country>
            </cac:PostalAddress>
            <cac:PartyTaxScheme>
                <cbc:CompanyID>${buyer.vatNumber}</cbc:CompanyID>
                <cac:TaxScheme>
                    <cbc:ID>VAT</cbc:ID>
                </cac:TaxScheme>
            </cac:PartyTaxScheme>
            <cac:PartyLegalEntity>
                <cbc:RegistrationName>${buyer.name}</cbc:RegistrationName>
            </cac:PartyLegalEntity>
        </cac:Party>
    </cac:AccountingCustomerParty>${paymentMeansXml}
    <cac:TaxTotal>
        <cbc:TaxAmount currencyID="SAR">${vatAmount.toFixed(2)}</cbc:TaxAmount>${taxSubtotalsXml}
    </cac:TaxTotal>
    <cac:LegalMonetaryTotal>
        <cbc:LineExtensionAmount currencyID="SAR">${baseAmount.toFixed(2)}</cbc:LineExtensionAmount>
        <cbc:TaxExclusiveAmount currencyID="SAR">${baseAmount.toFixed(2)}</cbc:TaxExclusiveAmount>
        <cbc:TaxInclusiveAmount currencyID="SAR">${totalWithVat.toFixed(2)}</cbc:TaxInclusiveAmount>
        <cbc:PayableAmount currencyID="SAR">${totalWithVat.toFixed(2)}</cbc:PayableAmount>
    </cac:LegalMonetaryTotal>${xmlLines}
</Invoice>`.trim();

    const hashBuffer = crypto.createHash("sha256").update(xml, "utf-8").digest();
    const invoiceHash = hashBuffer.toString("base64");
    const invoiceHashHex = hashBuffer.toString("hex");

    return {
      xml,
      invoiceHash,
      invoiceHashHex,
      uuid,
      code,
      baseAmount,
      vatAmount,
      totalWithVat,
    };
  }
}
