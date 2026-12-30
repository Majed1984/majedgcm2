# Application design and workflow review

Source baseline: ae136030a656adf82976175f8915679b15dc2758. This review accompanies the shared design and workflow improvements committed after that baseline.

## Scope and disposition

The generated UI-INVENTORY.json indexes 204 source files, 122 TSX files, 5,131 function bodies (including callbacks), and 78 route declarations. This is a static inventory, not proof that every function or module has received individual runtime acceptance testing. Deeper verification covered shared navigation, dashboards, HR entry, personnel isolation, project requisitions, reporting permissions and security boundaries.

Release disposition remains NO-GO pending the external evidence and owner decisions below. A professional shared shell is implemented; this is not a certification that every custom module screen or enterprise integration is production ready.

## Changes completed

- One role-filtered navigation catalog now supplies seven business groups, 27 sidebar destinations and two permission-filtered quick actions. Search explicitly finds modules/actions; Arabic terms, keyboard selection and partner query routes are supported.
- Company HR remains separate from hourly manpower. HR opens employee administration, Finance opens statutory payroll, and employee users open self-service. Existing personnel classification still requires HR review.
- Readable navigation, stronger contrast, keyboard focus, skip link, semantic status badges, alerts, table headers and current workflow steps improve shared components. Mobile navigation traps focus, closes with Escape and restores the trigger. Executive KPI cards now grow with content and use fewer columns on ordinary desktop widths.
- Dashboard expense totals include only approved equipment usage and retain paid vendor bills in expense history. AP remains outstanding approved bills. Regression fixtures distinguish these states.
- Document alerts, counts and recent downloads follow the actual document-access policy, including personnel clearance and pending-deletion exclusion. Unsupported missing-document/review metrics were replaced by recorded counts.
- Latest Payroll Batch accurately names a historical batch and links to it. Dashboard loaders reject stale session/role responses. Executive chart errors have explicit retry behavior and operational metrics no longer imply certified financial statements.
- English/Arabic text restoration now tracks only its own translations and respects newer React values. Live switching preserved an unsaved form value. Partner create/edit/detail navigation preserves client/vendor/subcontractor context.

## Module workflow and acceptance map

The following is the intended operating model and review checklist; rows do not imply that every transition has been browser-tested in this pass.

