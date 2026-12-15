import { reconcileFiscalDocument } from "../services/fiscal-documents";
import { handleZatcaQueueSync } from "../services/zatca-queue";
import express from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { prisma, hasPermission, logAudit, getSystemSettings, updateSystemSettings, revokeUserSession, restoreUserSession, ROLES } from "../utils";
import { zatcaProvider, decodeZatcaTlvQrCode } from "../lib/zatcaProvider";
import {
  EmailIdentityError,
  assertNormalizedEmailAvailableInTx,
  findEmailIdentityConflicts,
  runSerializableUserWriteTransaction,
  validateCanonicalEmail,
} from "../lib/email-identity";

const router = express.Router();
router.get("/zatca/recovery", async (req, res) => {
  const role = (req as any).user?.role;
  if (!hasPermission(role, "admin", "edit") || !hasPermission(role, "finance", "approve")) return res.status(403).json({ error: "Access denied" });
  const documents = await prisma.fiscalDocument.findMany({ where: { state: { in: ["PREPARING", "SUBMITTING", "UNCERTAIN"] } },
    select: { id: true, invoiceId: true, counter: true, state: true, invoiceHash: true, createdAt: true, lastError: true, invoice: { select: { code: true } } }, orderBy: { createdAt: "asc" }, take: 100 });
  res.json({ items: documents, notice: "Verify each UUID against gateway records before recording a Finance attestation. Up to 100 oldest unresolved documents." });
});
router.post("/zatca/recovery/:id", async (req, res) => {
  const actor = (req as any).user;
  if (!hasPermission(actor?.role, "admin", "edit") || !hasPermission(actor?.role, "finance", "approve")) return res.status(403).json({ error: "Access denied" });
  if (!["ACCEPTED", "REJECTED", "ABANDON_PREPARATION"].includes(req.body.decision)) return res.status(400).json({ error: "Select a supported recovery decision." });
  try { res.json(await reconcileFiscalDocument(req.params.id, req.body.decision, req.body.evidenceReference, actor)); }
  catch (error: any) { res.status(error.httpStatus || 500).json({ error: error.message, code: error.code }); }
});
router.post(["/zatca/queue-sync", "/zatca/sync-queue"], async (req, res) => {
  const role = (req as any).user?.role;
  if (!hasPermission(role, "admin", "edit") || !hasPermission(role, "finance", "approve")) return res.status(403).json({ error: "Administrative and Finance approval permissions are required." });
  await logAudit("ZATCA_QUEUE_REQUEST", "FinanceInvoice", "queue", "Authorized interactive queue synchronization", (req as any).user);
  return handleZatcaQueueSync(req, res);
});

router.get("/users", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const users = await prisma.user.findMany({
      select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
      orderBy: { createdAt: 'desc' }
    });
    res.json(users);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

router.get("/users/email-conflicts", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const report = await findEmailIdentityConflicts(prisma);
    res.json(report);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to inspect email identity conflicts" });
  }
});

router.post("/users", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { email, name, role: newUserRole, password } = req.body || {};
    const emailCheck = validateCanonicalEmail(email);
    const trimmedName = typeof name === "string" ? name.trim() : "";
    const rawPassword = typeof password === "string" ? password : "";

    if (!emailCheck.valid || !trimmedName || !newUserRole || !rawPassword) {
      return res.status(400).json({
        error: !emailCheck.valid ? emailCheck.error : "Missing required fields",
      });
    }
    if (!ROLES.includes(newUserRole as any)) {
      return res.status(400).json({ error: `Invalid role: ${newUserRole}` });
    }

    const canonicalEmail = emailCheck.normalizedEmail;
    const passwordHash = await bcrypt.hash(rawPassword, 10);

    const user = await runSerializableUserWriteTransaction(prisma, async (tx) => {
      await assertNormalizedEmailAvailableInTx(tx, canonicalEmail);
      return await tx.user.create({
        data: {
          email: canonicalEmail,
          name: trimmedName,
          role: newUserRole,
          passwordHash,
          isActive: true,
        },
        select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
      });
    });

    await logAudit("user created", "User", user.id, `Created user ${canonicalEmail} with role ${newUserRole}`, actor || role);
    res.status(201).json(user);
  } catch (e: any) {
    if (e instanceof EmailIdentityError) {
      return res.status(e.httpStatus).json({ error: e.message, code: e.code });
    }
    res.status(500).json({ error: "Failed to create user" });
  }
});

