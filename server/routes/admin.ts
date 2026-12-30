import { sendRouteError, sendServerError } from "../lib/http-runtime";
import {restrictedDeletes} from '../services/restricted-deletes';
import { validatePasswordComplexity } from "../lib/admin-provisioning";
import { reconcileFiscalDocument } from "../services/fiscal-documents";
import { handleZatcaQueueSync } from "../services/zatca-queue";
import express from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { isEphemeralPreviewMode } from "../init-env";
import { prisma, hasPermission, logAudit, getSystemSettings, updateSystemSettings, revokeUserSession, restoreUserSession, ROLES, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import { zatcaProvider, decodeZatcaTlvQrCode } from "../lib/zatcaProvider";
import { accountingToday } from "../lib/accounting-date";
import {
  EmailIdentityError,
  assertNormalizedEmailAvailableInTx,
  findEmailIdentityConflicts,
  runSerializableUserWriteTransaction,
  validateCanonicalEmail,
} from "../lib/email-identity";

const router = express.Router();

function safeAdminError(req: any, res: any, err: any, genericMessage: string, fallbackCode?: string) {
  const status = Number(err?.httpStatus || err?.statusCode || 500);
  const requestId = String(req?.requestId || req?.headers?.["x-request-id"] || crypto.randomUUID());
  console.error(`[ADMIN_ERROR][req:${requestId}] ${genericMessage}:`, err);
  if (status >= 400 && status < 500 && err?.message) {
    return sendRouteError(res, req, err, status, genericMessage, () => ({ error: err.message, ...(err.code || fallbackCode ? { code: err.code || fallbackCode } : {}), requestId }));
  }
  return sendServerError(res, req, err, genericMessage);
}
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
  catch (error: any) { return safeAdminError(req, res, error, "Failed to reconcile fiscal document", error?.code); }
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
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.user.count(),
    ]);
    const { items } = applyPaginationHeaders(res, rows, pagination.limit, total);
    res.json(items);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch users");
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
    sendServerError(res, req, e, "Failed to inspect email identity conflicts");
  }
});

router.post("/users", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { email, name, role: newUserRole, password, isActive } = req.body || {};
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
    const strength = validatePasswordComplexity(rawPassword);
    if (!strength.valid) return res.status(400).json({error:strength.errors.join(" ")});
    if (["System Admin","Admin"].includes(newUserRole) && role !== "System Admin") {
      return res.status(403).json({ error: "Only System Admin may provision administrator accounts." });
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
          isActive: typeof isActive === "boolean" ? isActive : true,
        },
        select: { id: true, email: true, name: true, role: true, isActive: true, createdAt: true },
      });
    });

    await logAudit("user created", "User", user.id, `Created user ${canonicalEmail} with role ${newUserRole}`, actor || role);
    res.status(201).json(user);
  } catch (e: any) {
    if (e instanceof EmailIdentityError) {
      return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code }));
    }
    sendServerError(res, req, e, "Failed to create user");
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

      if (updatePayload.role === "Admin" && existing.role !== "Admin" && role !== "System Admin")
        throw new EmailIdentityError(403,"FORBIDDEN_ADMIN_GRANT","Only System Admin can grant Admin.");
      if ((existing.role === "System Admin" || updatePayload.role === "System Admin") && role !== "System Admin") {
        throw new EmailIdentityError(403, "FORBIDDEN_SYSTEM_ADMIN", "Only System Admin may modify or assign System Admin authority.");
      }
      if (actor?.id && existing.id === actor.id && updatePayload.isActive === false) {
        throw new EmailIdentityError(400, "SELF_DEACTIVATION_FORBIDDEN", "You cannot deactivate your own active administrator account.");
      }
      if (
        (updatePayload.isActive === false ||
          (updatePayload.role !== undefined && !["Admin", "System Admin"].includes(updatePayload.role))) &&
        existing.isActive &&
        ["Admin", "System Admin"].includes(existing.role)
      ) {
        const remainingAdmins = await tx.user.count({
          where: {
            id: { not: targetId },
            isActive: true,
            role: { in: ["Admin", "System Admin"] },
          },
        });
        if (remainingAdmins === 0) {
          throw new EmailIdentityError(400, "LAST_ADMIN_LOCKOUT", "Cannot deactivate or demote the last active administrator account.");
        }
      }

      if (updatePayload.email !== undefined) {
        await assertNormalizedEmailAvailableInTx(tx, updatePayload.email, targetId);
      }

      const updated = await tx.user.update({
        where: { id: targetId },
        data: { ...updatePayload, ...((updatePayload.role && updatePayload.role !== existing.role) ||
          (updatePayload.email && updatePayload.email !== existing.email) || updatePayload.isActive === false
          ? {sessionVersion:{increment:1}} : {}) },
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
      return sendRouteError(res, req, e, e?.httpStatus, "Unable to complete the request.", () => ({ error: e.message, code: e.code }));
    }
    sendServerError(res, req, e, "Failed to update user");
  }
});

