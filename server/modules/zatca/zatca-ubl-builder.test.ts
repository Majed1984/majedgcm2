import { describe, it, expect } from "vitest";
import {
  ZatcaUblBuilderService,
  ZatcaInvoicePayload,
  escapeXmlText,
} from "./zatca-ubl-builder.service";

describe("ZatcaUblBuilderService (xmlbuilder2 Standard Tax Invoice)", () => {
  const samplePayload: ZatcaInvoicePayload = {
    uuid: "a1b2c3d4-e5f6-4a7b-8c9d-0123456789ab",
    invoiceNumber: "INV-2026-YNB-0099",
    issueDate: "2026-11-02",
    issueTime: "10:15:30",
    previousInvoiceHash: "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjhhZTU5ZjMzNWYwNzU0Zg==",
    lineExtensionAmount: 10000.0,
    taxExclusiveAmount: 10000.0,
    taxInclusiveAmount: 11500.0,
    payableAmount: 11500.0,
    supplier: {
      vatRegistrationNumber: "300000000000003",
      crn: "4030000000",
      legalName: "Gulf Contracting & Manpower Co. (AMOAGC)",
      streetName: "King Abdulaziz Road",
      buildingNumber: "1234",
      citySubdivisionName: "Industrial Area",
      cityName: "Yanbu Al-Sinaiyah",
      postalZone: "46452",
    },
    customer: {
      vatRegistrationNumber: "311111111111113",
      crn: "4030111111",
      legalName: "Saudi Aramco Yanbu Refinery",
      streetName: "Refinery Avenue",
      buildingNumber: "5678",
      citySubdivisionName: "Royal Commission Sector",
      cityName: "Yanbu",
      postalZone: "46451",
    },
    items: [
      {
        id: "1",
        name: "Civil Engineering Supervision & Site Preparation",
        quantity: 1,
        unitCode: "PCE",
        unitPrice: 10000.0,
        vatRate: 0.15,
      },
    ],
  };

  it("builds a valid Standard Tax Invoice XML with ZATCA Phase 2 schema elements", () => {
    const builder = new ZatcaUblBuilderService();
    const xml = builder.buildStandardTaxInvoiceXml(samplePayload);

    // Verify XML structure and namespaces
    expect(xml).toContain('xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"');
    expect(xml).toContain('xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"');
    expect(xml).toContain('xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"');
    expect(xml).toContain('xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"');

    // Verify Enveloped Signature UBL Extensions
    expect(xml).toContain("<ext:UBLExtensions>");
    expect(xml).toContain("urn:oasis:names:specification:ubl:dsig:enveloped:xades");
    expect(xml).toContain("sig:UBLDocumentSignatures");

    // Header fields
    expect(xml).toContain("<cbc:ProfileID>reporting:1.0</cbc:ProfileID>");
    expect(xml).toContain(`<cbc:ID>${samplePayload.invoiceNumber}</cbc:ID>`);
    expect(xml).toContain(`<cbc:UUID>${samplePayload.uuid}</cbc:UUID>`);
    expect(xml).toContain("<cbc:IssueDate>2026-11-02</cbc:IssueDate>");
    expect(xml).toContain("<cbc:IssueTime>10:15:30</cbc:IssueTime>");
    expect(xml).toContain('<cbc:InvoiceTypeCode name="0100000">388</cbc:InvoiceTypeCode>');
    expect(xml).toContain("<cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>");

    // Previous Invoice Hash (PIH)
    expect(xml).toContain("<cbc:ID>PIH</cbc:ID>");
    expect(xml).toContain(samplePayload.previousInvoiceHash);

    // Supplier & Customer Parties
    expect(xml).toContain('<cbc:ID schemeID="CRN">4030000000</cbc:ID>');
    expect(xml).toContain("<cbc:CompanyID>300000000000003</cbc:CompanyID>");
    expect(xml).toContain("<cbc:RegistrationName>Gulf Contracting &amp; Manpower Co. (AMOAGC)</cbc:RegistrationName>");
    expect(xml).toContain("<cbc:CompanyID>311111111111113</cbc:CompanyID>");
    expect(xml).toContain("<cbc:RegistrationName>Saudi Aramco Yanbu Refinery</cbc:RegistrationName>");

    // Tax & Legal Monetary Total - AllowanceTotalAmount must be 0.00 when no charges (BR-CO-21 / BR-O-01)
    expect(xml).toContain('<cbc:TaxAmount currencyID="SAR">1500.00</cbc:TaxAmount>');
    expect(xml).toContain('<cbc:AllowanceTotalAmount currencyID="SAR">0.00</cbc:AllowanceTotalAmount>');
    expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">11500.00</cbc:PayableAmount>');

    // Invoice Lines
    expect(xml).toContain("<cbc:InvoicedQuantity unitCode=\"PCE\">1.00</cbc:InvoicedQuantity>");
    expect(xml).toContain('<cbc:LineExtensionAmount currencyID="SAR">10000.00</cbc:LineExtensionAmount>');
    expect(xml).toContain('<cbc:PriceAmount currencyID="SAR">10000.00</cbc:PriceAmount>');
  });

  it("enforces BR-CO-21 and BR-O-01 when DocumentAllowanceCharge is provided", () => {
    const payloadWithDiscount: ZatcaInvoicePayload = {
      ...samplePayload,
      lineExtensionAmount: 10000.0,
      taxExclusiveAmount: 9500.0,
      taxInclusiveAmount: 10925.0,
      payableAmount: 10925.0,
      allowanceCharges: [
        {
          chargeIndicator: false, // discount
          allowanceChargeReason: "Volume Contract Discount",
          amount: 500.0,
          taxCategory: "S",
          taxPercent: 15.0,
        },
      ],
    };

    const xml = ZatcaUblBuilderService.buildStandardTaxInvoiceXml(payloadWithDiscount);

    expect(xml).toContain("<cac:AllowanceCharge>");
    expect(xml).toContain("<cbc:ChargeIndicator>false</cbc:ChargeIndicator>");
    expect(xml).toContain("<cbc:AllowanceChargeReason>Volume Contract Discount</cbc:AllowanceChargeReason>");
    expect(xml).toContain('<cbc:Amount currencyID="SAR">500.00</cbc:Amount>');
    expect(xml).toContain('<cbc:AllowanceTotalAmount currencyID="SAR">500.00</cbc:AllowanceTotalAmount>');
  });

  it("builds a compliant Simplified Tax Invoice XML (B2C subtype 0200000) with embedded QR code", () => {
    const simplifiedPayload: ZatcaInvoicePayload = {
      ...samplePayload,
      invoiceNumber: "SIMP-2026-0001",
      customer: {
        legalName: "Walk-in Retail Consumer",
      },
      qrCodeBase64: "ARlHdWxmIENvbnRyYWN0aW5nICYgTWFucG93ZXICDzMwMDAwMDAwMDAwMDAwMw==",
    };

    const xml = ZatcaUblBuilderService.buildSimplifiedTaxInvoiceXml(simplifiedPayload);

    expect(xml).toContain('<cbc:InvoiceTypeCode name="0200000">388</cbc:InvoiceTypeCode>');
    expect(xml).toContain("<cbc:ID>QR</cbc:ID>");
    expect(xml).toContain("ARlHdWxmIENvbnRyYWN0aW5nICYgTWFucG93ZXICDzMwMDAwMDAwMDAwMDAwMw==");
    expect(xml).toContain("<cbc:RegistrationName>Walk-in Retail Consumer</cbc:RegistrationName>");
    expect(xml).toContain('<cbc:AllowanceTotalAmount currencyID="SAR">0.00</cbc:AllowanceTotalAmount>');
  });

  it("builds a Credit Note (381) with BillingReference to original invoice", () => {
    const creditNotePayload: ZatcaInvoicePayload = {
      ...samplePayload,
      invoiceNumber: "CN-2026-0012",
      invoiceTypeCode: "381",
      billingReferenceId: "INV-2026-YNB-0099",
    };

    const xml = ZatcaUblBuilderService.buildStandardTaxInvoiceXml(creditNotePayload);

    expect(xml).toContain('<cbc:InvoiceTypeCode name="0100000">381</cbc:InvoiceTypeCode>');
    expect(xml).toContain("<cac:BillingReference>");
    expect(xml).toContain("<cac:InvoiceDocumentReference>");
    expect(xml).toContain("<cbc:ID>INV-2026-YNB-0099</cbc:ID>");
  });

  it("computes reproducible SHA-256 base64 and hex hashes of the generated XML", () => {
    const xml = ZatcaUblBuilderService.buildStandardTaxInvoiceXml(samplePayload);
    const { hashBase64, hashHex } = ZatcaUblBuilderService.hashInvoiceXml(xml);

    expect(hashBase64).toBeTruthy();
    expect(hashHex).toHaveLength(64);
    // Base64 decoded length should be 32 bytes
    expect(Buffer.from(hashBase64, "base64")).toHaveLength(32);
  });

  it("embeds XAdES ECDSA signature in UBL Extensions when signatureValue is provided", () => {
    const signedPayload: ZatcaInvoicePayload = {
      ...samplePayload,
      signatureValue: "MEYCIQCz8+7H8A4aW6W8Z...dummyEcdsaSig...",
      certificateBase64: "MIIB/TCCAZSgAwIBAgIU...dummyCert...",
    };

    const xml = ZatcaUblBuilderService.buildStandardTaxInvoiceXml(signedPayload);

    expect(xml).toContain("ds:Signature");
    expect(xml).toContain("MEYCIQCz8+7H8A4aW6W8Z...dummyEcdsaSig...");
    expect(xml).toContain("MIIB/TCCAZSgAwIBAgIU...dummyCert...");
    expect(xml).toContain("http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256");
  });

  describe("ZATCA Rule BR-KSA-51 / BR-KSA-52 Compliance", () => {
    it("throws an explicit error when Credit Note (381) lacks originalInvoiceNumber", () => {
      const invalidCreditNote: ZatcaInvoicePayload = {
        ...samplePayload,
        invoiceTypeCode: "381",
        originalInvoiceNumber: undefined,
        billingReferenceId: undefined,
      };

      expect(() => {
        ZatcaUblBuilderService.buildStandardTaxInvoiceXml(invalidCreditNote);
      }).toThrowError(
        "ZATCA Compliance Error [BR-KSA-51]: Credit (381) and Debit (383) Notes strictly require 'originalInvoiceNumber' referencing the adjusted invoice."
      );
    });

    it("throws an explicit error when Debit Note (383) has empty whitespace originalInvoiceNumber", () => {
      const invalidDebitNote: ZatcaInvoicePayload = {
        ...samplePayload,
        invoiceTypeCode: "383",
        originalInvoiceNumber: "   ",
        billingReferenceId: undefined,
      };

      expect(() => {
        ZatcaUblBuilderService.buildStandardTaxInvoiceXml(invalidDebitNote);
      }).toThrowError(
        "ZATCA Compliance Error [BR-KSA-51]: Credit (381) and Debit (383) Notes strictly require 'originalInvoiceNumber' referencing the adjusted invoice."
      );
    });

    it("throws an explicit error when simplified Credit Note (381) lacks originalInvoiceNumber", () => {
      const invalidSimpCreditNote: ZatcaInvoicePayload = {
        ...samplePayload,
        invoiceTypeCode: "381",
        originalInvoiceNumber: "",
        billingReferenceId: undefined,
      };

      expect(() => {
        ZatcaUblBuilderService.buildSimplifiedTaxInvoiceXml(invalidSimpCreditNote);
      }).toThrowError(
        "ZATCA Compliance Error [BR-KSA-51]: Credit (381) and Debit (383) Notes strictly require 'originalInvoiceNumber' referencing the adjusted invoice."
      );
    });

    it("successfully creates BillingReference when originalInvoiceNumber is provided on a Debit Note", () => {
      const validDebitNote: ZatcaInvoicePayload = {
        ...samplePayload,
        invoiceNumber: "DN-2026-0005",
        invoiceTypeCode: "383",
        originalInvoiceNumber: "INV-ORIG-2026-0042",
      };

      const xml = ZatcaUblBuilderService.buildStandardTaxInvoiceXml(validDebitNote);
      expect(xml).toContain('<cbc:InvoiceTypeCode name="0100000">383</cbc:InvoiceTypeCode>');
      expect(xml).toContain("<cac:BillingReference>");
      expect(xml).toContain("<cac:InvoiceDocumentReference>");
      expect(xml).toContain("<cbc:ID>INV-ORIG-2026-0042</cbc:ID>");
    });
  });

  describe("escapeXmlText Sanitization", () => {
    it("escapes all 5 standard XML entities correctly", () => {
      const raw = `<tag attr="value" quote='single'>Tom & Jerry</tag>`;
      const escaped = escapeXmlText(raw);
      expect(escaped).toBe("&lt;tag attr=&quot;value&quot; quote=&apos;single&apos;&gt;Tom &amp; Jerry&lt;/tag&gt;");
    });

    it("handles null, undefined, and empty string safely", () => {
      expect(escapeXmlText(null)).toBe("");
      expect(escapeXmlText(undefined)).toBe("");
      expect(escapeXmlText("")).toBe("");
    });

    it("works via ZatcaUblBuilderService static method", () => {
      expect(ZatcaUblBuilderService.escapeXmlText("A & B")).toBe("A &amp; B");
    });
  });

  describe("ZATCA Rule BR-KSA-DEC-01 & Halala Financial Precision (Fractional Quantities & 15% VAT)", () => {
    it("rounds fractional SAR quantities and 15% VAT to exact 2-decimal halalas with zero floating-point drift", () => {
      // Edge cases:
      // Line 1: 3.333 * 19.99 = 66.62667 -> 66.63 SAR; 15% VAT = 9.9945 -> 9.99 SAR; RoundingAmount = 76.62 SAR
      // Line 2: 1.005 * 10.00 = 10.05 SAR (classic JS float 1.005 * 100 = 100.49999999999999); 15% VAT = 1.5075 -> 1.51 SAR; RoundingAmount = 11.56 SAR
      // Line 3: 7.25 * 33.33 = 241.6425 -> 241.64 SAR; 15% VAT = 36.246 -> 36.25 SAR; RoundingAmount = 277.89 SAR
      // Total LineExtension = 66.63 + 10.05 + 241.64 = 318.32 SAR
      // Total VAT (sum of rounded line VATs) = 9.99 + 1.51 + 36.25 = 47.75 SAR
      // Total TaxInclusive / Payable = 318.32 + 47.75 = 366.07 SAR
      const fractionalPayload: ZatcaInvoicePayload = {
        ...samplePayload,
        invoiceNumber: "INV-2026-PREC-0001",
        lineExtensionAmount: 318.32,
        taxExclusiveAmount: 318.32,
        taxInclusiveAmount: 366.07,
        payableAmount: 366.07,
        items: [
          {
            id: "1",
            name: "Fractional Steel Cable Supply",
            quantity: 3.333,
            unitCode: "MTR",
            unitPrice: 19.99,
            vatRate: 0.15,
          },
          {
            id: "2",
            name: "Precision Calibration Service (1.005 boundary)",
            quantity: 1.005,
            unitCode: "HUR",
            unitPrice: 10.0,
            vatRate: 0.15,
          },
          {
            id: "3",
            name: "Industrial Pipe Fitting",
            quantity: 7.25,
            unitCode: "PCE",
            unitPrice: 33.33,
            vatRate: 0.15,
          },
        ],
      };

      const xml = ZatcaUblBuilderService.buildStandardTaxInvoiceXml(fractionalPayload);

      // Verify Line 1 exact halala rounding
      expect(xml).toContain('<cbc:LineExtensionAmount currencyID="SAR">66.63</cbc:LineExtensionAmount>');
      expect(xml).toContain('<cbc:TaxAmount currencyID="SAR">9.99</cbc:TaxAmount>');
      expect(xml).toContain('<cbc:RoundingAmount currencyID="SAR">76.62</cbc:RoundingAmount>');

      // Verify Line 2 (1.005 * 10 = 10.05, 10.05 * 0.15 = 1.5075 -> 1.51)
      expect(xml).toContain('<cbc:LineExtensionAmount currencyID="SAR">10.05</cbc:LineExtensionAmount>');
      expect(xml).toContain('<cbc:TaxAmount currencyID="SAR">1.51</cbc:TaxAmount>');
      expect(xml).toContain('<cbc:RoundingAmount currencyID="SAR">11.56</cbc:RoundingAmount>');

      // Verify Line 3 (7.25 * 33.33 = 241.6425 -> 241.64, 241.64 * 0.15 = 36.246 -> 36.25)
      expect(xml).toContain('<cbc:LineExtensionAmount currencyID="SAR">241.64</cbc:LineExtensionAmount>');
      expect(xml).toContain('<cbc:TaxAmount currencyID="SAR">36.25</cbc:TaxAmount>');
      expect(xml).toContain('<cbc:RoundingAmount currencyID="SAR">277.89</cbc:RoundingAmount>');

      // Verify Document-level TaxTotal equals exact sum of line taxes (47.75 SAR)
      expect(xml).toContain('<cbc:TaxAmount currencyID="SAR">47.75</cbc:TaxAmount>');
      expect(xml).toContain('<cbc:TaxableAmount currencyID="SAR">318.32</cbc:TaxableAmount>');
      expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">366.07</cbc:PayableAmount>');
    });

    it("enforces exact halala rounding in static buildInvoiceXml for fractional quantities", () => {
      const built = ZatcaUblBuilderService.buildInvoiceXml({
        uuid: "11111111-2222-4333-8444-555555555555",
        code: "INV-2026-PREC-0002",
        seller: {
          name: "Gulf Contracting & Manpower Co.",
          vatNumber: "300000000000003",
        },
        buyer: {
          name: "Yanbu Industrial Partner",
          vatNumber: "311111111111113",
        },
        lines: [
          {
            id: "1",
            name: "Fractional Hours Crane Rental",
            quantity: 2.5,
            unitPrice: 133.33, // 2.5 * 133.33 = 333.325 -> 333.33 SAR; VAT = 50.00 SAR; Total = 383.33 SAR
            vatRate: 0.15,
          },
        ],
      });

      expect(built.xml).toContain('<cbc:LineExtensionAmount currencyID="SAR">333.33</cbc:LineExtensionAmount>');
      expect(built.xml).toContain('<cbc:TaxAmount currencyID="SAR">50.00</cbc:TaxAmount>');
      expect(built.xml).toContain('<cbc:PayableAmount currencyID="SAR">383.33</cbc:PayableAmount>');
    });
  });
});


