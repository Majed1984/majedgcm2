import express from "express";
export const notificationsRouter = express.Router();

if (!process.env.JWT_SECRET) {
  throw new Error("FATAL: JWT_SECRET environment variable is missing or empty. Server cannot start securely without a configured JWT_SECRET.");
}
export const JWT_SECRET = process.env.JWT_SECRET;

export const authenticateToken = (req: any, res: any, next: any) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
      
  if (!token) {
    return res.status(401).json({ error: "Unauthorized", code: "NO_TOKEN" });
  }

  jwt.verify(token, JWT_SECRET, (err: any, user: any) => {
    if (err) {
      return res.status(401).json({
        error: "Unauthorized",
        message: err.name === "TokenExpiredError" ? "Session expired. Please log in again." : "Invalid authentication token",
        code: err.name === "TokenExpiredError" ? "TOKEN_EXPIRED" : "INVALID_TOKEN"
      });
    }
    const simulatedRole = req.headers['x-user-role'];
    const canSimulateRole = process.env.NODE_ENV === "development" || user?.role === "Admin" || user?.role === "System Admin";
    if (canSimulateRole && simulatedRole && typeof simulatedRole === "string" && simulatedRole.trim() !== "") {
      req.user = { ...user, role: simulatedRole.trim() };
    } else {
      req.user = user;
    }
    next();
  });
};
// @ts-nocheck
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import path from "path";
import fs from "fs";
import { prisma } from "./db";
import { GoogleGenAI, Type } from "@google/genai";
import { format } from "date-fns";
import { 
  generateCode, 
  hasPermission, 
  normalizeRole,
  validateApprover, 
  shouldMask, 
  maskValue, 
  logAudit, 
  getDocumentDownloadUrl, 
  createInvoiceReadyRecord,
  ROLES,
  Role,
  PERMISSIONS
} from "../src/lib/erp-engines";

