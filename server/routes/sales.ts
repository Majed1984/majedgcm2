import { sendRouteError, sendServerError } from "../lib/http-runtime";
import {catalogueError} from "../services/quotation-catalogue";
import {checkCustomerCreditLimit} from "../services/customer-credit";
import express from "express";
import { z } from "zod";
import {
  prisma,
  generateCode,
  hasPermission,
  shouldMask,
  maskEntity,
  logAudit,
  roundHalala,
  getSystemSettings,
  escapeHtml,
  withSerializableTransaction,
  parsePagination,
  paginationPrismaArgs,
  applyPaginationHeaders,
  parseBoundedDateRange,
} from "../utils";
import { generatePdfFromHtml } from "../lib/pdfGenerator";
import { AccountingAutomationService } from "../services/accounting-automation.service";
import { postJournalEntry } from "../services/journal-posting";
import { accountingDate } from "../lib/accounting-date";
import {
  createSalesOrderFromQuote,
  generateBackToBackPosFromSalesOrder,
  getSalesOrderFulfillmentChain,
} from "../modules/commercial/material-trading.service";
import { getTradingPipeline } from "../modules/commercial/trading-pipeline.service";
import {
  createSalesReturnTx,
  approveSalesReturnTx,
  finalizeSalesReturnCreditNote,
  rejectSalesReturnTx,
} from "../modules/sales/sales-return.service";
import {
  validateStrictBody,
  SalesReturnCreateSchema,
  SalesReturnApproveSchema,
  SalesReturnRejectSchema,
} from "../validation/group4-schemas";
import { withIdempotency, idempotentResult } from "../services/idempotency";

const router = express.Router();

const TAX_CATEGORY_DEFAULT_RATE: Record<string, number> = {
  S: 0.15,
  Z: 0,
  E: 0,
  O: 0,
};

function normalizeTaxCategory(code?: string, explicitRate?: number): { taxCategoryCode: string; vatRate: number } {
  const cat = String(code || "S").trim().toUpperCase();
  const validCat = ["S", "Z", "E", "O"].includes(cat) ? cat : "S";
  if (validCat !== "S") {
    return { taxCategoryCode: validCat, vatRate: 0 };
  }
  const rate = explicitRate !== undefined && Number.isFinite(Number(explicitRate)) ? Number(explicitRate) : TAX_CATEGORY_DEFAULT_RATE[validCat];
  return { taxCategoryCode: "S", vatRate: rate };
}

async function ensureDefaultWarehouse(tx: any) {
  let wh = await tx.warehouse.findFirst({ where: { isDefault: true, isActive: true } });
  if (!wh) {
    wh = await tx.warehouse.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
  }
  if (!wh) {
    wh = await tx.warehouse.create({
      data: {
        code: "WH-MAIN",
        name: "Main Yanbu Central Warehouse",
        location: "Yanbu Industrial City, KSA",
        managerName: "Warehouse Supervisor",
        isDefault: true,
        isActive: true,
      },
    });
  }
  return wh;
}



