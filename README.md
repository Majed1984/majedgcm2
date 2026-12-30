# GCM Smart ERP3 — Enterprise Platform Master Documentation

Current engineering work and rollout: [Recovery/load verification, 3 December 2026](docs/RECOVERY-AND-LOAD-VERIFICATION-2026-12-03.md). Earlier runtime evidence: [ERP completion record](docs/ERP-COMPLETION-2026-12-03.md). Automated runtime verification passed; release acceptance remains NO-GO pending external business, integration and operational gates.
**Organization**: Gulf Contracting & Manpower Co. (AMOAGC)  
**Location**: Yanbu Industrial City, Al Madinah Province, Kingdom of Saudi Arabia  
**Version**: 3.0.0 (enterprise readiness under review; release held at NO-GO)
**Target Infrastructure**: Google Cloud Run (Dammam, Saudi Arabia • `me-central2`)  

## Current development and release status

Latest: [3 December end-to-end review and remediation-branch comparison](docs/END-TO-END-REVIEW-2026-12-03.md).

Start with [Enterprise readiness and delivery plan](docs/ENTERPRISE-READINESS.md), [prioritized backlog](docs/ENTERPRISE-BACKLOG.json) and [current verification evidence](docs/ENTERPRISE-VERIFICATION.md). These supersede historical release labels and old test counts below. Features and statutory exports require workflow acceptance and authorized external validation; this README is not compliance certification.

Production document uploads now use private GCS storage with authenticated downloads and an audited legacy migration tool; live storage acceptance is still required. See [document storage and migration](docs/DOCUMENT-STORAGE.md).

Company HR is independent from hourly Manpower. Project requests originate in Projects and are fulfilled by Manpower, Fleet and Procurement. See [workflow review](docs/WORKFLOW-REVIEW-AND-IMPROVEMENTS.md) and [project requisitions](docs/PROJECT-RESOURCE-REQUISITIONS.md).

Point of Sale (POS) was removed on purpose on 2026-12-30.

---

## 1. Executive Summary & Core Concept
GCM Smart ERP3 is a workflow-first enterprise platform designed specifically for industrial general contracting, certified manpower supply, heavy machinery leasing, and material supply operations in Saudi Arabia (with deep specialization in Royal Commission for Jubail & Yanbu and Saudi Aramco industrial frameworks).

---

## 2. Standardized 12-Module Value Chain
Every module is built on unified Tier-1 enterprise standards (`SAR` currency, 3-section forms, full-width responsive layouts, zero modal popups, persistent horizontal workflow steppers, and role-based data masking):

1. **CRM, Clients & Vendors**: Commercial partner directory, CR/VAT duplicate validation, and 5-step commercial pipeline.
2. **Commercial Enquiries & RFQs**: Industrial city selectors, AI pre-sales estimations, and 6-step qualification stepper.
3. **Proposals & Quotations**: 7-step commercial pipeline, BoQ line items, 15% VAT, gross margin engine, and contract conversion gates.
4. **Commercial Contracts & Scope Routing**: Bilateral execution, Yanbu 40/25/20/15 auto-partitioning matrix (Civil 40%, Manpower 25%, Fleet 20%, Materials 15%), and direct downstream operational dispatch links.
5. **Project Control & Execution WBS**: 6-step project execution stepper, milestone weight checks (100% total), `StageCostLineItem` tracking, and S-Curve physical progress monitoring.
6. **Manpower & Labour Logistics**: Candidate matching matrix, site muster sheets, biometric adjustments, 3-section WPS banking forms, and role salary masking.
7. **Heavy Fleet & Machinery Logistics**: Equipment registry, mobilization (Internal Project vs Rental), running hours logs, and preventive maintenance work orders.
8. **Supply Chain & Procurement**: 5-step PO stepper, warehouse GRN intake, and SOCPA 3-Way Match AP reconciliation (`0% Price / 5% Qty`) with automated GL posting (Dr 5010 / Cr 2010).
9. **Materials & Warehouse Inventory**: Master SKU cataloguing, inbound receipt manifest with projected balance preview, outbound project dispatch with overdraft prevention, and append-only movement ledger.
10. **Payroll, WPS SIF & Compensation**: Timesheet compilation, executive DOA approval, individual worker PDF payslips, and Saudi MHRSD / SAMA WPS SIF terminal with SCR/SDR record validation.
11. **Finance, Invoicing & ZATCA Phase 2**: 5-bucket AR aging breakdown, unbilled ready queue, ZATCA Phase 2 Cryptographic Stamp and TLV Base64 QR code preview, inline payment collection drawer with GL posting (Dr 1010 / Cr 1110), double-entry JV engine, and Box 1–14 VAT return calculator.
12. **Governance, Documents & Admin**: Anti-orphan document linking, 6-domain BI reporting with PDF/XLSX export, 17-role RBAC directory, sequence numbering engines, ZATCA EGS telemetry with CSID countdown timers, append-only SOCPA statutory audit trail, and grounded ERP AI Copilot.

---

