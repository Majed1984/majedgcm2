import { describe, it, expect, beforeAll } from "vitest";

let shouldMask: any;
let maskValue: any;
let maskEntity: any;

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "gcm-erp3-jwt-production-grade-secret-key-2026-auth";
  const utils = await import("./utils");
  shouldMask = utils.shouldMask;
  maskValue = utils.maskValue;
  maskEntity = utils.maskEntity;
});

describe("RBAC & Financial Data Masking Security Audit", () => {
  describe("1. Project Financial Data Clearance (shouldMask)", () => {
    const rolesLackingFinancialClearance = [
      "Supervisor",
      "Salesperson",
      "Document Controller",
      "Viewer",
      "Team Lead",
      "Manpower Manager"
    ];

    it.each(rolesLackingFinancialClearance)(
      "masks project financial figures for non-cleared role: %s",
      (role) => {
        expect(shouldMask(role, "projects")).toBe(true);
        expect(shouldMask(role, "procurement_costs")).toBe(true);
        expect(maskValue(250000, role, "projects")).toBe("Restricted");
        expect(maskValue(180000, role, "procurement_costs")).toBe("Restricted");
      }
    );

    const rolesWithProjectFinancialClearance = [
      "Finance Manager",
      "Project Manager",
      "MD / Executive Director",
      "Admin",
      "System Admin"
    ];

    it.each(rolesWithProjectFinancialClearance)(
      "allows project financial figures for cleared role: %s",
      (role) => {
        expect(shouldMask(role, "projects")).toBe(false);
        expect(maskValue(250000, role, "projects")).toBe(250000);
      }
    );
  });

  describe("2. Fleet Equipment Rental Rates & Usage Costs Masking", () => {
    const nonManagerialRoles = [
      "Supervisor",
      "Salesperson",
      "Document Controller",
      "Viewer",
      "Team Lead"
    ];

    it.each(nonManagerialRoles)(
      "masks fleet rental rates and costs for non-managerial role: %s",
      (role) => {
        expect(shouldMask(role, "fleet_rates")).toBe(true);
        expect(maskValue(1500, role, "fleet_rates")).toBe("Restricted");
      }
    );

    const managerialFleetRoles = [
      "Fleet Manager",
      "Finance Manager",
      "MD / Executive Director",
      "Admin",
      "System Admin"
    ];

    it.each(managerialFleetRoles)(
      "allows fleet rental rates for managerial role: %s",
      (role) => {
        expect(shouldMask(role, "fleet_rates")).toBe(false);
        expect(maskValue(1500, role, "fleet_rates")).toBe(1500);
      }
    );
  });

  describe("3. Manpower Worker Salaries & Bill Rates Masking (maskEntity)", () => {
    const sampleWorkerAssignment = {
      id: "asgn-001",
      worker_id: "w-001",
      client_regular_rate: 45.0,
      client_overtime_rate: 67.5,
      worker_regular_cost_rate: 25.0,
      worker_overtime_cost_rate: 37.5,
      billing_amount: 7200.0,
      worker: {
        id: "w-001",
        name: "Ahmed Al-Ghamdi",
        salary: 5000.0,
        base_salary: 4000.0,
        hourly_rate: 25.0,
        housing_allowance: 1000.0
      }
    };

    it("masks salaries and billing rates for Site Supervisor / Field Staff", () => {
      const masked = maskEntity(sampleWorkerAssignment, "Supervisor");
      // Worker sensitive salary fields must be "Restricted"
      expect(masked.worker.salary).toBe("Restricted");
      expect(masked.worker.base_salary).toBe("Restricted");
      expect(masked.worker.hourly_rate).toBe("Restricted");
      expect(masked.worker.housing_allowance).toBe("Restricted");

      // Assignment client bill rates and cost rates must be "Restricted"
      expect(masked.client_regular_rate).toBe("Restricted");
      expect(masked.client_overtime_rate).toBe("Restricted");
      expect(masked.worker_regular_cost_rate).toBe("Restricted");
      expect(masked.billing_amount).toBe("Restricted");

      // Non-sensitive operational data remains intact
      expect(masked.worker.name).toBe("Ahmed Al-Ghamdi");
      expect(masked.id).toBe("asgn-001");
    });

    it("allows HR / Payroll to view worker salaries while masking client billing totals", () => {
      const result = maskEntity(sampleWorkerAssignment, "HR / Payroll");
      expect(result.worker.salary).toBe(5000.0);
      expect(result.worker.base_salary).toBe(4000.0);
      expect(result.client_regular_rate).toBe("Restricted");
    });

    it("allows Finance Manager to view all financial rates and salaries", () => {
      const result = maskEntity(sampleWorkerAssignment, "Finance Manager");
      expect(result.worker.salary).toBe(5000.0);
      expect(result.client_regular_rate).toBe(45.0);
      expect(result.billing_amount).toBe(7200.0);
    });
  });

  describe("4. Project Reports Data Sanitization & Leak Prevention", () => {
    it("ensures rawProject does not leak unmasked financial floats to non-cleared roles", () => {
      const rawProject = {
        id: "prj-test",
        title: "Test Rig Construction",
        contractValue: 500000.0,
        estimatedCost: 350000.0,
        actualCost: 120000.0,
        costVariance: -230000.0,
        totalBilled: 150000.0
      };

      const sanitized = maskEntity(rawProject, "Supervisor");
      expect(sanitized.contractValue).toBe("Restricted");
      expect(sanitized.actualCost).toBe("Restricted");
      expect(sanitized.estimatedCost).toBe("Restricted");
      expect(sanitized.costVariance).toBe("Restricted");
      expect(sanitized.totalBilled).toBe("Restricted");
      expect(sanitized.title).toBe("Test Rig Construction");
    });
  });
});