// ============================================================================
// 1. UNIFIED PRODUCT & SERVICE CATALOGUE + EFFECTIVE PRICE RESOLUTION
// ============================================================================
router.get("/catalogue", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view") && !hasPermission(role, "materials", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const clientId = req.query.clientId ? String(req.query.clientId) : null;
    const priceListId = req.query.priceListId ? String(req.query.priceListId) : null;
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const materialWhere = { status: "ACTIVE" };

    const [rawItems, total] = await Promise.all([
      prisma.material.findMany({
        where: materialWhere,
        orderBy: [{ code: "asc" }, { id: "asc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.material.count({ where: materialWhere }),
    ]);
    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    const materialIds = items.map((i) => i.id);

    const [warehouseStocks, priceListItems, clientOverrides] = materialIds.length > 0
      ? await Promise.all([
          prisma.warehouseStock.findMany({
            where: { materialId: { in: materialIds } },
            include: { warehouse: true },
          }),
          priceListId
            ? prisma.priceListItem.findMany({ where: { priceListId, materialId: { in: materialIds } } })
            : Promise.resolve([]),
          clientId
            ? prisma.clientPriceOverride.findMany({ where: { clientId, materialId: { in: materialIds } } })
            : Promise.resolve([]),
        ])
      : [[], [], []];

    const plMap = new Map(priceListItems.map((p) => [p.materialId, p]));
    const overrideMap = new Map(clientOverrides.map((c) => [c.materialId, c]));

    const enriched = items.map((item) => {
      const stocks = warehouseStocks.filter((s) => s.materialId === item.id);
      const reservedQty = stocks.reduce((sum, s) => sum + Number(s.reservedQuantity || 0), 0);
      const availableQty = Math.max(0, Number(item.quantity || 0) - reservedQty);
      const baseSelling = item.sellingPrice > 0 ? item.sellingPrice : roundHalala(item.unitCost * 1.25);
      const plItem = plMap.get(item.id);
      const clientOverride = overrideMap.get(item.id);

      const effectiveUnitPrice = clientOverride
        ? clientOverride.unitPrice
        : plItem
          ? plItem.unitPrice
          : baseSelling;
      const effectiveDiscountPct = clientOverride
        ? clientOverride.discountPct
        : plItem
          ? plItem.discountPct
          : 0;

      return {
        ...item,
        sellingPrice: baseSelling,
        effectiveUnitPrice: roundHalala(effectiveUnitPrice),
        effectiveDiscountPct,
        priceSource: clientOverride ? "CLIENT_OVERRIDE" : plItem ? "PRICE_LIST" : "CATALOGUE",
        reservedQuantity: roundHalala(reservedQty),
        availableQuantity: roundHalala(availableQty),
        warehouseStocks: stocks,
      };
    });

    res.json(maskEntity(enriched, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load product & service catalogue");
  }
});

// ============================================================================
// 2. PRICE LISTS & CUSTOMER-SPECIFIC PRICING
// ============================================================================
router.get("/price-lists", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawLists, total] = await Promise.all([
      prisma.priceList.findMany({
        include: {
          items: { include: { material: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.priceList.count(),
    ]);
    const { items: lists } = applyPaginationHeaders(res, rawLists, pagination.limit, total);
    res.json(maskEntity(lists, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch price lists");
  }
});

router.post("/price-lists", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { name, currency, isDefault, items } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: "Price list name is required." });
    }
    const code = req.body.code || (await generateCode("PriceList", "sales"));
    const created = await prisma.priceList.create({
      data: {
        code,
        name: String(name).trim(),
        currency: String(currency || "SAR").toUpperCase(),
        isDefault: Boolean(isDefault),
        isActive: true,
        items: Array.isArray(items) && items.length > 0
          ? {
              create: items.map((it: any) => ({
                materialId: String(it.materialId),
                unitPrice: roundHalala(Number(it.unitPrice || 0)),
                discountPct: Number(it.discountPct || 0),
              })),
            }
          : undefined,
      },
      include: { items: { include: { material: true } } },
    });
    await logAudit("CREATE", "PriceList", created.id, `Created Price List ${created.code} (${created.name})`, user || role);
    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to create price list");
  }
});

router.post("/client-pricing/:clientId", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const { materialId, unitPrice, discountPct } = req.body;
    if (!materialId || Number(unitPrice) <= 0) {
      return res.status(400).json({ error: "Valid materialId and positive unitPrice are required." });
    }
    const override = await prisma.clientPriceOverride.upsert({
      where: {
        clientId_materialId: {
          clientId: req.params.clientId,
          materialId: String(materialId),
        },
      },
      update: {
        unitPrice: roundHalala(Number(unitPrice)),
        discountPct: Number(discountPct || 0),
      },
      create: {
        clientId: req.params.clientId,
        materialId: String(materialId),
        unitPrice: roundHalala(Number(unitPrice)),
        discountPct: Number(discountPct || 0),
      },
      include: { material: true, client: true },
    });
    res.status(201).json(maskEntity(override, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to save client price override");
  }
});

// ============================================================================
// 3. SALES ORDERS (CREATE, FROM PROPOSAL, CONFIRM, CANCEL, LIST)
// ============================================================================
router.get("/orders", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawOrders, total] = await Promise.all([
      prisma.salesOrder.findMany({
        include: {
          client: true,
          rfq: { select: { id: true, code: true, title: true, enquiryCategory: true } },
          transaction: { select: { id: true, code: true, subject: true, status: true } },
          proposal: true,
          warehouse: true,
          priceList: true,
          items: {
            include: {
              material: true,
              preferredVendor: { select: { id: true, code: true, name: true } },
            },
          },
          purchaseOrders: {
            select: { id: true, code: true, status: true, deliveryMode: true, supplierName: true, totalAmount: true },
          },
          deliveryNotes: true,
          invoices: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.salesOrder.count(),
    ]);
    const { items: orders } = applyPaginationHeaders(res, rawOrders, pagination.limit, total);
    res.json(maskEntity(orders, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list sales orders");
  }
});

router.get("/orders/:id", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const order = await prisma.salesOrder.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        rfq: { select: { id: true, code: true, title: true, enquiryCategory: true } },
        transaction: { select: { id: true, code: true, subject: true, status: true } },
        proposal: true,
        warehouse: true,
        priceList: true,
        items: {
          include: {
            material: true,
            preferredVendor: { select: { id: true, code: true, name: true } },
          },
        },
        purchaseOrders: {
          select: { id: true, code: true, status: true, deliveryMode: true, supplierName: true, totalAmount: true },
        },
        deliveryNotes: { include: { items: true } },
        invoices: true,
      },
    });
    if (!order) return res.status(404).json({ error: "Sales Order not found" });
    res.json(maskEntity(order, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to fetch sales order");
  }
});

router.post("/orders", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "create") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const {
      clientId,
      proposalId,
      contractId,
      clientPoNumber,
      priceListId,
      warehouseId,
      salespersonName,
      commissionRate,
      expectedDeliveryDate,
      notes,
      items,
      overrideCreditLimit,
    } = req.body;

    if (!clientId) {
      return res.status(400).json({ error: "clientId is required." });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "At least one sales order line item is required." });
    }

    const client = await prisma.client.findUnique({ where: { id: clientId } });
    if (!client) {
      return res.status(404).json({ error: "Client not found." });
    }

    const settings = await getSystemSettings(prisma);
    const maxCommRate = Number.isFinite(Number(settings.maxCommissionRatePct)) ? Number(settings.maxCommissionRatePct) : 15;

    // 3a: Validate commissionRate (reject NaN, negative, or above configured max)
    const rawCommRate = commissionRate === undefined || commissionRate === null || commissionRate === "" ? 0 : Number(commissionRate);
    if (!Number.isFinite(rawCommRate) || rawCommRate < 0 || rawCommRate > maxCommRate) {
      return res.status(400).json({
        error: `Commission rate must be between 0% and ${maxCommRate}% (configured maximum).`,
        code: "INVALID_COMMISSION_RATE",
      });
    }

    // 3a: Verify proposalId, contractId, warehouseId, priceListId belong to same client / exist
    if (proposalId) {
      const prop = await prisma.proposal.findUnique({ where: { id: String(proposalId) }, select: { id: true, clientId: true } });
      if (!prop) return res.status(404).json({ error: "Linked proposal not found." });
      if (prop.clientId !== client.id) {
        return res.status(400).json({ error: "Linked proposal belongs to a different client.", code: "CLIENT_MISMATCH" });
      }
    }
    if (contractId) {
      const ctr = await prisma.contract.findUnique({ where: { id: String(contractId) }, select: { id: true, clientId: true } });
      if (!ctr) return res.status(404).json({ error: "Linked contract not found." });
      if (ctr.clientId !== client.id) {
        return res.status(400).json({ error: "Linked contract belongs to a different client.", code: "CLIENT_MISMATCH" });
      }
    }
    if (warehouseId) {
      const whCheck = await prisma.warehouse.findUnique({ where: { id: String(warehouseId) }, select: { id: true, isActive: true } });
      if (!whCheck || !whCheck.isActive) {
        return res.status(400).json({ error: "Selected warehouse does not exist or is inactive.", code: "INVALID_WAREHOUSE" });
      }
    }
    if (priceListId) {
      const plCheck = await prisma.priceList.findUnique({ where: { id: String(priceListId) }, select: { id: true, isActive: true } });
      if (!plCheck || !plCheck.isActive) {
        return res.status(400).json({ error: "Selected price list does not exist or is inactive.", code: "INVALID_PRICE_LIST" });
      }
    }

    // Preload materials, price list items, and client price overrides for 3a price & floor validation
    const materialIds = Array.from(new Set(items.map((it: any) => it.materialId).filter(Boolean).map(String)));
    const [materialsList, plItemsList, overridesList] = await Promise.all([
      materialIds.length ? prisma.material.findMany({ where: { id: { in: materialIds } } }) : Promise.resolve([]),
      priceListId && materialIds.length
        ? prisma.priceListItem.findMany({ where: { priceListId: String(priceListId), materialId: { in: materialIds } } })
        : Promise.resolve([]),
      materialIds.length
        ? prisma.clientPriceOverride.findMany({ where: { clientId: client.id, materialId: { in: materialIds } } })
        : Promise.resolve([]),
    ]);
    const matMap = new Map(materialsList.map((m) => [m.id, m]));
    const plItemMap = new Map(plItemsList.map((p) => [p.materialId, p]));
    const overrideMap = new Map(overridesList.map((o) => [o.materialId, o]));

    // Compute line totals, discounts, and VAT categories
    let subtotal = 0;
    let discountTotal = 0;
    let vatTotal = 0;

    const preparedItems = items.map((raw: any, idx: number) => {
      const qty = Number(raw.quantity);
      const rawPrice = Number(raw.unitPrice);
      const rawDiscountPct = raw.discountPct !== undefined && raw.discountPct !== null && raw.discountPct !== ""
        ? Number(raw.discountPct)
        : Number(client.defaultDiscountPct ?? 0);
      if (!Number.isFinite(qty) || !Number.isFinite(rawPrice) || !Number.isFinite(rawDiscountPct)) {
        throw Object.assign(new Error(`Non-numeric (NaN) quantity, unitPrice, or discountPct on line ${idx + 1}.`), { httpStatus: 400, code: "INVALID_NUMERIC_INPUT" });
      }
      if (qty <= 0 || rawPrice < 0 || rawDiscountPct < 0 || rawDiscountPct > 100) {
        throw Object.assign(new Error(`Invalid quantity, unit price, or discount percentage on line ${idx + 1}.`), { httpStatus: 400, code: "INVALID_LINE_VALUES" });
      }
      const unitPrice = roundHalala(rawPrice);
      const discountPct = rawDiscountPct;

      const grossBeforeDiscount = roundHalala(qty * unitPrice);
      let discountAmount: number;
      if (raw.discountAmount !== undefined && raw.discountAmount !== null && raw.discountAmount !== "") {
        const parsedDisc = Number(raw.discountAmount);
        if (!Number.isFinite(parsedDisc) || parsedDisc < 0 || parsedDisc > grossBeforeDiscount + 0.001) {
          throw Object.assign(
            new Error(`Line ${idx + 1}: discountAmount must be between 0 and gross line amount (SAR ${grossBeforeDiscount.toFixed(2)}).`),
            { httpStatus: 400, code: "INVALID_DISCOUNT_AMOUNT" }
          );
        }
        discountAmount = roundHalala(parsedDisc);
      } else {
        discountAmount = roundHalala(grossBeforeDiscount * (discountPct / 100));
      }
      const lineTotal = roundHalala(Math.max(0, grossBeforeDiscount - discountAmount));
      // 3a: Validate unitPrice against floor price and price list / client override
      if (!raw.materialId || !matMap.has(String(raw.materialId))) {
        throw Object.assign(new Error(`Select a valid product or service on line ${idx+1}.`), { httpStatus: 400, code: "INVALID_MATERIAL" });
      }
      {
        const effectivePrice = roundHalala(lineTotal / qty);
        const mat = matMap.get(String(raw.materialId));
        if (mat && mat.floorPrice != null && effectivePrice < roundHalala(mat.floorPrice) - 0.001) {
          throw Object.assign(
            new Error(`Line ${idx + 1} (${mat.code}): unitPrice SAR ${effectivePrice.toFixed(2)} is below floor price SAR ${mat.floorPrice.toFixed(2)}.`),
            { httpStatus: 400, code: "BELOW_FLOOR_PRICE" }
          );
        }
        const override = overrideMap.get(String(raw.materialId));
        const plItem = plItemMap.get(String(raw.materialId));
        if (override) {
          const minOverride = roundHalala(override.unitPrice * (1 - (override.discountPct || 0) / 100));
          if (effectivePrice < minOverride - 0.001) {
            throw Object.assign(
              new Error(`Line ${idx + 1}: unitPrice SAR ${effectivePrice.toFixed(2)} is below client agreed price SAR ${minOverride.toFixed(2)}.`),
              { httpStatus: 400, code: "BELOW_PRICE_LIST" }
            );
          }
        } else if (plItem) {
          const minPl = roundHalala(plItem.unitPrice * (1 - (plItem.discountPct || 0) / 100));
          if (effectivePrice < minPl - 0.001) {
            throw Object.assign(
              new Error(`Line ${idx + 1}: unitPrice SAR ${effectivePrice.toFixed(2)} is below price list minimum SAR ${minPl.toFixed(2)}.`),
              { httpStatus: 400, code: "BELOW_PRICE_LIST" }
            );
          }
        }
      }

      if (raw.vatRate !== undefined && raw.vatRate !== null && !Number.isFinite(Number(raw.vatRate))) {
        throw Object.assign(new Error(`Invalid vatRate on line ${idx + 1}.`), { httpStatus: 400, code: "INVALID_NUMERIC_INPUT" });
      }
      const { taxCategoryCode, vatRate } = normalizeTaxCategory(raw.taxCategoryCode, raw.vatRate);
      if (taxCategoryCode !== "S" && !String(raw.taxExemptionReasonCode || "").trim()) {
        // Provide standard KSA default exemption reason code when omitted on non-standard categories
        raw.taxExemptionReasonCode = taxCategoryCode === "Z" ? "VATEX-SA-32" : taxCategoryCode === "E" ? "VATEX-SA-29" : "VATEX-SA-OOS";
      }
      const vatAmount = roundHalala(lineTotal * vatRate);
      const grossAmount = roundHalala(lineTotal + vatAmount);

      subtotal = roundHalala(subtotal + lineTotal);
      discountTotal = roundHalala(discountTotal + discountAmount);
      vatTotal = roundHalala(vatTotal + vatAmount);

      return {
        materialId: raw.materialId || null,
        description: String(raw.description || raw.name || `Item ${idx + 1}`).trim(),
        quantity: qty,
        unitPrice,
        discountPct,
        discountAmount,
        taxCategoryCode,
        vatRate,
        taxExemptionReasonCode: taxCategoryCode !== "S" ? String(raw.taxExemptionReasonCode || "").trim() || null : null,
        taxExemptionReason: taxCategoryCode !== "S" ? String(raw.taxExemptionReason || "Statutory KSA VAT Exemption / Zero-Rated Supply").trim() : null,
        lineTotal,
        vatAmount,
        grossAmount,
      };
    });

    const grossTotal = roundHalala(subtotal + vatTotal);

    // 3b: Enforce Customer Credit Limit unless client.creditUnlimited === true (creditLimit <= 0 does NOT mean unlimited)
    let creditOverrideAuditDetail: string | null = null;
    if (!client.creditUnlimited) {
      const creditCheck = await checkCustomerCreditLimit(prisma, client, grossTotal);
      if (!creditCheck.ok) {
        if (overrideCreditLimit) {
          if (!hasPermission(role, "finance", "approve")) {
            return res.status(403).json({
              error: "Finance approval authority is required to override customer credit limit.",
              code: "CREDIT_OVERRIDE_FORBIDDEN",
            });
          }
          creditOverrideAuditDetail = `CREDIT_LIMIT_OVERRIDE on SalesOrder for client ${client.code}: limit SAR ${creditCheck.creditLimit.toFixed(2)}, exposure SAR ${creditCheck.currentExposure.toFixed(2)}, order SAR ${grossTotal.toFixed(2)}, projected SAR ${creditCheck.projectedExposure.toFixed(2)}`;
        } else {
          return res.status(409).json({
            error: `Customer credit limit exceeded. Limit: SAR ${creditCheck.creditLimit.toFixed(2)}, Current Exposure: SAR ${creditCheck.currentExposure.toFixed(2)}, Order Total: SAR ${grossTotal.toFixed(2)}, Projected: SAR ${creditCheck.projectedExposure.toFixed(2)}.`,
            code: "CREDIT_LIMIT_EXCEEDED",
            creditLimit: creditCheck.creditLimit,
            currentExposure: creditCheck.currentExposure,
            projectedExposure: creditCheck.projectedExposure,
          });
        }
      }
    }

    const commRate = rawCommRate;
    const commAmount = roundHalala(subtotal * (commRate / 100));
    const code = await generateCode("SalesOrder", "sales");

    const order = await withSerializableTransaction(async (tx) => {
      const targetWh = warehouseId
        ? await tx.warehouse.findUnique({ where: { id: warehouseId } })
        : await ensureDefaultWarehouse(tx);

      const created = await tx.salesOrder.create({
        data: {
          code,
          clientId: client.id,
          proposalId: proposalId || null,
          contractId: contractId || null,
          clientPoNumber: clientPoNumber ? String(clientPoNumber).trim() : null,
          priceListId: priceListId || null,
          warehouseId: targetWh?.id || null,
          salespersonName: salespersonName || user?.name || user?.email || role,
          commissionRate: commRate,
          commissionAmount: commAmount,
          expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : null,
          status: "DRAFT",
          subtotal,
          discountTotal,
          vatTotal,
          grossTotal,
          notes: notes || null,
          items: { create: preparedItems },
        },
        include: {
          client: true,
          warehouse: true,
          items: { include: { material: true } },
        },
      });

      await logAudit(
        "CREATE",
        "SalesOrder",
        created.id,
        `Created Sales Order ${created.code} for ${client.name} (Gross SAR ${grossTotal.toFixed(2)}, Commission SAR ${commAmount.toFixed(2)})`,
        user || role,
        tx
      );
      if (creditOverrideAuditDetail) {
        await logAudit("CREDIT_LIMIT_OVERRIDE", "SalesOrder", created.id, `${creditOverrideAuditDetail} (${created.code})`, user || role, tx);
      }
      return created;
    });

    res.status(201).json(maskEntity(order, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to create Sales Order", () => ({ error: e.message || "Failed to create Sales Order", code: e.code }));
  }
});

