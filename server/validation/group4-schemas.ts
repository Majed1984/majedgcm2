import { z } from "zod";
import type { Request, Response } from "express";
import { formatZodValidationError } from "../utils";

const MAX_MONETARY = 1_000_000_000_000; // 1 trillion SAR upper sanity bound
const MAX_QUANTITY = 1_000_000_000;

function coerceFiniteNumber(val: unknown, allowCommaString = false): unknown {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const cleaned = (allowCommaString ? val.replace(/,/g, "") : val).trim();
    if (cleaned === "") return Number.NaN;
    const parsed = Number(cleaned);
    return parsed;
  }
  return val;
}

function coerceOptionalFiniteNumber(val: unknown, allowCommaString = false): unknown {
  if (val === undefined || val === null) return undefined;
  if (typeof val === "string" && val.trim() === "") return undefined;
  return coerceFiniteNumber(val, allowCommaString);
}

const requiredStr = (max: number, label = "Field") =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} must not exceed ${max} characters`);

const optionalStr = (max: number) =>
  z.string().trim().max(max, `Must not exceed ${max} characters`).optional().nullable();

const finiteNumber = (opts: { min?: number; max?: number; positive?: boolean; nonZero?: boolean; allowCommaString?: boolean } = {}) => {
  let schema = z.number().finite("Must be a finite number");
  if (opts.positive) schema = schema.gt(0, "Must be greater than 0");
  else if (opts.min !== undefined) schema = schema.min(opts.min, `Must be at least ${opts.min}`);
  if (opts.max !== undefined) schema = schema.max(opts.max, `Must not exceed ${opts.max}`);
  const refined = opts.nonZero
    ? schema.refine((n) => n !== 0, { message: "Must be non-zero" })
    : schema;
  return z.preprocess((v) => coerceFiniteNumber(v, opts.allowCommaString), refined);
};

const optionalFiniteNumber = (opts: { min?: number; max?: number; positive?: boolean; allowCommaString?: boolean } = {}) => {
  let schema = z.number().finite("Must be a finite number");
  if (opts.positive) schema = schema.gt(0, "Must be greater than 0");
  else if (opts.min !== undefined) schema = schema.min(opts.min, `Must be at least ${opts.min}`);
  if (opts.max !== undefined) schema = schema.max(opts.max, `Must not exceed ${opts.max}`);
  return z.preprocess((v) => coerceOptionalFiniteNumber(v, opts.allowCommaString), schema.optional());
};

const optionalDateInput = z
  .union([z.string().trim().max(64), z.date()])
  .optional()
  .nullable()
  .refine(
    (v) => {
      if (v === undefined || v === null || v === "") return true;
      const d = v instanceof Date ? v : new Date(v);
      return !Number.isNaN(d.getTime());
    },
    { message: "Must be a valid date" }
  );

const upperEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
    z.enum(values)
  );

export const EmptyObjectSchema = z.object({}).strict();

/**
 * Validates req.body against a strict Zod schema.
 * On failure, sends HTTP 400 with `{ error, fieldErrors }` and returns null.
 */
export function validateStrictBody<T extends z.ZodTypeAny>(
  schema: T,
  req: Request,
  res: Response
): z.infer<T> | null {
  const payload = req.body === undefined || req.body === null ? {} : req.body;
  if (typeof payload !== "object" || Array.isArray(payload)) {
    res.status(400).json({
      error: "Request body must be a JSON object.",
      fieldErrors: { _root: ["Request body must be a JSON object."] },
    });
    return null;
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    res.status(400).json(formatZodValidationError(parsed.error));
    return null;
  }
  return parsed.data;
}

// ============================================================================
// 1. CLIENTS SCHEMAS (server/routes/clients.ts)
// ============================================================================
export const CLIENT_TYPES = [
  "CLIENT",
  "LOCAL",
  "INTERNATIONAL",
  "VENDOR",
  "SUBCONTRACTOR",
  "BOTH",
  "Corporate",
  "Government",
  "Individual",
] as const;

export const CLIENT_STATUSES = ["ACTIVE", "INACTIVE", "ARCHIVED"] as const;

const OnboardingProfileSchema = z
  .record(
    z.string().regex(/^[a-zA-Z0-9_]{1,48}$/, "Invalid profile key"),
    z.union([
      z.string().max(240),
      z.number().finite(),
      z.boolean(),
      z.array(z.string().max(80)).max(25),
      z.null(),
    ])
  )
  .optional()
  .nullable();

export const ClientCreateSchema = z
  .object({
    code: optionalStr(64),
    name: requiredStr(200, "Client name"),
    type: z.enum(CLIENT_TYPES).optional(),
    email: optionalStr(200),
    phone: optionalStr(64),
    vatNumber: optionalStr(64),
    crNumber: optionalStr(64),
    street: optionalStr(240),
    buildingNumber: optionalStr(64),
    city: optionalStr(120),
    postalZone: optionalStr(40),
    country: optionalStr(80),
    creditLimit: optionalFiniteNumber({ min: 0, max: MAX_MONETARY, allowCommaString: true }),
    paymentTerms: optionalStr(120),
    defaultDiscountPct: optionalFiniteNumber({ min: 0, max: 100 }),
    status: z.enum(CLIENT_STATUSES).optional(),
    onboardingProfile: OnboardingProfileSchema,
    ignoreDuplicates: z.boolean().optional(),
    creditUnlimited: z.boolean().optional(),
    collectorUserId: optionalStr(100),
  })
  .strict();

export const ClientUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "Client name cannot be empty").max(200).optional(),
    type: z.enum(CLIENT_TYPES).optional(),
    email: optionalStr(200),
    phone: optionalStr(64),
    vatNumber: optionalStr(64),
    crNumber: optionalStr(64),
    street: optionalStr(240),
    buildingNumber: optionalStr(64),
    city: optionalStr(120),
    postalZone: optionalStr(40),
    country: optionalStr(80),
    creditLimit: optionalFiniteNumber({ min: 0, max: MAX_MONETARY, allowCommaString: true }),
    paymentTerms: optionalStr(120),
    defaultDiscountPct: optionalFiniteNumber({ min: 0, max: 100 }),
    status: z.enum(CLIENT_STATUSES).optional(),
    onboardingProfile: OnboardingProfileSchema,
    ignoreDuplicates: z.boolean().optional(),
    creditUnlimited: z.boolean().optional(),
    collectorUserId: optionalStr(100),
  })
  .strict();

export const ClientContactCreateSchema = z
  .object({
    name: requiredStr(200, "Contact name"),
    role: optionalStr(120),
    email: optionalStr(200),
    phone: optionalStr(64),
  })
  .strict();

// ============================================================================
// 2. MATERIALS SCHEMAS (server/routes/materials.ts)
// ============================================================================
const TAX_CATEGORIES = ["S", "Z", "E", "O"] as const;
const MATERIAL_ITEM_TYPES = ["PRODUCT", "SERVICE"] as const;
const MATERIAL_STATUSES = ["ACTIVE", "INACTIVE", "DISCONTINUED"] as const;
const MOVEMENT_TYPES = ["RECEIVE", "ISSUE"] as const;

const RestrictedOrMoneyOptional = z.union([
  z.literal("Restricted"),
  optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
]);

export const MaterialCreateSchema = z
  .object({
    code: optionalStr(64),
    name: requiredStr(200, "Material name"),
    description: optionalStr(2000),
    category: optionalStr(120),
    itemType: upperEnum(MATERIAL_ITEM_TYPES).optional(),
    quantity: optionalFiniteNumber({ min: 0, max: MAX_QUANTITY }),
    minStock: optionalFiniteNumber({ min: 0, max: MAX_QUANTITY }),
    unitCost: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    sellingPrice: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    minMarginPct: z.union([z.null(), finiteNumber({ min: 0, max: 100 })]).optional(),
    taxCategoryCode: upperEnum(TAX_CATEGORIES).optional(),
    unit: optionalStr(40),
    warehouseId: optionalStr(100),
  })
  .strict();

export const MaterialUpdateSchema = z
  .object({
    name: z.string().trim().min(1, "Material name cannot be empty").max(200).optional(),
    description: optionalStr(2000),
    unit: z.string().trim().min(1).max(40).optional(),
    category: optionalStr(120),
    itemType: upperEnum(MATERIAL_ITEM_TYPES).optional(),
    status: upperEnum(MATERIAL_STATUSES).optional(),
    minStock: optionalFiniteNumber({ min: 0, max: MAX_QUANTITY }),
    unitCost: RestrictedOrMoneyOptional.optional(),
    sellingPrice: RestrictedOrMoneyOptional.optional(),
    taxCategoryCode: z.preprocess(
      (v) => (v === "" ? undefined : typeof v === "string" ? v.trim().toUpperCase() : v),
      z.enum(TAX_CATEGORIES).optional()
    ),
    floorPrice: z.union([z.null(), finiteNumber({ min: 0, max: MAX_MONETARY })]).optional(),
    minMarginPct: z.union([z.null(), finiteNumber({ min: 0, max: 100 })]).optional(),
  })
  .strict();

export const MaterialReceiveSchema = z
  .object({
    type: upperEnum(["RECEIVE"] as const).optional(),
    quantity: optionalFiniteNumber({ positive: true, max: MAX_QUANTITY }),
    unitCost: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    warehouseId: optionalStr(100),
    reference: optionalStr(200),
    notes: optionalStr(1000),
  })
  .strict();

export const MaterialIssueSchema = z
  .object({
    quantity: finiteNumber({ positive: true, max: MAX_QUANTITY }),
    warehouseId: optionalStr(100),
    projectId: optionalStr(100),
    stageId: optionalStr(100),
    reference: optionalStr(200),
    notes: optionalStr(1000),
  })
  .strict();

export const MaterialMovementSchema = z
  .object({
    type: upperEnum(MOVEMENT_TYPES),
    quantity: finiteNumber({ positive: true, max: MAX_QUANTITY }),
    warehouseId: optionalStr(100),
    projectId: optionalStr(100),
    stageId: optionalStr(100),
    reference: optionalStr(200),
    notes: optionalStr(1000),
    unitCost: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
  })
  .strict();

// ============================================================================
// 3. INVENTORY SCHEMAS (server/routes/inventory.ts)
// ============================================================================
const ADJUSTMENT_TYPES = ["DAMAGED", "LOST", "CORRECTION", "OPENING_BALANCE"] as const;

export const WarehouseCreateSchema = z
  .object({
    code: optionalStr(64),
    name: requiredStr(200, "Warehouse name"),
    location: optionalStr(240),
    managerName: optionalStr(160),
    isDefault: z.boolean().optional(),
  })
  .strict();

export const InventoryReplenishSchema = z
  .object({
    materialId: requiredStr(100, "materialId"),
    quantity: optionalFiniteNumber({ positive: true, max: MAX_QUANTITY }),
    supplierName: optionalStr(200),
    projectId: optionalStr(100),
    mode: upperEnum(["PO", "SMR"] as const).optional(),
  })
  .strict();

export const StockTransferCreateSchema = z
  .object({
    materialId: requiredStr(100, "materialId"),
    fromWarehouseId: requiredStr(100, "fromWarehouseId"),
    toWarehouseId: requiredStr(100, "toWarehouseId"),
    quantity: finiteNumber({ positive: true, max: MAX_QUANTITY }),
    batchNumber: optionalStr(120),
    serialNumber: optionalStr(120),
    notes: optionalStr(1000),
    salesOrderId: optionalStr(100),
    salesOrderItemId: optionalStr(100),
  })
  .strict();

export const StockTransferReceiveSchema = z
  .object({
    receivedQuantity: finiteNumber({ positive: true, max: MAX_QUANTITY }).optional(),
    lines: z
      .array(
        z
          .object({
            materialId: optionalStr(100),
            receivedQuantity: finiteNumber({ positive: true, max: MAX_QUANTITY }),
          })
          .strict()
      )
      .min(1, "At least one received line is required")
      .max(50)
      .optional(),
    notes: optionalStr(1000),
  })
  .strict()
  .refine(
    (data) => data.receivedQuantity !== undefined || (Array.isArray(data.lines) && data.lines.length > 0),
    { message: "Either receivedQuantity or lines[{ receivedQuantity }] must be provided." }
  );

export const StockTransferCancelSchema = z
  .object({
    reason: optionalStr(500),
  })
  .strict();

export const StockTransferDiscrepancyResolveSchema = z
  .object({
    resolution: upperEnum(["WRITE_OFF", "REDISPATCH"] as const),
    reason: requiredStr(500, "reason").refine(
      (v) => v.trim().length >= 5,
      "Reason must be at least 5 characters."
    ),
  })
  .strict();

export const StockAdjustmentCreateSchema = z
  .object({
    materialId: requiredStr(100, "materialId"),
    warehouseId: optionalStr(100),
    adjustmentType: upperEnum(ADJUSTMENT_TYPES).optional(),
    quantityDelta: finiteNumber({ min: -MAX_QUANTITY, max: MAX_QUANTITY, nonZero: true }),
    reason: requiredStr(1000, "reason"),
    unitCost: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    entryDate: optionalDateInput,
  })
  .strict();

export const StockAdjustmentApproveSchema = z
  .object({
    entryDate: optionalDateInput,
  })
  .strict();

export const CycleCountCreateSchema = z
  .object({
    warehouseId: requiredStr(100, "warehouseId"),
    notes: optionalStr(1000),
    items: z
      .array(
        z
          .object({
            materialId: requiredStr(100, "materialId"),
            countedQty: finiteNumber({ min: 0, max: MAX_QUANTITY }),
          })
          .strict()
      )
      .min(1, "At least one counted item is required")
      .max(500, "At most 500 items per cycle count"),
  })
  .strict();

export const CycleCountReconcileSchema = z
  .object({
    entryDate: optionalDateInput,
  })
  .strict();

// ============================================================================
// 4. INVOICE REQUESTS SCHEMAS (server/routes/invoice_requests.ts)
// ============================================================================
const INVOICE_REQUEST_STATUSES = [
  "DRAFT",
  "PENDING",
  "SUBMITTED",
  "APPROVED",
  "CERTIFIED",
  "REJECTED",
  "INVOICED",
  "CANCELLED",
] as const;

const CLAIM_REQUEST_TYPES = [
  "PROGRESS_BILLING",
  "PROGRESS",
  "MILESTONE_COMPLETION",
  "ADVANCE_PAYMENT",
  "RETENTION_RELEASE",
  "MANUAL",
] as const;

export const InvoiceRequestStrictUpdateSchema = z
  .object({
    status: z.enum(INVOICE_REQUEST_STATUSES).optional(),
    description: optionalStr(4000),
  })
  .strict();

export const InvoiceRequestCreateSchema = z
  .object({
    projectId: requiredStr(100, "projectId"),
    milestoneId: optionalStr(100),
    stageId: optionalStr(100),
    requestType: z.enum(CLAIM_REQUEST_TYPES).optional(),
    description: optionalStr(4000),
    amount: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    progressPercent: optionalFiniteNumber({ min: 0, max: 100 }),
    // Allowed only so project-claims service can emit its specific domain rejection on non-IPC routes
    cumulativeWorkVal: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    previousWorkVal: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    currentWorkVal: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    retentionRate: optionalFiniteNumber({ min: 0, max: 100 }),
    retentionOverrideReason: optionalStr(500),
    retentionDeducted: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    advanceDeducted: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    netPayable: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
  })
  .strict();

export const InvoiceRequestRejectSchema = z
  .object({
    reason: optionalStr(1000),
  })
  .strict();

// ============================================================================
// 5. PROCUREMENT SCHEMAS (server/routes/procurement.ts)
// ============================================================================
const PO_DELIVERY_MODES = [
  "WAREHOUSE_STOCK",
  "DIRECT_SITE",
  "BACK_TO_BACK_SALES",
  "DROP_SHIP",
] as const;

const PO_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "ORDERED",
  "ISSUED",
  "GRN_PENDING",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "DELIVERED",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
] as const;

export const SupplierCreateSchema = z
  .object({
    name: requiredStr(200, "Supplier name"),
    code: optionalStr(64),
    category: optionalStr(120),
    email: optionalStr(200),
    phone: optionalStr(64),
    vatNumber: optionalStr(64),
    taxNumber: optionalStr(64),
    crNumber: optionalStr(64),
  })
  .strict();

export const PurchaseOrderCreateSchema = z
  .object({
    code: optionalStr(80),
    supplierName: optionalStr(200),
    supplier: optionalStr(200),
    vendorId: optionalStr(100),
    supplierId: optionalStr(100),
    projectId: optionalStr(100),
    requisitionId: optionalStr(100),
    salesOrderId: optionalStr(100),
    rfqId: optionalStr(100),
    deliveryMode: upperEnum(PO_DELIVERY_MODES).optional(),
    deliveryLocation: optionalStr(240),
    notes: optionalStr(2000),
    items: z
      .array(
        z
          .object({
            description: requiredStr(500, "Item description"),
            quantity: finiteNumber({ positive: true, max: MAX_QUANTITY }),
            unitPrice: finiteNumber({ min: 0, max: MAX_MONETARY }),
            weightKg: optionalFiniteNumber({ positive: true, max: MAX_QUANTITY }),
            materialId: optionalStr(100),
            salesOrderItemId: optionalStr(100),
          })
          .strict()
      )
      .min(1, "At least one purchase order item is required")
      .max(500, "At most 500 items per purchase order"),
  })
  .strict();

export const PurchaseOrderStrictUpdateSchema = z
  .object({
    supplierName: z.string().trim().min(1).max(200).optional(),
    status: z.enum(PO_STATUSES).optional(),
    totalAmount: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
  })
  .strict();

export const GrnCreateSchema = z
  .object({
    code: optionalStr(150),
    warehouseId: optionalStr(100),
    warehouseLocation: optionalStr(240),
    inspectionPassed: z.boolean().optional(),
    notes: optionalStr(1000),
    deliveryNote: optionalStr(200),
    deliveryNoteRef: optionalStr(200),
    receivedBy: optionalStr(160),
    receivedQty: optionalFiniteNumber({ min: 0, max: MAX_QUANTITY }),
    itemReceipts: z
      .record(z.string().min(1).max(100), finiteNumber({ min: 0, max: MAX_QUANTITY }))
      .optional(),
    items: z
      .array(
        z
          .object({
            itemId: optionalStr(100),
            poItemId: optionalStr(100),
            id: optionalStr(100),
            materialId: optionalStr(100),
            weightKg: optionalFiniteNumber({ positive: true, max: MAX_QUANTITY }),
            receivedQuantity: finiteNumber({ min: 0, max: MAX_QUANTITY }),
          })
          .strict()
      )
      .max(500)
      .optional(),
  })
  .strict();

export const LANDED_COST_CHARGE_TYPES = ["FREIGHT", "CUSTOMS", "INSURANCE", "HANDLING", "OTHER"] as const;
export const LANDED_COST_ALLOCATION_BASES = ["VALUE", "QUANTITY", "WEIGHT"] as const;

export const PurchaseOrderChargeCreateSchema = z
  .object({
    chargeType: upperEnum(LANDED_COST_CHARGE_TYPES),
    description: optionalStr(400),
    amount: finiteNumber({ positive: true, max: MAX_MONETARY }),
    vatAmount: optionalFiniteNumber({ min: 0, max: MAX_MONETARY }),
    allocationBasis: upperEnum(LANDED_COST_ALLOCATION_BASES).optional(),
    supplierId: optionalStr(100),
    invoiceRef: optionalStr(150),
  })
  .strict();

export const GrnChargeCreateSchema = PurchaseOrderChargeCreateSchema;

export const ChargeApprovalSchema = z
  .object({
    decision: upperEnum(["APPROVE", "REJECT"] as const).optional(),
    notes: optionalStr(500),
  })
  .strict();

export const ChargeLinkBillSchema = z
  .object({
    vendorBillId: requiredStr(100, "vendorBillId"),
  })
  .strict();

const ThreeWayBillItemSchema = z
  .object({
    poItemId: optionalStr(100),
    description: optionalStr(500),
    quantityBilled: optionalFiniteNumber({ min: 0, max: MAX_QUANTITY }),
    quantity: optionalFiniteNumber({ min: 0, max: MAX_QUANTITY }),
    unitPrice: finiteNumber({ min: 0, max: MAX_MONETARY }),
  })
  .strict();

export const VerifyThreeWayMatchSchema = z
  .object({
    items: z.array(ThreeWayBillItemSchema).max(500).optional(),
  })
  .strict();

export const VendorInvoiceApproveByPoSchema = z
  .object({
    invoiceNumber: optionalStr(120),
    vendorBillNo: optionalStr(120),
    supplierName: optionalStr(200),
    simulateGlFailure: z.boolean().optional(),
    items: z.array(ThreeWayBillItemSchema).max(500).optional(),
    billItems: z.array(ThreeWayBillItemSchema).max(500).optional(),
  })
  .strict();

export const VendorInvoiceApproveRootSchema = z
  .object({
    poId: requiredStr(100, "poId"),
    invoiceNumber: optionalStr(120),
    vendorBillNo: optionalStr(120),
    supplierName: optionalStr(200),
    simulateGlFailure: z.boolean().optional(),
    items: z.array(ThreeWayBillItemSchema).max(500).optional(),
    billItems: z.array(ThreeWayBillItemSchema).max(500).optional(),
  })
  .strict();

export const VendorBillReasonSchema = z
  .object({
    reason: optionalStr(1000),
    // Accepted and ignored by server so spoof-resistance checks reach SoD/audit logic
    submittedById: optionalStr(100),
  })
  .strict();

export const QuoteMarginApproveSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(10, "Approval reason must be at least 10 characters")
      .max(500, "Approval reason must not exceed 500 characters"),
  })
  .strict();

// ============================================================================
// 6. GROUP 5 RETURNS SCHEMAS (Sales Returns & Purchase Returns)
// ============================================================================
export const SALES_RETURN_CONDITIONS = ["RESELLABLE", "DAMAGED"] as const;

export const SalesReturnCreateSchema = z
  .object({
    deliveryNoteId: requiredStr(100, "deliveryNoteId"),
    reason: requiredStr(500, "reason"),
    notes: optionalStr(1000),
    items: z
      .array(
        z
          .object({
            deliveryNoteItemId: requiredStr(100, "deliveryNoteItemId"),
            quantity: finiteNumber({ positive: true, max: MAX_QUANTITY }),
            condition: upperEnum(SALES_RETURN_CONDITIONS),
            reason: optionalStr(500),
          })
          .strict()
      )
      .min(1, "At least one return item is required")
      .max(500, "At most 500 items per sales return"),
  })
  .strict();

export const SalesReturnApproveSchema = z
  .object({
    notes: optionalStr(1000),
    entryDate: optionalDateInput,
  })
  .strict();

export const SalesReturnRejectSchema = z
  .object({
    reason: requiredStr(500, "reason"),
  })
  .strict();

export const PurchaseReturnCreateSchema = z
  .object({
    grnId: requiredStr(100, "grnId"),
    vendorBillId: optionalStr(100),
    reason: requiredStr(500, "reason"),
    notes: optionalStr(1000),
    items: z
      .array(
        z
          .object({
            grnItemId: requiredStr(100, "grnItemId"),
            quantity: finiteNumber({ positive: true, max: MAX_QUANTITY }),
            reason: optionalStr(500),
          })
          .strict()
      )
      .min(1, "At least one return item is required")
      .max(500, "At most 500 items per purchase return"),
  })
  .strict();

export const PurchaseReturnApproveSchema = z
  .object({
    notes: optionalStr(1000),
    entryDate: optionalDateInput,
  })
  .strict();

export const PurchaseReturnRejectSchema = z
  .object({
    reason: requiredStr(500, "reason"),
  })
  .strict();

