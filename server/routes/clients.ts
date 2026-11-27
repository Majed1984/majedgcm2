import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

  router.get("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const rawLimit = req.query.limit ?? req.query.take;
    const rawOffset = req.query.offset ?? req.query.skip;
    const parsedLimit = rawLimit !== undefined ? parseInt(String(rawLimit), 10) : 100;
    const parsedOffset = rawOffset !== undefined ? parseInt(String(rawOffset), 10) : 0;
    const take = Number.isFinite(parsedLimit) ? Math.min(100, Math.max(1, parsedLimit)) : 100;
    const skip = Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0;

    const rawSearch = req.query.search ?? req.query.q;
    const search = typeof rawSearch === "string" ? rawSearch.trim() : "";

    const isPostgres = (process.env.DATABASE_URL || "").trim().toLowerCase().startsWith("postgres");
    const stringFilter = (value: string): any =>
      isPostgres ? { contains: value, mode: "insensitive" } : { contains: value };

    const where: any = search
      ? {
          OR: [
            { name: stringFilter(search) },
            { code: stringFilter(search) },
            { crNumber: stringFilter(search) },
            { vatNumber: stringFilter(search) },
          ],
        }
      : undefined;

    const [clients, total] = await Promise.all([
      prisma.client.findMany({
        where,
        take,
        skip,
        include: {
          contacts: true,
          rfqs: true,
          proposals: true,
          contracts: true,
          invoices: true,
          Project: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
      prisma.client.count({ where }),
    ]);

    res.setHeader("X-Total-Count", String(total));
    res.setHeader("Access-Control-Expose-Headers", "X-Total-Count");
    res.json(maskEntity(clients, role));
  });
  

  router.post("/", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { name, type, email, phone, vatNumber, crNumber, ignoreDuplicates } = req.body;

      if (!ignoreDuplicates) {
        let duplicateCheck = null;
        if (vatNumber || crNumber) {
          const conditions: any[] = [];
          if (vatNumber) conditions.push({ vatNumber });
          if (crNumber) conditions.push({ crNumber });
          duplicateCheck = await prisma.client.findFirst({
            where: {
              OR: conditions
            }
          });
        }

        if (duplicateCheck) {
          return res.status(400).json({
            warning: `Duplicate VAT or CR Number detected. ${
              duplicateCheck.vatNumber === vatNumber ? `VAT Number ${vatNumber}` : `CR Number ${crNumber}`
            } is already registered to client "${duplicateCheck.name}" (${duplicateCheck.code}).`,
            type: "duplicate_warning"
          });
        }
      }

      const clientType = req.body.type || "CLIENT";
      const codeRecordType = clientType === "VENDOR" ? "Vendor" : "Client";
      const code = req.body.code || (await generateCode(codeRecordType, "crm"));
      
      const client = await prisma.client.create({
        data: {
          code,
          name,
          type: clientType,
          email,
          phone,
          vatNumber,
          crNumber,
          status: "ACTIVE"
        }
      });
      
      await logAudit(
        "create",
        "Client",
        client.id,
        `Created client ${client.name} (${code})`,
        role
      );
      
      res.json(maskEntity(client, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to create client" });
    }
  });


  router.get("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const client = await prisma.client.findUnique({
      where: { id: req.params.id },
      include: {
        contacts: true,
        rfqs: true,
        proposals: true,
        contracts: true,
        invoices: true,
        Project: true
      }
    });
    if (!client) return res.status(404).json({ error: "Not found" });
    res.json(maskEntity(client, role));
  });


  router.put("/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { name, type, email, phone, vatNumber, crNumber, status, ignoreDuplicates } = req.body;

      if (!ignoreDuplicates) {
        let duplicateCheck = null;
        if (vatNumber || crNumber) {
          const conditions: any[] = [];
          if (vatNumber) conditions.push({ vatNumber });
          if (crNumber) conditions.push({ crNumber });
          duplicateCheck = await prisma.client.findFirst({
            where: {
              id: { not: req.params.id },
              OR: conditions
            }
          });
        }

        if (duplicateCheck) {
          return res.status(400).json({
            warning: `Duplicate VAT or CR Number detected. ${
              duplicateCheck.vatNumber === vatNumber ? `VAT Number ${vatNumber}` : `CR Number ${crNumber}`
            } is already registered to client "${duplicateCheck.name}" (${duplicateCheck.code}).`,
            type: "duplicate_warning"
          });
        }
      }

      const client = await prisma.client.update({
        where: { id: req.params.id },
        data: { name, type, email, phone, vatNumber, crNumber, status }
      });
      
      await logAudit(
        "edit",
        "Client",
        client.id,
        `Updated client ${client.name}`,
        role
      );
      
      res.json(maskEntity(client, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update client" });
    }
  });

  // Contacts

  router.post("/:id/contacts", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const contact = await prisma.contact.create({
        data: {
          clientId: req.params.id,
          name: req.body.name,
          role: req.body.role,
          email: req.body.email,
          phone: req.body.phone
        }
      });

      await logAudit(
        "add_contact",
        "Client",
        req.params.id,
        `Added contact ${contact.name} (${contact.role || "No Role"}) to client`,
        role
      );

      res.json(contact);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to add contact" });
    }
  });

  // Archive / Restore Client

  router.put("/:id/archive", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const client = await prisma.client.update({
        where: { id: req.params.id },
        data: { status: "ARCHIVED" }
      });

      await logAudit(
        "archive",
        "Client",
        client.id,
        `Archived client ${client.name}`,
        role
      );

      res.json(client);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to archive client" });
    }
  });


  router.put("/:id/restore", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const client = await prisma.client.update({
        where: { id: req.params.id },
        data: { status: "ACTIVE" }
      });

      await logAudit(
        "restore",
        "Client",
        client.id,
        `Restored client ${client.name}`,
        role
      );

      res.json(client);
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to restore client" });
    }
  });

  // RFQs

export default router;