| Module | Owner and workflow | Controls and remaining acceptance |
|---|---|---|
| CRM / partners | Commercial registers customers; Supply Chain registers vendors/subcontractors → details/documents → commercial use | Preserve partner type; reject unauthorized edits; registration details are not certified KYC |
| Enquiries / RFQs | Commercial captures requirement → review → sourcing RFQs → proposal | Track responsible owner, scope, dates and rejected/revised requests |
| Proposals / quotations | Estimator prices scope → internal approval → client submission → revision or award | Approval limits, revision history, price permissions and loss reasons require owner UAT |
| Contracts | Award → agreed scope/rates → project activation → variations and closure | Approved scope must constrain downstream commitments; signed-document and variation UAT remains |
| Projects | PM creates resource requisition inside project → responsible department receives and fulfils → progress/cost tracking | PM does not need access to the receiving module; enforce project scope and prevent duplicate fulfilment |
| Manpower | Specialist maintains hourly freelancer workers → assignment → approved timesheets → hourly payroll/billing | Separate files from company employees; no automatic legacy classification; test overbooking and corrections |
| Fleet / equipment | Project request → fleet approval → dispatch with estimated commitment → approved usage → actual project expense → return | Submitted/rejected usage is not actual expense; reconciliation, overlapping dispatch and rate changes need operational UAT |
| Materials / procurement | Site requisition → procurement approval/sourcing → PO → receipt → vendor bill → payment | Receipt, partial fulfilment, returns, invoice matching and duplicate delivery require acceptance evidence |
| Inventory | Receipt → stock location → approved issue to project → return/adjustment | Prevent negative stock and reconcile quantity/value; warehouse concurrency testing remains |
| Company HR | HR registration → reviewed classification → employee records/contracts → lifecycle changes → offboarding | Company administrators/engineers separated from freelancers; dossier access uses personnel clearance |
| Company payroll | Approved monthly salary run + HR adjustments → review → approval → atomic disbursement/ledger → WPS | Must not depend on manpower timesheets; statutory and bank outputs need authorized external validation |
| Hourly payroll | Approved worker timesheets → compilation → review → payment/ledger → export | No duplicate periods/disbursement; failed ledger posting must roll back payment |
| Employee self-service | Own profile/documents → requests → HR approval → status notification | Enforce ownership on API and exports, including direct URLs |
| Finance / ledger | Approved business event → balanced journal → reconciliation → controlled correction | Controller must approve accounting-policy decision; preserve conflicting historical posted journals until decision |
| Treasury | Receivables/payables → authorized collection/payment → allocation → bank reconciliation | Segregation of duties, duplicate allocation and reversals need financial owner UAT |
| Sales | Sale → price/tax calculation → invoice/payment → stock and ledger effects (Point of Sale was removed on purpose on 2026-12-30) | Refunds, payment failure and stock concurrency remain acceptance scenarios |
| ZATCA / statutory outputs | Approved invoice → validated payload → submission → response/retry | Real external-service validation and statutory review remain release gates |
| Documents | Authorized upload → durable storage → scoped download → retention/deletion | Live object-storage restore drill and deployment identity evidence remain required |
| Reports / dashboards | Permission-filtered operational data → named period/status → drill-down/export | Mask sensitive fields; distinguish commitments, actual costs, AP and GL reporting |
| Administration / audit | Authorized user/role management → recorded changes → review | All 17 role API authorization tested; complete per-role browser journeys still required |
| AI assistance | Authorized context → proposed assistance → human-reviewed action | Sensitive-data scope, output correctness and consequential-action controls require dedicated acceptance |

## Verification evidence

- Focused regression: 12 files, 89 tests passed; zero failures/skips. Evidence: presentation-regressions.log.
- API RBAC matrix: one selected test passed covering all 17 canonical roles; one browser test was filtered/skipped. Evidence: presentation-rbac-api.log. This is not full 17-role browser certification.
- TypeScript check and production build passed. Build retains chunk-size warnings. Logs: presentation-lint.log and presentation-build.log.
- Actual Chrome review used a disposable synthetic fixture: HR and Admin sidebars/dashboard entry, HR default route, Arabic search, EN↔AR restoration with preserved draft, RTL layout and 390px mobile menu/focus behavior. Screenshots show synthetic data. The executive screenshot precedes the final card-height/column adjustment; those final CSS changes are compile-verified, not recaptured.
- No migration SQL files changed. No production financial or employee records were created by the browser review.

## Priorities and remaining release gates

1. Critical external gates: native PostgreSQL production/upgrade rehearsal, authentic historical upgrade evidence, and Financial Controller accounting-policy sign-off. Do not replace native verification with embedded PostgreSQL or silently choose a historical accounting outcome. The historical baseline should be validated against its checksum and provenance.
2. High: deployment storage credentials, live object-storage upload/download/restore drill; full business-owner UAT across payroll, procurement, fleet usage and project cost reconciliation; external WPS/ZATCA validation.
3. Medium: complete per-role/browser/PDF export matrix, smaller-device testing on custom module screens, untranslated module-specific wording, native-dialog replacement, consistent form validation and accessibility audit.
4. Medium: measured load/concurrency, production database query plans and large-list pagination; reduce large frontend bundles using measured route splitting.

No enterprise-readiness score is presented as measured: these acceptance gates are still open. Shared improvements are verified within the explicit scope above. Consult ENTERPRISE-READINESS.md and ENTERPRISE-BACKLOG.json for the earlier enterprise backlog; this pass partially advances navigation, presentation, reporting integrity and workflow clarity without closing external release gates.
