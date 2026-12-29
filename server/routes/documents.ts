import { sendRouteError, sendServerError } from "../lib/http-runtime";
import express from "express";
import { checkDocumentAccess, deriveDocumentClassification, personnelDocumentAccess } from "../services/document-access";
import { prisma, generateCode, hasPermission, shouldMask, logAudit, withSerializableTransaction, parsePagination, paginationPrismaArgs, applyPaginationHeaders } from "../utils";
import { documentStorage, documentMetadata, deletionPending, storageError, type StorageReference } from "../services/document-storage";
import { MAX_DOCUMENT_BYTES } from "../../src/lib/document-policy";

const router = express.Router();
router.use((req, res, next) => {
  if (["POST", "PUT"].includes(req.method) && (!req.body || typeof req.body !== "object" || Array.isArray(req.body))) return res.status(400).json({ error: "A document JSON object is required." });
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
const ALLOWED_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".txt", ".csv", ".json", ".xml", ".xlsx", ".docx", ".zip"]);
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "text/plain",
  "text/csv",
  "application/json",
  "application/xml",
  "text/xml",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/zip",
  "application/octet-stream",
]);

function validateUploadTypeAndMagicBytes(name: string, fileType: string, bytes: Buffer): void {
  const lowerMime = fileType.toLowerCase().trim();
  if (!ALLOWED_MIME_TYPES.has(lowerMime)) {
    throw Object.assign(storageError(`Unsupported MIME type '${fileType}'.`, 400), { code: "UNSUPPORTED_FILE_TYPE" });
  }
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === name.length-1) throw storageError("A file extension is required.",400);
  if (dotIdx > 0 && dotIdx < name.length - 1) {
    const ext = name.slice(dotIdx).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw Object.assign(storageError(`Unsupported file extension '${ext}'.`, 400), { code: "UNSUPPORTED_FILE_TYPE" });
    }
    if (ext === ".webp" && (bytes.toString("ascii",0,4)!=="RIFF" || bytes.toString("ascii",8,12)!=="WEBP" || !["VP8 ","VP8L","VP8X"].includes(bytes.toString("ascii",12,16))))
      throw storageError("Invalid WebP content.",400);
    if (ext === ".xml") throw storageError("XML uploads are disabled.",400);
    if ([".txt",".csv",".json"].includes(ext)) {
      try {
        const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
        if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw Error();
        if (ext===".json") JSON.parse(text);
      } catch {throw storageError("Invalid text content.",400);}
    }
    // Check magic bytes for binary formats
    if (ext === ".pdf" || lowerMime === "application/pdf") {
      if (bytes.length < 5 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
        throw Object.assign(storageError("File content does not match PDF signature (%PDF-).", 400), { code: "INVALID_FILE_SIGNATURE" });
      }
    } else if (ext === ".png" || lowerMime === "image/png") {
      if (bytes.length < 4 || !(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
        throw Object.assign(storageError("File content does not match PNG signature.", 400), { code: "INVALID_FILE_SIGNATURE" });
      }
    } else if (ext === ".jpg" || ext === ".jpeg" || lowerMime === "image/jpeg") {
      if (bytes.length < 3 || !(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
        throw Object.assign(storageError("File content does not match JPEG signature.", 400), { code: "INVALID_FILE_SIGNATURE" });
      }
    } else if (ext === ".gif" || lowerMime === "image/gif") {
      const hdr = bytes.subarray(0, 4).toString("ascii");
      if (bytes.length < 4 || hdr !== "GIF8") {
        throw Object.assign(storageError("File content does not match GIF signature.", 400), { code: "INVALID_FILE_SIGNATURE" });
      }
    } else if (ext === ".zip" || ext === ".docx" || ext === ".xlsx") {
      if (bytes.length < 4 || !(bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05))) {
        throw Object.assign(storageError("File content does not match ZIP/Office signature.", 400), { code: "INVALID_FILE_SIGNATURE" });
      }
    }
  } else if (lowerMime === "application/pdf") {
    if (bytes.length < 5 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw Object.assign(storageError("File content does not match PDF signature (%PDF-).", 400), { code: "INVALID_FILE_SIGNATURE" });
    }
  } else if (lowerMime === "image/png") {
    if (bytes.length < 4 || !(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
      throw Object.assign(storageError("File content does not match PNG signature.", 400), { code: "INVALID_FILE_SIGNATURE" });
    }
  }
}

