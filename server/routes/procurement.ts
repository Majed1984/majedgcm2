import {projectOperation} from '../services/project-operation';
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { prisma, generateCode, hasPermission, PurchaseOrderUpdateSchema, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, checkTransition, RfqUpdateSchema, ProposalUpdateSchema, ContractUpdateSchema, ROLES, PERMISSIONS , sendNotification, ai, Type } from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { generatePurchaseOrderHtml } from "../lib/templates/purchaseOrderPdfTemplate";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { ThreeWayMatchingService } from "../modules/procurement/three-way-matching.service";

const router = express.Router();

  router.get("/pos/:id/pdf", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view") || shouldMask(role, "procurement_costs")) {
      return res.status(403).json({ error: "Access denied. Procurement cost clearance required to export purchase order PDF." });
    }
    try {
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      const html = generatePurchaseOrderHtml({ po });
      const pdfBuffer = await generatePdfFromHtml(html);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="GCM_PO_${po.code}.pdf"`);
      return res.send(pdfBuffer);
    } catch (e: any) {
      console.error("Failed to generate purchase order PDF:", e);
      return res.status(500).json({ error: "Failed to generate purchase order PDF", details: e.message });
    }
  });

  router.get("/pos", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view purchase orders." });
    }
    const items = await prisma.purchaseOrder.findMany({
      include: {
        items: true,
        vendor: { select: { id: true, code: true, name: true, vatNumber: true } },
      },
      orderBy: { createdAt: "desc" }
    });
    const projectIds = items.map(p => p.projectId).filter(Boolean) as string[];
    const projects = projectIds.length > 0 
      ? await prisma.project.findMany({ where: { id: { in: projectIds } } })
      : [];
    const projectMap = new Map(projects.map(p => [p.id, p]));
    const enriched = items.map(p => ({
      ...p,
      project: p.projectId ? projectMap.get(p.projectId) || null : null
    }));
    res.json(maskEntity(enriched, role));
  });


  // --- Suppliers / Vendors Management Endpoints ---
  router.get("/suppliers", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const [suppliers, allPos] = await Promise.all([
        prisma.client.findMany({
          where: { type: "VENDOR" },
          orderBy: { createdAt: "desc" }
        }),
        prisma.purchaseOrder.findMany({
          where: { status: { not: "REJECTED" } },
          select: { id: true, vendorId: true, supplierName: true, totalAmount: true },
        }),
      ]);
      const maskCosts = shouldMask(role, "procurement_costs");
      const enriched = suppliers.map((s) => {
        const matchedPos = allPos.filter(
          (po) =>
            po.vendorId === s.id ||
            (!po.vendorId && po.supplierName?.trim().toLowerCase() === s.name.trim().toLowerCase())
        );
        const totalCommitted = Math.round((matchedPos.reduce((acc, p) => acc + Number(p.totalAmount || 0), 0) + Number.EPSILON) * 100) / 100;
        return {
          ...s,
          poCount: matchedPos.length,
          totalCommitted: maskCosts ? "Restricted" : totalCommitted,
        };
      });
      res.json(maskEntity(enriched, role));
    } catch (e: any) {
      res.status(500).json({ error: "Failed to list suppliers", details: e.message });
    }
  });

  router.post("/suppliers", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "procurement", "create")) {
      return res.status(403).json({ error: "Access denied" });
    }
    try {
      const { name, code, email, phone, vatNumber, taxNumber, crNumber } = req.body;
      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: "Supplier name is required." });
      }
      const supplierCode = code ? String(code).trim().toUpperCase() : await generateCode("Vendor", "procurement");
      const supplier = await prisma.client.create({
        data: {
          name: String(name).trim(),
          code: supplierCode,
          type: "VENDOR",
          email: email || null,
          phone: phone || null,
          vatNumber: vatNumber || taxNumber || null,
          crNumber: crNumber || null,
          status: "ACTIVE"
        }
      });

      await logAudit("CREATE", "Supplier", supplier.id, `Created supplier ${supplier.name} (${supplier.code})`, user || role);
      res.status(201).json(maskEntity(supplier, role));
    } catch (e: any) {
      res.status(500).json({ error: "Failed to create supplier", details: e.message });
    }
  });

  router.post("/pos", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "procurement", "create")) {
      return res.status(403).json({ error: "Access denied: Role cannot issue purchase orders." });
    }
    try {
      const supplierName = String(req.body.supplierName || req.body.supplier || "").trim() || "General Vendor";
      const { projectId, items, requisitionId } = req.body;
      const requestedVendorId = req.body.vendorId || req.body.supplierId || null;
      let resolvedVendorId: string | null = null;
      if (requestedVendorId) {
        const v = await prisma.client.findUnique({ where: { id: String(requestedVendorId) }, select: { id: true } });
        if (v) resolvedVendorId = v.id;
      } else if (supplierName && supplierName !== "General Vendor") {
        const vByName = await prisma.client.findFirst({
          where: { name: supplierName, type: "VENDOR" },
          select: { id: true },
        });
        if (vByName) resolvedVendorId = vByName.id;
      }
      const totalAmount = req.body.totalAmount !== undefined
        ? parseFloat(req.body.totalAmount)
        : (items || []).reduce((sum: number, it: any) => sum + (parseFloat(it.quantity) * parseFloat(it.unitPrice)), 0);

      if (Number.isNaN(totalAmount) || totalAmount < 0) {
        return res.status(400).json({ error: "Purchase order totalAmount must be a non-negative number." });
      }

      // Validate SMR status BEFORE creating PO so unapproved SMRs never leave orphan PO records
      if (requisitionId) {
        const smr = await prisma.siteMaterialRequisition.findUnique({ where: { id: requisitionId } });
        if (!smr) {
          return res.status(404).json({ error: "Linked Site Material Requisition not found." });
        }
        if (smr.status !== "APPROVED") {
          return res.status(400).json({
            error: `Cannot link PO to Site Material Requisition ${smr.code} in '${smr.status}' status. SMR must be APPROVED first.`,
            code: "INVALID_SMR_STATE"
          });
        }
      }

      const generatedCode = await generateCode("PO", "procurement");
      const code = req.body.code ? String(req.body.code).trim() : generatedCode;

      const normalizedDeliveryMode =
        String(req.body.deliveryMode || "WAREHOUSE_STOCK").trim().toUpperCase() === "DIRECT_SITE"
          ? "DIRECT_SITE"
          : "WAREHOUSE_STOCK";

      const po = await prisma.$transaction(async (tx) => {
        const created = await projectOperation(tx,'purchaseOrder','create',{
          data: {
            code,
            projectId: projectId || null,
            requisitionId: requisitionId || null,
            vendorId: resolvedVendorId,
            supplierName,
            deliveryMode: normalizedDeliveryMode,
            totalAmount: Math.round((totalAmount + Number.EPSILON) * 100) / 100,
            status: "DRAFT"
          }
        });

        if (items && Array.isArray(items)) {
          for (const it of items) {
            await tx.poItem.create({
              data: {
                poId: created.id,
                description: it.description,
                quantity: parseFloat(it.quantity),
                unitPrice: parseFloat(it.unitPrice),
                receivedQuantity: 0
              }
            });
          }
        }

        if (requisitionId) {
          await tx.siteMaterialRequisition.update({
            where: { id: requisitionId },
            data: { status: "PO_CREATED" }
          });
        }

        await logAudit(
          "CREATE",
          "PurchaseOrder",
          created.id,
          `Issued Purchase Order ${created.code} to ${created.supplierName} for SAR ${created.totalAmount.toLocaleString()}`,
          user || role,
          tx
        );

        return tx.purchaseOrder.findUnique({
          where: { id: created.id },
          include: {
            items: true,
            vendor: { select: { id: true, code: true, name: true, vatNumber: true } },
          },
        });
      });

      res.status(201).json(maskEntity(po, role));
    } catch (e: any) {
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to issue purchase order", details: e.message });
    }
  });


  router.get("/pos/:id", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied: Role cannot view purchase order details." });
    }
    const item = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { items: true, grns: true }
    });
    if (!item) return res.status(404).json({ error: "Purchase Order not found" });
    let project = item.projectId ? await prisma.project.findUnique({ where: { id: item.projectId } }) : null;
    if (project) {
      (project as any).name = (project as any).title || (project as any).name;
    }
    res.json(maskEntity({ ...item, project }, role));
  });


  router.put("/pos/:id", async (req, res) => {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "procurement", "edit") && !hasPermission(role, "procurement", "approve")) {
      return res.status(403).json({ error: "Access denied: Role cannot update purchase orders." });
    }
    
    const validation = PurchaseOrderUpdateSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({ error: "Invalid fields", details: validation.error.issues });
    }

    try {
      const current = await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
      if (!current) return res.status(404).json({ error: "Not found" });
      
      if (validation.data.status && !checkTransition("PurchaseOrder", current.status, validation.data.status)) {
        return res.status(400).json({ error: "Invalid status transition" });
      }

      if (
        validation.data.status &&
        validation.data.status !== current.status &&
        ["APPROVED", "ORDERED", "ISSUED", "REJECTED", "CANCELLED"].includes(validation.data.status)
      ) {
        if (!hasPermission(role, "procurement", "approve")) {
          return res.status(403).json({
            error: `Access denied: Procurement approval permission required to transition PO to ${validation.data.status}.`
          });
        }
      }

      const safeUpdate: Record<string, any> = {};
      if (validation.data.supplierName !== undefined) safeUpdate.supplierName = validation.data.supplierName;
      if (validation.data.status !== undefined) safeUpdate.status = validation.data.status;
      if (validation.data.totalAmount !== undefined && ["DRAFT", "PENDING_APPROVAL"].includes(current.status)) {
        safeUpdate.totalAmount = validation.data.totalAmount;
      }

      const po = await projectOperation(prisma,'purchaseOrder','update',{
        where: { id: req.params.id },
        data: safeUpdate
      });
      await logAudit(
        "UPDATE",
        "PurchaseOrder",
        po.id,
        `Updated Purchase Order ${po.code} status to ${po.status}`,
        user || role
      );
      res.json(maskEntity(po, role));
    } catch (e) {
      if (e?.status !== 429 && e?.status !== 503) { /* db query omitted */ }
      res.status(500).json({ error: "Failed to update Purchase Order" });
    }
  });

  // --- GRN (Goods Receipt Note) Endpoint ---

  router.post("/pos/:id/grn", async (req, res) => {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "procurement", "create") && !hasPermission(role, "procurement", "edit")) {
      return res.status(403).json({ error: "Access denied: Role cannot record goods receipts." });
    }
    try {
      const poId = req.params.id;
      const po = await prisma.purchaseOrder.findUnique({
        where: { id: poId },
        include: { items: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });

      const receivablePoStatuses = ["APPROVED", "ORDERED", "ISSUED", "GRN_PENDING", "PARTIALLY_RECEIVED"];
      if (!receivablePoStatuses.includes(po.status)) {
        return res.status(400).json({
          error: `Cannot log Goods Receipt Note against Purchase Order ${po.code} in '${po.status}' status. PO must be APPROVED or ORDERED first.`,
          code: "PO_NOT_RECEIVABLE"
        });
      }

      const year = new Date().getFullYear();
      const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const generatedCode = `GRN-${year}-${Date.now().toString().slice(-6)}-${uniqueSuffix}`;
      const code = req.body.code || generatedCode;
      
      const { receivedBy, itemReceipts, items, receivedQty, deliveryNote, notes } = req.body;
      
      // Handle direct receivedQty shorthand or legacy itemReceipts map uniformly
      let receipts = items;
      if (!receipts && itemReceipts && typeof itemReceipts === "object") {
        receipts = Object.entries(itemReceipts).map(([itemId, qty]) => ({
          itemId,
          receivedQuantity: qty,
        }));
      }
      if (!receipts && !itemReceipts && receivedQty !== undefined && po.items.length > 0) {
        receipts = [{ itemId: po.items[0].id, receivedQuantity: receivedQty }];
      }

      // Validate over-receipt tolerance & non-zero total received quantity before creating GRN
      const runningReceived = new Map<string, number>();
      for (const pi of po.items) {
        runningReceived.set(pi.id, Number(pi.receivedQuantity || 0));
      }
      let totalRequestedReceiptQty = 0;
      if (Array.isArray(receipts)) {
        for (const it of receipts) {
          const targetId = it.itemId || it.id || (po.items[0] && po.items[0].id);
          const recQty = parseFloat(it.receivedQuantity || 0);
          if (!Number.isFinite(recQty) || recQty < 0) {
            return res.status(400).json({ error: "Received quantity cannot be negative or invalid." });
          }
          if (targetId && recQty > 0) {
            totalRequestedReceiptQty += recQty;
            const item = po.items.find((pi: any) => pi.id === targetId);
            if (item) {
              const projected = (runningReceived.get(targetId) || 0) + recQty;
              if (projected > Number(item.quantity || 0) * 1.05 + 0.001) {
                return res.status(400).json({
                  error: `Over-receipt blocked for '${item.description}': cumulative received (${projected}) exceeds ordered quantity (${item.quantity}) beyond 5% tolerance.`,
                  code: "GRN_OVER_RECEIPT"
                });
              }
              runningReceived.set(targetId, projected);
            }
          }
        }
        if (totalRequestedReceiptQty <= 0) {
          return res.status(400).json({
            error: "At least one item with positive receivedQuantity is required to record a GRN.",
            code: "GRN_EMPTY_RECEIPT",
          });
        }
      }

      await AccountingAutomationService.assertAccountingPeriodOpen(new Date());

      let defaultWh = req.body.warehouseId
        ? await prisma.warehouse.findFirst({ where: { id: String(req.body.warehouseId), isActive: true } })
        : null;
      if (!defaultWh) defaultWh = await prisma.warehouse.findFirst({ where: { isDefault: true, isActive: true } });
      if (!defaultWh) defaultWh = await prisma.warehouse.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
      if (!defaultWh) {
        defaultWh = await prisma.warehouse.create({
          data: {
            code: "WH-MAIN",
            name: "Main Yanbu Central Warehouse",
            location: "Yanbu Industrial City, KSA",
            isDefault: true,
            isActive: true,
          },
        });
      }

      const grn = await prisma.grn.create({
        data: {
          code,
          poId,
          receivedBy: receivedBy || (req as any).user?.name || "Storekeeper",
          receivedDate: new Date()
        }
      });

      let currentGrnValue = 0;
      const itemAccum = new Map<string, number>();
      for (const pi of po.items) {
        itemAccum.set(pi.id, Number(pi.receivedQuantity || 0));
      }

      if (Array.isArray(receipts)) {
        for (const it of receipts) {
          const targetId = it.itemId || it.id || (po.items[0] && po.items[0].id);
          const recQty = parseFloat(it.receivedQuantity || 0);
          if (targetId && recQty > 0) {
            const item = po.items.find((pi: any) => pi.id === targetId);
            if (item) {
              const newRecQty = (itemAccum.get(targetId) || 0) + recQty;
              itemAccum.set(targetId, newRecQty);
              currentGrnValue += recQty * Number(item.unitPrice || 0);
              await prisma.poItem.update({
                where: { id: targetId },
                data: { receivedQuantity: newRecQty }
              });

              try {
                let mat = await prisma.material.findFirst({
                  where: {
                    OR: [
                      { name: item.description },
                      { code: item.description }
                    ]
                  }
                });

                if (!mat) {
                  // Create stock material if not yet existing
                  const matCount = await prisma.material.count();
                  mat = await prisma.material.create({
                    data: {
                      code: `MAT-${year}-${String(matCount + 1).padStart(4, "0")}`,
                      name: item.description,
                      description: `${item.description} - Auto Intake`,
                      quantity: 0,
                      minStock: 50,
                      unitCost: Number(item.unitPrice || 0),
                      unit: "BAGS",
                      status: "ACTIVE"
                    }
                  });
                }

                // Wave P3: Direct-to-Site project POs bypass central warehouse stock to prevent double-counting on subsequent issue
                if (po.deliveryMode !== "DIRECT_SITE") {
                  await prisma.material.update({
                    where: { id: mat.id },
                    data: { quantity: { increment: recQty } }
                  });

                  const existingWs = await prisma.warehouseStock.findUnique({
                    where: { warehouseId_materialId: { warehouseId: defaultWh.id, materialId: mat.id } }
                  });
                  const otherWsCount = existingWs ? 1 : await prisma.warehouseStock.count({ where: { materialId: mat.id } });
                  const prevWhQty = existingWs ? existingWs.quantity : (otherWsCount === 0 ? mat.quantity : 0);
                  const poUnitCost = Number(item.unitPrice || mat.unitCost || 0);
                  const newWhQty = prevWhQty + recQty;
                  const newWac = newWhQty > 0
                    ? Math.round((((prevWhQty * Number(existingWs?.avgUnitCost ?? mat.unitCost ?? 0)) + (recQty * poUnitCost)) / newWhQty) * 100) / 100
                    : poUnitCost;
                  await prisma.warehouseStock.upsert({
                    where: { warehouseId_materialId: { warehouseId: defaultWh.id, materialId: mat.id } },
                    update: { quantity: newWhQty, avgUnitCost: newWac },
                    create: {
                      warehouseId: defaultWh.id,
                      materialId: mat.id,
                      quantity: newWhQty,
                      reservedQuantity: 0,
                      avgUnitCost: newWac,
                    }
                  });

                  await prisma.materialMovement.create({
                    data: {
                      code: `MM-GRN-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
                      materialId: mat.id,
                      warehouseId: defaultWh.id,
                      type: "RECEIVE",
                      quantity: recQty,
                      unitCost: poUnitCost,
                      reference: grn.code,
                      notes: `Goods receipt note from PO ${po.code}${deliveryNote ? ` (DN: ${deliveryNote})` : ""}`,
                      createdBy: receivedBy || role || "Storekeeper"
                    }
                  });
                }
              } catch (matErr) {
                console.warn("[Material] Auto-intake failed for GRN item:", matErr);
              }
            }
          }
        }
      } else if (itemReceipts && typeof itemReceipts === "object") {
        for (const [itemId, qty] of Object.entries(itemReceipts)) {
          const item = po.items.find((it: any) => it.id === itemId);
          const recQty = parseFloat(qty as string) || 0;
          if (item && recQty > 0) {
            const newRecQty = item.receivedQuantity + recQty;
            currentGrnValue += recQty * Number(item.unitPrice || 0);
            await prisma.poItem.update({
              where: { id: itemId },
              data: { receivedQuantity: newRecQty }
            });

            try {
              let mat = await prisma.material.findFirst({
                where: {
                  OR: [
                    { name: { contains: item.description } },
                    { code: { contains: item.description } }
                  ]
                }
              });

              if (!mat) {
                const matCount = await prisma.material.count();
                mat = await prisma.material.create({
                  data: {
                    code: `MAT-${year}-${String(matCount + 1).padStart(4, "0")}`,
                    name: item.description,
                    description: `${item.description} - Auto Intake`,
                    quantity: 0,
                    minStock: 50,
                    unitCost: Number(item.unitPrice || 0),
                    unit: "BAGS",
                    status: "ACTIVE"
                  }
                });
              }

              await prisma.material.update({
                where: { id: mat.id },
                data: { quantity: { increment: recQty } }
              });

              const existingWs = await prisma.warehouseStock.findUnique({
                where: { warehouseId_materialId: { warehouseId: defaultWh.id, materialId: mat.id } }
              });
              const otherWsCount = existingWs ? 1 : await prisma.warehouseStock.count({ where: { materialId: mat.id } });
              const prevWhQty = existingWs ? existingWs.quantity : (otherWsCount === 0 ? mat.quantity : 0);
              const poUnitCost = Number(item.unitPrice || mat.unitCost || 0);
              const newWhQty = prevWhQty + recQty;
              const newWac = newWhQty > 0
                ? Math.round((((prevWhQty * Number(existingWs?.avgUnitCost ?? mat.unitCost ?? 0)) + (recQty * poUnitCost)) / newWhQty) * 100) / 100
                : poUnitCost;
              await prisma.warehouseStock.upsert({
                where: { warehouseId_materialId: { warehouseId: defaultWh.id, materialId: mat.id } },
                update: { quantity: newWhQty, avgUnitCost: newWac },
                create: {
                  warehouseId: defaultWh.id,
                  materialId: mat.id,
                  quantity: newWhQty,
                  reservedQuantity: 0,
                  avgUnitCost: newWac,
                }
              });

              await prisma.materialMovement.create({
                data: {
                  code: `MM-GRN-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
                  materialId: mat.id,
                  warehouseId: defaultWh.id,
                  type: "RECEIVE",
                  quantity: recQty,
                  unitCost: poUnitCost,
                  reference: grn.code,
                  notes: `Goods receipt note from PO ${po.code}${deliveryNote ? ` (DN: ${deliveryNote})` : ""}`,
                  createdBy: receivedBy || role || "Storekeeper"
                }
              });
            } catch (matErr) {
              console.warn("[Material] Auto-intake failed for GRN item:", matErr);
            }
          }
        }
      }

      const updatedPo = await prisma.purchaseOrder.findUnique({
        where: { id: poId },
        include: { items: true }
      });
      
      let allFullyReceived = true;
      let zeroReceived = true;
      if (updatedPo && updatedPo.items) {
        for (const item of updatedPo.items) {
          if (item.receivedQuantity < item.quantity) {
            allFullyReceived = false;
          }
          if (item.receivedQuantity > 0) {
            zeroReceived = false;
          }
        }
      }

      let nextStatus = "ORDERED";
      if (allFullyReceived) nextStatus = "DELIVERED";
      else if (!zeroReceived) nextStatus = "PARTIALLY_RECEIVED";

      await projectOperation(prisma,'purchaseOrder','update',{
        where: { id: poId },
        data: { status: nextStatus }
      });

      await logAudit(
        "CREATE",
        "Grn",
        grn.id,
        `Logged Goods Receipt Note ${grn.code} for Purchase Order ${po.code}`,
        role
      );

      // Automated SOCPA GL Journal Posting:
      // WAREHOUSE_STOCK -> Dr 1300 (Inventory), Cr 2020 (GRN Accrual)
      // DIRECT_SITE     -> Dr 5010 (Direct Operating Cost / COGS), Cr 2020 (GRN Accrual) so Inventory 1300 is never overstated
      let journalEntry = null;
      if (currentGrnValue > 0) {
        const grnDebitCode = po.deliveryMode === "DIRECT_SITE" ? "5010" : "1300";
        journalEntry = await AccountingAutomationService.postGrnAccepted({
          grnId: grn.id,
          performedByRole: role,
          totalReceivedValue: currentGrnValue,
          debitAccountCode: grnDebitCode,
          creditAccountCode: "2020",
        });
      }

      res.status(201).json(maskEntity({ ...grn, journalEntry, poStatus: nextStatus }, role));
    } catch (e: any) {
      if (e?.httpStatus) {
        return res.status(e.httpStatus).json({ error: e.message, code: e.code });
      }
      if (e?.status !== 429 && e?.status !== 503) { console.error(e); }
      res.status(500).json({ error: "Failed to log GRN and receive materials", details: e.message });
    }
  });

  // --- 3-Way Matching & Vendor Invoice Approval Endpoints ---
  // Routed through unified ThreeWayMatchingService.processAndPostVendorBill

  // Verify 3-Way Match Check Endpoint (Dry-run)
  router.post("/pos/:id/verify-3way-match", async (req, res) => {
    try {
      const role = (req as any).user?.role as string;
      if (!hasPermission(role, "procurement", "view")) {
        return res.status(403).json({ error: "Access denied" });
      }

      const po = await prisma.purchaseOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, grns: true }
      });
      if (!po) return res.status(404).json({ error: "Purchase Order not found" });
      if (!po.items || po.items.length === 0) {
        return res.json({
          passed: false,
          code: "NO_PO_ITEMS",
          error: "Purchase Order has no line items to match against."
        });
      }

      const priorApprovedBills = await prisma.vendorBill.findMany({
        where: { poId: po.id, status: { in: ["APPROVED", "PAID"] } },
        include: { billItems: true }
      });
      const historicalBilledItems: { poItemId: string; quantityBilled: number }[] = [];
      for (const pb of priorApprovedBills) {
        for (const bit of pb.billItems) {
          historicalBilledItems.push({
            poItemId: bit.poItemId,
            quantityBilled: Number(bit.quantityBilled)
          });
        }
      }

      const rawItems = Array.isArray(req.body.items) && req.body.items.length > 0
        ? req.body.items.map((it: any) => {
            const matchedPoItem = po.items.find(
              (pi: any) =>
                (it.poItemId && pi.id === it.poItemId) ||
                (it.description && pi.description?.toLowerCase().trim() === it.description.toLowerCase().trim())
            ) || (req.body.items.length === 1 && po.items.length === 1 ? po.items[0] : null);
            return {
              poItemId: it.poItemId || matchedPoItem?.id || "UNKNOWN_PO_ITEM",
              quantityBilled: it.quantityBilled !== undefined ? Number(it.quantityBilled) : Number(it.quantity),
              unitPrice: Number(it.unitPrice),
              description: it.description || matchedPoItem?.description,
            };
          })
        : po.items.map((pi: any) => ({
            poItemId: pi.id,
            quantityBilled: Number(pi.quantity),
            unitPrice: Number(pi.unitPrice),
            description: pi.description,
          }));

      const evalResult = ThreeWayMatchingService.evaluateMatch({
        poItems: po.items,
        billItems: rawItems,
        historicalBilledItems
      });

      if (!evalResult.isMatched) {
        return res.json(maskEntity({
          passed: false,
          code: "MATCHING_TOLERANCE_EXCEEDED",
          error: `3-Way Matching failed: ${evalResult.discrepancies.map(d => d.message).join("; ")}`,
          discrepancies: evalResult.discrepancies
        }, role));
      }

      res.json(maskEntity({ passed: true, summary: evalResult.summary }, role));
    } catch (e: any) {
      res.status(500).json({ error: "Failed to evaluate 3-way match", message: e.message });
    }
  });

  // Approve Vendor Invoice via unified 3-Way Matching & GL Posting (by PO ID)
  router.post(["/pos/:id/vendor-invoices/approve", "/pos/:id/approve-vendor-invoice"], async (req, res) => {
    try {
      const user = (req as any).user;
      const role = user?.role as string;
      if (!hasPermission(role, "procurement", "approve") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: Procurement or Finance approval authority required to approve vendor invoices." });
      }

      const invoiceNumber = req.body.invoiceNumber || req.body.vendorBillNo || `VINV-${Date.now().toString().slice(-6)}`;
      const simulateGlFailure =
        req.headers["x-simulate-gl-failure"] === "true" || req.body?.simulateGlFailure === true;

      const { vendorBill, matchResult, journalEntry } =
        await ThreeWayMatchingService.processAndPostVendorBill({
          poId: req.params.id,
          vendorBillNo: invoiceNumber,
          supplierName: req.body.supplierName,
          billItems: req.body.items || req.body.billItems,
          user,
          role,
          requireStrictApproval: true,
          simulateGlFailure,
        });

      res.json({
        success: true,
        matched: true,
        poId: vendorBill.poId,
        poCode: vendorBill.po?.code,
        invoiceNumber,
        vendorBill: maskEntity(vendorBill, role),
        journalEntry: journalEntry ? maskEntity(journalEntry, role) : null,
        matchResult: maskEntity(matchResult, role),
        message: "Vendor invoice verified and approved successfully under 3-way matching rules (0% price tolerance, 5% quantity tolerance)."
      });
    } catch (e: any) {
      if (e.statusCode === 404) {
        return res.status(404).json({ error: e.message });
      }
      if (e.statusCode === 409 || e.code === "DUPLICATE_VENDOR_BILL") {
        return res.status(409).json({
          error: e.message,
          code: "DUPLICATE_VENDOR_BILL",
          existingBillId: e.existingBillId,
        });
      }
      if (e.statusCode === 400 || e.code === "MATCHING_TOLERANCE_EXCEEDED" || e.code === "INVALID_BILL_ITEM" || e.code === "NO_PO_ITEMS") {
        return res.status(400).json({
          error: e.message,
          code: e.code || "MATCHING_TOLERANCE_EXCEEDED",
          discrepancies: e.discrepancies || [],
        });
      }
      res.status(500).json({ error: "Failed to approve vendor invoice", message: e.message, code: e.code });
    }
  });

  // Approve Vendor Invoice via unified 3-Way Matching & GL Posting (Root Endpoint)
  router.post("/vendor-invoices/approve", async (req, res) => {
    try {
      const user = (req as any).user;
      const role = user?.role as string;
      if (!hasPermission(role, "procurement", "approve") && !hasPermission(role, "finance", "approve")) {
        return res.status(403).json({ error: "Access denied: Procurement or Finance approval authority required to approve vendor invoices." });
      }

      const { poId, invoiceNumber, vendorBillNo, items, billItems, supplierName } = req.body;
      if (!poId) {
        return res.status(400).json({ error: "poId is required to perform 3-way matching." });
      }

      const invNum = invoiceNumber || vendorBillNo || `VINV-${Date.now().toString().slice(-6)}`;
      const simulateGlFailure =
        req.headers["x-simulate-gl-failure"] === "true" || req.body?.simulateGlFailure === true;

      const { vendorBill, matchResult, journalEntry } =
        await ThreeWayMatchingService.processAndPostVendorBill({
          poId,
          vendorBillNo: invNum,
          supplierName,
          billItems: items || billItems,
          user,
          role,
          requireStrictApproval: true,
          simulateGlFailure,
        });

      res.json({
        success: true,
        matched: true,
        poId: vendorBill.poId,
        poCode: vendorBill.po?.code,
        invoiceNumber: invNum,
        vendorBill: maskEntity(vendorBill, role),
        journalEntry: journalEntry ? maskEntity(journalEntry, role) : null,
        matchResult: maskEntity(matchResult, role),
        message: "Vendor invoice verified and approved successfully under 3-way matching rules (0% price tolerance, 5% quantity tolerance)."
      });
    } catch (e: any) {
      if (e.statusCode === 404) {
        return res.status(404).json({ error: e.message });
      }
      if (e.statusCode === 409 || e.code === "DUPLICATE_VENDOR_BILL") {
        return res.status(409).json({
          error: e.message,
          code: "DUPLICATE_VENDOR_BILL",
          existingBillId: e.existingBillId,
        });
      }
      if (e.statusCode === 400 || e.code === "MATCHING_TOLERANCE_EXCEEDED" || e.code === "INVALID_BILL_ITEM" || e.code === "NO_PO_ITEMS") {
        return res.status(400).json({
          error: e.message,
          code: e.code || "MATCHING_TOLERANCE_EXCEEDED",
          discrepancies: e.discrepancies || [],
        });
      }
      res.status(500).json({ error: "Failed to approve vendor invoice", message: e.message, code: e.code });
    }
  });

export default router;
