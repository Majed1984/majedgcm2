import { describe, it, expect, beforeAll } from "vitest";

let checkTransition: any;
let maskEntity: any;

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-utils-test";
  const utils = await import("./utils");
  checkTransition = utils.checkTransition;
  maskEntity = utils.maskEntity;
});

describe("checkTransition", () => {
  describe("Rfq", () => {
    it("allows valid transitions", () => {
      expect(checkTransition("Rfq", "Pending Review", "Accepted")).toBe(true);
      expect(checkTransition("Rfq", "Accepted", "On Sourcing")).toBe(true);
      expect(checkTransition("Rfq", "On Sourcing", "Proposal Preparation")).toBe(true);
    });

    it("rejects invalid transitions", () => {
      expect(checkTransition("Rfq", "Closed Won", "Pending Review")).toBe(false);
      expect(checkTransition("Rfq", "Pending Review", "Closed Won")).toBe(false);
    });

    it("allows self-loops", () => {
      expect(checkTransition("Rfq", "Pending Review", "Pending Review")).toBe(true);
      expect(checkTransition("Rfq", "Closed Won", "Closed Won")).toBe(true);
    });
  });

  describe("Proposal", () => {
    it("allows valid transitions", () => {
      expect(checkTransition("Proposal", "DRAFT", "PENDING_APPROVAL")).toBe(true);
      expect(checkTransition("Proposal", "APPROVED", "READY_FOR_SUBMISSION")).toBe(true);
    });

    it("rejects invalid transitions", () => {
      expect(checkTransition("Proposal", "WON", "DRAFT")).toBe(false);
      expect(checkTransition("Proposal", "DRAFT", "WON")).toBe(false);
    });

    it("allows self-loops", () => {
      expect(checkTransition("Proposal", "DRAFT", "DRAFT")).toBe(true);
    });

    it("allows regression test: PENDING_APPROVAL -> DRAFT (Send for Revision flow)", () => {
      expect(checkTransition("Proposal", "PENDING_APPROVAL", "DRAFT")).toBe(true);
    });
  });

  describe("InvoiceRequest", () => {
    it("allows valid transitions", () => {
      expect(checkTransition("InvoiceRequest", "PENDING", "APPROVED")).toBe(true);
      expect(checkTransition("InvoiceRequest", "APPROVED", "INVOICED")).toBe(true);
    });

    it("rejects invalid transitions", () => {
      expect(checkTransition("InvoiceRequest", "PENDING", "INVOICED")).toBe(false);
      expect(checkTransition("InvoiceRequest", "INVOICED", "PENDING")).toBe(false);
    });

    it("allows self-loops", () => {
      expect(checkTransition("InvoiceRequest", "PENDING", "PENDING")).toBe(true);
    });
  });

  describe("PayrollBatch", () => {
    it("allows valid transitions", () => {
      expect(checkTransition("PayrollBatch", "DRAFT", "APPROVED")).toBe(true);
      expect(checkTransition("PayrollBatch", "APPROVED", "PAID")).toBe(true);
    });

    it("rejects invalid transitions", () => {
      expect(checkTransition("PayrollBatch", "DRAFT", "PAID")).toBe(false);
      expect(checkTransition("PayrollBatch", "PAID", "DRAFT")).toBe(false);
    });

    it("allows self-loops", () => {
      expect(checkTransition("PayrollBatch", "DRAFT", "DRAFT")).toBe(true);
    });
  });

  describe("PurchaseOrder", () => {
    it("allows valid transitions", () => {
      expect(checkTransition("PurchaseOrder", "DRAFT", "REJECTED")).toBe(true);
      expect(checkTransition("PurchaseOrder", "ORDERED", "GRN_PENDING")).toBe(true);
    });

    it("rejects invalid transitions", () => {
      expect(checkTransition("PurchaseOrder", "DRAFT", "FULLY_RECEIVED")).toBe(false);
      expect(checkTransition("PurchaseOrder", "FULLY_RECEIVED", "DRAFT")).toBe(false);
    });

    it("allows self-loops", () => {
      expect(checkTransition("PurchaseOrder", "DRAFT", "DRAFT")).toBe(true);
    });

    it("allows regression test: DRAFT -> APPROVED and APPROVED -> ORDERED (Executive Review flow)", () => {
      expect(checkTransition("PurchaseOrder", "DRAFT", "APPROVED")).toBe(true);
      expect(checkTransition("PurchaseOrder", "APPROVED", "ORDERED")).toBe(true);
    });
  });

  describe("Contract", () => {
    it("allows valid transitions", () => {
      expect(checkTransition("Contract", "DRAFT", "PENDING_APPROVAL")).toBe(true);
      expect(checkTransition("Contract", "PENDING_APPROVAL", "APPROVED")).toBe(true);
    });

    it("rejects invalid transitions", () => {
      expect(checkTransition("Contract", "DRAFT", "ACTIVE")).toBe(false);
      expect(checkTransition("Contract", "ACTIVE", "DRAFT")).toBe(false);
    });

    it("allows self-loops", () => {
      expect(checkTransition("Contract", "DRAFT", "DRAFT")).toBe(true);
    });
  });

  describe("Fail-Closed Behavior & Terminal States", () => {
    it("returns false for unrecognized entity (fail-closed)", () => {
      expect(checkTransition("UnknownEntity", "ANY_STATE", "ANY_OTHER_STATE")).toBe(false);
    });

    it("returns false for unrecognized currentStatus for a known entity (fail-closed)", () => {
      expect(checkTransition("Proposal", "UNKNOWN_STATUS", "DRAFT")).toBe(false);
    });

    it("blocks reverting terminal Contract states", () => {
      expect(checkTransition("Contract", "COMPLETED", "ACTIVE")).toBe(false);
      expect(checkTransition("Contract", "CLOSED", "ACTIVE")).toBe(false);
      expect(checkTransition("Contract", "CANCELLED", "ACTIVE")).toBe(false);
      expect(checkTransition("Contract", "REJECTED", "ACTIVE")).toBe(false);
    });

    it("blocks invalid PurchaseOrder terminal reversions and cancelling received POs", () => {
      expect(checkTransition("PurchaseOrder", "DRAFT", "FULLY_RECEIVED")).toBe(false);
      expect(checkTransition("PurchaseOrder", "FULLY_RECEIVED", "CANCELLED")).toBe(false);
      expect(checkTransition("PurchaseOrder", "CANCELLED", "APPROVED")).toBe(false);
    });

    it("blocks bypassing InvoiceRequest re-submission after rejection", () => {
      expect(checkTransition("InvoiceRequest", "REJECTED", "APPROVED")).toBe(false);
      expect(checkTransition("InvoiceRequest", "REJECTED", "PENDING")).toBe(true);
    });
  });
});

 describe("shared response masking", () => {
  it("masks every alias of shared salary and billing records without mutating originals", () => {
    const record = { hourly_rate: 47.25, regular_cost_amount: 100, billing_rate: 80 };
    const rows = [record];
    const result = maskEntity({ payroll_records: rows, payrollRecords: rows, other: record }, "Viewer");
    for (const item of [result.payroll_records[0], result.payrollRecords[0], result.other]) {
      expect(item.hourly_rate).toBe("Restricted");
      expect(item.regular_cost_amount).toBe("Restricted");
      expect(item.billing_rate).toBe("Restricted");
    }
    expect(record.hourly_rate).toBe(47.25);
    expect(maskEntity(record, "Admin")).toEqual(record);
  });
});
