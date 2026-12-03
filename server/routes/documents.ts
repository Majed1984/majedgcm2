import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

const UPLOAD_DIR = path.join(process.cwd(), "uploads", "documents");
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const ALLOWED_UPLOAD_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/octet-stream",
]);

function resolveSafeUploadPath(rawPath: string | undefined | null, fallbackCode: string): string {
  const baseDir = path.resolve(UPLOAD_DIR);
  const candidate = rawPath ? path.resolve(rawPath) : path.resolve(baseDir, `${path.basename(fallbackCode)}.dat`);
  if (candidate.startsWith(baseDir + path.sep)) {
    return candidate;
  }
  return path.resolve(baseDir, `${path.basename(fallbackCode)}.dat`);
}

function sanitizeDownloadFilename(name: string): string {
  return String(name || "document")
    .replace(/[\r\n"\\;/]/g, "_")
    .replace(/[^\x20-\x7E\u0600-\u06FF._-]/g, "_")
    .slice(0, 180) || "document";
}

function checkDocumentAccess(
  role: string,
  doc: { entityType?: string | null; name?: string | null }
): { allowed: boolean; reason?: string } {
  const entityType = (doc.entityType || "").trim();
  const lowerType = entityType.toLowerCase();
  const lowerName = (doc.name || "").toLowerCase();

  const isPayrollOrHrDoc =
    lowerType === "payroll" ||
    lowerType === "payslip" ||
    lowerType === "payrollbatch" ||
    lowerType === "worker" ||
    lowerType === "workerloan" ||
    lowerType === "employeecontract" ||
    lowerType === "hr" ||
    lowerType === "leaverequest" ||
    lowerName.includes("salary") ||
    lowerName.includes("payslip") ||
    lowerName.includes("payroll") ||
    lowerName.includes("iban") ||
    lowerName.includes("iqama") ||
    lowerName.includes("compensation") ||
    lowerName.includes("gosi") ||
    lowerName.includes("eosb");
  if (isPayrollOrHrDoc) {
    if (!hasPermission(role, "payroll", "view") || shouldMask(role, "payroll_salaries")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient salary/payroll clearance to access document.",
      };
    }
  }

  const isFinanceDoc =
    lowerType === "finance" ||
    lowerType === "financeinvoice" ||
    lowerType === "invoice" ||
    lowerType === "treasury" ||
    lowerType === "journalentry" ||
    lowerName.includes("invoice") ||
    lowerName.includes("financial") ||
    lowerName.includes("ledger");
  if (isFinanceDoc) {
    if (!hasPermission(role, "finance", "view") || shouldMask(role, "finance_totals")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient financial clearance to access document.",
      };
    }
  }

  const isProposalOrContractDoc =
    lowerType === "proposal" ||
    lowerType === "contract" ||
    lowerName.includes("proposal") ||
    lowerName.includes("contract");
  if (isProposalOrContractDoc) {
    const mod = lowerType === "contract" || lowerName.includes("contract") ? "contracts" : "proposals";
    if (!hasPermission(role, mod, "view") || shouldMask(role, "finance_totals")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient commercial/financial clearance to access document.",
      };
    }
  }

  const isProcurementDoc =
    lowerType === "procurement" ||
    lowerType === "purchaseorder" ||
    lowerType === "vendorbill" ||
    lowerName.includes("purchase order") ||
    lowerName.includes("vendor bill");
  if (isProcurementDoc) {
    if (!hasPermission(role, "procurement", "view") || shouldMask(role, "procurement_costs")) {
      return {
        allowed: false,
        reason: "Access denied: Insufficient procurement clearance to access document.",
      };
    }
  }

  if (lowerType === "project" && !hasPermission(role, "projects", "view") && !hasPermission(role, "documents", "view")) {
    return { allowed: false, reason: "Access denied: Insufficient project permission to access document." };
  }

  return { allowed: true };
}