function documentLinks(doc: { id: string; code: string }) { return [doc.id, doc.code].map(value => `/api/documents/${encodeURIComponent(value)}/download?raw=true`); }
function expiryDate(raw: unknown): Date | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw storageError("Invalid document expiry date.", 400);
  const value = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999Z` : raw);
  if (!Number.isFinite(value.getTime()) || (/^\d{4}-\d{2}-\d{2}$/.test(raw) && value.toISOString().slice(0, 10) !== raw)) throw storageError("Invalid document expiry date.", 400);
  return value;
}

function retentionUntil(doc: {createdAt:Date}) {
  const days = Number(process.env.DOCUMENT_RETENTION_DAYS || 0);
  if (!Number.isSafeInteger(days) || days < 0 || days > 36500) throw storageError("Invalid document retention configuration.");
  return days ? new Date(doc.createdAt.getTime()+days*86400000) : null;
}
function sanitizeDocumentRecord(doc: any) {
  if (!doc) return doc;
  let safeMetadata: any = {};
  try {
    const metadata = documentMetadata(doc);
    safeMetadata = { storageType: metadata.storageType, sha256: metadata.sha256, md5: metadata.md5, byteLength: metadata.byteLength, deletionPending: metadata.deletionPending === true };
  } catch { safeMetadata.storageUnavailable = true; }
  const url = `/api/documents/${encodeURIComponent(doc.id)}/download?raw=true`;
  return { ...doc, retentionUntil:retentionUntil(doc), url, signedUrl: url, uploadMetadata: JSON.stringify(safeMetadata), deletionPending: deletionPending(doc) };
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
    sendRouteError(res, req, error, error?.httpStatus, "Document storage is unavailable. Try again later.", () => ({ error: error.message }), { preserveUnavailable: true });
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
    let ownerProjectId: string | null = null;
    if (["stage", "milestone"].includes(entityType.toLowerCase())) {
      const stage = entityType.toLowerCase() === "stage" ? await prisma.stage.findFirst({ where: { OR: [{id: entityId},{code: entityId}] }, include: { milestone: true } }) : null;
      const milestone = entityType.toLowerCase() === "milestone" ? await prisma.milestone.findFirst({ where: { OR: [{id: entityId},{code: entityId}] } }) : stage?.milestone;
      if (!milestone) throw storageError("Target project record is unavailable.", 404);
      ownerProjectId = milestone.projectId; entityType = stage ? "Stage" : "Milestone"; entityId = stage?.id || milestone.id;
    }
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
    validateUploadTypeAndMagicBytes(name, fileType, bytes);
    const classification = deriveDocumentClassification({ entityType, name });
    code = await generateCode("Document", "documents");
    try { staged = await documentStorage.put(bytes, fileType); } catch (error: any) { throw error.httpStatus ? error : storageError("Document storage is unavailable. Try again later."); }
    const url = `/api/documents/${code}/download?raw=true`;
    const doc = await withSerializableTransaction(async tx => {
      const created = await tx.document.create({ data: { code, name, fileType, fileSize: bytes.length, url, entityType, entityId, classification, projectId: entityType === "Project" ? entityId : ownerProjectId, uploadMetadata: JSON.stringify(staged), signedUrl: url, expiry } });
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
    sendRouteError(res, req, error, error?.httpStatus, "Failed to register/upload document", () => ({ error: error.httpStatus ? error.message : "Failed to register/upload document", ...(error.code ? { code: error.code } : {}) }));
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

      const isPaginated = req.query.page !== undefined || req.query.pageSize !== undefined || req.query.format === "paginated";
      const page = Math.max(1, parseInt(String(req.query.page || "1"), 10) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(String(req.query.pageSize || "50"), 10) || 50));

      const showPending = req.query.deletionState === "PENDING";
      if (showPending && !hasPermission(role,"documents","delete")) return res.sendStatus(403);
      const items = [];
      const start = isPaginated ? (page-1)*pageSize : 0;
      let total=0, cursor:string|undefined;
      for (;;) {
        const docs = await prisma.document.findMany({where,orderBy:[{createdAt:"desc"},{id:"desc"}],take:100,
          ...(cursor ? {cursor:{id:cursor},skip:1} : {})});
        for (const doc of docs) {
          if (deletionPending(doc)!==showPending || !checkDocumentAccess(role,doc).allowed || !(await personnelDocumentAccess(role,doc))) continue;
          if (total++ >= start && items.length < (isPaginated ? pageSize : 250)) items.push(sanitizeDocumentRecord(doc));
        }
        if (docs.length<100 || (!isPaginated && items.length===250)) break;
        cursor=docs[docs.length-1].id;
      }
      return res.json(isPaginated ? {items,total,page,pageSize} : items);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch documents");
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

      const revisions = await prisma.auditLog.findMany({
        where:{entity:"Document",entityId:doc.id,action:{in:["edit","document uploaded"]}},
        orderBy:[{createdAt:"desc"},{id:"desc"}],take:100,select:{createdAt:true,action:true,code:true}
      });
      res.json({...sanitizeDocumentRecord(doc),revisions});
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendServerError(res, req, e, "Failed to fetch document details");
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

      const { name, expiry, entityType, entityId, classification } = req.body;
      // A dossier cannot be moved between people or modules by relabeling metadata, and classification is server-assigned immutable.
      if (classification !== undefined && String(classification).toUpperCase() !== existing.classification) {
        return res.status(409).json({ error: "Document classification is server-assigned and immutable.", code: "CLASSIFICATION_IMMUTABLE" });
      }
      if ((entityType !== undefined && entityType !== existing.entityType) || (entityId !== undefined && entityId !== existing.entityId)) {
        return res.status(409).json({ error: "Document ownership is immutable; upload a separately authorized document instead" });
      }
      if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > 255 || /[\r\n\0]/.test(name))) throw storageError("Provide a valid document name.", 400);
      if (name !== undefined) {
        const renameAccess = checkDocumentAccess(role, { ...existing, name: name.trim() });
        if (!renameAccess.allowed) {
          return res.status(403).json({ error: renameAccess.reason || "Access denied for renamed document classification.", code: "DOCUMENT_RENAME_ACCESS_DENIED" });
        }
      }
      const changes = { ...(name !== undefined ? { name: name.trim() } : {}), ...(expiry !== undefined ? { expiry: expiryDate(expiry) } : {}) };
      if (!Object.keys(changes).length) throw storageError("Provide a document name or expiry.",400);
      const doc = await withSerializableTransaction(async tx => {
        const claim = await tx.document.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt, uploadMetadata: existing.uploadMetadata }, data: changes });
        if (claim.count !== 1) throw storageError("Document changed concurrently; refresh and retry.", 409);
        const updated = await tx.document.findUniqueOrThrow({ where: { id: existing.id } });
        if (existing.entityType === "Project" && changes.name) {
          await tx.projectDocument.updateMany({where:{projectId:existing.entityId,fileUrl:{in:documentLinks(existing)}},data:{title:changes.name}});
        }
        await logAudit("edit", "Document", updated.id, `Updated ${Object.keys(changes).join(", ")} for ${updated.code}`, (req as any).user, tx);
        return updated;
      });
      res.json(sanitizeDocumentRecord(doc));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      sendRouteError(res, req, e, e?.httpStatus, "Failed to update document metadata", () => ({ error: e.httpStatus ? e.message : "Failed to update document metadata" }));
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
    const until = retentionUntil(existing);
    if (!deletionPending(existing) && until && until.getTime() > Date.now())
      return res.status(409).json({code:"DOCUMENT_RETAINED",error:"Document retention period has not elapsed.",retentionUntil:until});
    let pending = existing;
    if (!deletionPending(existing)) {
      const metadata = JSON.stringify({ ...documentMetadata(existing), deletionPending: true, deletionRequestedAt: new Date().toISOString() });
      pending = await withSerializableTransaction(async tx => {
        const claim = await tx.document.updateMany({ where: { id: existing.id, updatedAt:existing.updatedAt, uploadMetadata: existing.uploadMetadata }, data: { uploadMetadata: metadata } });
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
    sendRouteError(res, req, error, error?.httpStatus, "Failed to delete document; inspect pending cleanup before retrying.", () => ({ error: error.httpStatus ? error.message : "Failed to delete document; inspect pending cleanup before retrying." }));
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

    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const rows = await prisma.document.findMany({
      where: { entityType, entityId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...paginationPrismaArgs(pagination),
    });
    const { items } = applyPaginationHeaders(res, rows, pagination.limit);
    const visible = await Promise.all(items.map(async doc => !deletionPending(doc) && checkDocumentAccess(role, doc).allowed && await personnelDocumentAccess(role, doc) ? sanitizeDocumentRecord(doc) : null));
    res.json(visible.filter(Boolean));
  });

export default router;
