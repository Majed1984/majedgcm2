import { describe, it, expect } from "vitest";
import { generateProposalHtml } from "./lib/templates/proposalPdfTemplate";
import { generateContractHtml } from "./lib/templates/contractPdfTemplate";
import { generatePurchaseOrderHtml } from "./lib/templates/purchaseOrderPdfTemplate";
import { generatePayslipHtml } from "./lib/templates/payslipPdfTemplate";
import { generateInvoiceHtml } from "./lib/templates/invoicePdfTemplate";
import { generateReportHtml } from "./lib/templates/reportPdfTemplate";

describe("Enterprise PDF HTML Template Generators", () => {
  const mockCompany = {
    name: "Gulf Contracting & Manpower Co. / شركة الخليج للمقاولات",
    address: "Yanbu Industrial City / مدينة ينبع الصناعية, KSA",
    vatNumber: "310123456700003",
    crNumber: "2050012345",
  };

  describe("1. Commercial & Technical Proposal PDF Template", () => {
    it("generates valid HTML document with proposal code, client, SAR totals, and VAT", () => {
      const mockProposal = {
        code: "PROP-2026-000101",
        title: "Site Manpower & Civil Works Turnaround",
        value: 120000,
        createdAt: new Date("2026-01-15T10:00:00Z"),
        client: {
          name: "Saudi Aramco Petrochemicals",
          vatNumber: "300012345600003",
          crNumber: "2050098765",
        },
      };

      const html = generateProposalHtml({
        proposal: mockProposal,
        company: mockCompany,
      });

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("PROP-2026-000101");
      expect(html).toContain("Saudi Aramco Petrochemicals");
      expect(html).toContain("310123456700003");
      expect(html).toContain("2050012345");
      expect(html).toContain("SAR");
      expect(html).toContain("120,000");
    });
  });

  describe("2. Contract Master & Legal Scope PDF Template", () => {
    it("generates valid HTML with contract code, client party details, value, and clauses", () => {
      const mockContract = {
        code: "CON-2026-000201",
        title: "Master Services Agreement - Yanbu Complex",
        value: 450000,
        type: "Project",
        status: "ACTIVE",
        createdAt: new Date("2026-02-01T09:00:00Z"),
        client: {
          name: "SABIC Petrochemical Division",
          vatNumber: "300055555500003",
          crNumber: "1010044444",
        },
      };

      const html = generateContractHtml({
        contract: mockContract,
        company: mockCompany,
      });

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("CON-2026-000201");
      expect(html).toContain("SABIC Petrochemical Division");
      expect(html).toContain("450,000");
      expect(html).toContain("SAR");
      expect(html).toContain("Yanbu Industrial City");
    });
  });

  describe("3. Purchase Order (PO) PDF Template", () => {
    it("generates valid HTML with PO code, supplier, line items, and delivery terms", () => {
      const mockPo = {
        code: "PO-2026-000301",
        supplierName: "Al-Rashed Building Materials",
        supplier: "Al-Rashed Building Materials",
        totalAmount: 36000,
        status: "ORDERED",
        createdAt: new Date("2026-02-10T14:30:00Z"),
        items: [
          {
            description: "Deformed Steel Rebar 16mm (Grade 60)",
            quantity: 12,
            unitPrice: 3000,
            receivedQuantity: 12,
          },
        ],
      };

      const html = generatePurchaseOrderHtml({
        po: mockPo,
        company: mockCompany,
      });

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("PO-2026-000301");
      expect(html).toContain("Al-Rashed Building Materials");
      expect(html).toContain("Deformed Steel Rebar 16mm (Grade 60)");
      expect(html).toContain("36,000");
      expect(html).toContain("SAR");
    });
  });

  describe("4. Worker Payslip (Wage Protection System) PDF Template", () => {
    it("generates valid payslip HTML with worker code, Iqama, WPS details, and statutory earnings", () => {
      const mockPayslip = {
        code: "SLP-2026-000401",
        basicSalary: 5500,
        overtimeSalary: 1100,
        allowances: 900,
        deductions: 500,
        netSalary: 7000,
        regularHours: 176,
        overtimeHours: 20,
        paymentMethod: "WPS",
        createdAt: new Date("2026-02-28T18:00:00Z"),
        worker: {
          code: "WRK-1092",
          full_name: "Tariq Mansoor Al-Harbi",
          iqama_number: "2489012345",
          trade: "Senior Electrical Specialist",
          bank_name: "Alinma Bank",
          iban: "SA0380000000608010167519",
        },
      };

      const html = generatePayslipHtml({
        payslip: mockPayslip,
        company: mockCompany,
      });

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("SLP-2026-000401");
      expect(html).toContain("Tariq Mansoor Al-Harbi");
      expect(html).toContain("2489012345");
      expect(html).toContain("Senior Electrical Specialist");
      expect(html).toContain("7,000");
      expect(html).toContain("SAR");
      expect(html).toContain("SA0380000000608010167519");
    });
  });

  describe("5. Tax Invoice (ZATCA e-Invoicing Phase 2) PDF Template", () => {
    it("asynchronously generates tax invoice HTML with cryptographic QR code and VAT breakdown", async () => {
      const mockInvoice = {
        code: "INV-2026-000501",
        amount: 100000,
        status: "ISSUED",
        zatcaClearanceStatus: "CLEARED",
        zatcaStatus: "REPORTED",
        zatcaQrCode: "AQZHYW5idQIKMzEwMTIzNDU2NzAwMDAzCxMyMDI2LTAzLTAxVDEyOjAwOjAwWgYxMTUwMDAGMTUwMDA=",
        createdAt: new Date("2026-03-01T12:00:00Z"),
        client: {
          name: "Royal Commission for Yanbu",
          vatNumber: "300099999900003",
          crNumber: "2050999999",
        },
        payments: [{ amount: 40000, paymentDate: new Date("2026-03-10") }],
      };

      const html = await generateInvoiceHtml({
        invoice: mockInvoice,
        company: mockCompany,
      });

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("INV-2026-000501");
      expect(html).toContain("Royal Commission for Yanbu");
      expect(html).toContain("300099999900003");
      expect(html).toContain("SAR");
      expect(html).toContain("100,000");
      expect(html).toContain("15,000"); // 15% VAT
      expect(html).toContain("<img"); // QR code image tag
    });
  });

  describe("6. Executive & Operational Report PDF Template", () => {
    it("generates tabular report HTML with headers, metrics, filters, and formatted rows", () => {
      const mockReportData = {
        title: "Executive Procurement & Resource Logistics Report",
        reportType: "Financial & Supply Chain Ledger",
        generatedBy: "Enterprise Controller",
        summaryMetrics: [
          { label: "Aggregate Purchase Orders", value: "SAR 1,840,000" },
          { label: "3-Way Match Verification Rate", value: "98.4%" },
        ],
        columns: [
          { header: "Order ID", key: "id", align: "left" as const },
          { header: "Supplier", key: "supplier", align: "left" as const },
          { header: "Volume (SAR)", key: "volume", align: "right" as const },
          { header: "Status", key: "status", align: "center" as const },
        ],
        rows: [
          {
            id: "PO-2026-001",
            supplier: "Al-Rashed Cement Co.",
            volume: "SAR 250,000",
            status: "FULLY_RECEIVED",
          },
          {
            id: "PO-2026-002",
            supplier: "Saudi Cable Corporation",
            volume: "SAR 180,000",
            status: "ORDERED",
          },
        ],
        notes: "Strict SOCPA / IFRS audit trail retained.",
      };

      const html = generateReportHtml(mockReportData);

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("Executive Procurement &amp; Resource Logistics Report");
      expect(html).toContain("Enterprise Controller");
      expect(html).toContain("Aggregate Purchase Orders");
      expect(html).toContain("Al-Rashed Cement Co.");
      expect(html).toContain("Saudi Cable Corporation");
      expect(html).toContain("Strict SOCPA / IFRS audit trail retained.");
    });
  });
});