function sanitizeDocumentRecord(doc: any) {
  if (!doc) return doc;
  const { uploadMetadata: _omitMeta, ...safeDoc } = doc;
  const cleanSignedUrl =
    typeof safeDoc.signedUrl === "string"
      ? safeDoc.signedUrl.replace(/\?token=[^&]+(&|$)/, "").replace(/\?$/, "")
      : `/api/documents/${safeDoc.id}/download`;
  return {
    ...safeDoc,
    signedUrl: cleanSignedUrl,
  };
}

  router.get("/:id/download", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      // Standardize ID and code lookup
      const doc = await prisma.document.findFirst({
        where: {
          OR: [
            { id: req.params.id },
            { code: req.params.id }
          ]
        }
      });
      if (!doc) return res.status(404).json({ error: "Document not found" });

      // R11: Check link expiry
      if (doc.expiry && new Date(doc.expiry).getTime() < Date.now()) {
        return res.status(410).json({ error: "Document download access has expired.", code: "DOCUMENT_EXPIRED" });
      }

      // R03 / Workstream 3: Enforce module, record, and financial/salary/procurement clearance
      const access = checkDocumentAccess(role, doc);
      if (!access.allowed) {
        return res.status(403).json({ error: access.reason || "Access denied" });
      }

      const downloadDetails = getDocumentDownloadUrl(doc.code);
      
      await logAudit(
        "document downloaded",
        "Document",
        doc.id,
        `Downloaded document ${doc.name} (${doc.code})`,
        role
      );

      // Parse storage metadata to get sha256 and storagePath (strictly contained in UPLOAD_DIR)
      let sha256 = "";
      let rawStoragePath = "";
      if (doc.uploadMetadata) {
        try {
          const meta = JSON.parse(doc.uploadMetadata);
          sha256 = meta.sha256 || "";
          rawStoragePath = meta.storagePath || "";
        } catch {}
      }

      let storagePath = resolveSafeUploadPath(rawStoragePath, doc.code);
      if (!fs.existsSync(storagePath)) {
        const fallbackPath = resolveSafeUploadPath(null, doc.code);
        if (fs.existsSync(fallbackPath)) {
          storagePath = fallbackPath;
        }
      }

      if (storagePath && fs.existsSync(storagePath)) {
        if (req.query.raw === "true" || req.query.download === "true" || req.headers.accept?.includes("application/octet-stream")) {
          const safeFileName = sanitizeDownloadFilename(doc.name || doc.code);
          const safeContentType = ALLOWED_UPLOAD_MIMES.has(String(doc.fileType || "").toLowerCase())
            ? String(doc.fileType)
            : "application/octet-stream";
          res.setHeader("Content-Disposition", `attachment; filename="${safeFileName}"`);
          res.setHeader("Content-Type", safeContentType);
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
          if (sha256) res.setHeader("x-checksum-sha256", sha256);
          res.setHeader("Content-Length", String(fs.statSync(storagePath).size));
          return res.sendFile(storagePath);
        }
      }

      res.json({
        document: sanitizeDocumentRecord(doc),
        sha256Checksum: sha256 || undefined,
        rawDownloadUrl: `/api/documents/${doc.id}/download?raw=true`,
        codeDownloadUrl: `/api/documents/${doc.code}/download?raw=true`,
        ...downloadDetails
      });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to retrieve download link" });
    }
  });


  const handleUpload = async (req: express.Request, res: express.Response) => {
    let storageFilePath: string | null = null;
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "create") && !hasPermission(role, "projects", "edit") && !hasPermission(role, "manpower", "create")) {
        return res.status(403).json({ error: "Access denied" });
      }

      // R11: Reject missing/invalid content - explicit bytes required
      const fileBase64 = req.body.fileBase64 || req.body.fileData;
      const content = req.body.content;

      if (!fileBase64 && !content) {
        return res.status(400).json({
          error: "Missing document file payload. Explicit file bytes (fileBase64 or content) are required."
        });
      }

      let buffer: Buffer;
      if (fileBase64) {
        try {
          buffer = Buffer.from(fileBase64, "base64");
        } catch {
          return res.status(400).json({ error: "Invalid Base64 file encoding." });
        }
      } else {
        buffer = Buffer.from(content, "utf-8");
      }

      if (buffer.length === 0) {
        return res.status(400).json({ error: "Document content is empty (0 bytes received)." });
      }

      const code = await generateCode("Document", "documents");
      const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
      const md5 = crypto.createHash("md5").update(buffer).digest("hex");
      storageFilePath = path.join(UPLOAD_DIR, `${code}.dat`);
      fs.writeFileSync(storageFilePath, buffer);

      const uploadMetadata = JSON.stringify({
        uploadedBy: role,
        ipAddress: req.ip,
        storageType: "filesystem",
        storagePath: storageFilePath,
        sha256,
        md5,
        byteLength: buffer.length
      });

      const name = req.body.name || req.body.title || "Document";
      const fileUrl = `/api/documents/${code}/download?raw=true`;
      const entityType = req.body.entityType;
      const entityId = req.body.entityId;

      const requestedMime = String(req.body.fileType || "application/pdf").trim().toLowerCase();
      if (!ALLOWED_UPLOAD_MIMES.has(requestedMime)) {
        return res.status(400).json({
          error: `Unsupported fileType '${requestedMime}'. Allowed types: PDF, PNG, JPEG, WEBP, TXT, CSV, DOC/DOCX, XLS/XLSX.`,
          code: "UNSUPPORTED_FILE_TYPE"
        });
      }

      let doc: any;
      try {
        doc = await prisma.document.create({
          data: {
            code,
            name,
            fileType: requestedMime,
            fileSize: buffer.length,
            url: fileUrl,
            entityType,
            entityId,
            uploadMetadata,
            signedUrl: `/api/documents/${code}/download?raw=true`,
            expiry: new Date(Date.now() + 24 * 60 * 60 * 1000)
          }
        });
      } catch (dbErr) {
        // Storage cleanup: delete written file on DB error
        if (storageFilePath && fs.existsSync(storageFilePath)) {
          try { fs.unlinkSync(storageFilePath); } catch {}
        }
        throw dbErr;
      }

      if (entityType === "Project" && entityId) {
        try {
          await prisma.projectDocument.create({
            data: {
              code: await generateCode("PDOC", "ProjectDocument"),
              projectId: entityId,
              category: req.body.category || "General",
              title: name,
              fileUrl,
              notes: req.body.notes || null
            }
          });
        } catch (err) {
          console.warn("Could not mirror to projectDocument:", err);
        }
      }

      await logAudit(
        "document uploaded",
        "Document",
        doc.id,
        `Uploaded document ${doc.name} (${doc.code})`,
        role
      );

      res.status(201).json({
        ...sanitizeDocumentRecord(doc),
        sha256Checksum: sha256,
        md5Checksum: md5,
        byteLength: buffer.length,
        rawDownloadUrl: `/api/documents/${doc.id}/download?raw=true`,
        status: "Document stored securely on filesystem."
      });
    } catch (e: any) {
      if (storageFilePath && fs.existsSync(storageFilePath)) {
        try { fs.unlinkSync(storageFilePath); } catch {}
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to register/upload document" });
    }
  };

  router.post("/upload", handleUpload);
  router.post("/", handleUpload);

  // --- API Routes ---
  
  router.get("/", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view") && !hasPermission(role, "manpower", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const where: any = {};
      if (req.query.entityType) {
        const entityAccess = checkDocumentAccess(role, { entityType: String(req.query.entityType) });
        if (!entityAccess.allowed) {
          return res.status(403).json({ error: entityAccess.reason || "Access denied" });
        }
        where.entityType = String(req.query.entityType);
      }
      if (req.query.entityId) where.entityId = String(req.query.entityId);

      const docs = await prisma.document.findMany({
        where,
        orderBy: { createdAt: "desc" }
      });
      const filteredDocs = docs
        .filter((d) => checkDocumentAccess(role, d).allowed)
        .map(sanitizeDocumentRecord);
      res.json(filteredDocs);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch documents" });
    }
  });


  router.get("/:id", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const doc = await prisma.document.findFirst({
        where: {
          OR: [
            { id: req.params.id },
            { code: req.params.id }
          ]
        }
      });
      if (!doc) return res.status(404).json({ error: "Document not found" });

      const access = checkDocumentAccess(role, doc);
      if (!access.allowed) {
        return res.status(403).json({ error: access.reason || "Access denied" });
      }

      res.json(sanitizeDocumentRecord(doc));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch document details" });
    }
  });


  router.put("/:id", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "edit")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const existing = await prisma.document.findFirst({
        where: {
          OR: [
            { id: req.params.id },
            { code: req.params.id }
          ]
        }
      });
      if (!existing) return res.status(404).json({ error: "Document not found" });
      const access = checkDocumentAccess(role, existing);
      if (!access.allowed) {
        return res.status(403).json({ error: access.reason || "Access denied" });
      }

      const { name, expiry, entityType, entityId } = req.body;
      const targetCheck = checkDocumentAccess(role, {
        entityType: entityType !== undefined ? entityType : existing.entityType,
        name: name !== undefined ? name : existing.name,
      });
      if (!targetCheck.allowed) {
        return res.status(403).json({ error: targetCheck.reason || "Access denied" });
      }
      const doc = await prisma.document.update({
        where: { id: existing.id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(expiry !== undefined ? { expiry: expiry ? new Date(expiry) : existing.expiry } : {}),
          ...(entityType !== undefined ? { entityType } : {}),
          ...(entityId !== undefined ? { entityId } : {}),
        }
      });
      await logAudit(
        "edit",
        "Document",
        doc.id,
        `Updated document metadata for ${doc.name} (${doc.code})`,
        role
      );
      res.json(sanitizeDocumentRecord(doc));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to update document metadata" });
    }
  });


  router.delete("/:id", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "delete")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const existing = await prisma.document.findFirst({
        where: {
          OR: [
            { id: req.params.id },
            { code: req.params.id }
          ]
        }
      });
      if (!existing) return res.status(404).json({ error: "Document not found" });
      const access = checkDocumentAccess(role, existing);
      if (!access.allowed) {
        return res.status(403).json({ error: access.reason || "Access denied" });
      }

      // Cleanup stored file on disk (strictly contained inside UPLOAD_DIR)
      let rawStoragePath = "";
      if (existing.uploadMetadata) {
        try {
          const meta = JSON.parse(existing.uploadMetadata);
          rawStoragePath = meta.storagePath || "";
        } catch {}
      }
      const storagePath = resolveSafeUploadPath(rawStoragePath, existing.code);
      if (fs.existsSync(storagePath)) {
        try { fs.unlinkSync(storagePath); } catch {}
      }

      const doc = await prisma.document.delete({ where: { id: existing.id } });
      await logAudit(
        "delete",
        "Document",
        doc.id,
        `Deleted document ${doc.name} (${doc.code})`,
        role
      );
      res.json({ success: true });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to delete document" });
    }
  });

  router.get("/:entityType/:entityId", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { entityType, entityId } = req.params;
    const typeAccess = checkDocumentAccess(role, { entityType });
    if (!typeAccess.allowed) {
      return res.status(403).json({ error: typeAccess.reason || "Access denied" });
    }

    const items = await prisma.document.findMany({
      where: { entityType, entityId },
      orderBy: { createdAt: "desc" }
    });
    res.json(items.filter((d) => checkDocumentAccess(role, d).allowed).map(sanitizeDocumentRecord));
  });

export default router;
