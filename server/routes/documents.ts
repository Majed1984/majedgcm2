import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.get("/:id/download", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const doc = await prisma.document.findUnique({
        where: { id: req.params.id }
      });
      if (!doc) return res.status(404).json({ error: "Document not found" });

      const downloadDetails = getDocumentDownloadUrl(doc.code);
      
      await logAudit(
        "document downloaded",
        "Document",
        doc.id,
        `Downloaded document ${doc.name} (${doc.code})`,
        role
      );

      res.json({
        document: doc,
        ...downloadDetails
      });
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to retrieve download link" });
    }
  });


  const handleUpload = async (req: express.Request, res: express.Response) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "create") && !hasPermission(role, "projects", "edit") && !hasPermission(role, "manpower", "create")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const code = await generateCode("Document", "documents");
      const uploadMetadata = JSON.stringify({
        uploadedBy: role,
        ipAddress: req.ip,
        environment: "sandbox-preview",
        storageType: "local-simulation-pending-gcs"
      });

      const name = req.body.name || req.body.title || "Document";
      const fileUrl = req.body.fileUrl || req.body.url || ("https://gcm-cloud-storage.internal/files/" + code);
      const entityType = req.body.entityType;
      const entityId = req.body.entityId;

      const doc = await prisma.document.create({
        data: {
          code,
          name,
          fileType: req.body.fileType || "application/pdf",
          fileSize: parseInt(req.body.fileSize || 1024 * 50),
          url: fileUrl,
          entityType,
          entityId,
          uploadMetadata,
          signedUrl: `https://gcm-cloud-storage.internal/signed-link/${code}?token=simulated_token`,
          expiry: new Date(Date.now() + 24 * 60 * 60 * 1000)
        }
      });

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
        ...doc,
        status: "Cloud storage pending production verification."
      });
    } catch (e: any) {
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
      if (req.query.entityType) where.entityType = String(req.query.entityType);
      if (req.query.entityId) where.entityId = String(req.query.entityId);

      const docs = await prisma.document.findMany({
        where,
        orderBy: { createdAt: "desc" }
      });
      res.json(docs);
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to fetch documents" });
    }
  });


  router.get("/:id", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "documents", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }
      const doc = await prisma.document.findUnique({
        where: { id: req.params.id }
      });
      if (!doc) return res.status(404).json({ error: "Document not found" });
      res.json(doc);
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
      const { name, expiry, entityType, entityId } = req.body;
      const doc = await prisma.document.update({
        where: { id: req.params.id },
        data: {
          name,
          expiry: expiry ? new Date(expiry) : null,
          entityType,
          entityId
        }
      });
      await logAudit(
        "edit",
        "Document",
        doc.id,
        `Updated document metadata for ${doc.name} (${doc.code})`,
        role
      );
      res.json(doc);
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
      const doc = await prisma.document.delete({
        where: { id: req.params.id }
      });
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

  // --- Report Endpoints ---

  router.get("/:entityType/:entityId", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "documents", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { entityType, entityId } = req.params;
    const items = await prisma.document.findMany({
      where: { entityType, entityId },
      orderBy: { createdAt: "desc" }
    });
    res.json(items);
  });

export default router;