const userUpdateSchema = z.object({
  email: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  role: z.string().min(1).optional(),
  isActive: z.boolean().optional()
});

router.put("/users/:id", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const validation = userUpdateSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: "Invalid data" });
    }
    if (validation.data.role && !ROLES.includes(validation.data.role as any)) {
      return res.status(400).json({ error: `Invalid role: ${validation.data.role}` });
    }

    const updatePayload: { email?: string; name?: string; role?: string; isActive?: boolean } = {};
    if (validation.data.name !== undefined) {
      const trimmedName = validation.data.name.trim();
      if (!trimmedName) {
        return res.status(400).json({ error: "Invalid name" });
      }
      updatePayload.name = trimmedName;
    }
    if (validation.data.role !== undefined) {
      updatePayload.role = validation.data.role;
    }
    if (validation.data.isActive !== undefined) {
      updatePayload.isActive = validation.data.isActive;
    }
    if (validation.data.email !== undefined) {
      const emailCheck = validateCanonicalEmail(validation.data.email);
      if (!emailCheck.valid) {
        return res.status(400).json({ error: emailCheck.error || "Invalid email address" });
      }
      updatePayload.email = emailCheck.normalizedEmail;
    }

    const targetId = String(req.params.id);
    const { previousEmail, user } = await runSerializableUserWriteTransaction(prisma, async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: targetId },
        select: { id: true, email: true, role: true, isActive: true },
      });
      if (!existing) {
        throw new EmailIdentityError(404, "USER_NOT_FOUND", "User not found");
      }

      if (updatePayload.email !== undefined) {
        await assertNormalizedEmailAvailableInTx(tx, updatePayload.email, targetId);
      }

      const updated = await tx.user.update({
        where: { id: targetId },
        data: updatePayload,
        select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
      });

      return { previousEmail: existing.email, user: updated };
    });

    if (user.isActive === false) {
      revokeUserSession(user.id, previousEmail);
      revokeUserSession(user.id, user.email);
    } else if (user.isActive === true) {
      restoreUserSession(user.id, previousEmail);
      restoreUserSession(user.id, user.email);
    }

    const emailChangeNote =
      previousEmail !== user.email ? `, email=${previousEmail} -> ${user.email}` : "";
    await logAudit(
      "user updated",
      "User",
      user.id,
      `Updated user ${user.email} (role=${user.role}, isActive=${user.isActive}${emailChangeNote})`,
      actor || role
    );
    res.json(user);
  } catch (e: any) {
    if (e instanceof EmailIdentityError) {
      return res.status(e.httpStatus).json({ error: e.message, code: e.code });
    }
    res.status(500).json({ error: "Failed to update user" });
  }
});

router.get("/settings", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const settings = await getSystemSettings();
    res.json(settings);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to fetch settings", details: e.message });
  }
});

router.put("/settings", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const updatedSettings = await updateSystemSettings(req.body || {}, actor || role);
    res.json({ success: true, settings: updatedSettings });
  } catch (e: any) {
    const status = e.httpStatus || 500;
    res.status(status).json({
      error: e.message || "Failed to update settings",
      code: e.code || "SETTINGS_UPDATE_FAILED",
    });
  }
});

router.get("/numbering", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const sequences = await prisma.numberingSequence.findMany();
    res.json(sequences);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to fetch numbering sequences" });
  }
});

router.put("/numbering/:id", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const seq = await prisma.numberingSequence.update({
      where: { id: req.params.id },
      data: {
        prefix: req.body.prefix,
        sequence: parseInt(req.body.sequence)
      }
    });
    await logAudit(
      "update_numbering",
      "NumberingSequence",
      seq.id,
      `Updated sequence prefix/counter for ${seq.recordType} to prefix: ${seq.prefix}, sequence: ${seq.sequence}`,
      actor || role
    );
    res.json(seq);
  } catch (e: any) {
    res.status(500).json({ error: "Failed to update numbering sequence" });
  }
});

