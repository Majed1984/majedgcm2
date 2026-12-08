import { describe, it, expect } from "vitest";
import {
  APPROVAL_ROUTING_MATRIX,
  canRoleApproveWorkflow,
  formatRequiredRoles,
  resolveProposalPendingApproval,
  resolveResourceReviewRule,
  resolveNotificationTargetRoute,
} from "./approvalRouting";

describe("Approval Routing Matrix & Responsible Role Resolution", () => {
  it("enforces exact authorized roles for each approval workflow", () => {
    expect(canRoleApproveWorkflow("Finance Manager", "billing_claim")).toBe(true);
    expect(canRoleApproveWorkflow("Salesperson", "billing_claim")).toBe(false);
    expect(canRoleApproveWorkflow("Viewer", "contract")).toBe(false);
    expect(canRoleApproveWorkflow("Sales Manager", "contract")).toBe(true);
    expect(canRoleApproveWorkflow("Procurement Manager", "purchase_order")).toBe(true);
    expect(canRoleApproveWorkflow("Finance Manager", "purchase_order")).toBe(true);
    expect(canRoleApproveWorkflow("Manpower Manager", "timesheet")).toBe(true);
    expect(canRoleApproveWorkflow("Fleet Manager", "timesheet")).toBe(false);
    expect(canRoleApproveWorkflow("Finance Manager", "payroll_batch")).toBe(true);
    expect(canRoleApproveWorkflow("HR / Payroll", "payroll_batch")).toBe(false);
  });

  it("resolves exact pending proposal slots and remaining required roles", () => {
    const bothPending = resolveProposalPendingApproval([
      { approvalRole: "Admin", approvalStatus: "Pending" },
      { approvalRole: "Team Lead", approvalStatus: "Pending" },
    ]);
    expect(bothPending.pendingSlots).toEqual(["Admin", "Team Lead"]);
    expect(bothPending.primaryRoles).toContain("MD / Executive Director");
    expect(bothPending.primaryRoles).toContain("Team Lead");

    const onlyTeamLeadLeft = resolveProposalPendingApproval([
      { approvalRole: "Admin", approvalStatus: "Approved", approvedBy: "Director" },
      { approvalRole: "Team Lead", approvalStatus: "Pending" },
    ]);
    expect(onlyTeamLeadLeft.pendingSlots).toEqual(["Team Lead"]);
    expect(onlyTeamLeadLeft.primaryRoles).toEqual(["Team Lead", "Sales Manager"]);

    const onlyAdminLeft = resolveProposalPendingApproval([
      { approvalRole: "Admin", approvalStatus: "Pending" },
      { approvalRole: "Team Lead", approvalStatus: "Approved", approvedBy: "Lead" },
    ]);
    expect(onlyAdminLeft.pendingSlots).toEqual(["Admin"]);
    expect(onlyAdminLeft.primaryRoles).toEqual(["MD / Executive Director", "Admin"]);
  });

  it("routes resource reviews to the responsible department manager role", () => {
    expect(resolveResourceReviewRule("MANPOWER_DEPT", "DEPARTMENT").requiredRoles).toContain("Manpower Manager");
    expect(resolveResourceReviewRule("FLEET_DEPT", "DEPARTMENT").requiredRoles).toContain("Fleet Manager");
    expect(resolveResourceReviewRule("PROCUREMENT_DEPT", "DEPARTMENT").requiredRoles).toContain("Procurement Manager");
    expect(resolveResourceReviewRule("PROJECT_SELF", "PROJECT").requiredRoles).toContain("Project Manager");
  });

  it("resolves direct routes from approval notifications and formats bilingual roles", () => {
    expect(resolveNotificationTargetRoute({ title: "Internal approval pending", message: "Proposal PROP-2026-001" })).toBe("/proposals");
    expect(resolveNotificationTargetRoute({ title: "Contract Approval Required", message: "Contract CON-2026-001" })).toBe("/contracts");
    expect(resolveNotificationTargetRoute({ title: "Purchase Order Pending Approval", message: "PO-2026-001" })).toBe("/procurement");
    expect(resolveNotificationTargetRoute({ title: "Group Timesheet Pending Verification", message: "Timesheet TS-001" })).toBe("/manpower/group-timesheets");
    expect(resolveNotificationTargetRoute({ title: "Quotation Pending Approval", message: "Commercial quote Q-001" })).toBe("/transactions");

    const enRoles = formatRequiredRoles(APPROVAL_ROUTING_MATRIX.contract.primaryRoles, "en");
    expect(enRoles).toContain("MD / Executive Director");
    expect(enRoles).toContain("Sales Manager");
    const arRoles = formatRequiredRoles(APPROVAL_ROUTING_MATRIX.contract.primaryRoles, "ar");
    expect(arRoles.length).toBeGreaterThan(5);
  });
});
