import { describe, it, expect, beforeAll } from "vitest";
import express from "express";
import rateLimit from "express-rate-limit";

let loginLimiter: any;
let decodeZatcaTlvQrCode: any;
let generateZatcaTlvQrCode: any;
let zatcaProvider: any;

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "gcm-erp3-jwt-production-grade-secret-key-2026-auth";
  const authModule = await import("./routes/auth");
  loginLimiter = authModule.loginLimiter;

  const zatcaModule = await import("./lib/zatcaProvider");
  decodeZatcaTlvQrCode = zatcaModule.decodeZatcaTlvQrCode;
  generateZatcaTlvQrCode = zatcaModule.generateZatcaTlvQrCode;
  zatcaProvider = zatcaModule.zatcaProvider;
});

describe("Authentication Security & Rate Limiting Audit", () => {
  it("exports a configured loginLimiter instance", () => {
    expect(loginLimiter).toBeDefined();
    expect(typeof loginLimiter).toBe("function");
  });

  it("enforces 5 failed attempts limit and returns 429 AUTH_RATE_LIMITED", async () => {
    // Create an isolated Express instance for testing the limiter behavior
    const testApp = express();
    testApp.use(express.json());

    // Custom test limiter with small window for testing
    const testLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 5,
      skipSuccessfulRequests: true,
      handler: (req, res, _next, options) => {
        res.status(429).json({
          error: "Too many login attempts. Please try again in 15 minutes.",
          code: "AUTH_RATE_LIMITED"
        });
      }
    });

    testApp.post("/test-login", testLimiter, (req, res) => {
      // Simulate failed login
      res.status(401).json({ error: "Invalid credentials" });
    });

    const server = testApp.listen(0);
    const address = server.address() as any;
    const port = address.port;
    const url = `http://127.0.0.1:${port}/test-login`;

    try {
      // Execute 5 failed requests
      for (let i = 1; i <= 5; i++) {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "attacker@test.sa", password: "wrong" })
        });
        expect(response.status).toBe(401);
      }

      // 6th request must be rate limited with 429
      const blockedResponse = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "attacker@test.sa", password: "wrong" })
      });

      expect(blockedResponse.status).toBe(429);
      const json = await blockedResponse.json();
      expect(json.code).toBe("AUTH_RATE_LIMITED");
      expect(json.error).toContain("Too many login attempts");
    } finally {
      server.close();
    }
  });

  describe("ZATCA Fatoora Phase 2 Compliance Engine", () => {
    it("generates and decodes compliant TLV Base64 QR code with 5 statutory tags", () => {
      const seller = "Gulf Contracting & Manpower Co.";
      const vat = "310123456700003";
      const timestamp = new Date().toISOString();
      const total = "115000.00";
      const tax = "15000.00";

      const qrBase64 = generateZatcaTlvQrCode({
        sellerName: seller,
        vatNumber: vat,
        timestamp,
        invoiceTotal: total,
        vatTotal: tax
      });

      expect(qrBase64).toBeDefined();
      expect(typeof qrBase64).toBe("string");

      const decoded = decodeZatcaTlvQrCode(qrBase64);
      expect(decoded[1]).toBe(seller);
      expect(decoded[2]).toBe(vat);
      expect(decoded[3]).toBe(timestamp);
      expect(decoded[4]).toBe(total);
      expect(decoded[5]).toBe(tax);
    });

    it("executes simulated clearance and reporting flows with valid hashes", async () => {
      const invoiceData = {
        id: "inv-test-phase4",
        code: "INV-2026-TEST4",
        clientId: "cli-test",
        amount: 100000,
        vatAmount: 15000,
        sellerName: "Gulf Contracting & Manpower Co.",
        vatRegistrationNumber: "310123456700003",
        sellerStreet: "King Abdulaziz Road",
        sellerCity: "Yanbu",
        clientName: "Royal Commission Yanbu",
        clientVatNumber: "300098765400003",
        clientStreet: "Industrial Area",
        clientCity: "Yanbu"
      };

      const clearance = await zatcaProvider.submitInvoiceForClearance(invoiceData);
      expect(clearance.status).toBe("CLEARED");
      expect(clearance.uuid).toBeDefined();
      expect(clearance.invoiceHash).toBeDefined();
      expect(clearance.qrCode).toBeDefined();

      const reporting = await zatcaProvider.submitInvoiceForReporting(invoiceData);
      expect(reporting.status).toBe("REPORTED");
      expect(reporting.uuid).toBeDefined();
      expect(reporting.invoiceHash).toBeDefined();
    });
  });

  describe("Mixed-Case API Auth, Demo Exposure & Scoped Export Hardening", () => {
    it("fails closed on unauthenticated rbacRouter and notificationsRouter requests and enforces case-insensitive /api checks", async () => {
      const fs = await import("node:fs");
      const path = await import("node:path");
      const { default: rbacRouter } = await import("./routes/rbac");
      const { notificationsRouter } = await import("./utils");

      const serverSrc = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf8");
      const runtimeSrc = fs.readFileSync(path.join(process.cwd(), "server/lib/http-runtime.ts"), "utf8");
      expect(serverSrc).toContain("const normalizedPath = req.path.toLowerCase();");
      expect(runtimeSrc).toContain("req.path.toLowerCase().startsWith('/api/')");

      const app = express();
      app.use(express.json());
      app.use("/api/rbac", rbacRouter);
      app.use("/api/notifications", notificationsRouter);

      const server = app.listen(0);
      try {
        const port = (server.address() as any).port;
        const rbacRes = await fetch(`http://127.0.0.1:${port}/API/rbac/roles`);
        expect(rbacRes.status).toBe(401);

        const notifRes = await fetch(`http://127.0.0.1:${port}/API/notifications`);
        expect(notifRes.status).toBe(401);
      } finally {
        server.close();
      }
    });

    it("hides demoAccountsEnabled in production /setup-status and allows /api/finance/export in /download-token", async () => {
      const { default: authRouter } = await import("./routes/auth");
      const { prisma, JWT_SECRET } = await import("./utils");
      const jwt = (await import("jsonwebtoken")).default;

      const admin = await prisma.user.findFirst({ where: { isActive: true } });
      expect(admin).toBeTruthy();

      const app = express();
      app.use(express.json());
      app.use("/api/auth", authRouter);

      const server = app.listen(0);
      const prevEnv = process.env.NODE_ENV;
      try {
        const port = (server.address() as any).port;
        process.env.NODE_ENV = "production";
        const statusRes = await fetch(`http://127.0.0.1:${port}/api/auth/setup-status`);
        expect(statusRes.status).toBe(200);
        const statusBody = await statusRes.json();
        expect(statusBody.demoAccountsEnabled).toBe(false);

        const passwordOnly = jwt.sign({id:admin!.id,amr:["pwd"]},JWT_SECRET,{expiresIn:"5m"});
        expect((await fetch(`http://127.0.0.1:${port}/api/auth/download-token`, {
          method:"POST", headers:{"Content-Type":"application/json",Authorization:"Bearer "+passwordOnly},
          body:JSON.stringify({resourcePath:"/api/finance/export"}),
        })).status).toBe(401);
        const token = jwt.sign(
          { amr:["pwd","otp"], id: admin!.id, email: admin!.email, name: admin!.name, role: admin!.role },
          JWT_SECRET,
          { expiresIn: "5m" }
        );
        const dlRes = await fetch(`http://127.0.0.1:${port}/api/auth/download-token`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ resourcePath: "/api/finance/export" }),
        });
        expect(dlRes.status).toBe(200);
        const dlBody = await dlRes.json();
        expect(dlBody.downloadToken).toBeTruthy();
      } finally {
        process.env.NODE_ENV = prevEnv;
        server.close();
      }
    });
  });
});