## 3. Saudi statutory features — external validation required
- **ZATCA Fatoorah Phase 2**: Standard B2B & Simplified B2C tax invoices, SHA-256 cryptographic hashes, UUIDs, ECDSA digital signatures, and live TLV Base64 QR codes.
- **MHRSD Wage Protection System (WPS)**: Pipe-delimited SIF bank transfer file generation (SCR/SDR records) with automated IBAN routing detection for Saudi banks (Riyad Bank, Al Rajhi, SNB, Alinma, SABB).
- **SOCPA Audit Trail**: Append-only event history logging all financial mutations, approvals, and GL double-entry postings.

---

## 4. Bilingual Localization (Arabic & English)
- **RTL & Typography**: Document-level `dir="rtl"` with Cairo Google Font typography.
- **Dynamic Translation**: 569-term dictionary translating breadcrumbs, workflow steppers, status badges, pagination footers, and dashboard telemetry.

---

## 5. CLI & Operational Commands
```bash
# Development Server
npm run dev

# TypeScript Linting & Static Analysis (0 Errors)
npm run lint

# Complete regression suite in a disposable seeded SQLite database
npm test

# Dedicated Contracts & Scope Routing Test Suite
npm run test:contracts

# Database Schema & Model Sync Verification
npm run verify-db

# Automated Pipeline Smoke Test (5 Stages)
npm run smoke-test

# Pre-Flight Production Readiness Check
npm run production-check

# Database Backup (PostgreSQL SQL Dump / SQLite)
npm run backup-db

# Production Build (Vite & ESBuild)
npm run build
```

---

## 6. Backup, Recovery & Disaster Resilience

### Creating a Database Backup
```bash
npm run backup-db
```
- **Output Location**: Backups are saved in the project's `backups/` directory with a timestamped filename:
  `backups/gcm-erp-backup-YYYY-MM-DD-HHmmss.sql` (PostgreSQL) or `.db` (Dev SQLite).
- **PostgreSQL (Production)**: Uses `pg_dump` with `--clean --if-exists --no-owner --no-privileges` to generate self-contained, idempotent SQL dumps.

### Restoring from a PostgreSQL Backup
```bash
# Using connection string directly
psql "$DATABASE_URL" -f backups/gcm-erp-backup-YYYY-MM-DD-HHmmss.sql

# Or targeting host and database
psql -h <db_host> -U <db_user> -d <database_name> -f backups/gcm-erp-backup-YYYY-MM-DD-HHmmss.sql
```

### Automated Cloud Scheduling (GCP / Cloud Run)
Configure Google Cloud Scheduler triggering a Cloud Run Job or Cloud Function that executes `npm run backup-db` and uploads the resulting dump to a regional Google Cloud Storage (GCS) cold-line bucket in Dammam (`me-central2`).

## Design and workflow review follow-up

See [the application review](docs/APP-DESIGN-AND-WORKFLOW-REVIEW.md) and its static UI inventory for the current shared navigation, dashboard integrity, HR landing and language-switching changes, verification scope and remaining release gates.

See [Commercial enquiry types](docs/COMMERCIAL-ENQUIRY-TYPES.md) for manpower, equipment, material and project classification and deployment requirements.

See [User-agent workflow review](docs/USER-AGENT-WORKFLOW-REVIEW.md) for reviewer feedback, implemented safeguards and remaining acceptance gaps.

- [Workflow remediation and remaining release blockers — 5 December 2026](docs/WORKFLOW-REMEDIATION-2026-12-05.md)
- [System workflow and mechanism audit — 5 December 2026](docs/SYSTEM-WORKFLOW-AUDIT-2026-12-05.md)
- [Manpower module study and development roadmap — 4 December 2026](docs/MANPOWER-MODULE-STUDY-2026-12-04.md)
See [Project workflow implementation — 4 December 2026](docs/PROJECT-WORKFLOW-IMPLEMENTATION-2026-12-04.md) for baseline approvals, financial controls, lifecycle gates, workspace organization and M27 deployment requirements.

See [Project module study and development plan — 3 December 2026](docs/PROJECT-MODULE-STUDY-2026-12-03.md) for verified workflow gaps, lifecycle and ownership diagrams, and the ordered development backlog.

See [Project personnel, timesheets and requisition workflows](docs/PROJECT-PERSONNEL-AND-REQUEST-WORKFLOW.md) for the project roster, native manpower time submission and independent project fulfilment options.

See [All-role review and seed coverage](docs/ALL-ROLE-REVIEW-AND-SEED-COVERAGE.md) for the disposable reseed command, module coverage, agent feedback and remaining verification gates.

### Refreshing the local Projects demo

Run `npm run seed:projects` from the repository root to refresh the 71 managed examples in the local development SQLite database. The shared role-workflow project is preserved. The refresh requires a database initialized with the current full demo seed. It checks the recorded inventory before changing anything and rolls back if a step fails. If the inventory is missing or changed, keep the existing database and initialize a separate disposable demo database. The full application seed clears other modules.

- Open `PRJ-PLAN-003` to review a submitted delivery baseline.
- Open `PRJ-PM-MEASURE` to trace 500 m of approved progress through three reservations and a pending SAR 90,000 claim after retention.
- Compare `PRJ-PM-HANDOVER` with `PRJ-PM-COMPLETE` to review open defects and final acceptance.

All examples are synthetic. No external invoice, payment or approval is sent.