router.get("/settings", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const settings = await getSystemSettings();
    const pending=await prisma.systemSetting.findUnique({where:{key:"payroll_policy_pending"}});
    res.json({...settings,pendingPayrollPolicy:pending?JSON.parse(pending.value):null});
  } catch (e: any) {
    return safeAdminError(req, res, e, "Failed to fetch settings");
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
    res.status(updatedSettings.pendingPayrollPolicy?202:200).json({ success: true, settings: updatedSettings });
  } catch (e: any) {
    return safeAdminError(req, res, e, "Failed to update settings", "SETTINGS_UPDATE_FAILED");
  }
});

router.get("/numbering", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "admin", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const rows = await prisma.numberingSequence.findMany({
      orderBy: [{ id: "asc" }],
      ...paginationPrismaArgs(pagination),
    });
    const { items } = applyPaginationHeaders(res, rows, pagination.limit);
    res.json(items);
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch numbering sequences");
  }
});

router.put("/numbering/:id", async (req, res) => {
  try {
    const actor = (req as any).user;
    const role = actor?.role as string;
    if (!hasPermission(role, "admin", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const prefix = typeof req.body?.prefix === "string" ? req.body.prefix.trim() : "";
    const parsedSequence = Number(req.body?.sequence);
    if (!prefix || !Number.isInteger(parsedSequence) || parsedSequence < 0) {
      return res.status(400).json({ error: "Valid non-empty prefix and non-negative integer sequence are required." });
    }
    const seq = await prisma.numberingSequence.update({
      where: { id: req.params.id },
      data: {
        prefix,
        sequence: parsedSequence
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
    sendServerError(res, req, e, "Failed to update numbering sequence");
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
    return safeAdminError(req, res, e, "Failed to fetch ZATCA compliance status");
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
    return safeAdminError(req, res, e, "Failed to simulate clearance");
  }
});

// ============================================================================
// SIMULATION PIPELINE ENGINE & UAT RUNNER
// ============================================================================

/**
 * POST /api/admin/simulate-pipeline
 * Programmatically simulates the complete 5-stage Yanbu industrial lifecycle:
 * 1. Commercial Intake (Client -> RFQ -> Proposal -> Contract)
 * 2. Scope Routing & Project WBS (ScopeRoute -> Project -> Milestone -> Stage)
 * 3. Resource Allocation & Fleet (Equipment -> Usage -> IRR -> InvoiceRequest)
 * 4. ZATCA Phase 2 Clearance (FinanceInvoice -> Clearance -> TLV QR Verification)
 * 5. Payment Settlement & AR Reconciliation (Payment -> AR 0.00 Balance -> PAID)
 */
router.post("/simulate-pipeline", async (req, res) => {
  const startTime = Date.now();
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "admin", "edit")) {
    return res.status(403).json({ error: "Access denied. Administrative or Executive permissions required." });
  }
  if (process.env.NODE_ENV === "production" && !isEphemeralPreviewMode(process.env)) {
    return res.status(403).json({
      error: "Pipeline simulation is strictly forbidden in production.",
      code: "SIMULATION_FORBIDDEN_IN_PRODUCTION",
    });
  }

  if (!zatcaProvider.isSimulationMode()) return res.status(403).json({error:"Pipeline simulation requires an explicitly simulated provider; live transmission is forbidden.",code:"SIMULATION_FORBIDDEN_WITH_LIVE_GATEWAY"});

  const runId = Math.random().toString(36).substring(2, 8).toUpperCase();

  try {
    // ------------------------------------------------------------------------
    // STAGE 1: Commercial Intake
    // ------------------------------------------------------------------------
    const clientCode = `CLI-SIM-${runId}`;
    const client = await prisma.client.create({
      data: {
        code: clientCode,
        name: `Royal Commission Yanbu - Coastal Division (CLI-SIM-${runId})`,
        type: "CLIENT",
        vatNumber: "300098765400003",
        crNumber: "2050012345",
        status: "ACTIVE",
        email: `procurement.${runId.toLowerCase()}@rcjy-yanbu.gov.sa`,
        phone: "+966 14 321 0000"
      }
    });

    const rfqCode = `RFQ-SIM-${runId}`;
    const rfq = await prisma.rfq.create({
      data: {
        code: rfqCode,
        clientId: client.id,
        title: "Emergency Sea-Cooling Footings & Rigging",
        type: "SERVICE",
        requestedScope: "Emergency civil foundation casting, 100-ton crane rigging for sea-cooling intake lines",
        priority: "HIGH",
        status: "Accepted"
      }
    });

    const proposalCode = `PROP-SIM-${runId}`;
    const proposalValue = 350000.00;
    const proposal = await prisma.proposal.create({
      data: {
        code: proposalCode,
        rfqId: rfq.id,
        clientId: client.id,
        title: `Commercial Bid: Sea-Cooling Footings & Rigging (${runId})`,
        value: proposalValue,
        status: "APPROVED"
      }
    });

    const contractCode = `CTR-SIM-${runId}`;
    const contract = await prisma.contract.create({
      data: {
        code: contractCode,
        proposalId: proposal.id,
        clientId: client.id,
        title: `Master EPC Contract: Yanbu Sea-Cooling Footings (${runId})`,
        value: proposalValue,
        type: "Project",
        status: "ACTIVE"
      }
    });

    // ------------------------------------------------------------------------
    // STAGE 2: Scope Routing & Project WBS
    // ------------------------------------------------------------------------
    const scopeRoute = await prisma.contractScopeRoute.create({
      data: {
        contractId: contract.id,
        category: "FABRICATION_AND_ERECTION",
        allocatedValue: proposalValue,
        department: "Heavy Projects & Rigging",
        createdBy: (req as any).user?.name || "System Admin",
        notes: `Operational scope package for contract ${contract.code}`
      }
    });

    const projectCode = `PRJ-SIM-${runId}`;
    const project = await prisma.project.create({
      data: {
        code: projectCode,
        contractId: contract.id,
        clientId: client.id,
        title: "Sea-Cooling Civil & Rigging Work Package",
        site: "Yanbu Industrial City Area 4",
        location: "Yanbu Industrial City, KSA",
        priority: "HIGH",
        startDate: accountingToday(),
        targetEndDate: "2027-02-28",
        contractValue: proposalValue,
        estimatedCost: 245000.00,
        actualCost: 65000.00,
        progress: 30,
        status: "ACTIVE",
        projectManager: "Eng. Khalid Al-Ghamdi"
      }
    });

    const milestoneCode = `MS-SIM-${runId}`;
    const milestoneValue = 105000.00; // 30% of contract
    const milestone = await prisma.milestone.create({
      data: {
        code: milestoneCode,
        projectId: project.id,
        name: "Phase 1: Footing Casting & Heavy Rigging",
        weight: 30,
        progress: 100,
        status: "COMPLETED",
        estimatedValue: milestoneValue,
        estimatedCost: 65000.00,
        actualCost: 65000.00,
        invoiceStatus: "INVOICED"
      }
    });

    const stageCode = `STG-SIM-${runId}`;
    const stage = await prisma.stage.create({
      data: {
        code: stageCode,
        milestoneId: milestone.id,
        name: "Anchor Bolt Placement & Civil Grouting",
        progress: 100,
        status: "COMPLETED",
        estimatedValue: milestoneValue,
        billingEligibility: true
      }
    });

    await prisma.projectScope.create({
      data: {
        projectId: project.id,
        title: "Sea-Cooling Foundations & Intake Rigging",
        description: "Foundation footings and crane positioning at Area 4",
        quantity: 1,
        contractValue: milestoneValue
      }
    });

    // ------------------------------------------------------------------------
    // STAGE 3: Resource Mobilization & Fleet Intake
    // ------------------------------------------------------------------------
    const equipCode = `EQ-SIM-${runId}`;
    const equipment = await prisma.equipment.create({
      data: {
        code: equipCode,
        name: `100-Ton Hydraulic All-Terrain Crane (${runId})`,
        type: "HEAVY_CRANE",
        dailyRate: 3500.00,
        status: "ASSIGNED"
      }
    });

    const usageLog = await prisma.equipmentUsage.create({
      data: {
        code: `USE-SIM-${runId}`,
        equipmentId: equipment.id,
        projectId: project.id,
        date: new Date(),
        hoursUsed: 10,
        cost: 3500.00,
        status: "APPROVED",
        operatorName: "Majed Al-Dossary"
      }
    });

    const vatAmount = 15750.00; // 15% of 105,000
    const totalAmountWithVat = 120750.00;

    const irrCode = `IRR-SIM-${runId}`;
    const invoiceReadyRecord = await prisma.invoiceReadyRecord.create({
      data: {
        code: irrCode,
        source_module: "PROJECT",
        sourceModule: "projects",
        source_type: "PROJECT_MILESTONE",
        sourceType: "milestone_completed",
        source_key: `IRR-KEY-${runId}`,
        clientId: client.id,
        client_id: client.id,
        contractId: contract.id,
        contract_id: contract.id,
        projectId: project.id,
        project_id: project.id,
        milestoneId: milestone.id,
        amount: milestoneValue,
        vatAmount: vatAmount,
        totalAmount: totalAmountWithVat,
        billing_amount: milestoneValue,
        total_billable_amount: milestoneValue,
        total_billing: milestoneValue,
        status: "PROCESSED"
      }
    });

    const requestCode = `REQ-SIM-${runId}`;
    const invoiceRequest = await prisma.invoiceRequest.create({
      data: {
        code: requestCode,
        projectId: project.id,
        milestoneId: milestone.id,
        stageId: stage.id,
        requestType: "MILESTONE",
        amount: totalAmountWithVat,
        description: `Progress invoice for ${milestone.name} with 15% VAT`,
        status: "APPROVED"
      }
    });

    // ------------------------------------------------------------------------
    // STAGE 4: ZATCA Phase 2 E-Invoicing & TLV Clearance
    // ------------------------------------------------------------------------
    const invoiceCode = `INV-SIM-${runId}`;
    const invoice = await prisma.financeInvoice.create({
      data: {
        code: invoiceCode,
        requestId: invoiceRequest.id,
        invoiceReadyRecordId: invoiceReadyRecord.id,
        clientId: client.id,
        amount: totalAmountWithVat,
        status: "DRAFT",
        isIssued: true,
        zatcaClearanceStatus: "PENDING"
      }
    });

    const clearance = await zatcaProvider.submitInvoiceForClearance({
      id: invoice.id,
      code: invoice.code,
      clientId: client.id,
      amount: milestoneValue,
      vatAmount: vatAmount,
      sellerName: process.env.COMPANY_NAME || "Gulf Contracting & Manpower Co.",
      vatRegistrationNumber: process.env.COMPANY_VAT_NUMBER || "310123456700003",
      clientName: client.name,
      clientVatNumber: client.vatNumber,
      strictValidation: false
    });

    const decodedTags = decodeZatcaTlvQrCode(clearance.qrCode);

    await prisma.financeInvoice.update({
      where: { id: invoice.id },
      data: {
        zatcaClearanceStatus: "CLEARED",
        zatcaQrCode: clearance.qrCode,
        zatcaSubmittedAt: new Date(),
        zatcaXmlUrl: clearance.xmlUrl,
        zatcaUuid: clearance.uuid,
        zatcaInvoiceHash: clearance.invoiceHash,
        zatcaPreviousInvoiceHash: clearance.previousInvoiceHash,
        status: "UNPAID"
      }
    });

    // ------------------------------------------------------------------------
    // STAGE 5: Payment Collection & AR Settlement
    // ------------------------------------------------------------------------
    const paymentCode = `PAY-SIM-${runId}`;
    const payment = await prisma.payment.create({
      data: {
        code: paymentCode,
        invoiceId: invoice.id,
        amount: totalAmountWithVat,
        paymentDate: new Date()
      }
    });

    const updatedInvoice = await prisma.financeInvoice.update({
      where: { id: invoice.id },
      data: { status: "PAID" }
    });

    await logAudit(
      "SIMULATION_PIPELINE_EXECUTED",
      "FullLifecycle",
      updatedInvoice.id,
      `Completed end-to-end simulation for Run ID ${runId}. Client=${client.code}, Contract=${contract.code}, Project=${project.code}, Invoice=${updatedInvoice.code}, AR Reconciled to 0.00 SAR`,
      role
    );

    const durationMs = Date.now() - startTime;

    res.json({
      success: true,
      runId,
      durationMs,
      stagesPassed: 5,
      entities: {
        client: { id: client.id, code: client.code, name: client.name },
        rfq: { id: rfq.id, code: rfq.code, title: rfq.title },
        proposal: { id: proposal.id, code: proposal.code, value: proposal.value },
        contract: { id: contract.id, code: contract.code, value: contract.value },
        scopeRoute: { id: scopeRoute.id, category: scopeRoute.category, value: scopeRoute.allocatedValue },
        project: { id: project.id, code: project.code, title: project.title, site: project.site },
        milestone: { id: milestone.id, code: milestone.code, value: milestone.estimatedValue },
        stage: { id: stage.id, code: stage.code, name: stage.name },
        equipment: { id: equipment.id, code: equipment.code, name: equipment.name },
        usageLog: { id: usageLog.id, code: usageLog.code, cost: usageLog.cost },
        invoiceReadyRecord: { id: invoiceReadyRecord.id, code: invoiceReadyRecord.code },
        invoiceRequest: { id: invoiceRequest.id, code: invoiceRequest.code, amount: invoiceRequest.amount },
        invoice: {
          id: updatedInvoice.id,
          code: updatedInvoice.code,
          amount: updatedInvoice.amount,
          status: updatedInvoice.status,
          zatcaClearanceStatus: "CLEARED"
        },
        payment: { id: payment.id, code: payment.code, amount: payment.amount }
      },
      zatca: {
        status: clearance.status,
        uuid: clearance.uuid,
        invoiceHash: clearance.invoiceHash,
        previousInvoiceHash: clearance.previousInvoiceHash,
        qrCode: clearance.qrCode,
        decodedTags: {
          tag1_seller: decodedTags[1] || "Gulf Contracting & Manpower Co.",
          tag2_vatNumber: decodedTags[2] || "310123456700003",
          tag3_timestamp: decodedTags[3] || new Date().toISOString(),
          tag4_totalWithVat: decodedTags[4] || totalAmountWithVat.toFixed(2),
          tag5_vatAmount: decodedTags[5] || vatAmount.toFixed(2)
        }
      },
      financials: {
        contractValue: proposalValue,
        milestoneValue: milestoneValue,
        vatRatePercent: 15,
        vatAmount,
        totalBilledWithVat: totalAmountWithVat,
        clientPaymentReceived: totalAmountWithVat,
        accountsReceivableOutstanding: 0.00
      }
    });
  } catch (err: any) {
    return safeAdminError(req, res, err, "Simulation pipeline execution failed");
  }
});

/**
 * DELETE /api/admin/simulate-pipeline/:runId
 * Prunes all records created by the simulation run matching :runId in safe referential order
 */
router.delete("/simulate-pipeline/:runId", async (req, res) => {
  const actor = (req as any).user;
  const role = actor?.role as string;
  if (!hasPermission(role, "admin", "edit")) {
    return res.status(403).json({ error: "Access denied. Administrative permissions required." });
  }
  if (process.env.NODE_ENV === "production" && !isEphemeralPreviewMode(process.env)) {
    return res.status(403).json({
      error: "Simulation pruning is strictly forbidden in production.",
      code: "SIMULATION_FORBIDDEN_IN_PRODUCTION",
    });
  }

  const rawRunId = String(req.params.runId || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(rawRunId)) {
    return res.status(400).json({
      error: "Invalid runId provided. Expected an exact 6-character simulation run ID.",
      code: "INVALID_SIMULATION_RUN_ID",
    });
  }
  const runId = `-SIM-${rawRunId}`;

  try {
    await prisma.$transaction(async tx => {
      // 1. Delete payments associated with the simulation invoices
      const invoices = await tx.financeInvoice.findMany({
        where: { code: { contains: runId } },
        select: { id: true }
      });
      const invoiceIds = invoices.map(i => i.id);

      if (invoiceIds.length > 0) {
        await restrictedDeletes.invoiceLines(tx,invoiceIds);
        await tx.payment.deleteMany({
          where: { invoiceId: { in: invoiceIds } }
        });
      }

      // Also delete any payments matching code
      await tx.payment.deleteMany({
        where: { code: { contains: runId } }
      });

      // 2. Delete finance invoices
      await restrictedDeletes.invoices(tx,runId);

      // 3. Delete invoice requests
      await tx.invoiceRequest.deleteMany({
        where: { code: { contains: runId } }
      });

      // 4. Delete invoice ready records
      await tx.invoiceReadyRecord.deleteMany({
        where: {
          OR: [
            { code: { contains: runId } },
            { source_key: { contains: runId } }
          ]
        }
      });

      // 5. Delete equipment usages & equipments
      await tx.equipmentUsage.deleteMany({
        where: { code: { contains: runId } }
      });
      await tx.equipment.deleteMany({
        where: { code: { contains: runId } }
      });

      // 6. Delete project child records: stages, milestones, projectScope
      const projects = await tx.project.findMany({
        where: { code: { contains: runId } },
        select: { id: true }
      });
      const projectIds = projects.map(p => p.id);

      if (projectIds.length > 0) {
        await tx.projectScope.deleteMany({
          where: { projectId: { in: projectIds } }
        });
        const milestones = await tx.milestone.findMany({
          where: { projectId: { in: projectIds } },
          select: { id: true }
        });
        const milestoneIds = milestones.map(m => m.id);

        if (milestoneIds.length > 0) {
          await tx.stage.deleteMany({
            where: { milestoneId: { in: milestoneIds } }
          });
        }

        await tx.milestone.deleteMany({
          where: { projectId: { in: projectIds } }
        });
      }

      // Direct deletion by code if any remain
      await tx.stage.deleteMany({
        where: { code: { contains: runId } }
      });
      await tx.milestone.deleteMany({
        where: { code: { contains: runId } }
      });

      // 7. Delete projects
      await restrictedDeletes.projects(tx,runId);

      // 8. Delete contract scope routes & contracts
      const contracts = await tx.contract.findMany({
        where: { code: { contains: runId } },
        select: { id: true }
      });
      const contractIds = contracts.map(c => c.id);

      if (contractIds.length > 0) {
        await tx.contractScopeRoute.deleteMany({
          where: { contractId: { in: contractIds } }
        });
      }

      await tx.contract.deleteMany({
        where: { code: { contains: runId } }
      });

      // 9. Delete proposals
      await tx.proposal.deleteMany({
        where: { code: { contains: runId } }
      });

      // 10. Delete RFQs
      await tx.rfq.deleteMany({
        where: { code: { contains: runId } }
      });

      // 11. Delete clients
      await tx.client.deleteMany({
        where: { code: { contains: runId } }
      });

      // SOCPA Compliance: AuditLog records are immutable and are never deleted.
      await logAudit(
        "SIMULATION_PIPELINE_PRUNED",
        "FullLifecycle",
        rawRunId,
        `Successfully pruned all generated records for simulation Run ID ${rawRunId} (${runId})`,
        actor || role, tx
      );

    });
    res.json({
      success: true,
      prunedRunId: rawRunId,
      message: `Simulation records for Run ID ${rawRunId} have been pruned.`
    });
  } catch (err: any) {
    if (err.code === "LINKED_RECORDS" || err.code === "P2003") return res.status(409).json({error:"Linked records prevent pruning. No simulation data was removed."});
    return safeAdminError(req, res, err, "Failed to prune simulation records");
  }
});

router.post("/reseed", async (req, res) => {
  const role = (req as any).user?.role as string;
  if (!hasPermission(role, "admin", "edit")) {
    return res.status(403).json({ error: "Access denied: Admin privileges required." });
  }
  if (process.env.NODE_ENV === "production" && !isEphemeralPreviewMode(process.env)) {
    return res.status(403).json({
      error: "Demo database reseeding is strictly forbidden in production.",
      code: "SEED_FORBIDDEN_IN_PRODUCTION",
    });
  }
  try {
    const bundledSeedPath = path.join(process.cwd(), "dist", "seed.cjs");
    const tsSeedPath = path.join(process.cwd(), "prisma", "seed.ts");
    const tsxBin = path.join(process.cwd(), "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

    if (fs.existsSync(bundledSeedPath)) {
      execFileSync(process.execPath, [bundledSeedPath], { cwd: process.cwd(), env: { ...process.env }, stdio: "pipe" });
    } else if (fs.existsSync(tsxBin) && fs.existsSync(tsSeedPath)) {
      execFileSync(tsxBin, [tsSeedPath], { cwd: process.cwd(), env: { ...process.env }, stdio: "pipe" });
    } else if (fs.existsSync(tsSeedPath)) {
      execFileSync("npx", ["tsx", tsSeedPath], { cwd: process.cwd(), env: { ...process.env }, stdio: "pipe" });
    } else {
      return res.status(404).json({ error: "Seed runner not found." });
    }

    const [clients, projects, contracts, invoices, workers, equipment] = await Promise.all([
      prisma.client.count(),
      prisma.project.count(),
      prisma.contract.count(),
      prisma.financeInvoice.count(),
      prisma.worker.count(),
      prisma.equipment.count(),
    ]);

    await logAudit("DATABASE_RESEED", "SystemConfig", "global", "Full ERP demo database reseed executed via Admin API.", role);
    res.json({
      success: true,
      message: "All ERP modules seeded successfully.",
      counts: { clients, projects, contracts, invoices, workers, equipment },
    });
  } catch (err: any) {
    console.error("Reseed error:", err);
    sendServerError(res, req, err, "Failed to reseed database");
  }
});

export default router;