// Convert Commercial Quote / BoQ Costing Sheet -> Itemized Sales Order
router.post("/orders/from-quote/:transactionId", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "create") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const order = await createSalesOrderFromQuote(req.params.transactionId, req.body, user, role);
    res.status(201).json(maskEntity(order, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to convert commercial quote to Sales Order", () => ({ error: e.message || "Failed to convert commercial quote to Sales Order", code: e.code }));
  }
});

// Convert Proposal / Quotation -> Sales Order (itemized from linked BoQ quote when available)
router.post("/orders/from-proposal/:proposalId", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "create") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const proposal = await prisma.proposal.findUnique({
      where: { id: req.params.proposalId },
      include: { client: true },
    });
    if (!proposal) {
      return res.status(404).json({ error: "Proposal not found." });
    }
    if (!["APPROVED", "READY_FOR_SUBMISSION", "SUBMITTED", "WON"].includes(proposal.status)) {
      return res.status(400).json({
        error: `Proposal must be APPROVED, SUBMITTED, or WON before converting to a Sales Order (current: ${proposal.status}).`,
      });
    }

    const linkedQuote = await prisma.transactionHeader.findFirst({
      where: {
        OR: [
          { proposalId: proposal.id },
          ...(proposal.rfqId ? [{ rfqId: proposal.rfqId }] : []),
        ],
      },
      include: {
        lineItems: { orderBy: { itemNumber: "asc" }, include: { material: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    const code = await generateCode("SalesOrder", "sales");
    let subtotal = roundHalala(proposal.value || 0);
    let vatTotal = roundHalala(subtotal * 0.15);
    let orderItemsCreate: any[] = [
      {
        description: proposal.title,
        quantity: 1,
        unitPrice: subtotal,
        discountPct: 0,
        discountAmount: 0,
        taxCategoryCode: "S",
        vatRate: 0.15,
        lineTotal: subtotal,
        vatAmount: vatTotal,
        grossAmount: roundHalala(subtotal + vatTotal),
      },
    ];

    if (linkedQuote && linkedQuote.lineItems.length > 0) {
      const issue=catalogueError(linkedQuote.lineItems);
      if(issue) return res.status(400).json(issue);
      subtotal = 0;
      vatTotal = 0;
      orderItemsCreate = linkedQuote.lineItems.map((li) => {
        const qty = Math.max(0.01, Number(li.quantity));
        const unitPrice = roundHalala(Number(li.sellingPricePerUnitExVat || 0));
        const lineTotal = roundHalala(qty * unitPrice);
        const vatRate = roundHalala(Number(li.vatRatePercentage ?? 15) / 100);
        const vatAmount = roundHalala(lineTotal * vatRate);
        const grossAmount = roundHalala(lineTotal + vatAmount);
        subtotal = roundHalala(subtotal + lineTotal);
        vatTotal = roundHalala(vatTotal + vatAmount);
        return {
          materialId: li.materialId || null,
          sourceLineItemId: li.id,
          preferredVendorId: li.preferredVendorId || null,
          estimatedUnitCost: roundHalala(Number(li.costPricePerUnitExVat || li.material?.unitCost || 0)),
          description: li.description,
          quantity: qty,
          unitPrice,
          discountPct: 0,
          discountAmount: 0,
          taxCategoryCode: vatRate > 0 ? "S" : "Z",
          vatRate,
          lineTotal,
          vatAmount,
          grossAmount,
        };
      });
    }

    const grossTotal = roundHalala(subtotal + vatTotal);
    const commRate = Number(req.body?.commissionRate || 2.5);
    const commAmount = roundHalala(subtotal * (commRate / 100));

    const order = await withSerializableTransaction(async (tx) => {
      const wh = await ensureDefaultWarehouse(tx);
      const created = await tx.salesOrder.create({
        data: {
          code,
          clientId: proposal.clientId,
          rfqId: proposal.rfqId || linkedQuote?.rfqId || null,
          transactionId: linkedQuote?.id || null,
          proposalId: proposal.id,
          clientPoNumber: req.body?.clientPoNumber ? String(req.body.clientPoNumber).trim() : null,
          warehouseId: wh.id,
          salespersonName: req.body?.salespersonName || user?.name || role,
          commissionRate: commRate,
          commissionAmount: commAmount,
          status: "DRAFT",
          subtotal,
          discountTotal: 0,
          vatTotal,
          grossTotal,
          notes: `Converted from Quotation/Proposal ${proposal.code}: ${proposal.title}`,
          items: { create: orderItemsCreate },
        },
        include: { client: true, items: { include: { material: true } }, proposal: true },
      });

      await logAudit(
        "CREATE",
        "SalesOrder",
        created.id,
        `Converted Proposal ${proposal.code} into Sales Order ${created.code} (${orderItemsCreate.length} lines, SAR ${grossTotal.toFixed(2)})`,
        user || role,
        tx
      );
      return created;
    });

    res.status(201).json(maskEntity(order, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to convert proposal to Sales Order");
  }
});

const ConfirmSalesOrderBodySchema = z.object({
  overrideCreditLimit: z.boolean().optional(),
  allowBackToBack: z.boolean().optional(),
  approveCostDrift: z.boolean().optional(),
  costDriftReason: z.string().trim().max(500).optional(),
  costDriftApprovalReason: z.string().trim().max(500).optional(),
  reason: z.string().trim().max(500).optional(),
}).strict();

// Confirm Sales Order & Reserve Warehouse Stock
router.put("/orders/:id/confirm", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const parsedBody = ConfirmSalesOrderBodySchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      return res.status(400).json({
        error: parsedBody.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
        code: "VALIDATION_ERROR",
      });
    }

    const overrideCreditLimit = Boolean(parsedBody.data.overrideCreditLimit);
    const allowBackToBack = Boolean(parsedBody.data.allowBackToBack);
    const approveCostDrift = Boolean(parsedBody.data.approveCostDrift);
    const costDriftReason = String(
      parsedBody.data.costDriftReason || parsedBody.data.costDriftApprovalReason || parsedBody.data.reason || ""
    ).trim();

    const updated = await withSerializableTransaction(async (tx) => {
      const order = await tx.salesOrder.findUnique({
        where: { id: req.params.id },
        include: { client: true, items: { include: { material: true } } },
      });
      if (!order) {
        const err: any = new Error("Sales Order not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (order.status !== "DRAFT") {
        const err: any = new Error(`Only DRAFT sales orders can be confirmed (current: ${order.status}).`);
        err.httpStatus = 400;
        throw err;
      }

      if (order.client && !order.client.creditUnlimited) {
        const creditCheck = await checkCustomerCreditLimit(tx, order.client, order.grossTotal, order.id);
        if (!creditCheck.ok) {
          if (overrideCreditLimit) {
            if (!hasPermission(role, "finance", "approve")) {
              throw Object.assign(
                new Error("Finance approval authority is required to override customer credit limit on confirmation."),
                { httpStatus: 403, code: "CREDIT_OVERRIDE_FORBIDDEN" }
              );
            }
            await logAudit(
              "CREDIT_LIMIT_OVERRIDE",
              "SalesOrder",
              order.id,
              `CREDIT_LIMIT_OVERRIDE on confirmation of ${order.code}: limit SAR ${creditCheck.creditLimit.toFixed(2)}, exposure SAR ${creditCheck.currentExposure.toFixed(2)}, projected SAR ${creditCheck.projectedExposure.toFixed(2)}`,
              user || role,
              tx
            );
          } else {
            const err: any = new Error(
              `Customer credit limit exceeded on confirmation. Limit: SAR ${creditCheck.creditLimit.toFixed(2)}, Current Exposure: SAR ${creditCheck.currentExposure.toFixed(2)}, Projected: SAR ${creditCheck.projectedExposure.toFixed(2)}.`
            );
            err.httpStatus = 409;
            err.code = "CREDIT_LIMIT_EXCEEDED";
            throw err;
          }
        }
      }

      const wh = order.warehouseId
        ? await tx.warehouse.findUnique({ where: { id: order.warehouseId } })
        : await ensureDefaultWarehouse(tx);

      // Compare current WAC against quote unitCostSnapshot (setting tradingCostDriftPct, default 5%)
      const sysSettings = await getSystemSettings(tx);
      const driftThresholdPct = Number(sysSettings.tradingCostDriftPct ?? 5);
      const driftList: Array<{
        salesOrderItemId: string;
        materialId: string;
        materialCode: string | null;
        description: string;
        costBasis: string | null;
        warehouseId: string | null;
        unitCostSnapshot: number;
        currentWac: number;
        driftPct: number;
        thresholdPct: number;
      }> = [];

      for (const item of order.items) {
        if (
          (item.costBasis === "STOCK" || item.costBasis === "TRANSFER") &&
          item.materialId &&
          item.unitCostSnapshot !== null &&
          item.unitCostSnapshot !== undefined &&
          Number(item.unitCostSnapshot) > 0
        ) {
          const targetWhId = item.sourcingWarehouseId || wh?.id || null;
          const ws = targetWhId
            ? await tx.warehouseStock.findUnique({
                where: { warehouseId_materialId: { warehouseId: targetWhId, materialId: item.materialId } },
              })
            : null;
          const currentWac = roundHalala(
            ws && Number(ws.avgUnitCost) > 0
              ? Number(ws.avgUnitCost)
              : Number(item.material?.unitCost ?? 0)
          );
          const snapshotCost = roundHalala(Number(item.unitCostSnapshot));
          const driftPct = roundHalala(((currentWac - snapshotCost) / snapshotCost) * 100);
          if (driftPct > driftThresholdPct + 0.0001) {
            driftList.push({
              salesOrderItemId: item.id,
              materialId: item.materialId,
              materialCode: item.material?.code || null,
              description: item.description,
              costBasis: item.costBasis,
              warehouseId: targetWhId,
              unitCostSnapshot: snapshotCost,
              currentWac,
              driftPct,
              thresholdPct: driftThresholdPct,
            });
          }
        }
      }

      if (driftList.length > 0) {
        if (approveCostDrift) {
          const canApproveDrift =
            hasPermission(role, "finance", "approve") || hasPermission(role, "rfqs", "approve");
          if (!canApproveDrift) {
            throw Object.assign(
              new Error("finance:approve or rfqs:approve permission is required to approve WAC cost drift."),
              { httpStatus: 403, code: "COST_DRIFT_APPROVAL_FORBIDDEN", driftList, thresholdPct: driftThresholdPct }
            );
          }
          if (costDriftReason.length < 5) {
            throw Object.assign(
              new Error("A written reason (at least 5 characters) is required to approve WAC cost drift."),
              { httpStatus: 400, code: "COST_DRIFT_REASON_REQUIRED", driftList, thresholdPct: driftThresholdPct }
            );
          }
          const maxDrift = Math.max(...driftList.map((d) => d.driftPct));
          await logAudit(
            "COST_DRIFT_OVERRIDE",
            "SalesOrder",
            order.id,
            `COST_DRIFT_OVERRIDE on confirmation of ${order.code}: ${driftList.length} line(s) drifted up to +${maxDrift}% above snapshot (threshold ${driftThresholdPct}%). Reason: ${costDriftReason}`,
            user || role,
            tx
          );
        } else {
          throw Object.assign(
            new Error(
              `Current WAC exceeds quote cost snapshot by more than ${driftThresholdPct}% on ${driftList.length} line(s). Approval with finance:approve or rfqs:approve and a reason is required.`
            ),
            { httpStatus: 409, code: "COST_DRIFT_APPROVAL_REQUIRED", driftList, thresholdPct: driftThresholdPct }
          );
        }
      }

      const shortages: Array<{
        salesOrderItemId: string;
        materialId: string | null;
        materialCode: string | null;
        description: string;
        requiredQty: number;
        reservedQty: number;
        shortageQty: number;
      }> = [];
      const transferSuggestions: Array<{
        salesOrderItemId: string;
        materialId: string;
        materialCode: string;
        fromWarehouseId: string;
        fromWarehouseCode: string;
        fromWarehouseName: string;
        toWarehouseId: string;
        availableQty: number;
        suggestedTransferQty: number;
      }> = [];
      let totalReservedAny = 0;

      // Reserve warehouse stock for physical PRODUCT items (no phantom cloning across warehouses)
      for (const item of order.items) {
        if (item.materialId && item.material?.itemType === "PRODUCT" && wh) {
          const existingStock = await tx.warehouseStock.findUnique({
            where: { warehouseId_materialId: { warehouseId: wh.id, materialId: item.materialId } },
          });
          const otherStocksCount = existingStock ? 1 : await tx.warehouseStock.count({ where: { materialId: item.materialId } });
          const currentQty = existingStock ? existingStock.quantity : (otherStocksCount === 0 ? item.material.quantity : 0);
          const currentReserved = existingStock ? existingStock.reservedQuantity : 0;
          const available = Math.max(0, roundHalala(currentQty - currentReserved));

          if (available < item.quantity && !allowBackToBack) {
            const err: any = new Error(
              `Insufficient available stock for ${item.material.code} (${item.material.name}) in ${wh.name}. Available: ${available}, Required: ${item.quantity}.`
            );
            err.httpStatus = 409;
            throw err;
          }

          const reserveQty = allowBackToBack ? roundHalala(Math.min(available, item.quantity)) : item.quantity;
          const shortageQty = roundHalala(Math.max(0, item.quantity - reserveQty));

          if (reserveQty > 0) {
            totalReservedAny += reserveQty;
            await tx.warehouseStock.upsert({
              where: { warehouseId_materialId: { warehouseId: wh.id, materialId: item.materialId } },
              update: { reservedQuantity: { increment: reserveQty } },
              create: {
                warehouseId: wh.id,
                materialId: item.materialId,
                quantity: currentQty,
                reservedQuantity: reserveQty,
                avgUnitCost: item.material.unitCost,
              },
            });
            await tx.salesOrderItem.update({
              where: { id: item.id },
              data: { reservedQuantity: reserveQty },
            });
          }

          if (shortageQty > 0) {
            shortages.push({
              salesOrderItemId: item.id,
              materialId: item.materialId,
              materialCode: item.material.code,
              description: item.description,
              requiredQty: item.quantity,
              reservedQty: reserveQty,
              shortageQty,
            });
            // Look up surplus stock in other active warehouses
            const otherWhStocks = await tx.warehouseStock.findMany({
              where: { materialId: item.materialId, warehouseId: { not: wh.id } },
              include: { warehouse: true },
            });
            for (const os of otherWhStocks) {
              if (!os.warehouse?.isActive) continue;
              const otherAvail = roundHalala(os.quantity - os.reservedQuantity);
              if (otherAvail > 0) {
                transferSuggestions.push({
                  salesOrderItemId: item.id,
                  materialId: item.materialId,
                  materialCode: item.material.code,
                  fromWarehouseId: os.warehouseId,
                  fromWarehouseCode: os.warehouse.code,
                  fromWarehouseName: os.warehouse.name,
                  toWarehouseId: wh.id,
                  availableQty: otherAvail,
                  suggestedTransferQty: roundHalala(Math.min(otherAvail, shortageQty)),
                });
              }
            }
          }
        } else if (!item.materialId && allowBackToBack) {
          // Non-catalog bespoke material line requires back-to-back procurement
          shortages.push({
            salesOrderItemId: item.id,
            materialId: null,
            materialCode: null,
            description: item.description,
            requiredQty: item.quantity,
            reservedQty: 0,
            shortageQty: item.quantity,
          });
        }
      }

      const hasShortages = shortages.length > 0;
      const fulfillmentMode = hasShortages
        ? (totalReservedAny > 0 ? "MIXED" : "BACK_TO_BACK")
        : "STOCK_ONLY";
      const procurementStatus = hasShortages ? "SHORTAGE_DETECTED" : "NONE";

      const confirmed = await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          status: "CONFIRMED",
          warehouseId: wh?.id || order.warehouseId,
          fulfillmentMode,
          procurementStatus,
        },
        include: {
          client: true,
          items: { include: { material: true, preferredVendor: { select: { id: true, code: true, name: true } } } },
          warehouse: true,
        },
      });

      await logAudit(
        "UPDATE",
        "SalesOrder",
        order.id,
        hasShortages
          ? `Confirmed Sales Order ${order.code} in ${fulfillmentMode} mode (${shortages.length} line(s) flagged for Back-to-Back PO / Inter-WH Transfer)`
          : `Confirmed Sales Order ${order.code} and reserved inventory stock`,
        user || role,
        tx
      );
      return allowBackToBack ? { ...confirmed, shortages, transferSuggestions } : confirmed;
    });

    res.json(maskEntity(updated, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to confirm Sales Order", () => ({
      error: e.message || "Failed to confirm Sales Order",
      code: e.code,
      ...(e.driftList ? { driftList: e.driftList, thresholdPct: e.thresholdPct } : {}),
    }));
  }
});

