-- ==============================================================================
-- GCM Smart ERP3 - Unify Duplicate Snake_Case & CamelCase Ready Record Columns
-- Target: PostgreSQL 15+ Cluster (Production)
-- Purpose: Reconcile and synchronize duplicate columns in WorkerAssignment,
--          PayrollReadyRecord, and InvoiceReadyRecord using COALESCE backfills
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. SYNCHRONIZE WORKER ASSIGNMENT RELATIONAL COLUMNS
-- ------------------------------------------------------------------------------

UPDATE "WorkerAssignment"
SET
    "client_id"   = COALESCE("client_id", "clientId"),
    "clientId"    = COALESCE("clientId", "client_id"),
    "contract_id" = COALESCE("contract_id", "contractId"),
    "contractId"  = COALESCE("contractId", "contract_id"),
    "project_id"  = COALESCE("project_id", "projectId"),
    "projectId"   = COALESCE("projectId", "project_id"),
    "updatedAt"   = CURRENT_TIMESTAMP
WHERE
    "client_id" IS DISTINCT FROM "clientId"
    OR "contract_id" IS DISTINCT FROM "contractId"
    OR "project_id" IS DISTINCT FROM "projectId";

-- Backfill missing WorkerAssignment linkages from DeploymentGroup if available
UPDATE "WorkerAssignment" wa
SET
    "client_id"   = COALESCE(wa."client_id", wa."clientId", dg."client_id"),
    "clientId"    = COALESCE(wa."clientId", wa."client_id", dg."client_id"),
    "contract_id" = COALESCE(wa."contract_id", wa."contractId", dg."contract_id"),
    "contractId"  = COALESCE(wa."contractId", wa."contract_id", dg."contract_id"),
    "project_id"  = COALESCE(wa."project_id", wa."projectId", dg."project_id"),
    "projectId"   = COALESCE(wa."projectId", wa."project_id", dg."project_id"),
    "updatedAt"   = CURRENT_TIMESTAMP
FROM "DeploymentGroup" dg
WHERE wa."deployment_group_id" = dg."id"
  AND (
      wa."client_id" IS NULL OR wa."clientId" IS NULL
      OR wa."contract_id" IS NULL OR wa."contractId" IS NULL
      OR wa."project_id" IS NULL OR wa."projectId" IS NULL
  );

-- ------------------------------------------------------------------------------
-- 2. SYNCHRONIZE PAYROLL READY RECORD COLUMNS
-- ------------------------------------------------------------------------------

UPDATE "PayrollReadyRecord"
SET
    "assignment_id"           = COALESCE("assignment_id", "workerAssignmentId"),
    "workerAssignmentId"      = COALESCE("workerAssignmentId", "assignment_id"),
    "normal_hours"            = COALESCE("normal_hours", "approved_regular_hours", 0),
    "approved_regular_hours"  = COALESCE(
        CASE WHEN "approved_regular_hours" = 0 AND "normal_hours" > 0 THEN "normal_hours" ELSE "approved_regular_hours" END,
        "normal_hours",
        0
    ),
    "overtime_hours"          = COALESCE("overtime_hours", "approved_overtime_hours", 0),
    "approved_overtime_hours" = COALESCE(
        CASE WHEN "approved_overtime_hours" = 0 AND "overtime_hours" > 0 THEN "overtime_hours" ELSE "approved_overtime_hours" END,
        "overtime_hours",
        0
    ),
    "hourly_cost_rate"        = COALESCE(
        CASE WHEN "hourly_cost_rate" = 0 AND "hourly_rate" > 0 THEN "hourly_rate" ELSE "hourly_cost_rate" END,
        "hourly_rate",
        0
    ),
    "hourly_rate"             = COALESCE(
        CASE WHEN "hourly_rate" = 0 AND "hourly_cost_rate" > 0 THEN "hourly_cost_rate" ELSE "hourly_rate" END,
        "hourly_cost_rate",
        0
    ),
    "total_cost"              = ROUND(COALESCE(
        CASE WHEN "total_cost" > 0 THEN "total_cost" ELSE NULL END,
        CASE WHEN "payroll_amount" > 0 THEN "payroll_amount" ELSE NULL END,
        CASE WHEN "gross_pay_amount" > 0 THEN "gross_pay_amount" ELSE NULL END,
        0
    )::numeric, 2),
    "payroll_amount"          = ROUND(COALESCE(
        CASE WHEN "payroll_amount" > 0 THEN "payroll_amount" ELSE NULL END,
        CASE WHEN "total_cost" > 0 THEN "total_cost" ELSE NULL END,
        CASE WHEN "gross_pay_amount" > 0 THEN "gross_pay_amount" ELSE NULL END,
        0
    )::numeric, 2),
    "gross_pay_amount"        = ROUND(COALESCE(
        CASE WHEN "gross_pay_amount" > 0 THEN "gross_pay_amount" ELSE NULL END,
        CASE WHEN "payroll_amount" > 0 THEN "payroll_amount" ELSE NULL END,
        CASE WHEN "total_cost" > 0 THEN "total_cost" ELSE NULL END,
        0
    )::numeric, 2)
