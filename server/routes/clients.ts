import { sendServerError } from "../lib/http-runtime";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";

const router = express.Router();

router.get("/finance/collectors", async (req, res) => {
  if (!hasPermission((req as any).user.role, "finance", "approve")) return res.sendStatus(403);
  try {
    res.json(await prisma.user.findMany({ where: { role: "Collector", isActive: true },
      select: { id: true, name: true }, orderBy: { name: "asc" } }));
  } catch { res.sendStatus(500); }
});

// Resolve the finance fields on the server, independently of the form controls.
router.use(async (req, res, next) => {
  if (!["POST", "PUT"].includes(req.method) || !(req.path === "/" || /^\/[^/]+$/.test(req.path))) return next();
  const { creditUnlimited, collectorUserId } = req.body || {};
  if (creditUnlimited === undefined && collectorUserId === undefined) return next();
  const actor = (req as any).user;
  if (!actor?.id || !hasPermission(actor.role, "finance", "approve")) return res.sendStatus(403);
  if (creditUnlimited !== undefined && typeof creditUnlimited !== "boolean") return res.sendStatus(400);
  try {
    if (collectorUserId !== undefined && collectorUserId !== null &&
        (typeof collectorUserId !== "string" || !await prisma.user.findFirst({ where: { id: collectorUserId, isActive: true, role: "Collector" } })))
      return res.status(400).json({error: "Select an active collector"});
    res.locals.financeFields = { creditUnlimited, collectorUserId };
    next();
  } catch { res.sendStatus(500); }
});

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
      const {
        name,
        type,
        email,
        phone,
        vatNumber,
        crNumber,
        street,
        buildingNumber,
        city,
        postalZone,
        country,
        creditLimit,
        paymentTerms,
        defaultDiscountPct,
        ignoreDuplicates
      } = req.body;

      if (!name || String(name).trim() === "") {
        return res.status(400).json({ error: "Client name is required" });
      }

      const trimmedVat = vatNumber !== undefined && vatNumber !== null ? String(vatNumber).trim() : "";
      const trimmedCr = crNumber !== undefined && crNumber !== null ? String(crNumber).trim() : "";
      if (trimmedVat && !/^3\d{13}3$/.test(trimmedVat)) {
        return res.status(400).json({
          error: "Invalid Saudi VAT Number. Must be exactly 15 digits starting and ending with '3' (e.g. 310123456700003).",
          code: "INVALID_VAT_NUMBER",
        });
      }
      if (trimmedCr && !/^\d{10}$/.test(trimmedCr)) {
        return res.status(400).json({
          error: "Invalid Commercial Registration (CR) Number. Saudi CR must be exactly 10 digits.",
          code: "INVALID_CR_NUMBER",
        });
      }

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

      const allowedTypes = ["CLIENT", "VENDOR", "SUBCONTRACTOR", "BOTH", "Corporate", "Government", "Individual"];
      const clientType = type || "CLIENT";
      if (!allowedTypes.includes(clientType)) {
        return res.status(400).json({ error: `Invalid client type '${clientType}'.` });
      }
      const codeRecordType = clientType === "VENDOR" ? "Vendor" : "Client";
      const code = req.body.code || (await generateCode(codeRecordType, "crm"));
      
      const parsedCreditLimit = creditLimit !== undefined
        ? Math.max(0, Number(String(creditLimit).replace(/,/g, "")) || 0)
        : 0;

      const client = await prisma.$transaction(async tx => {
      const client = await tx.client.create({
        data: {
          ...res.locals.financeFields,
          code,
          name: String(name).trim(),
          type: clientType,
          email,
          phone,
          vatNumber,
          crNumber,
          street: street ?? undefined,
          buildingNumber: buildingNumber ?? undefined,
          city: city ?? undefined,
          postalZone: postalZone ?? undefined,
          country: country ?? undefined,
          creditLimit: parsedCreditLimit,
          paymentTerms: paymentTerms ? String(paymentTerms).trim() : "Net 30 Days",
          defaultDiscountPct: defaultDiscountPct !== undefined ? Math.max(0, Math.min(100, Number(defaultDiscountPct) || 0)) : 0,
          status: "ACTIVE"
        }
      });
      
      await logAudit(
        "create",
        "Client",
        client.id,
        `Created client ${client.name} (${code})`,
        (req as any).user, tx
      );
      if (res.locals.financeFields) await logAudit("UPDATE", "Client", client.id,
        "Finance controls " + JSON.stringify(res.locals.financeFields), (req as any).user, tx);
      return client;
      });
      
      res.json(maskEntity(client, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendServerError(res, req, e, "Failed to create client");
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
      const {
        name,
        type,
        email,
        phone,
        vatNumber,
        crNumber,
        street,
        buildingNumber,
        city,
        postalZone,
        country,
        creditLimit,
        paymentTerms,
        defaultDiscountPct,
        status,
        ignoreDuplicates
      } = req.body;

      const allowedStatuses = ["ACTIVE", "INACTIVE", "ARCHIVED"];
      if (status !== undefined && !allowedStatuses.includes(status)) {
        return res.status(400).json({ error: `Invalid client status '${status}'. Allowed: ${allowedStatuses.join(", ")}.` });
      }
      const allowedTypes = ["CLIENT", "VENDOR", "SUBCONTRACTOR", "BOTH", "Corporate", "Government", "Individual"];
      if (type !== undefined && !allowedTypes.includes(type)) {
        return res.status(400).json({ error: `Invalid client type '${type}'.` });
      }

      if (vatNumber !== undefined && vatNumber !== null && String(vatNumber).trim() !== "") {
        if (!/^3\d{13}3$/.test(String(vatNumber).trim())) {
          return res.status(400).json({
            error: "Invalid Saudi VAT Number. Must be exactly 15 digits starting and ending with '3'.",
            code: "INVALID_VAT_NUMBER",
          });
        }
      }
      if (crNumber !== undefined && crNumber !== null && String(crNumber).trim() !== "") {
        if (!/^\d{10}$/.test(String(crNumber).trim())) {
          return res.status(400).json({
            error: "Invalid Commercial Registration (CR) Number. Saudi CR must be exactly 10 digits.",
            code: "INVALID_CR_NUMBER",
          });
        }
      }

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

      const client = await prisma.$transaction(async tx => {
      const client = await tx.client.update({
        where: { id: req.params.id },
        data: {
          ...res.locals.financeFields,
          ...(name !== undefined ? { name } : {}),
          ...(type !== undefined ? { type } : {}),
          ...(email !== undefined ? { email } : {}),
          ...(phone !== undefined ? { phone } : {}),
          ...(vatNumber !== undefined ? { vatNumber } : {}),
          ...(crNumber !== undefined ? { crNumber } : {}),
          ...(street !== undefined ? { street } : {}),
          ...(buildingNumber !== undefined ? { buildingNumber } : {}),
          ...(city !== undefined ? { city } : {}),
          ...(postalZone !== undefined ? { postalZone } : {}),
          ...(country !== undefined ? { country } : {}),
          ...(creditLimit !== undefined ? { creditLimit: Math.max(0, Number(String(creditLimit).replace(/,/g, "")) || 0) } : {}),
          ...(paymentTerms !== undefined ? { paymentTerms: String(paymentTerms).trim() } : {}),
          ...(defaultDiscountPct !== undefined ? { defaultDiscountPct: Math.max(0, Math.min(100, Number(defaultDiscountPct) || 0)) } : {}),
          ...(status !== undefined ? { status } : {})
        }
      });
      
      await logAudit(
        "edit",
        "Client",
        client.id,
        `Updated client ${client.name}`,
        (req as any).user, tx
      );
      if (res.locals.financeFields) await logAudit("UPDATE", "Client", client.id,
        "Finance controls " + JSON.stringify(res.locals.financeFields), (req as any).user, tx);
      return client;
      });
      
      res.json(maskEntity(client, role));
    } catch(e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      sendServerError(res, req, e, "Failed to update client");
    }
  });

  // Contacts

  router.post("/:id/contacts", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "crm", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const targetClient = await prisma.client.findUnique({ where: { id: req.params.id } });
      if (!targetClient) {
        return res.status(404).json({ error: "Client not found" });
      }
      if (targetClient.status === "ARCHIVED") {
        return res.status(400).json({ error: "Cannot add contacts to an archived client." });
      }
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
      sendServerError(res, req, e, "Failed to add contact");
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
      sendServerError(res, req, e, "Failed to archive client");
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
      sendServerError(res, req, e, "Failed to restore client");
    }
  });

  // RFQs

export default router;