// Generate Back-to-Back Draft PO(s) from Sales Order Shortages
router.post("/orders/:id/generate-back-to-back-pos", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "procurement", "create") && !hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const result = await generateBackToBackPosFromSalesOrder(req.params.id, req.body, user, role);
    res.status(201).json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to generate Back-to-Back Purchase Orders", () => ({ error: e.message || "Failed to generate Back-to-Back Purchase Orders", code: e.code }));
  }
});

// Full End-to-End Material Supply Trading Chain & Live Margin View
router.get("/orders/:id/fulfillment-chain", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view") && !hasPermission(role, "procurement", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const chain = await getSalesOrderFulfillmentChain(req.params.id);
    res.json(maskEntity(chain, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to fetch Sales Order fulfillment chain", () => ({ error: e.message || "Failed to fetch Sales Order fulfillment chain", code: e.code }));
  }
});

// Group 6: Full 14-Stage Trading Pipeline View with Live Margin
router.get("/orders/:id/trading-pipeline", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (
      !hasPermission(role, "rfqs", "view") &&
      !hasPermission(role, "transactions", "view") &&
      !hasPermission(role, "finance", "view") &&
      !hasPermission(role, "procurement", "view")
    ) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pipeline = await getTradingPipeline(req.params.id);
    res.json(maskEntity(pipeline, role));
  } catch (e: any) {
    const status = e?.httpStatus || e?.statusCode;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Failed to fetch trading pipeline.", () => ({
        error: e.message || "Failed to fetch trading pipeline.",
        ...(e.code ? { code: e.code } : {}),
      }));
    }
    sendServerError(res, req, e, "Failed to fetch trading pipeline");
  }
});