export async function sendNotification(role: string, title: string, message: string) {
  try {
    const uniqueSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
    const code = `NOTIF-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}-${uniqueSuffix}`;
    await prisma.notification.create({
      data: {
        code,
        role,
        title,
        message
      }
    });
    console.log(`[NOTIFICATION to ${role}] ${title}: ${message}`);
  } catch (err) {
    console.error("Failed to send notification:", err);
  }
}
export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

    const PORT = 3000;


  notificationsRouter.get("/", async (req: any, res: any) => {
    try {
      const role = (req as any).user?.role as string;
      const notifs = await prisma.notification.findMany({
        where: { role: role },
        orderBy: { createdAt: "desc" },
        take: 20
      });
      res.json(notifs);
    } catch (err) {
      res.status(500).json({ error: "Failed to load notifications" });
    }
  });

  notificationsRouter.post("/:id/read", async (req: any, res: any) => {
    try {
      await prisma.notification.update({
        where: { id: req.params.id },
        data: { isRead: true }
      });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to mark as read" });
    }
  });

  // --- Helper: Secure Masking & RBAC Enforcer ---
  function maskEntity(entity: any, role: string): any {
    if (!entity) return entity;
    
    // If it's an array, map over it
    if (Array.isArray(entity)) {
      return entity.map(item => maskEntity(item, role));
    }

    const copy = { ...entity };
    
    // finance gross totals
    if (shouldMask(role, "finance_totals")) {
      const financeFields = [
        "value", "amount", "estimatedValue", "totalAmount", "vatAmount", "totalReceivables", "totalPaid", "totalOutstanding",
        "client_regular_rate", "client_overtime_rate", "billing_amount", "total_billable_amount", "total_billing"
      ];
      for (const f of financeFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }
    
    // payroll salaries
    if (shouldMask(role, "payroll_salaries")) {
      const payrollFields = [
        "hourly_rate", "salary", "paymentAmount", "base_salary", "housing_allowance", "transportation_allowance", "other_allowances",
        "worker_regular_cost_rate", "worker_overtime_cost_rate", "hourly_cost_rate", "overtime_cost_rate", "total_cost", "payroll_amount"
      ];
      for (const f of payrollFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }
    
    // procurement costs
    if (shouldMask(role, "procurement_costs")) {
      const procurementFields = ["unitPrice", "actualCost", "estimatedCost"];
      for (const f of procurementFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }

    // projects financial costs & contract values
    if (shouldMask(role, "projects")) {
      const projectFields = [
        "contractValue", "actualCost", "estimatedCost", "costVariance", "totalBilled"
      ];
      for (const f of projectFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }

    // fleet rental rates & costs
    if (shouldMask(role, "fleet_rates")) {
      const fleetFields = ["dailyRate", "cost", "repairCost", "rentalRate", "partsCost", "laborCost", "totalCost"];
      for (const f of fleetFields) {
        if (f in copy) {
          copy[f] = "Restricted";
        }
      }
    }
    
    // Recursively mask properties that are objects
    for (const key of Object.keys(copy)) {
      if (copy[key] && typeof copy[key] === "object" && !(copy[key] instanceof Date)) {
        const constructorName = copy[key].constructor?.name;
        if (constructorName && constructorName !== "Object" && constructorName !== "Array") {
          continue;
        }
        copy[key] = maskEntity(copy[key], role);
      }
    }
    
    return copy;
  }


export async function recalculateAccountBalances(db: any = prisma) {
  const accounts = await db.account.findMany({
    include: { lines: { include: { journalEntry: true } } }
  });
  for (const acc of accounts) {
    let bal = 0;
    for (const line of acc.lines) {
      if (line.journalEntry && line.journalEntry.status === "POSTED") {
        if (acc.type === "ASSET" || acc.type === "EXPENSE") {
          bal += (line.debit - line.credit);
        } else {
          bal += (line.credit - line.debit);
        }
      }
    }
    await db.account.update({
      where: { id: acc.id },
      data: { balance: parseFloat(bal.toFixed(2)) }
    });
  }
}

export { Type, prisma, generateCode, hasPermission, normalizeRole, validateApprover, shouldMask, maskValue, maskEntity, logAudit, getDocumentDownloadUrl, createInvoiceReadyRecord, ROLES, PERMISSIONS };

import { z } from "zod";

export const RfqUpdateSchema = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional().nullable(),
  requestedScope: z.string().optional().nullable(),
  priority: z.string().optional(),
  submissionDeadline: z.string().optional().nullable(),
  status: z.string().optional(),
  clientId: z.string().optional(),
  notes: z.string().optional().nullable(),
}).strict();

export const ProposalUpdateSchema = z.object({
  title: z.string().optional(),
  value: z.coerce.number().optional(),
  status: z.string().optional(),
  rejectReason: z.string().optional().nullable(),
  rfqId: z.string().optional(),
  clientId: z.string().optional(),
  targetMargin: z.coerce.number().optional().nullable(),
  deliverables: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
}).strict();


export const InvoiceRequestUpdateSchema = z.object({
  status: z.string().optional(),
  description: z.string().optional()
}).strict();

export const PurchaseOrderUpdateSchema = z.object({
  supplierName: z.string().optional(),
  status: z.string().optional(),
  totalAmount: z.number().optional()
}).strict();

export const ContractUpdateSchema = z.object({
  title: z.string().optional(),
  value: z.coerce.number().optional(),
  type: z.string().optional(),
  status: z.string().optional(),
  proposalId: z.string().optional().nullable(),
  clientId: z.string().optional(),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
}).strict();

export const ProjectUpdateSchema = z.object({
  title: z.string().optional(),
  status: z.string().optional(),
  contractId: z.string().optional().nullable(),
  clientId: z.string().optional().nullable(),
  poReference: z.string().optional().nullable(),
  projectManager: z.string().optional().nullable(),
  site: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  priority: z.string().optional(),
  startDate: z.string().optional().nullable(),
  targetEndDate: z.string().optional().nullable(),
  progress: z.coerce.number().optional(),
  estimatedCost: z.coerce.number().optional(),
  actualCost: z.coerce.number().optional(),
  contractValue: z.coerce.number().optional(),
}).strict();

const VALID_TRANSITIONS: Record<string, Record<string, string[]>> = {
  Project: {
    "DRAFT": ["ACTIVE", "ON_HOLD", "DRAFT"],
    "ACTIVE": ["COMPLETED", "ON_HOLD", "ACTIVE"],
    "ON_HOLD": ["ACTIVE", "COMPLETED", "ON_HOLD"],
    "COMPLETED": ["COMPLETED"]
  },
  Rfq: {
    "Pending Review": ["Accepted", "Declined", "Pending Review"],
    "Accepted": ["Assigned", "On Sourcing", "Proposal Preparation", "Declined", "Accepted"],
    "Assigned": ["On Sourcing", "Proposal Preparation", "Declined", "Assigned"],
    "Declined": ["Pending Review", "Declined"],
    "On Sourcing": ["Proposal Preparation", "Declined", "On Sourcing"],
    "Proposal Preparation": ["Closed Won", "Closed Lost", "Proposal Preparation"],
    "Closed Won": ["Closed Won"],
    "Closed Lost": ["Closed Lost"]
  },
  Proposal: {
    "DRAFT": ["PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "APPROVED", "DRAFT"],
    "INTERNAL_APPROVAL_PENDING": ["APPROVED", "READY_FOR_SUBMISSION", "REJECTED", "REVISION_STAGE", "INTERNAL_APPROVAL_PENDING"],
    "REVISION_STAGE": ["DRAFT", "PENDING_APPROVAL", "INTERNAL_APPROVAL_PENDING", "APPROVED", "REVISION_STAGE"],
    "PENDING_APPROVAL": ["APPROVED", "REJECTED", "DRAFT", "REVISION", "PENDING_APPROVAL"],
    "APPROVED": ["READY_FOR_SUBMISSION", "SUBMITTED", "REVISION", "WON", "LOST", "APPROVED"],
    "REJECTED": ["DRAFT", "REVISION", "PENDING_APPROVAL", "REJECTED"],
    "READY_FOR_SUBMISSION": ["SUBMITTED", "REVISION", "READY_FOR_SUBMISSION"],
    "SUBMITTED": ["UNDER_REVIEW", "WON", "LOST", "REVISION", "SUBMITTED"],
    "UNDER_REVIEW": ["WON", "LOST", "REVISION", "UNDER_REVIEW"],
    "REVISION": ["PENDING_APPROVAL", "DRAFT", "SUBMITTED", "APPROVED", "REVISION"],
    "WON": ["WON"],
    "LOST": ["LOST"]
  },
  InvoiceRequest: {
    "PENDING": ["APPROVED", "REJECTED", "PENDING"],
    "APPROVED": ["INVOICED", "APPROVED"],
    "REJECTED": ["PENDING", "REJECTED"],
    "INVOICED": ["INVOICED"]
  },
  InvoiceReadyRecord: {
    "PENDING": ["PROCESSED", "INVOICED", "BYPASSED", "PENDING"],
    "PROCESSED": ["INVOICED", "PENDING", "PROCESSED"],
    "INVOICED": ["PENDING", "INVOICED"],
    "BYPASSED": ["PENDING", "BYPASSED"]
  },
  FinanceInvoice: {
    "DRAFT": ["UNPAID", "CANCELLED", "DRAFT"],
    "UNPAID": ["PARTIAL", "PAID", "OVERDUE", "CANCELLED", "UNPAID"],
    "PARTIAL": ["PAID", "OVERDUE", "PARTIAL"],
    "OVERDUE": ["PARTIAL", "PAID", "CANCELLED", "OVERDUE"],
    "PAID": ["PAID"],
    "CANCELLED": ["CANCELLED"]
  },
  PayrollBatch: {
    "DRAFT": ["APPROVED", "DRAFT"],
    "APPROVED": ["PAID", "APPROVED"],
    "PAID": ["PAID"]
  },
  PurchaseOrder: {
    "DRAFT": ["PENDING_APPROVAL", "APPROVED", "REJECTED", "CANCELLED", "DRAFT"],
    "PENDING_APPROVAL": ["APPROVED", "REJECTED", "CANCELLED", "DRAFT", "PENDING_APPROVAL"],
    "APPROVED": ["ORDERED", "CANCELLED", "APPROVED"],
    "REJECTED": ["DRAFT", "PENDING_APPROVAL", "REJECTED"],
    "ORDERED": ["GRN_PENDING", "FULLY_RECEIVED", "CANCELLED", "ORDERED"],
    "GRN_PENDING": ["FULLY_RECEIVED", "CANCELLED", "GRN_PENDING"],
    "FULLY_RECEIVED": ["FULLY_RECEIVED"],
    "CANCELLED": ["DRAFT", "CANCELLED"]
  },
  Contract: {
    "DRAFT": ["PENDING_APPROVAL", "APPROVED", "DRAFT"],
    "PENDING_APPROVAL": ["APPROVED", "REJECTED", "PENDING_APPROVAL"],
    "REJECTED": ["DRAFT", "PENDING_APPROVAL", "REJECTED"],
    "APPROVED": ["ACTIVE", "APPROVED"],
    "ACTIVE": ["COMPLETED", "ACTIVE"],
    "COMPLETED": ["COMPLETED"]
  },
  ManpowerRequirement: {
    "DRAFT": ["PENDING_APPROVAL", "CANCELLED", "DRAFT"],
    "PENDING_APPROVAL": ["APPROVED", "REJECTED", "CANCELLED", "PENDING_APPROVAL"],
    "REJECTED": ["DRAFT", "PENDING_APPROVAL", "CANCELLED", "REJECTED"],
    "APPROVED": ["RESOURCE_MATCHING", "MOBILIZING", "ACTIVE", "CANCELLED", "APPROVED"],
    "RESOURCE_MATCHING": ["MOBILIZING", "ACTIVE", "CANCELLED", "RESOURCE_MATCHING"],
    "MOBILIZING": ["ACTIVE", "CANCELLED", "MOBILIZING"],
    "ACTIVE": ["CLOSING", "COMPLETED", "CANCELLED", "ACTIVE"],
    "CLOSING": ["COMPLETED", "CLOSING"],
    "COMPLETED": ["COMPLETED"],
    "CANCELLED": ["CANCELLED"]
  },
  EquipmentMaintenance: {
    "SCHEDULED": ["IN_PROGRESS", "CANCELLED", "SCHEDULED"],
    "IN_PROGRESS": ["WAITING_PARTS", "COMPLETED", "CANCELLED", "IN_PROGRESS"],
    "WAITING_PARTS": ["IN_PROGRESS", "COMPLETED", "CANCELLED", "WAITING_PARTS"],
    "COMPLETED": ["COMPLETED"],
    "CANCELLED": ["CANCELLED"]
  }
};

export function checkTransition(entity: string, currentStatus: string, nextStatus: string): boolean {
  const allowed = VALID_TRANSITIONS[entity]?.[currentStatus];
  if (!allowed) return false;
  if (currentStatus === nextStatus) return true;
  return allowed.includes(nextStatus);
}