WHERE
    "assignment_id" IS DISTINCT FROM "workerAssignmentId"
    OR "normal_hours" IS DISTINCT FROM "approved_regular_hours"
    OR "overtime_hours" IS DISTINCT FROM "approved_overtime_hours"
    OR "total_cost" IS DISTINCT FROM "payroll_amount"
    OR "payroll_amount" IS DISTINCT FROM "gross_pay_amount";

-- ------------------------------------------------------------------------------
-- 3. SYNCHRONIZE INVOICE READY RECORD COLUMNS
-- ------------------------------------------------------------------------------

UPDATE "InvoiceReadyRecord"
SET
    "client_id"             = COALESCE("client_id", "clientId"),
    "clientId"              = COALESCE("clientId", "client_id"),
    "contract_id"           = COALESCE("contract_id", "contractId"),
    "contractId"            = COALESCE("contractId", "contract_id"),
    "project_id"            = COALESCE("project_id", "projectId"),
    "projectId"             = COALESCE("projectId", "project_id"),
    "source_module"         = UPPER(COALESCE("source_module", "sourceModule", 'MANPOWER')),
    "sourceModule"          = LOWER(COALESCE("sourceModule", "source_module", 'manpower')),
    "source_type"           = UPPER(COALESCE("source_type", "sourceType", 'TIMESHEET')),
    "sourceType"            = LOWER(COALESCE("sourceType", "source_type", 'timesheet')),
    "amount"                = ROUND(COALESCE(
        CASE WHEN "amount" > 0 THEN "amount" ELSE NULL END,
        CASE WHEN "billing_amount" > 0 THEN "billing_amount" ELSE NULL END,
        CASE WHEN "total_billable_amount" > 0 THEN "total_billable_amount" ELSE NULL END,
        CASE WHEN "total_billing" > 0 THEN "total_billing" ELSE NULL END,
        0
    )::numeric, 2),
    "billing_amount"        = ROUND(COALESCE(
        CASE WHEN "billing_amount" > 0 THEN "billing_amount" ELSE NULL END,
        CASE WHEN "amount" > 0 THEN "amount" ELSE NULL END,
        CASE WHEN "total_billable_amount" > 0 THEN "total_billable_amount" ELSE NULL END,
        CASE WHEN "total_billing" > 0 THEN "total_billing" ELSE NULL END,
        0
    )::numeric, 2),
    "total_billable_amount" = ROUND(COALESCE(
        CASE WHEN "total_billable_amount" > 0 THEN "total_billable_amount" ELSE NULL END,
        CASE WHEN "billing_amount" > 0 THEN "billing_amount" ELSE NULL END,
        CASE WHEN "amount" > 0 THEN "amount" ELSE NULL END,
        CASE WHEN "total_billing" > 0 THEN "total_billing" ELSE NULL END,
        0
    )::numeric, 2),
    "total_billing"         = ROUND(COALESCE(
        CASE WHEN "total_billing" > 0 THEN "total_billing" ELSE NULL END,
        CASE WHEN "billing_amount" > 0 THEN "billing_amount" ELSE NULL END,
        CASE WHEN "amount" > 0 THEN "amount" ELSE NULL END,
        CASE WHEN "total_billable_amount" > 0 THEN "total_billable_amount" ELSE NULL END,
        0
    )::numeric, 2),
    "vatAmount"             = ROUND((COALESCE(
        CASE WHEN "amount" > 0 THEN "amount" ELSE NULL END,
        CASE WHEN "billing_amount" > 0 THEN "billing_amount" ELSE NULL END,
        CASE WHEN "total_billable_amount" > 0 THEN "total_billable_amount" ELSE NULL END,
        CASE WHEN "total_billing" > 0 THEN "total_billing" ELSE NULL END,
        0
    ) * 0.15)::numeric, 2),
    "totalAmount"           = ROUND((COALESCE(
        CASE WHEN "amount" > 0 THEN "amount" ELSE NULL END,
        CASE WHEN "billing_amount" > 0 THEN "billing_amount" ELSE NULL END,
        CASE WHEN "total_billable_amount" > 0 THEN "total_billable_amount" ELSE NULL END,
        CASE WHEN "total_billing" > 0 THEN "total_billing" ELSE NULL END,
        0
    ) * 1.15)::numeric, 2),
    "updatedAt"             = CURRENT_TIMESTAMP
WHERE
    "client_id" IS DISTINCT FROM "clientId"
    OR "contract_id" IS DISTINCT FROM "contractId"
    OR "project_id" IS DISTINCT FROM "projectId"
    OR "amount" IS DISTINCT FROM "billing_amount"
    OR "billing_amount" IS DISTINCT FROM "total_billable_amount"
    OR "billing_amount" IS DISTINCT FROM "total_billing"
    OR "vatAmount" IS NULL
    OR "totalAmount" IS NULL;

COMMIT;