// Cancel Sales Order & Release Reserved Warehouse Stock
router.post("/orders/:id/cancel", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "finance", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const reason = String(req.body?.reason || "Cancelled by user").trim();
    const cancelled = await withSerializableTransaction(async (tx) => {
      const order = await tx.salesOrder.findUnique({
        where: { id: req.params.id },
        include: {
          items: { include: { material: true } },
          deliveryNotes: true,
          invoices: true,
        },
      });
      if (!order) {
        const err: any = new Error("Sales Order not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (order.status === "CANCELLED") {
        const err: any = new Error(`Sales Order ${order.code} is already CANCELLED.`);
        err.httpStatus = 409;
        throw err;
      }
      if (order.deliveryNotes.some((dn) => dn.status === "DELIVERED" || dn.status === "INVOICED")) {
        const err: any = new Error(`Cannot cancel Sales Order ${order.code}: goods have already been delivered.`);
        err.httpStatus = 409;
        throw err;
      }
      if (order.invoices.some((inv) => inv.status !== "CANCELLED")) {
        const err: any = new Error(`Cannot cancel Sales Order ${order.code}: active invoices exist.`);
        err.httpStatus = 409;
        throw err;
      }

      if (order.status === "CONFIRMED" && order.warehouseId) {
        for (const item of order.items) {
          if (item.materialId && item.material?.itemType === "PRODUCT") {
            const ws = await tx.warehouseStock.findUnique({
              where: { warehouseId_materialId: { warehouseId: order.warehouseId, materialId: item.materialId } },
            });
            if (ws) {
              const releaseQty = item.reservedQuantity;
              const nextReserved = Math.max(0, roundHalala(ws.reservedQuantity - releaseQty));
              await tx.warehouseStock.update({
                where: { id: ws.id },
                data: { reservedQuantity: nextReserved },
              });
            }
            if (item.reservedQuantity > 0) {
              await tx.salesOrderItem.update({
                where: { id: item.id },
                data: { reservedQuantity: 0 },
              });
            }
          }
        }
      }

      const updatedOrder = await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          status: "CANCELLED",
          notes: order.notes ? `${order.notes} | Cancelled: ${reason}` : `Cancelled: ${reason}`,
        },
        include: { client: true, items: { include: { material: true } }, warehouse: true },
      });

      await logAudit("UPDATE", "SalesOrder", order.id, `Cancelled Sales Order ${order.code} and released stock reservations. Reason: ${reason}`, user || role, tx);
      return updatedOrder;
    });

    res.json(maskEntity(cancelled, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to cancel Sales Order", () => ({ error: e.message || "Failed to cancel Sales Order" }));
  }
});

