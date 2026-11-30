import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import jwt from "jsonwebtoken";

let server: http.Server;
let baseUrl: string;
let prisma: any;
let maskEntity: any;
let adminToken: string;
let viewerToken: string;
let supervisorToken: string;
let testAdminId: string;
let testAdminEmail: string;

let testClientId: string;
let testActiveContractId: string;
let testDraftContractId: string;

const TEST_JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || TEST_JWT_SECRET;
  process.env.ZATCA_SIMULATION_MODE = "true";

  const dbModule = await import("./db");
  prisma = dbModule.prisma;

  const utils = await import("./utils");
  maskEntity = utils.maskEntity;
  const { authenticateToken } = utils;
  const contractsRouter = (await import("./routes/contracts")).default;

  const app = express();
  app.use(express.json());

  // Protect /api routes with JWT authentication middleware
  app.use("/api", (req, res, next) => {
    authenticateToken(req, res, next);
  });
  app.use("/api/contracts", contractsRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address() as any;
      baseUrl = `http://127.0.0.1:${address.port}/api`;
      resolve();
    });
  });

  const adminUser = await prisma.user.upsert({
    where: { email: "admin@gcm.sa" },
    update: { role: "Admin", isActive: true },
    create: {
      email: "admin@gcm.sa",
      name: "Admin User",
      role: "Admin",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  const viewerUser = await prisma.user.upsert({
    where: { email: "viewer@gcm.sa" },
    update: { role: "Viewer", isActive: true },
    create: {
      email: "viewer@gcm.sa",
      name: "Viewer User",
      role: "Viewer",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  const supervisorUser = await prisma.user.upsert({
    where: { email: "supervisor@gcm.sa" },
    update: { role: "Supervisor", isActive: true },
    create: {
      email: "supervisor@gcm.sa",
      name: "Supervisor User",
      role: "Supervisor",
      passwordHash: "hashed",
      isActive: true,
    },
  });

  testAdminId = adminUser.id;
  testAdminEmail = adminUser.email;

  adminToken = jwt.sign(
    { id: adminUser.id, username: "admin", role: "Admin", email: adminUser.email },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );

  viewerToken = jwt.sign(
    { id: viewerUser.id, username: "viewer", role: "Viewer", email: viewerUser.email },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );

  supervisorToken = jwt.sign(
    { id: supervisorUser.id, username: "supervisor", role: "Supervisor", email: supervisorUser.email },
    process.env.JWT_SECRET || TEST_JWT_SECRET
  );

  // Ensure test client exists
  let client = await prisma.client.findFirst();
  if (!client) {
    client = await prisma.client.create({
      data: {
        code: `CLI-TEST-${Date.now().toString().slice(-4)}`,
        name: "Saudi Aramco Yanbu Refinery Client",
        type: "Corporate"
      }
    });
  }
  testClientId = client.id;

  // Create an ACTIVE test contract with 1,000,000.00 SAR for scope partition testing
  const activeContract = await prisma.contract.create({
    data: {
      code: `CNT-TEST-ACT-${Date.now().toString().slice(-6)}`,
      clientId: testClientId,
      title: "Yanbu Petrochemical Infrastructure Modernization Contract",
      value: 1000000.0,
      type: "Project",
      status: "ACTIVE"
    }
  });
  testActiveContractId = activeContract.id;

  // Create a DRAFT contract to verify auto-partition guardrail
  const draftContract = await prisma.contract.create({
    data: {
      code: `CNT-TEST-DFT-${Date.now().toString().slice(-6)}`,
      clientId: testClientId,
      title: "Draft Phase Yanbu Sourcing Contract",
      value: 500000.0,
      type: "Project",
      status: "DRAFT"
    }
  });
  testDraftContractId = draftContract.id;
});

afterAll(async () => {
  // Clean up created test data
  if (prisma) {
    if (testActiveContractId) {
      await prisma.contractScopeRoute.deleteMany({ where: { contractId: testActiveContractId } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { entity: "Contract", entityId: testActiveContractId } }).catch(() => {});
      await prisma.contract.delete({ where: { id: testActiveContractId } }).catch(() => {});
    }
    if (testDraftContractId) {
      await prisma.contract.delete({ where: { id: testDraftContractId } }).catch(() => {});
    }
  }

  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("Module 4: Commercial Contracts & Scope Routing Certification Suite", () => {
  describe("1. Dual-Format Payload Compatibility", () => {
    it("returns direct array payload for unpaginated GET /api/contracts", async () => {
      const res = await fetch(`${baseUrl}/contracts`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(Array.isArray(data)).toBe(true);
      expect(data.length).toBeGreaterThanOrEqual(1);

      // Verify contract objects have expected properties
      const found = data.find((c: any) => c.id === testActiveContractId);
      expect(found).toBeDefined();
      expect(found.title).toBe("Yanbu Petrochemical Infrastructure Modernization Contract");
      expect(Array.isArray(found.scopeRoutes)).toBe(true);
    });

    it("returns paginated object payload with metadata when query parameter ?page=1 is supplied", async () => {
      const res = await fetch(`${baseUrl}/contracts?page=1&pageSize=5`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(typeof data).toBe("object");
      expect(Array.isArray(data)).toBe(false);
      expect(data).toHaveProperty("items");
      expect(data).toHaveProperty("total");
      expect(data).toHaveProperty("page");
      expect(data).toHaveProperty("pageSize");

      expect(Array.isArray(data.items)).toBe(true);
      expect(data.items.length).toBeLessThanOrEqual(5);
      expect(typeof data.total).toBe("number");
      expect(data.total).toBeGreaterThanOrEqual(1);
      expect(data.page).toBe(1);
      expect(data.pageSize).toBe(5);
    });

    it("returns paginated object payload when ?format=paginated is requested", async () => {
      const res = await fetch(`${baseUrl}/contracts?format=paginated`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toHaveProperty("items");
      expect(data).toHaveProperty("total");
      expect(Array.isArray(data.items)).toBe(true);
    });
  });

  describe("2. Yanbu Industrial Auto-Partitioning Engine (40/25/20/15 Split)", () => {
    it("rejects auto-partitioning on a contract that is not in ACTIVE status", async () => {
      const res = await fetch(`${baseUrl}/contracts/${testDraftContractId}/scope-routing/auto-partition`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json"
        }
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain("ACTIVE contract");
    });

    it("partitions SAR 1,000,000.00 contract into exact Yanbu industrial standard ratios with penny-balance", async () => {
      const res = await fetch(`${baseUrl}/contracts/${testActiveContractId}/scope-routing/auto-partition`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json"
        }
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.unallocatedBalance).toBe(0);
      expect(body.partitionedAmount).toBe(1000000);
      expect(body.routesCreated).toHaveLength(4);

      // Verify individual division ratios & exact SAR amounts
      const routes = body.routesCreated;
      const civil = routes.find((r: any) => r.category === "Civil Works Sourcing");
      const manpower = routes.find((r: any) => r.category === "Manpower Supply");
      const fleet = routes.find((r: any) => r.category === "Heavy Fleet Logistics");
      const materials = routes.find((r: any) => r.category === "Procurement & Materials");

      expect(civil).toBeDefined();
      expect(civil.department).toBe("Civil Projects & Contracting Team");
      expect(civil.allocatedValue).toBe(400000.0); // 40%

      expect(manpower).toBeDefined();
      expect(manpower.department).toBe("Manpower Operations Division");
      expect(manpower.allocatedValue).toBe(250000.0); // 25%

      expect(fleet).toBeDefined();
      expect(fleet.department).toBe("Logistics & Fleet Operations");
      expect(fleet.allocatedValue).toBe(200000.0); // 20%

      expect(materials).toBeDefined();
      expect(materials.department).toBe("Supply Chain & Procurement Division");
      expect(materials.allocatedValue).toBe(150000.0); // 15%

      // Verify exact sum equals total contract value (penny-balanced SAR 0.00 remaining)
      const sum = civil.allocatedValue + manpower.allocatedValue + fleet.allocatedValue + materials.allocatedValue;
      expect(sum).toBe(1000000.0);

      // Verify persistence in DB
      const dbRoutes = await prisma.contractScopeRoute.findMany({
        where: { contractId: testActiveContractId }
      });
      expect(dbRoutes).toHaveLength(4);
    });

    it("prevents double-partitioning when contract budget is already fully allocated", async () => {
      const res = await fetch(`${baseUrl}/contracts/${testActiveContractId}/scope-routing/auto-partition`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json"
        }
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("already fully allocated");
    });
  });

  describe("3. Over-Allocation Guardrails", () => {
    it("rejects manual scope allocation exceeding total contract value with 400 OVER_ALLOCATION_EXCEEDED", async () => {
      // Contract is 1,000,000 and currently 1,000,000 is allocated. Attempting to add 50,000 must fail.
      const res = await fetch(`${baseUrl}/contracts/${testActiveContractId}/scope-routing`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          category: "Civil Works Sourcing",
          department: "Civil Projects & Contracting Team",
          allocatedValue: 50000,
          notes: "Extra allocation beyond contract total cap"
        })
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe("OVER_ALLOCATION_EXCEEDED");
      expect(body.error).toContain("Over-allocation Warning");
    });

    it("rejects negative or invalid allocatedValue amounts", async () => {
      const res = await fetch(`${baseUrl}/contracts/${testActiveContractId}/scope-routing`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          category: "Civil Works Sourcing",
          department: "Civil Projects & Contracting Team",
          allocatedValue: -10000
        })
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("positive number");
    });
  });

  describe("4. Scope Revocation & Unallocated Balance Restoration", () => {
    let deletedRouteId: string;
    let deletedAmount: number;

    it("deletes a routed scope and restores the unallocated contract balance", async () => {
      // Find the Heavy Fleet Logistics scope (SAR 200,000.00)
      const routes = await prisma.contractScopeRoute.findMany({
        where: { contractId: testActiveContractId }
      });
      const fleetRoute = routes.find((r: any) => r.category === "Heavy Fleet Logistics");
      expect(fleetRoute).toBeDefined();

      deletedRouteId = fleetRoute.id;
      deletedAmount = fleetRoute.allocatedValue;
      expect(deletedAmount).toBe(200000.0);

      // Call DELETE endpoint
      const deleteRes = await fetch(`${baseUrl}/contracts/${testActiveContractId}/scope-routing/${deletedRouteId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      expect(deleteRes.status).toBe(200);
      const deleteBody = await deleteRes.json();
      expect(deleteBody.success).toBe(true);

      // Verify route is removed from DB
      const remainingRoutes = await prisma.contractScopeRoute.findMany({
        where: { contractId: testActiveContractId }
      });
      expect(remainingRoutes).toHaveLength(3);

      // Query contract via GET /api/contracts/:id
      const contractRes = await fetch(`${baseUrl}/contracts/${testActiveContractId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      expect(contractRes.status).toBe(200);
      const contractData = await contractRes.json();

      // Verify scopeRoutes & scopeRoutings alias
      expect(contractData.scopeRoutes).toHaveLength(3);
      expect(contractData.scopeRoutings).toHaveLength(3);

      const remainingAllocated = contractData.scopeRoutes.reduce(
        (sum: number, r: any) => sum + (parseFloat(r.allocatedValue) || 0),
        0
      );
      expect(remainingAllocated).toBe(800000.0);

      const unallocatedBalance = contractData.value - remainingAllocated;
      expect(unallocatedBalance).toBe(200000.0); // Exact restoration of the 200k balance
    });
  });

  describe("5. Role-Based Financial Masking (RBAC Clearance)", () => {
    it("masks contract value to 'Restricted' for non-cleared Viewer role via API", async () => {
      const res = await fetch(`${baseUrl}/contracts/${testActiveContractId}`, {
        headers: { Authorization: `Bearer ${viewerToken}` }
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.id).toBe(testActiveContractId);
      // Value must be masked to "Restricted"
      expect(data.value).toBe("Restricted");
    });

    it("delivers unmasked raw numeric values for authorized Admin role via API", async () => {
      const res = await fetch(`${baseUrl}/contracts/${testActiveContractId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.id).toBe(testActiveContractId);
      expect(typeof data.value).toBe("number");
      expect(data.value).toBe(1000000.0);
    });

    it("rejects unauthorized roles (e.g. Supervisor without contracts:view permission) with 403 Forbidden", async () => {
      const res = await fetch(`${baseUrl}/contracts`, {
        headers: { Authorization: `Bearer ${supervisorToken}` }
      });

      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toBe("Access denied");
    });

    it("verifies maskEntity utility correctly masks sensitive contract fields for Viewer and Supervisor", () => {
      const sampleContract = {
        id: "c-123",
        code: "CNT-2026-001",
        title: "Test Contract",
        value: 750000,
        amount: 750000
      };

      const maskedForViewer = maskEntity(sampleContract, "Viewer");
      expect(maskedForViewer.value).toBe("Restricted");
      expect(maskedForViewer.amount).toBe("Restricted");
      expect(maskedForViewer.title).toBe("Test Contract");

      const maskedForSupervisor = maskEntity(sampleContract, "Supervisor");
      expect(maskedForSupervisor.value).toBe("Restricted");

      const maskedForAdmin = maskEntity(sampleContract, "Admin");
      expect(maskedForAdmin.value).toBe(750000);
    });
  });

  describe("6. SOCPA Audit Trail Logging Verification", () => {
    it("records 'contract_auto_partitioned' audit entry in the AuditLog ledger", async () => {
      const auditEntries = await prisma.auditLog.findMany({
        where: {
          entity: "Contract",
          entityId: testActiveContractId,
          action: "contract_auto_partitioned"
        }
      });

      expect(auditEntries.length).toBeGreaterThanOrEqual(1);
      const entry = auditEntries[0];
      expect(entry.action).toBe("contract_auto_partitioned");
      // The audit contract records the actual allocation and authenticated actor,
      // not an obsolete template marketing label absent from the request.
      expect(entry.entityId).toBe(testActiveContractId);
      expect(entry.details).toContain("Auto-partitioned budget");
      expect(entry.details).toContain("40% Civil, 25% Manpower, 20% Fleet, 15% Materials");
      expect(entry.details).toContain(testAdminEmail);
      expect(entry.details).toContain(`id:${testAdminId}`);
      expect(entry.details).toContain("SAR 1000000.00");
    });

    it("records 'contract_scope_route_deleted' audit entry in the AuditLog ledger upon scope revocation", async () => {
      const auditEntries = await prisma.auditLog.findMany({
        where: {
          entity: "Contract",
          entityId: testActiveContractId,
          action: "contract_scope_route_deleted"
        }
      });

      expect(auditEntries.length).toBeGreaterThanOrEqual(1);
      const entry = auditEntries[0];
      expect(entry.action).toBe("contract_scope_route_deleted");
      expect(entry.details).toContain("Revoked scope route");
    });
  });
});
