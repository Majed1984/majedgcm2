import express from "express";
import { prisma, generateCode, hasPermission, shouldMask, logAudit, withSerializableTransaction } from "../utils";
import { documentStorage, documentMetadata, deletionPending, storageError, type StorageReference } from "../services/document-storage";
import { MAX_DOCUMENT_BYTES } from "../../src/lib/document-policy";

const router = express.Router();
router.use((req, res, next) => {
  if (["POST", "PUT"].includes(req.method) && (!req.body || typeof req.body !== "object" || Array.isArray(req.body))) return res.status(400).json({ error: "A document JSON object is required." });
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
function documentLinks(doc: { id: string; code: string }) { return [doc.id, doc.code].map(value => `/api/documents/${encodeURIComponent(value)}/download?raw=true`); }
function expiryDate(raw: unknown): Date | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw storageError("Invalid document expiry date.", 400);
  const value = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999Z` : raw);
  if (!Number.isFinite(value.getTime()) || (/^\d{4}-\d{2}-\d{2}$/.test(raw) && value.toISOString().slice(0, 10) !== raw)) throw storageError("Invalid document expiry date.", 400);
  return value;
}

function checkDocumentAccess(
  role: string,
  doc: { entityType?: string | null; name?: string | null }
): { allowed: boolean; reason?: string } {
  const entityType = typeof doc.entityType === "string" ? doc.entityType.trim() : "";
  const lowerType = entityType.toLowerCase();
  const lowerName = typeof doc.name === "string" ? doc.name.toLowerCase() : "";

  const isPayrollDoc =
    lowerType === "payroll" ||
    lowerType === "payslip" ||
    lowerName.includes("salary") ||
    lowerName.includes("payslip") ||
    lowerName.includes("payroll");
  if (isPayrollDoc) {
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
    lowerName.includes("invoice") ||
    lowerName.includes("financial");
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
  if (isProposalOrContractDoc && !["worker", "hremployee", "employee", "employeecontract", "workercontract", "workercertification"].includes(lowerType)) {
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

// Resolve personnel attachments by their actual record, not their client-supplied label.
async function personnelDocumentAccess(role: string, doc: { entityType?: string | null; entityId?: string | null }, write = false) {
  const type = String(doc.entityType || "").trim().toLowerCase();
  const personnelType = ["worker", "hremployee", "employee", "workercontract", "employeecontract", "workercertification"].includes(type);
  let worker: any = doc.entityId ? await prisma.worker.findUnique({ where: { id: doc.entityId } }) : null;
  if (!worker && doc.entityId && type === "employeecontract") {
    worker = (await prisma.employeeContract.findUnique({ where: { id: doc.entityId }, include: { worker: true } }))?.worker;
  }
  if (!worker && doc.entityId && type === "workercertification") {
    worker = (await prisma.workerCertification.findUnique({ where: { id: doc.entityId }, include: { worker: true } }))?.worker;
  }
  if (!worker) {
    const genericAccess = write
      ? hasPermission(role, "documents", "create") || hasPermission(role, "projects", "edit") || hasPermission(role, "manpower", "create")
      : hasPermission(role, "documents", "view") || hasPermission(role, "projects", "view");
    return !personnelType && genericAccess && (role !== "HR / Payroll");
  }
  if (write && worker.status === "ARCHIVED") return false;
  if (worker.personnelDomain === "COMPANY_EMPLOYEE") return hasPermission(role, "hr", "manage");
  if (worker.personnelDomain === "MANPOWER_WORKER") return role !== "HR / Payroll" && hasPermission(role, "manpower", write ? "edit" : "view");
  // Legacy dossiers remain available only to HR review; no new attachments until classified.
  return !write && hasPermission(role, "hr", "manage");
}

function sanitizeDocumentRecord(doc: any) {
  if (!doc) return doc;
  let safeMetadata: any = {};
  try {
    const metadata = documentMetadata(doc);
    safeMetadata = { storageType: metadata.storageType, sha256: metadata.sha256, md5: metadata.md5, byteLength: metadata.byteLength, deletionPending: metadata.deletionPending === true };
  } catch { safeMetadata.storageUnavailable = true; }
  const url = `/api/documents/${encodeURIComponent(doc.id)}/download?raw=true`;
  return { ...doc, url, signedUrl: url, uploadMetadata: JSON.stringify(safeMetadata), deletionPending: deletionPending(doc) };
}

router.get("/:id/download", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "manage") && !hasPermission(role, "manpower", "view") && !hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view")) return res.status(403).json({ error: "Access denied" });
    const doc = await prisma.document.findFirst({ where: { OR: [{ id: req.params.id }, { code: req.params.id }] } });
    if (!doc || deletionPending(doc)) return res.status(404).json({ error: "Document not found" });
    if (doc.expiry && doc.expiry.getTime() < Date.now()) return res.status(410).json({ error: "Document download access has expired.", code: "DOCUMENT_EXPIRED" });
    const access = checkDocumentAccess(role, doc);
    if (!await personnelDocumentAccess(role, doc)) return res.status(403).json({ error: "Personnel dossier access denied" });
    if (!access.allowed) return res.status(403).json({ error: access.reason || "Access denied" });
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const metadata = documentMetadata(doc);
    if (req.query.raw === "true" || req.query.download === "true" || req.headers.accept?.includes("application/octet-stream")) {
      const bytes = await documentStorage.read(doc);
      await logAudit("document downloaded", "Document", doc.id, `Downloaded document ${doc.name} (${doc.code})`, (req as any).user);
      res.attachment(doc.name || doc.code);
      res.setHeader("Content-Type", /^[\w.+-]+\/[\w.+-]+$/.test(doc.fileType || "") ? doc.fileType! : "application/octet-stream");
      if (metadata.sha256) res.setHeader("x-checksum-sha256", metadata.sha256);
      return res.send(bytes);
    }
    res.json({ document: sanitizeDocumentRecord(doc), sha256Checksum: metadata.sha256, rawDownloadUrl: `/api/documents/${doc.id}/download?raw=true`, codeDownloadUrl: `/api/documents/${doc.code}/download?raw=true`, signedUrl: `/api/documents/${doc.id}/download?raw=true`, expiry: doc.expiry, status: "Download through the authenticated document endpoint." });
  } catch (error: any) {
    res.status(error.httpStatus || 503).json({ error: error.httpStatus ? error.message : "Document storage is unavailable. Try again later." });
  }
});

const handleUpload = async (req: express.Request, res: express.Response) => {
  let staged: StorageReference | undefined, code = "", committed = false;
  try {
    const actor = (req as any).user; const role = actor?.role as string;
    if (!hasPermission(role, "hr", "manage") && !hasPermission(role, "documents", "create") && !hasPermission(role, "projects", "edit") && !hasPermission(role, "manpower", "create")) return res.status(403).json({ error: "Access denied" });
    let { entityType, entityId } = req.body;
    if (typeof entityType !== "string" || !entityType.trim() || entityType.length > 100 || typeof entityId !== "string" || !entityId.trim() || entityId.length > 255) throw storageError("A document owner type and record reference are required.", 400);
    const rawName = req.body.name || req.body.title || "Document";
    if (typeof rawName !== "string") throw storageError("Provide a valid document name.", 400);
    const name = rawName.trim();
    if (!name || name.length > 255 || /[\r\n\0]/.test(name)) throw storageError("Provide a valid document name (up to 255 characters).", 400);
    if (!await personnelDocumentAccess(role, { entityType, entityId }, true)) return res.status(403).json({ error: "Personnel dossier access denied or HR classification required" });
    const access = checkDocumentAccess(role, { entityType, name });
    if (!access.allowed) return res.status(403).json({ error: access.reason || "Access denied" });
    if (entityType.toLowerCase() === "project") {
      const project = await prisma.project.findFirst({ where: { OR: [{ id: entityId }, { code: entityId }] }, select: { id: true } });
      if (!project) throw storageError("Target project does not exist.", 400);
      entityType = "Project"; entityId = project.id;
    }
    const fileBase64 = req.body.fileBase64 || req.body.fileData, content = req.body.content;
    let bytes: Buffer;
    if (fileBase64) {
      if (typeof fileBase64 !== "string") throw storageError("Invalid Base64 file encoding.", 400);
      if (fileBase64.length > Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4) throw storageError("Document exceeds the 10 MiB limit.", 413);
      const padding = fileBase64.indexOf("=");
      if (fileBase64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(fileBase64) || (padding !== -1 && (padding < fileBase64.length - 2 || !/^={1,2}$/.test(fileBase64.slice(padding))))) throw storageError("Invalid Base64 file encoding.", 400);
      bytes = Buffer.from(fileBase64, "base64");
      if (bytes.toString("base64") !== fileBase64) throw storageError("Invalid Base64 file encoding.", 400);
    } else if (typeof content === "string" && content) bytes = Buffer.from(content, "utf8");
    else throw storageError("Missing document file payload. Explicit file bytes (fileBase64 or content) are required.", 400);
    if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES) throw storageError("Documents must contain 1 byte to 10 MiB.", 413);
    const expiry = expiryDate(req.body.expiry);
    const fileType = typeof req.body.fileType === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(req.body.fileType) ? req.body.fileType : "application/octet-stream";
    code = await generateCode("Document", "documents");
    try { staged = await documentStorage.put(bytes, fileType); } catch (error: any) { throw error.httpStatus ? error : storageError("Document storage is unavailable. Try again later."); }
    const url = `/api/documents/${code}/download?raw=true`;
    const doc = await withSerializableTransaction(async tx => {
      const created = await tx.document.create({ data: { code, name, fileType, fileSize: bytes.length, url, entityType, entityId, uploadMetadata: JSON.stringify(staged), signedUrl: url, expiry } });
      if (entityType === "Project") await tx.projectDocument.create({ data: { code: await generateCode("PDOC", "ProjectDocument", undefined, tx), projectId: entityId, category: req.body.category || "General", title: name, fileUrl: url, notes: req.body.notes || null } });
      await logAudit("document uploaded", "Document", created.id, `Uploaded document ${name} (${code})`, actor, tx);
      return created;
    });
    committed = true;
    res.status(201).json({ ...sanitizeDocumentRecord(doc), sha256Checksum: staged.sha256, md5Checksum: staged.md5, byteLength: bytes.length, rawDownloadUrl: `/api/documents/${doc.id}/download?raw=true`, status: "Document stored and registered." });
  } catch (error: any) {
    if (staged && !committed) {
      try { await documentStorage.remove({ code, uploadMetadata: JSON.stringify(staged) }); }
      catch { console.error("Document upload compensation pending; inspect unreferenced storage objects.", { code }); }
    }
    res.status(error.httpStatus || 500).json({ error: error.httpStatus ? error.message : "Failed to register/upload document" });
  }
};

  router.post("/upload", handleUpload);
  router.post("/", handleUpload);

  // --- API Routes ---
  
  router.get("/", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "hr", "manage") && !hasPermission(role, "manpower", "view") && !hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view")) {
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
      const showPending = req.query.deletionState === "PENDING";
      if (showPending && !hasPermission(role, "documents", "delete")) return res.status(403).json({ error: "Document deletion authority required" });
      const visible = await Promise.all(docs.map(async d => deletionPending(d) === showPending && checkDocumentAccess(role, d).allowed && await personnelDocumentAccess(role, d) ? sanitizeDocumentRecord(d) : null));
      const filteredDocs = visible.filter(Boolean);
      res.json(filteredDocs);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch documents" });
    }
  });


  router.get("/:id", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "hr", "manage") && !hasPermission(role, "manpower", "view") && !hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view")) {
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
      if (!doc || deletionPending(doc)) return res.status(404).json({ error: "Document not found" });

      const access = checkDocumentAccess(role, doc);
      if (!await personnelDocumentAccess(role, doc)) return res.status(403).json({ error: "Personnel dossier access denied" });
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
      if (!existing || deletionPending(existing)) return res.status(404).json({ error: "Document not found" });
      const access = checkDocumentAccess(role, existing);
      if (!await personnelDocumentAccess(role, existing, true)) return res.status(403).json({ error: "Personnel dossier access denied" });
      if (!access.allowed) {
        return res.status(403).json({ error: access.reason || "Access denied" });
      }

      const { name, expiry, entityType, entityId } = req.body;
      // A dossier cannot be moved between people or modules by relabeling metadata.
      if ((entityType !== undefined && entityType !== existing.entityType) || (entityId !== undefined && entityId !== existing.entityId)) {
        return res.status(409).json({ error: "Document ownership is immutable; upload a separately authorized document instead" });
      }
      if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > 255 || /[\r\n\0]/.test(name))) throw storageError("Provide a valid document name.", 400);
      const changes = { ...(name !== undefined ? { name: name.trim() } : {}), ...(expiry !== undefined ? { expiry: expiryDate(expiry) } : {}) };
      const doc = await withSerializableTransaction(async tx => {
        const claim = await tx.document.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt, uploadMetadata: existing.uploadMetadata }, data: changes });
        if (claim.count !== 1) throw storageError("Document changed concurrently; refresh and retry.", 409);
        const updated = await tx.document.findUniqueOrThrow({ where: { id: existing.id } });
        await logAudit("edit", "Document", updated.id, `Updated document metadata for ${updated.code}`, (req as any).user, tx);
        return updated;
      });
      res.json(sanitizeDocumentRecord(doc));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : "Failed to update document metadata" });
    }
  });


router.delete("/:id", async (req, res) => {
  try {
    const actor = (req as any).user; const role = actor?.role as string;
    if (!hasPermission(role, "documents", "delete")) return res.status(403).json({ error: "Access denied" });
    const existing = await prisma.document.findFirst({ where: { OR: [{ id: req.params.id }, { code: req.params.id }] } });
    if (!existing) return res.status(404).json({ error: "Document not found" });
    const access = checkDocumentAccess(role, existing);
    if (!await personnelDocumentAccess(role, existing, true)) return res.status(403).json({ error: "Personnel dossier access denied" });
    if (!access.allowed) return res.status(403).json({ error: access.reason || "Access denied" });
    let pending = existing;
    if (!deletionPending(existing)) {
      const metadata = JSON.stringify({ ...documentMetadata(existing), deletionPending: true, deletionRequestedAt: new Date().toISOString() });
      pending = await withSerializableTransaction(async tx => {
        const claim = await tx.document.updateMany({ where: { id: existing.id, uploadMetadata: existing.uploadMetadata }, data: { uploadMetadata: metadata } });
        if (claim.count !== 1) throw storageError("Document changed concurrently; refresh and retry.", 409);
        if (existing.entityType === "Project") await tx.projectDocument.deleteMany({ where: { projectId: existing.entityId, fileUrl: { in: documentLinks(existing) } } });
        await logAudit("DELETE_REQUESTED", "Document", existing.id, `Deletion requested for ${existing.code}; object cleanup pending`, actor, tx);
        return tx.document.findUniqueOrThrow({ where: { id: existing.id } });
      });
    }
    try { await documentStorage.remove(pending); }
    catch { return res.status(202).json({ success: true, deletionPending: true, message: "Document access removed. Storage cleanup is pending; an authorized operator can retry deletion." }); }
    await withSerializableTransaction(async tx => {
      if (pending.entityType === "Project") await tx.projectDocument.deleteMany({ where: { projectId: pending.entityId, fileUrl: { in: documentLinks(pending) } } });
      await tx.document.delete({ where: { id: pending.id } });
      await logAudit("delete", "Document", pending.id, `Deleted document ${pending.code}`, actor, tx);
    });
    res.json({ success: true, deletionPending: false });
  } catch (error: any) {
    res.status(error.httpStatus || 500).json({ error: error.httpStatus ? error.message : "Failed to delete document; inspect pending cleanup before retrying." });
  }
});

  router.get("/:entityType/:entityId", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "hr", "manage") && !hasPermission(role, "manpower", "view") && !hasPermission(role, "documents", "view") && !hasPermission(role, "projects", "view")) {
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
    const visible = await Promise.all(items.map(async doc => !deletionPending(doc) && checkDocumentAccess(role, doc).allowed && await personnelDocumentAccess(role, doc) ? sanitizeDocumentRecord(doc) : null));
    res.json(visible.filter(Boolean));
  });

export default router;