// ============================================================================
// 4. DELIVERY NOTES & ATOMIC STOCK DEDUCTION + COGS GL POSTING
// ============================================================================
router.get("/delivery-notes", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "materials", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const [rawNotes, total] = await Promise.all([
      prisma.deliveryNote.findMany({
        include: {
          salesOrder: true,
          client: true,
          warehouse: true,
          items: { include: { material: true } },
          invoices: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.deliveryNote.count(),
    ]);
    const { items: notes } = applyPaginationHeaders(res, rawNotes, pagination.limit, total);
    res.json(maskEntity(notes, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list delivery notes");
  }
});

router.post("/delivery-notes", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const { salesOrderId, warehouseId, driverName, vehiclePlate, notes, items, autoDispatch } = req.body;
    if (!salesOrderId) {
      return res.status(400).json({ error: "salesOrderId is required." });
    }

    const order = await prisma.salesOrder.findUnique({
      where: { id: salesOrderId },
      include: { items: { include: { material: true } } },
    });
    if (!order) return res.status(404).json({ error: "Sales Order not found." });
    if (!["CONFIRMED", "PARTIALLY_DELIVERED"].includes(order.status)) {
      return res.status(400).json({ error: `Sales Order must be CONFIRMED or PARTIALLY_DELIVERED to create a Delivery Note (current: ${order.status}).` });
    }

    const dnItemsInput = Array.isArray(items) && items.length > 0
      ? items
      : order.items
          .filter((it) => {
            const netDelivered = roundHalala(Math.max(0, Number(it.deliveredQuantity || 0) - Number(it.returnedQuantity || 0)));
            return it.quantity - netDelivered > 0.0001;
          })
          .map((it) => {
            const netDelivered = roundHalala(Math.max(0, Number(it.deliveredQuantity || 0) - Number(it.returnedQuantity || 0)));
            return {
              salesOrderItemId: it.id,
              materialId: it.materialId,
              description: it.description,
              quantity: roundHalala(it.quantity - netDelivered),
            };
          });

    if (dnItemsInput.length === 0) {
      return res.status(400).json({ error: "All lines on this Sales Order have already been fully delivered." });
    }

    const orderItemMap = new Map(order.items.map((it) => [it.id, it]));
    const code = await generateCode("DeliveryNote", "sales");

    const dn = await withSerializableTransaction(async (tx) => {
      const wh = warehouseId
        ? await tx.warehouse.findUnique({ where: { id: warehouseId } })
        : order.warehouseId
          ? await tx.warehouse.findUnique({ where: { id: order.warehouseId } })
          : await ensureDefaultWarehouse(tx);

      if (!wh || (order.warehouseId && wh.id !== order.warehouseId)) throw Object.assign(new Error("Dispatch must use the confirmed order warehouse."), { httpStatus: 400 });
      const seen = new Set<string>();
      const preparedDnItems = dnItemsInput.map((raw: any) => {
        const soItem = raw.salesOrderItemId ? orderItemMap.get(raw.salesOrderItemId) : null;
        if (!soItem || (raw.materialId && raw.materialId !== soItem.materialId) || seen.has(soItem.id))
          throw Object.assign(new Error("Each delivery line must match a distinct item on this order."), { httpStatus: 400 });
        seen.add(soItem.id);
        const qty = Number(raw.quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw Object.assign(new Error("Delivery quantity must be greater than zero."), { httpStatus: 400 });
        }
        const netDelivered = roundHalala(Math.max(0, Number(soItem.deliveredQuantity || 0) - Number(soItem.returnedQuantity || 0)));
        if (netDelivered + qty > soItem.quantity + 1e-9) {
          throw Object.assign(new Error(`Delivery quantity (${qty}) exceeds remaining undelivered quantity for '${soItem.description}'.`), { httpStatus: 400 });
        }
        const unitCost = soItem?.material?.unitCost || 0;
        return {
          salesOrderItemId: soItem?.id || null,
          materialId: soItem.materialId,
          description: raw.description || soItem?.description || "Delivered Item",
          quantity: qty,
          unitCost: roundHalala(unitCost),
          totalCost: roundHalala(qty * unitCost),
          batchNumber: raw.batchNumber || null,
          serialNumber: raw.serialNumber || null,
        };
      });

      const created = await tx.deliveryNote.create({
        data: {
          code,
          salesOrderId: order.id,
          clientId: order.clientId,
          warehouseId: wh?.id || null,
          status: "DRAFT",
          driverName: driverName || null,
          vehiclePlate: vehiclePlate || null,
          notes: notes || null,
          items: { create: preparedDnItems },
        },
        include: { items: { include: { material: true } }, salesOrder: true, client: true, warehouse: true },
      });

      await logAudit("CREATE", "DeliveryNote", created.id, `Created Delivery Note ${created.code} for Sales Order ${order.code}`, user || role, tx);
      return created;
    });

    if (autoDispatch) {
      // Forward to dispatch handler logic inline via redirect-free dispatch
      const dispatched = await dispatchDeliveryNoteAtomic(dn.id, user, role);
      return res.status(201).json(maskEntity(dispatched, role));
    }

    res.status(201).json(maskEntity(dn, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to create Delivery Note", () => ({ error: e.message || "Failed to create Delivery Note" }));
  }
});

async function dispatchDeliveryNoteAtomic(deliveryNoteId: string, user: any, role: string, dispatchDate?: Date) {
  const entryDate = dispatchDate && !Number.isNaN(dispatchDate.getTime()) ? dispatchDate : new Date();
  const jvCode = await AccountingAutomationService.generateJvCode("JV-COGS");
  return withSerializableTransaction(async (tx) => {
    await AccountingAutomationService.assertAccountingPeriodOpen(entryDate, tx);

    const dn = await tx.deliveryNote.findUnique({
      where: { id: deliveryNoteId },
      include: {
        items: { include: { material: true } },
        salesOrder: { include: { items: true } },
        warehouse: true,
      },
    });
    if (!dn) {
      const err: any = new Error("Delivery Note not found.");
      err.httpStatus = 404;
      throw err;
    }
    if (dn.status !== "DRAFT") {
      const err: any = new Error(`Delivery Note ${dn.code} is already ${dn.status}.`);
      err.httpStatus = 409;
      throw err;
    }

    const wh = dn.warehouse || (await ensureDefaultWarehouse(tx));
    const conflict = (message: string) => Object.assign(new Error(message), { httpStatus: 409 });
    if (!["CONFIRMED","PARTIALLY_DELIVERED"].includes(dn.salesOrder.status) || !dn.items.length ||
        (dn.salesOrder.warehouseId && wh.id !== dn.salesOrder.warehouseId))
      throw conflict("Order or warehouse no longer permits dispatch.");
    const seen = new Set<string>();
    let totalCogs = 0;

    for (const item of dn.items) {
      const line = dn.salesOrder.items.find(row => row.id === item.salesOrderItemId);
      const netDelivered = line
        ? roundHalala(Math.max(0, Number(line.deliveredQuantity || 0) - Number(line.returnedQuantity || 0)))
        : 0;
      if (!line || seen.has(line.id) || line.materialId !== item.materialId ||
          !Number.isFinite(item.quantity) || item.quantity <= 0 ||
          netDelivered + item.quantity > line.quantity + 1e-9)
        throw conflict("Delivery exceeds the remaining order quantity or references an invalid line.");
      seen.add(line.id);
      const release = Math.min(item.quantity, line.reservedQuantity);
      if (release < 0) throw conflict("The order reservation needs reconciliation.");
      if (item.materialId && item.material?.itemType === "PRODUCT") {
        const ws = await tx.warehouseStock.findUnique({
          where: { warehouseId_materialId: { warehouseId: wh.id, materialId: item.materialId } },
        });
        const otherStocksCount = ws ? 1 : await tx.warehouseStock.count({ where: { materialId: item.materialId } });
        const currentQty = ws ? ws.quantity : (otherStocksCount === 0 ? item.material.quantity : 0);
        const reserved = ws?.reservedQuantity ?? 0;
        if (reserved < line.reservedQuantity || currentQty - reserved + release + 1e-9 < item.quantity) {
          const err: any = new Error(
            `Insufficient warehouse stock to dispatch ${item.material.code}. On hand: ${currentQty}, Dispatching: ${item.quantity}.`
          );
          err.httpStatus = 409;
          throw err;
        }
        const unitCost = roundHalala(ws && ws.avgUnitCost > 0 ? ws.avgUnitCost : item.material.unitCost);
        const lineCost = roundHalala(unitCost * item.quantity);
        totalCogs = roundHalala(totalCogs + lineCost);

        // Decrement WarehouseStock & release reserved qty
        const newReserved = reserved - release;
        await tx.warehouseStock.upsert({
          where: { warehouseId_materialId: { warehouseId: wh.id, materialId: item.materialId } },
          update: {
            quantity: { decrement: item.quantity },
            reservedQuantity: newReserved,
          },
          create: {
            warehouseId: wh.id,
            materialId: item.materialId,
            quantity: Math.max(0, currentQty - item.quantity),
            reservedQuantity: 0,
            avgUnitCost: unitCost,
          },
        });

        // Decrement global Material.quantity atomically
        await tx.material.update({
          where: { id: item.materialId },
          data: { quantity: { decrement: item.quantity } },
        });

        await tx.deliveryNoteItem.update({
          where: { id: item.id },
          data: { unitCost, totalCost: lineCost },
        });

        await tx.materialMovement.create({
          data: {
            code: `MOV-DN-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`,
            materialId: item.materialId,
            warehouseId: wh.id,
            type: "DELIVERY",
            quantity: item.quantity,
            unitCost,
            batchNumber: item.batchNumber || null,
            serialNumber: item.serialNumber || null,
            reference: dn.code,
            notes: `Outbound delivery for Sales Order ${dn.salesOrder.code}`,
            createdBy: user?.email || role,
          },
        });
      }

      const consumed = await tx.salesOrderItem.updateMany({
        where: { id: line.id, deliveredQuantity: line.deliveredQuantity, reservedQuantity: line.reservedQuantity },
        data: { deliveredQuantity: { increment: item.quantity }, reservedQuantity: { decrement: release } },
      });
      if (consumed.count !== 1) throw conflict("Order changed during dispatch. Refresh and retry.");
    }

    // Post COGS GL Journal Entry (Dr 5010 COGS / Cr 1300 Inventory) if physical goods were delivered
    let journalEntry = null;
    if (totalCogs > 0) {
      await AccountingAutomationService.ensureChartOfAccounts(tx);
      const cogsAcc = await tx.account.findUnique({ where: { code: "5010" } });
      const invAcc = await tx.account.findUnique({ where: { code: "1300" } });
      if (cogsAcc && invAcc) {
        journalEntry = await postJournalEntry(tx, {
          code: jvCode,
          entryDate,
          description: `Cost of Goods Sold (COGS) for Delivery Note ${dn.code} (SO ${dn.salesOrder.code})`,
          referenceType: "DELIVERY_NOTE",
          referenceId: dn.id,
          lines: [
            { accountId: cogsAcc.id, debit: totalCogs, credit: 0, description: `Debit COGS (5010) for ${dn.code}` },
            { accountId: invAcc.id, debit: 0, credit: totalCogs, description: `Credit Inventory (1300) for ${dn.code}` },
          ],
          actor: user || role,
        });
      }
    }

    // Recompute SalesOrder fulfillment status (never regress an already-INVOICED order)
    if (dn.salesOrder.status !== "INVOICED") {
      const refreshedOrderItems = await tx.salesOrderItem.findMany({ where: { salesOrderId: dn.salesOrderId } });
      const allDelivered = refreshedOrderItems.every(
        (it) => roundHalala(Math.max(0, Number(it.deliveredQuantity || 0) - Number(it.returnedQuantity || 0))) >= it.quantity - 0.0001
      );
      await tx.salesOrder.update({
        where: { id: dn.salesOrderId },
        data: { status: allDelivered ? "DELIVERED" : "PARTIALLY_DELIVERED" },
      });
    }

    const updatedDn = await tx.deliveryNote.update({
      where: { id: dn.id },
      data: {
        status: "DELIVERED",
        totalCogs,
        journalEntryId: journalEntry?.id || null,
      },
      include: { items: { include: { material: true } }, salesOrder: true, client: true, warehouse: true },
    });

    await logAudit(
      "UPDATE",
      "DeliveryNote",
      dn.id,
      `Dispatched & delivered ${dn.code} for SO ${dn.salesOrder.code}. Total COGS: SAR ${totalCogs.toFixed(2)}${journalEntry ? ` (${journalEntry.code})` : ""}.`,
      user || role,
      tx
    );

    return { ...updatedDn, journalEntry };
  });
}

router.post("/delivery-notes/:id/dispatch", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit") && !hasPermission(role, "materials", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const dispatchDate = req.body?.dispatchDate || req.body?.entryDate ? new Date(req.body.dispatchDate || req.body.entryDate) : undefined;
    const result = await dispatchDeliveryNoteAtomic(req.params.id, user, role, dispatchDate);
    res.json(maskEntity(result, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to dispatch Delivery Note", () => ({ error: e.message || "Failed to dispatch Delivery Note" }));
  }
});

// ============================================================================
// 5. GENERATE CUSTOMER TAX INVOICE FROM SALES ORDER OR DELIVERY NOTE (PARTIAL/FULL)
// ============================================================================
router.post("/orders/:id/generate-invoice", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const partialPct = req.body?.partialPercentage ? Number(req.body.partialPercentage) : 100;
    if (partialPct <= 0 || partialPct > 100) {
      return res.status(400).json({ error: "partialPercentage must be between 1 and 100." });
    }

    const invCode = await generateCode("FinanceInvoice", "finance");
    const invoiceSubtype = req.body?.classification === "SIMPLIFIED_B2C" ? "0200000" : "0100000";

    const invoice = await withSerializableTransaction(async (tx) => {
      const order = await tx.salesOrder.findUnique({
        where: { id: req.params.id },
        include: { items: true, client: true },
      });
      if (!order) {
        const err: any = new Error("Sales Order not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (["DRAFT", "CANCELLED"].includes(order.status)) {
        const err: any = new Error(`Sales Order must be confirmed before generating an invoice (current: ${order.status}).`);
        err.httpStatus = 400;
        throw err;
      }

      const remainingGross = roundHalala(order.grossTotal - order.invoicedAmount);
      if (remainingGross <= 0.01) {
        const err: any = new Error(`Sales Order ${order.code} has already been fully invoiced.`);
        err.httpStatus = 409;
        throw err;
      }

      const ratio = Math.min(1, partialPct / 100);
      let netAmount = 0;
      let vatAmount = 0;

      const invoiceLines = order.items.map((it, idx) => {
        const remainingQty = Math.max(0, roundHalala(it.quantity - it.invoicedQuantity));
        const billQty = roundHalala(Math.min(remainingQty, it.quantity * ratio));
        const lineExt = roundHalala((it.lineTotal / it.quantity) * billQty);
        const lineVat = roundHalala(lineExt * it.vatRate);
        const lineGross = roundHalala(lineExt + lineVat);
        netAmount = roundHalala(netAmount + lineExt);
        vatAmount = roundHalala(vatAmount + lineVat);
        return {
          lineNumber: idx + 1,
          materialId: it.materialId,
          name: it.description,
          description: `From SO ${order.code} (${partialPct}% billing)`,
          quantity: billQty > 0 ? billQty : 1,
          unitCode: "PCE",
          unitPrice: billQty > 0 ? roundHalala(lineExt / billQty) : lineExt,
          taxCategoryCode: it.taxCategoryCode,
          vatRate: it.vatRate,
          taxExemptionReasonCode: it.taxExemptionReasonCode,
          taxExemptionReason: it.taxExemptionReason,
          discountAmount: roundHalala((it.discountAmount / it.quantity) * billQty),
          lineExtensionAmount: lineExt,
          taxAmount: lineVat,
          roundingAmount: lineGross,
          _soItemId: it.id,
          _billQty: billQty,
        };
      }).filter((l) => l.lineExtensionAmount > 0);

      if (invoiceLines.length === 0) {
        const err: any = new Error("No remaining unbilled quantity left on this Sales Order.");
        err.httpStatus = 409;
        throw err;
      }

      const grossAmount = roundHalala(netAmount + vatAmount);
      const created = await tx.financeInvoice.create({
        data: {
          code: invCode,
          clientId: order.clientId,
          salesOrderId: order.id,
          invoiceTypeCode: "388",
          invoiceSubtype,
          amount: netAmount,
          vatAmount,
          grossAmount,
          status: "DRAFT",
          isIssued: false,
          lines: {
            create: invoiceLines.map(({ _soItemId, _billQty, ...clean }) => clean),
          },
        },
        include: { client: true, lines: true, salesOrder: true },
      });

      for (const ln of invoiceLines) {
        await tx.salesOrderItem.update({
          where: { id: ln._soItemId },
          data: { invoicedQuantity: { increment: ln._billQty } },
        });
      }

      const newInvoiced = roundHalala(order.invoicedAmount + grossAmount);
      await tx.salesOrder.update({
        where: { id: order.id },
        data: {
          invoicedAmount: newInvoiced,
          status: newInvoiced >= order.grossTotal - 0.01 ? "INVOICED" : order.status,
        },
      });

      await logAudit("CREATE", "FinanceInvoice", created.id, `Generated Invoice ${created.code} (${partialPct}%) from Sales Order ${order.code} (Gross SAR ${grossAmount.toFixed(2)})`, user || role, tx);
      return created;
    });

    res.status(201).json(maskEntity(invoice, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to generate invoice from Sales Order", () => ({ error: e.message || "Failed to generate invoice from Sales Order" }));
  }
});

router.post("/delivery-notes/:id/generate-invoice", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "edit") && !hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const invCode = await generateCode("FinanceInvoice", "finance");
    const invoiceSubtype = req.body?.classification === "SIMPLIFIED_B2C" ? "0200000" : "0100000";

    const invoice = await withSerializableTransaction(async (tx) => {
      const dn = await tx.deliveryNote.findUnique({
        where: { id: req.params.id },
        include: {
          items: { include: { salesOrderItem: true } },
          salesOrder: true,
          invoices: true,
        },
      });
      if (!dn) {
        const err: any = new Error("Delivery Note not found.");
        err.httpStatus = 404;
        throw err;
      }
      if (dn.status !== "DELIVERED") {
        const err: any = new Error(`Delivery Note must be DELIVERED before invoicing (current: ${dn.status}).`);
        err.httpStatus = 400;
        throw err;
      }
      if (dn.invoices && dn.invoices.some((i) => i.status !== "CANCELLED")) {
        const err: any = new Error(`Delivery Note ${dn.code} has already been invoiced.`);
        err.httpStatus = 409;
        throw err;
      }
      const remainingOrderGross = roundHalala(dn.salesOrder.grossTotal - dn.salesOrder.invoicedAmount);
      if (remainingOrderGross <= 0.01) {
        const err: any = new Error(`Sales Order ${dn.salesOrder.code} has already been fully invoiced; cannot double-invoice via Delivery Note ${dn.code}.`);
        err.httpStatus = 409;
        throw err;
      }

      let netAmount = 0;
      let vatAmount = 0;
      const lines = dn.items.map((it, idx) => {
        const soItem = it.salesOrderItem;
        if (soItem) {
          const remainingQty = Math.max(0, roundHalala(soItem.quantity - soItem.invoicedQuantity));
          if (it.quantity > remainingQty + 0.0001) {
            const err: any = new Error(
              `Double-invoicing blocked for '${soItem.description}': Delivery Note quantity (${it.quantity}) exceeds remaining uninvoiced SO quantity (${remainingQty}).`
            );
            err.httpStatus = 409;
            throw err;
          }
        }
        const unitPrice = soItem ? roundHalala(soItem.lineTotal / soItem.quantity) : roundHalala(it.unitCost * 1.25);
        const lineExt = roundHalala(unitPrice * it.quantity);
        const taxCategoryCode = soItem?.taxCategoryCode || "S";
        const vatRate = soItem?.vatRate ?? 0.15;
        const lineVat = roundHalala(lineExt * vatRate);
        const lineGross = roundHalala(lineExt + lineVat);
        netAmount = roundHalala(netAmount + lineExt);
        vatAmount = roundHalala(vatAmount + lineVat);
        return {
          lineNumber: idx + 1,
          materialId: it.materialId,
          name: it.description,
          description: `Delivered via ${dn.code} (SO ${dn.salesOrder.code})`,
          quantity: it.quantity,
          unitCode: "PCE",
          unitPrice,
          taxCategoryCode,
          vatRate,
          taxExemptionReasonCode: soItem?.taxExemptionReasonCode || null,
          taxExemptionReason: soItem?.taxExemptionReason || null,
          discountAmount: 0,
          lineExtensionAmount: lineExt,
          taxAmount: lineVat,
          roundingAmount: lineGross,
          _soItemId: soItem?.id || null,
        };
      });

      const grossAmount = roundHalala(netAmount + vatAmount);
      const created = await tx.financeInvoice.create({
        data: {
          code: invCode,
          clientId: dn.clientId,
          salesOrderId: dn.salesOrderId,
          deliveryNoteId: dn.id,
          invoiceTypeCode: "388",
          invoiceSubtype,
          amount: netAmount,
          vatAmount,
          grossAmount,
          status: "DRAFT",
          isIssued: false,
          lines: { create: lines.map(({ _soItemId, ...clean }) => clean) },
        },
        include: { client: true, lines: true, deliveryNote: true, salesOrder: true },
      });

      for (const ln of lines) {
        if (ln._soItemId) {
          await tx.salesOrderItem.update({
            where: { id: ln._soItemId },
            data: { invoicedQuantity: { increment: ln.quantity } },
          });
        }
      }

      await tx.deliveryNote.update({ where: { id: dn.id }, data: { status: "INVOICED" } });
      const newOrderInvoiced = roundHalala(dn.salesOrder.invoicedAmount + grossAmount);
      await tx.salesOrder.update({
        where: { id: dn.salesOrderId },
        data: {
          invoicedAmount: newOrderInvoiced,
          status: newOrderInvoiced >= dn.salesOrder.grossTotal - 0.01 ? "INVOICED" : dn.salesOrder.status,
        },
      });

      await logAudit("CREATE", "FinanceInvoice", created.id, `Generated Invoice ${created.code} from Delivery Note ${dn.code} (Gross SAR ${grossAmount.toFixed(2)})`, user || role, tx);
      return created;
    });

    res.status(201).json(maskEntity(invoice, role));
  } catch (e: any) {
    sendRouteError(res, req, e, e?.httpStatus, "Failed to generate invoice from Delivery Note", () => ({ error: e.message || "Failed to generate invoice from Delivery Note" }));
  }
});

// ============================================================================
// 6. SALES COMMISSIONS REPORT
// ============================================================================
router.get("/commissions", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const dateRange = parseBoundedDateRange(req.query as any, { maxDays: 366 });
    if (dateRange.error) {
      return res.status(400).json({ error: dateRange.error });
    }
    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where: any = { status: { notIn: ["DRAFT", "CANCELLED"] } };
    if (dateRange.startDate || dateRange.endDate) {
      where.orderDate = {};
      if (dateRange.startDate) where.orderDate.gte = dateRange.startDate;
      if (dateRange.endDate) where.orderDate.lte = dateRange.endDate;
    }

    const [grouped, rawOrders, total] = await Promise.all([
      prisma.salesOrder.groupBy({
        by: ["salespersonName"],
        where,
        _count: { _all: true },
        _sum: { subtotal: true, commissionAmount: true },
      }),
      prisma.salesOrder.findMany({
        where,
        include: { client: { select: { name: true } } },
        orderBy: [{ orderDate: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.salesOrder.count({ where }),
    ]);
    const { items: orders, nextCursor } = applyPaginationHeaders(res, rawOrders, pagination.limit, total);

    const summaryMap = new Map<string, { salesperson: string; orderCount: number; totalSalesNet: number; totalCommission: number }>();
    for (const g of grouped) {
      const key = g.salespersonName || "Unassigned";
      const prev = summaryMap.get(key) || { salesperson: key, orderCount: 0, totalSalesNet: 0, totalCommission: 0 };
      prev.orderCount += g._count._all;
      prev.totalSalesNet = roundHalala(prev.totalSalesNet + Number(g._sum.subtotal || 0));
      prev.totalCommission = roundHalala(prev.totalCommission + Number(g._sum.commissionAmount || 0));
      summaryMap.set(key, prev);
    }

    res.json(
      maskEntity(
        {
          summary: Array.from(summaryMap.values()),
          nextCursor,
          orders: orders.map((o) => ({
            id: o.id,
            code: o.code,
            clientName: o.client?.name,
            salespersonName: o.salespersonName,
            subtotal: o.subtotal,
            commissionRate: o.commissionRate,
            commissionAmount: o.commissionAmount,
            status: o.status,
            orderDate: o.orderDate,
          })),
        },
        role
      )
    );
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to calculate sales commissions");
  }
});

// ============================================================================
// 5. PRINTABLE BILINGUAL PDF EXPORTS (SALES ORDER & DELIVERY NOTE)
// ============================================================================

router.get("/orders/:id/pdf", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const order = await prisma.salesOrder.findUnique({
      where: { id: req.params.id },
      include: { client: true, warehouse: true, items: { include: { material: true } } },
    });
    if (!order) return res.status(404).json({ error: "Sales Order not found" });

    const settings = await getSystemSettings();
    const maskFin = shouldMask(role, "finance_totals");
    const rowsHtml = (order.items || [])
      .map(
        (item, idx) => `<tr>
          <td style="text-align:center">${idx + 1}</td>
          <td><b>${escapeHtml(item.material?.code || "—")}</b></td>
          <td>${escapeHtml(item.description)}</td>
          <td style="text-align:right">${Number(item.quantity || 0).toLocaleString("en-US")} ${escapeHtml(item.material?.unit || "EA")}</td>
          <td style="text-align:right">${Number(item.deliveredQuantity || 0).toLocaleString("en-US")}</td>
          ${maskFin ? "" : `<td style="text-align:right">SAR ${Number(item.unitPrice || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
          <td style="text-align:right"><b>SAR ${Number(item.grossAmount || item.lineTotal || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</b></td>`}
        </tr>`
      )
      .join("");

    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"/><title>Sales Order ${escapeHtml(order.code)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11px; margin: 24px; }
  .header { display: flex; justify-content: space-between; border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 16px; }
  .title { font-size: 16px; font-weight: 800; color: #1e1b4b; }
  .sub { font-size: 10px; color: #475569; margin-top: 2px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; margin-bottom: 14px; }
  .grid label { font-size: 9px; text-transform: uppercase; color: #64748b; display: block; font-weight: 700; }
  .grid span { font-size: 11px; font-weight: 700; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #1e1b4b; color: #fff; padding: 7px 6px; text-align: left; font-size: 10px; text-transform: uppercase; }
  td { border: 1px solid #e2e8f0; padding: 6px; font-size: 10px; }
  .totals { margin-top: 14px; margin-left: auto; width: 260px; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; background: #f8fafc; }
  .totals div { display: flex; justify-content: space-between; padding: 3px 0; }
  .grand { border-top: 1px solid #cbd5e1; margin-top: 4px; padding-top: 6px; font-weight: 800; font-size: 12px; color: #1e1b4b; }
  .sig { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-top: 28px; }
  .sig-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; min-height: 70px; }
</style></head><body>
  <div class="header">
    <div><div class="title">${escapeHtml(settings.companyName)}</div><div class="sub">${escapeHtml(settings.companyNameAr || "")} • CR: ${escapeHtml(settings.crNumber)} • VAT: ${escapeHtml(settings.vatRegistrationNumber || settings.vatNumber)}</div></div>
    <div style="text-align:right"><div class="title">SALES ORDER / أمر مبيعات</div><div class="sub">Ref: <b>${escapeHtml(order.code)}</b> • Status: <b>${escapeHtml(order.status)}</b></div></div>
  </div>
  <div class="grid">
    <div><label>Client / العميل</label><span>${escapeHtml(order.client?.name || "—")}</span></div>
    <div><label>Client PO Ref</label><span>${escapeHtml(order.clientPoNumber || "—")}</span></div>
    <div><label>Order Date</label><span>${accountingDate(order.orderDate)}</span></div>
    <div><label>Warehouse</label><span>${escapeHtml(order.warehouse?.name || "Main Warehouse")}</span></div>
    <div><label>Salesperson</label><span>${escapeHtml(order.salespersonName || "Commercial Team")}</span></div>
    <div><label>Payment Terms</label><span>${escapeHtml(order.client?.paymentTerms || "Net 30 Days")}</span></div>
  </div>
  <table>
    <thead><tr><th style="text-align:center">#</th><th>SKU</th><th>Item Description</th><th style="text-align:right">Qty</th><th style="text-align:right">Delivered</th>${maskFin ? "" : `<th style="text-align:right">Unit Price</th><th style="text-align:right">Line Total</th>`}</tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  ${maskFin ? "" : `<div class="totals">
    <div><span>Subtotal (Ex-VAT)</span><span>SAR ${Number(order.subtotal || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span></div>
    <div><span>VAT (15%)</span><span>SAR ${Number(order.vatTotal || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span></div>
    <div class="grand"><span>Grand Total</span><span>SAR ${Number(order.grossTotal || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</span></div>
  </div>`}
  <div class="sig">
    <div class="sig-box"><b>Authorized Commercial Sign-Off</b><div class="sub" style="margin-top:24px">Signature / Stamp / Date</div></div>
    <div class="sig-box"><b>Client Confirmation</b><div class="sub" style="margin-top:24px">Name / Signature / Date</div></div>
  </div>
</body></html>`;

    const pdfBuffer = await generatePdfFromHtml(html);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="GCM_SO_${order.code}.pdf"`);
    res.send(pdfBuffer);
  } catch (e: any) {
    console.error("Failed to generate Sales Order PDF:", e);
    sendServerError(res, req, e, "Failed to generate Sales Order PDF");
  }
});

router.get("/delivery-notes/:id/pdf", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (!hasPermission(role, "rfqs", "view") && !hasPermission(role, "finance", "view") && !hasPermission(role, "materials", "view")) {
      return res.status(403).json({ error: "Access denied" });
    }
    const dn = await prisma.deliveryNote.findUnique({
      where: { id: req.params.id },
      include: { client: true, salesOrder: true, warehouse: true, items: { include: { material: true } } },
    });
    if (!dn) return res.status(404).json({ error: "Delivery Note not found" });

    const settings = await getSystemSettings();
    const rowsHtml = (dn.items || [])
      .map(
        (item, idx) => `<tr>
          <td style="text-align:center">${idx + 1}</td>
          <td><b>${escapeHtml(item.material?.code || "—")}</b></td>
          <td>${escapeHtml(item.description)}</td>
          <td style="text-align:right"><b>${Number(item.quantity || 0).toLocaleString("en-US")}</b></td>
          <td>${escapeHtml(item.material?.unit || "EA")}</td>
          <td>${escapeHtml(item.batchNumber ? `Batch: ${item.batchNumber}` : "Verified Good Condition")}</td>
        </tr>`
      )
      .join("");

    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"/><title>Delivery Note ${escapeHtml(dn.code)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11px; margin: 24px; }
  .header { display: flex; justify-content: space-between; border-bottom: 2px solid #059669; padding-bottom: 12px; margin-bottom: 16px; }
  .title { font-size: 16px; font-weight: 800; color: #064e3b; }
  .sub { font-size: 10px; color: #475569; margin-top: 2px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; margin-bottom: 14px; }
  .grid label { font-size: 9px; text-transform: uppercase; color: #64748b; display: block; font-weight: 700; }
  .grid span { font-size: 11px; font-weight: 700; color: #0f172a; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #064e3b; color: #fff; padding: 7px 6px; text-align: left; font-size: 10px; text-transform: uppercase; }
  td { border: 1px solid #e2e8f0; padding: 6px; font-size: 10px; }
  .sig { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 30px; }
  .sig-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; min-height: 80px; }
</style></head><body>
  <div class="header">
    <div><div class="title">${escapeHtml(settings.companyName)}</div><div class="sub">${escapeHtml(settings.companyNameAr || "")} • CR: ${escapeHtml(settings.crNumber)} • VAT: ${escapeHtml(settings.vatRegistrationNumber || settings.vatNumber)}</div></div>
    <div style="text-align:right"><div class="title">DELIVERY NOTE / سند تسليم بضاعة</div><div class="sub">DN Ref: <b>${escapeHtml(dn.code)}</b> • Status: <b>${escapeHtml(dn.status)}</b></div></div>
  </div>
  <div class="grid">
    <div><label>Client / العميل</label><span>${escapeHtml(dn.client?.name || "—")}</span></div>
    <div><label>Sales Order</label><span>${escapeHtml(dn.salesOrder?.code || "—")}</span></div>
    <div><label>Delivery Date</label><span>${accountingDate(dn.deliveryDate)}</span></div>
    <div><label>Warehouse</label><span>${escapeHtml(dn.warehouse?.name || "Main Warehouse")}</span></div>
    <div><label>Driver / Vehicle</label><span>${escapeHtml([dn.driverName, dn.vehiclePlate].filter(Boolean).join(" / ") || "—")}</span></div>
    <div><label>Remarks</label><span>${escapeHtml(dn.notes || "Dispatched in Good Order")}</span></div>
  </div>
  <table>
    <thead><tr><th style="text-align:center">#</th><th>SKU</th><th>Material Description</th><th style="text-align:right">Dispatched Qty</th><th>Unit</th><th>Remarks</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="sig">
    <div class="sig-box"><b>1. Warehouse Dispatch</b><div class="sub" style="margin-top:28px">Storekeeper Sign / Date</div></div>
    <div class="sig-box"><b>2. Carrier / Driver</b><div class="sub" style="margin-top:28px">${escapeHtml(dn.driverName || "Name / ID / Sign")}</div></div>
    <div class="sig-box"><b>3. Client Receiver</b><div class="sub" style="margin-top:28px">Goods received in good order</div></div>
  </div>
</body></html>`;

    const pdfBuffer = await generatePdfFromHtml(html);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="GCM_DN_${dn.code}.pdf"`);
    res.send(pdfBuffer);
  } catch (e: any) {
    console.error("Failed to generate Delivery Note PDF:", e);
    sendServerError(res, req, e, "Failed to generate Delivery Note PDF");
  }
});

// ============================================================================
// 6. CUSTOMER SALES RETURNS (GROUP 5 / GAP D)
// ============================================================================
router.get("/returns", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (
      !hasPermission(role, "rfqs", "view") &&
      !hasPermission(role, "finance", "view") &&
      !hasPermission(role, "materials", "view")
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    const pagination = parsePagination(req, { defaultLimit: 100, maxLimit: 500 });
    const where: any = {};
    if (typeof req.query.status === "string" && req.query.status.trim()) {
      where.status = req.query.status.trim().toUpperCase();
    }
    if (typeof req.query.salesOrderId === "string" && req.query.salesOrderId.trim()) {
      where.salesOrderId = req.query.salesOrderId.trim();
    }
    if (typeof req.query.deliveryNoteId === "string" && req.query.deliveryNoteId.trim()) {
      where.deliveryNoteId = req.query.deliveryNoteId.trim();
    }

    const [rawItems, total] = await Promise.all([
      prisma.salesReturn.findMany({
        where,
        include: {
          deliveryNote: { select: { id: true, code: true, status: true } },
          salesOrder: { select: { id: true, code: true, status: true } },
          client: { select: { id: true, code: true, name: true } },
          warehouse: { select: { id: true, code: true, name: true } },
          creditNote: { select: { id: true, code: true, status: true, amount: true, vatAmount: true, grossAmount: true, isIssued: true, zatcaClearanceStatus: true } },
          items: { include: { material: true, deliveryNoteItem: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...paginationPrismaArgs(pagination),
      }),
      prisma.salesReturn.count({ where }),
    ]);

    const { items } = applyPaginationHeaders(res, rawItems, pagination.limit, total);
    res.json(maskEntity(items, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to list sales returns");
  }
});

router.get("/returns/:id", async (req, res) => {
  try {
    const role = (req as any).user?.role as string;
    if (
      !hasPermission(role, "rfqs", "view") &&
      !hasPermission(role, "finance", "view") &&
      !hasPermission(role, "materials", "view")
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    const record = await prisma.salesReturn.findUnique({
      where: { id: req.params.id },
      include: {
        deliveryNote: { select: { id: true, code: true, status: true } },
        salesOrder: { select: { id: true, code: true, status: true } },
        client: { select: { id: true, code: true, name: true } },
        warehouse: { select: { id: true, code: true, name: true } },
        creditNote: { include: { lines: true } },
        items: { include: { material: true, deliveryNoteItem: true } },
      },
    });
    if (!record) return res.status(404).json({ error: "Sales return not found." });
    res.json(maskEntity(record, role));
  } catch (e: any) {
    sendServerError(res, req, e, "Failed to load sales return");
  }
});

router.post("/returns", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "rfqs", "edit")) {
      return res.status(403).json({ error: "Access denied: rfqs:edit permission required to create a sales return." });
    }

    const body = validateStrictBody(SalesReturnCreateSchema, req, res);
    if (!body) return;

    const created = await withSerializableTransaction(async (tx) =>
      createSalesReturnTx(tx, {
        deliveryNoteId: body.deliveryNoteId,
        reason: body.reason,
        notes: body.notes ?? null,
        items: body.items.map((it) => ({
          deliveryNoteItemId: it.deliveryNoteItemId,
          quantity: Number(it.quantity),
          condition: it.condition,
          reason: it.reason ?? null,
        })),
        actor: user,
        role,
      })
    );

    res.status(201).json(maskEntity(created, role));
  } catch (e: any) {
    const status = e?.httpStatus || e?.statusCode;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Failed to create sales return.", () => ({
        error: e.message || "Failed to create sales return.",
        ...(e.code ? { code: e.code } : {}),
        ...(e.alreadyReturnedQuantity !== undefined ? { alreadyReturnedQuantity: e.alreadyReturnedQuantity } : {}),
        ...(e.maxReturnableQuantity !== undefined ? { maxReturnableQuantity: e.maxReturnableQuantity } : {}),
      }));
    }
    sendServerError(res, req, e, "Failed to create sales return");
  }
});

router.post("/returns/:id/approve", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: finance:approve permission required to approve a sales return." });
    }

    const body = validateStrictBody(SalesReturnApproveSchema, req, res);
    if (!body) return;

    const scope = "POST /api/sales/returns/:id/approve";
    const outcome = await withIdempotency(
      scope,
      req,
      async (tx) => {
        const txResult = await approveSalesReturnTx(tx, {
          salesReturnId: req.params.id,
          notes: body.notes ?? null,
          entryDate: body.entryDate ?? null,
          actor: user,
          role,
        });
        return idempotentResult(200, txResult);
      },
      { required: true, res }
    );

    if (outcome.replayed) {
      return res.status(outcome.statusCode).json(outcome.body);
    }

    const finalResult = await finalizeSalesReturnCreditNote(outcome.body, user, role);
    const maskedFinal = maskEntity(finalResult, role);
    if (outcome.key) {
      await prisma.idempotencyRecord.updateMany({
        where: { scope, key: outcome.key },
        data: { responseJson: JSON.stringify(maskedFinal) },
      });
    }
    return res.status(200).json(maskedFinal);
  } catch (e: any) {
    const status = e?.httpStatus || e?.statusCode;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Failed to approve sales return.", () => ({
        error: e.message || "Failed to approve sales return.",
        ...(e.code ? { code: e.code } : {}),
      }));
    }
    sendServerError(res, req, e, "Failed to approve sales return");
  }
});

router.post("/returns/:id/reject", async (req, res) => {
  try {
    const user = (req as any).user;
    const role = user?.role as string;
    if (!hasPermission(role, "finance", "approve")) {
      return res.status(403).json({ error: "Access denied: finance:approve permission required to reject a sales return." });
    }

    const body = validateStrictBody(SalesReturnRejectSchema, req, res);
    if (!body) return;

    const rejected = await withSerializableTransaction(async (tx) =>
      rejectSalesReturnTx(tx, {
        salesReturnId: req.params.id,
        reason: body.reason,
        actor: user,
        role,
      })
    );
    res.json(maskEntity(rejected, role));
  } catch (e: any) {
    const status = e?.httpStatus || e?.statusCode;
    if (status && status >= 400 && status < 500) {
      return sendRouteError(res, req, e, status, "Failed to reject sales return.", () => ({
        error: e.message || "Failed to reject sales return.",
        ...(e.code ? { code: e.code } : {}),
      }));
    }
    sendServerError(res, req, e, "Failed to reject sales return");
  }
});

export default router;
