import { describe, it, expect, beforeAll } from "vitest";

let checkTransition: any;

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-utils-test";
  const utils = await import("./utils");
  checkTransition = utils.checkTransition;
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

  describe("Fail-Open Behavior (Documentation)", () => {
    // Note: The logic in checkTransition falls open (returns true)
    // if the entity is not found in VALID_TRANSITIONS, or if the currentStatus
    // is not found in the entity's map. This behavior is documented here.
    // If we ever want to fail closed, we will need to change the implementation
    // and update these tests.
    
    it("returns true for unrecognized entity (fail-open)", () => {
      expect(checkTransition("UnknownEntity", "ANY_STATE", "ANY_OTHER_STATE")).toBe(true);
    });

    it("returns true for unrecognized currentStatus for a known entity (fail-open)", () => {
      expect(checkTransition("Proposal", "UNKNOWN_STATUS", "DRAFT")).toBe(true);
    });
  });
});