router.get("/zatca-status", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view") && role !== "Finance Manager" && role !== "MD / Executive Director") {
      return res.status(403).json({ error: "Access denied" });
    }

    const certsDir = path.join(process.cwd(), "certs", "zatca");
    const csidPath = process.env.ZATCA_CSID_PATH || path.join(certsDir, "csid.pem");
    const complianceCsidPath = path.join(certsDir, "compliance-csid.pem");
    const csrPath = path.join(certsDir, "zatca-csr.pem");

    const envCsid = (process.env.ZATCA_CERTIFICATE || process.env.ZATCA_CSID || "").trim();
    const hasCsidFile = fs.existsSync(csidPath);
    const hasCsid = hasCsidFile || Boolean(envCsid);
    const hasComplianceCsid = fs.existsSync(complianceCsidPath);
    const hasCsr = fs.existsSync(csrPath);
    const simulationMode = zatcaProvider.isSimulationMode();
    const gatewayUrl = zatcaProvider.getGatewayBaseUrl();

    // Parse genuine X.509 certificate metadata (no fabricated serials or synthetic 5-year dates)
    const parseX509Info = (rawInput: string | null) => {
      if (!rawInput) return null;
      try {
        const trimmed = rawInput.trim();
        let pem = trimmed;
        if (!trimmed.includes("BEGIN CERTIFICATE")) {
          // ZATCA CSIDs are sometimes base64-encoded PEM or DER
          const decoded = Buffer.from(trimmed, "base64").toString("utf-8");
          if (decoded.includes("BEGIN CERTIFICATE")) {
            pem = decoded;
          } else {
            const wrapped = trimmed.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") || trimmed;
            pem = `-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----`;
          }
        }
        const x509 = new crypto.X509Certificate(pem);
        const validFrom = new Date(x509.validFrom);
        const validTo = new Date(x509.validTo);
        const daysUntilExpiry = Math.ceil((validTo.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
        return {
          serial: x509.serialNumber,
          subject: x509.subject,
          issuer: x509.issuer,
          validFrom: validFrom.toISOString(),
          validTo: validTo.toISOString(),
          daysUntilExpiry,
        };
      } catch {
        return null;
      }
    };

    const rawPcsid = hasCsidFile ? fs.readFileSync(csidPath, "utf-8") : (envCsid || null);
    const parsedPcsid = parseX509Info(rawPcsid);
    const rawCcsid = hasComplianceCsid ? fs.readFileSync(complianceCsidPath, "utf-8") : null;
    const parsedCcsid = parseX509Info(rawCcsid);

    const pcsidExpiryAlert: "NOT_ONBOARDED" | "EXPIRED" | "CRITICAL_7D" | "WARNING_30D" | "HEALTHY" =
      !hasCsid || !parsedPcsid
        ? "NOT_ONBOARDED"
        : parsedPcsid.daysUntilExpiry <= 0
          ? "EXPIRED"
          : parsedPcsid.daysUntilExpiry <= 7
            ? "CRITICAL_7D"
            : parsedPcsid.daysUntilExpiry <= 30
              ? "WARNING_30D"
              : "HEALTHY";

    const totalInvoices = await prisma.financeInvoice.count();
    const clearedInvoices = await prisma.financeInvoice.count({
      where: { zatcaClearanceStatus: { in: ["CLEARED", "REPORTED"] } },
    });
    const pendingInvoices = await prisma.financeInvoice.count({
      where: {
        OR: [
          { zatcaClearanceStatus: "PENDING" },
          { zatcaClearanceStatus: null },
        ],
        status: { not: "CANCELLED" },
      },
    });
    const rejectedInvoices = await prisma.financeInvoice.count({
      where: { zatcaClearanceStatus: "REJECTED" },
    });
    const rejectedInvoiceList = await prisma.financeInvoice.findMany({
      where: { zatcaClearanceStatus: "REJECTED" },
      include: { client: { select: { name: true, vatNumber: true } } },
      orderBy: { updatedAt: "desc" },
      take: 10,
    });

    const complianceRate = totalInvoices > 0
      ? Number(((clearedInvoices / totalInvoices) * 100).toFixed(1))
      : 100;

    const lastCleared = await prisma.financeInvoice.findFirst({
      where: { zatcaClearanceStatus: { in: ["CLEARED", "REPORTED"] } },
      include: { client: true },
      orderBy: [{ zatcaSubmittedAt: "desc" }, { updatedAt: "desc" }],
    });

    let decodedTlv = null;
    if (lastCleared?.zatcaQrCode) {
      try {
        const rawTags = decodeZatcaTlvQrCode(lastCleared.zatcaQrCode);
        decodedTlv = {
          sellerName: rawTags[1] || "",
          vatNumber: rawTags[2] || "",
          timestamp: rawTags[3] || "",
          invoiceTotal: rawTags[4] || "",
          vatTotal: rawTags[5] || "",
        };
      } catch (e) {
        // Ignore decode error
      }
    }

    const recentAudits = await prisma.auditLog.findMany({
      where: {
        OR: [
          { action: { contains: "ZATCA" } },
          { details: { contains: "ZATCA" } },
          { entity: "FinanceInvoice" },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 6,
    });

    const settings = await getSystemSettings();
    const environment = (process.env.ZATCA_ENVIRONMENT || process.env.ZATCA_ENV || "sandbox").toLowerCase();

    res.json({
      egs: {
        solutionName: "GCM-ERP-YANBU-01",
        organizationName: settings.companyName,
        organizationalUnit: settings.city || "Headquarters",
        vatNumber: settings.vatRegistrationNumber,
        crNumber: settings.crNumber,
        environment,
        simulationMode,
        gatewayUrl,
        complianceGrade: simulationMode
          ? "SIMULATED_SANDBOX_MODE"
          : (hasCsid && parsedPcsid && parsedPcsid.daysUntilExpiry > 0 ? "PHASE_2_CERTIFIED" : "ONBOARDING_REQUIRED"),
        status: simulationMode
          ? "SIMULATION_MODE"
          : (hasCsid ? (pcsidExpiryAlert === "EXPIRED" ? "CSID_EXPIRED" : "ACTIVE_PRODUCTION_COMPLIANT") : (hasComplianceCsid ? "COMPLIANCE_MODE" : "ONBOARDING_REQUIRED")),
      },
      certificates: {
        productionCsid: {
          exists: hasCsid,
          parsed: Boolean(parsedPcsid),
          serial: parsedPcsid?.serial || null,
          commonName: parsedPcsid?.subject || (hasCsid ? "Configured (non-X509 token)" : null),
          issuer: parsedPcsid?.issuer || null,
          validFrom: parsedPcsid?.validFrom || null,
          validTo: parsedPcsid?.validTo || null,
          expiresAt: parsedPcsid?.validTo || null,
          daysUntilExpiry: parsedPcsid?.daysUntilExpiry ?? null,
          expiryAlert: pcsidExpiryAlert,
          status: !hasCsid
            ? "PENDING_ONBOARDING"
            : pcsidExpiryAlert === "EXPIRED"
              ? "EXPIRED"
              : (pcsidExpiryAlert === "CRITICAL_7D" || pcsidExpiryAlert === "WARNING_30D")
                ? "RENEWAL_REQUIRED"
                : "ACTIVE",
        },
        complianceCsid: {
          exists: hasComplianceCsid,
          parsed: Boolean(parsedCcsid),
          serial: parsedCcsid?.serial || null,
          validFrom: parsedCcsid?.validFrom || null,
          validTo: parsedCcsid?.validTo || null,
          expiresAt: parsedCcsid?.validTo || null,
          daysUntilExpiry: parsedCcsid?.daysUntilExpiry ?? null,
          status: hasComplianceCsid ? "ACTIVE" : "PENDING",
        },
        csr: {
          exists: hasCsr,
          algorithm: "ECDSA (secp256k1 / prime256v1)",
          digest: "SHA-256",
        },
      },
      metrics: {
        totalInvoices,
        clearedInvoices,
        pendingInvoices,
        rejectedInvoices,
        complianceRate,
      },
      rejectedInvoiceList: rejectedInvoiceList.map((inv) => {
        let errorMsg = "Rejected by ZATCA validation";
        if (inv.zatcaGatewayResponse) {
          try {
            const parsed = JSON.parse(inv.zatcaGatewayResponse);
            errorMsg = parsed?.rejectionReason || parsed?.errors?.[0] || parsed?.message || errorMsg;
          } catch {
            errorMsg = inv.zatcaGatewayResponse.slice(0, 200);
          }
        }
        return {
          id: inv.id,
          code: inv.code,
          clientName: inv.client?.name || "—",
          amount: inv.amount,
          vatAmount: inv.vatAmount,
          zatcaError: errorMsg,
          updatedAt: inv.updatedAt,
        };
      }),
      lastClearedInvoice: lastCleared ? {
        id: lastCleared.id,
        code: lastCleared.code,
        amount: lastCleared.amount,
        vatAmount: lastCleared.vatAmount ?? Number((lastCleared.amount * Number(settings.vatRate ?? 0.15)).toFixed(2)),
        clientName: lastCleared.client?.name || "Corporate Client",
        clientVatNumber: lastCleared.client?.vatNumber || null,
        zatcaUuid: lastCleared.zatcaUuid,
        zatcaInvoiceHash: lastCleared.zatcaInvoiceHash,
        zatcaPreviousInvoiceHash: lastCleared.zatcaPreviousInvoiceHash,
        zatcaClearanceStatus: lastCleared.zatcaClearanceStatus,
        zatcaSubmittedAt: lastCleared.zatcaSubmittedAt || lastCleared.updatedAt,
        zatcaQrCode: lastCleared.zatcaQrCode,
        decodedTlv,
      } : null,
      recentAudits,
    });
  } catch (e: any) {
    console.error("Failed to fetch ZATCA status:", e);
    res.status(500).json({ error: "Failed to fetch ZATCA compliance status", message: e.message });
  }
});

router.post("/zatca/simulate-clearance", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit") && role !== "Finance Manager" && role !== "MD / Executive Director") {
      return res.status(403).json({ error: "Access denied" });
    }
    if (!zatcaProvider.isSimulationMode()) {
      return res.status(403).json({
        error: "Simulated ZATCA clearance is disabled when ZATCA_ENV=production. Use live invoice issuance instead.",
        code: "SIMULATION_FORBIDDEN_IN_PRODUCTION",
      });
    }

    let inv = await prisma.financeInvoice.findFirst({
      where: {
        OR: [
          { zatcaClearanceStatus: null },
          { zatcaClearanceStatus: "PENDING" },
        ],
      },
      include: { client: true },
    });

    if (!inv) {
      inv = await prisma.financeInvoice.findFirst({
        include: { client: true },
        orderBy: { createdAt: "desc" },
      });
    }

    if (!inv) {
      return res.status(404).json({ error: "No invoice found to clear." });
    }

    const settings = await getSystemSettings();
    const vatRate = Number(settings.vatRate ?? 0.15);
    const baseAmount = Number(Number(inv.amount).toFixed(2));
    const vatAmount = Number((baseAmount * vatRate).toFixed(2));

    const result = await zatcaProvider.submitInvoiceForClearance({
      id: inv.id,
      code: inv.code,
      clientId: inv.clientId,
      amount: baseAmount,
      vatAmount,
      sellerName: settings.companyName,
      vatRegistrationNumber: settings.vatRegistrationNumber,
      sellerCrNumber: settings.crNumber,
      sellerStreet: settings.street,
      sellerBuildingNumber: settings.buildingNumber,
      sellerCity: settings.city,
      sellerPostalZone: settings.postalZone,
      clientName: inv.client?.name || "",
      clientVatNumber: inv.client?.vatNumber || "",
      clientStreet: inv.client?.street || "",
      clientBuildingNumber: inv.client?.buildingNumber || "",
      clientCity: inv.client?.city || "",
      clientPostalZone: inv.client?.postalZone || "",
    });

    // This endpoint is a diagnostic preview: never replace an invoice's statutory identity or GL.
    if (result.status === "REJECTED") return res.status(422).json({success:false,error:"Simulation validation rejected the preview.",clearanceResult:result});
    if (!result.simulationMode) return res.status(503).json({error:"Dry-run provider did not return a simulated result."});
    const updated = { id: inv.id, code: inv.code };

    await logAudit(
      "ZATCA_SIMULATED_CLEARANCE",
      "FinanceInvoice",
      inv.id,
      `Nonpersistent ZATCA preview for ${inv.code} (${result.complianceStatus}). Preview UUID: ${result.uuid}. Invoice identity, artifacts and ledger unchanged.`,
      actor || role
    );

    res.json({
      success: true,
      simulationMode: result.simulationMode,
      complianceStatus: result.complianceStatus,
      invoice: updated,
      clearanceResult: result,
    });
  } catch (e: any) {
    console.error("Clearance error:", e);
    res.status(500).json({ error: "Failed to simulate clearance", message: e.message });
  }
});

export default router;

