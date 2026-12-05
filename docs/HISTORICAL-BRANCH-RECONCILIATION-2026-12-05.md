# Historical branch reconciliation — 5 December 2026

Baseline: `970bd2ec97cf0fcaf5f2fbacfc778221952a4a9d`. This review reconciles the three historical branch names below. It is not a new certification of every historical patch or of production readiness.

## Published result

Source `8441d9b9949fa3d5d787f39247c8a0be2861998f` was fast-forwarded to GitHub main after both [Enterprise CI](https://github.com/Majed1984/majedgcm2/actions/runs/47540064510) and [Native CI](https://github.com/Majed1984/majedgcm2/actions/runs/47540064494) completed successfully. Each full run passed **686/686 tests across 106 files**; native concurrency passed **13/13 across 3 files** on PostgreSQL 16.16. Both production-container gates, authentic M7 upgrade paths, all 38 migration checksums, 140-table DB recovery and synthetic load checks passed. Detailed evidence is in `historical-reconciliation-ci-2026-12-05.json`.

All three archive tags were pushed and their peeled tips verified against the table below. The three historical remote branch names were then removed in one atomic push with exact-tip leases, and their absence plus archive recoverability rechecked. No other historical branches were deleted. Documentation-only publication follows the verified source. **Five source follow-ups below remain open; production remains NO-GO.**

## Recovery references

| Historical branch | Exact tip | Archive tag |
|---|---|---|
| `fix/full-audit-remediation` | `40f9565784f8ee04243b51f2cf8c6ef986d502f5` | `archive/2026-12-05/full-audit-remediation` |
| `codex/remediation-comparison-2026-12-03` | `dd3da9a6f35721d470f4de8b818ed6d8f763ba25` | `archive/2026-12-05/remediation-comparison` |
| `codex/remediation-native-review-2026-12-03` | `248a0d29f5130a027a7ef193aea5f3af64a3d0f1` | `archive/2026-12-05/remediation-native-review` |

Each branch was two commits ahead and 63 behind the baseline by ancestry. Commit reachability alone therefore could not determine whether its behavior was integrated. Archive tags preserve the complete original trees, including unported changes. Removal of a branch name does **not** mean every finding in that tree is fixed. Recovery: `git fetch origin --tags`, then `git switch -c review-historical <archive-tag>`.

The companion JSON records all 167 per-commit file entries, original/current blob IDs, and Fleet migration byte comparisons. A changed blob is an inventory result, not evidence that a feature is missing or verified.

## Incorporated or superseded work

- Fleet F3/F4 was integrated in `88f66b6` as M28/M29. Both SQL files are byte-identical to historical M18/M19; importing the old migration directories would duplicate schema changes. Current Fleet services also retain subsequent project cost/contract-mode and crew availability work.
- The comparison branch's `scripts/run-tests.ts` and `server/proposal-approval-review.test.ts` are already byte-identical in the baseline. Its isolated database helper has since gained payroll policy fixtures.
- The native review branch's authentic `tests/fixtures/historical/revision-8-m7.sql` is byte-identical in the baseline.
- The two branch-specific review workflows are superseded by `.github/workflows/enterprise-ci.yml` and `native-postgres-verification.yml`, which run full regression and the native production/historical upgrade gates. They are retained in archive tags for provenance.
- Main's HR/company payroll separation, independent approvals, project scope, immutable fiscal submission/recovery and newer workflow fixes remain the baseline. A whole-branch merge would reintroduce incompatible schema/runtime assumptions.

## Missing fixes incorporated in this reconciliation

| Mechanism | Execution path and change | Regression evidence |
|---|---|---|
| QR encoding/decoding | `server/lib/zatcaProvider.ts` delegates to `server/modules/zatca/zatca-qr-tlv.service.ts`. Unsigned one-byte lengths replace BER prefixes; tags and byte limits are checked, truncated/duplicate records rejected. | Both public APIs, 127/128/129/130/255-byte boundaries, Arabic byte lengths, oversized values, malformed records. |
| Discounted invoice totals | `ZatcaUblBuilderService.buildInvoiceXml` derives both header and XML totals from the same authoritative line net/tax values, instead of comparing a discounted net with gross quantity × price. Non-finite line values fail validation. | A 900 SAR net / 135 VAT / 1,035 payable case now passes; inconsistent header net still fails BR-CO-10. |
| Credit-note collection | `POST /finance/invoices/:id/payments` rejects type 381 inside the payment transaction, before payment/GL writes. | HTTP 400 `CANNOT_PAY_CREDIT_NOTE`, zero new payments/journals. |
| Control account deactivation | `PUT /finance/accounts/:id` checks boolean input, locks the account, validates its current balance and writes its audit in the same transaction. | Nonzero 1010 remains active; string boolean rejected. |
| Retention | `POST /treasury/contract-billing` honors explicit 0%; locks the actual Contract before examining posted/released ledger entries; release cannot exceed remaining retention. | SQLite competing releases; two-OS-process PostgreSQL rehearsal. One of two 75 SAR releases against 100 held succeeds, the other fails without an extra release. |

The initial new regressions failed on the baseline: 9/10 tax cases and 3/3 finance cases. Focused verification after implementation passed 38 tax/procurement cases, 5 finance/treasury cases and 3 embedded PostgreSQL cases. Embedded PostgreSQL is not native PostgreSQL; native CI evidence is recorded separately after execution.

QR protocol reference: [ZATCA Security Features Implementation Standards v1.2, section 4.1, pages 25–26](https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_Security_Features_Implementation_Standards_vF.pdf). The one-byte byte-length requirement supports this change. Discounted lines now include an allowance/charge adjustment reconciling gross price with the authoritative line net; mismatched line tax is rejected. No live gateway acceptance is asserted.

The suspected XML double-escaping defect **did not reproduce** with the installed xmlbuilder2 version; no escaping patch was applied. The archived seven-case full-audit test file was not copied wholesale: its shared seed assumptions, optional assertions and fake parent IDs are incompatible with current isolated fixtures and domain validation.

## Source follow-ups retained as open work

These differences are preserved in the full-audit archive, not silently declared complete:

1. **High — vendor discount GRNI clearing:** `server/modules/procurement/three-way-matching.service.ts` still uses supplier subtotal to clear GRNI when a receipt was accrued at PO price. The historical patch has a favorable-price-variance entry; that variant is conditional on VAT/expense account availability. Verify partial/multiple receipts and bills, account mapping, missing accounts and rollback before porting a complete solution. Acceptance: full/partial discounted bills leave only the genuinely unbilled accrual, balance GL and preserve project cost provenance.
2. **Medium — duplicate receipt inputs in matching helper:** the same service initializes accepted quantity from PO received quantity and adds explicit GRN inputs. Production bill posting currently supplies only PO items; the public matching helper accepts both. Define GRN-as-source precedence and test duplicate receipt identity, cumulative billing and actual call sites before changing that contract.
3. **High — legacy payroll helper differences:** `server/services/saudi-payroll-engine.ts` falls back to nationality text even when the explicit Saudi flag is false; invalid EOSB dates and legacy sick-leave calculation differ from the archived patch. Review these legacy callers against the current effective-policy payroll engine, with HR-owned eligibility/cohort decisions. Do not replace approved policy snapshots with historical constants.
4. **High — assignment entry-point coverage:** the archived terminated-worker assignment block is not a literal match in current manpower routes. Current compliance/availability checks and HR-reviewed personnel domains must be traced through each assignment/bulk-add path before declaring equivalent lifecycle enforcement. Acceptance: correctly classified inactive/terminated workers cannot obtain new commitments, including parallel requests.
5. **High — live cryptographic interoperability:** the old branch selected secp256k1; current CSR/simulation defaults differ. Keep this in the existing live ZATCA acceptance gate: verify the current official onboarding profile, configured key/certificate agreement and signed XML with the approved gateway. No production certificate or signing configuration was changed here.

These items require targeted implementation/verification work; archiving a branch does not close them. The earlier end-to-end review remains historical evidence, and `docs/WORKFLOW-REMEDIATION-2026-12-05.md` remains the reference for F01–F18 closure.

## Verification and retirement procedure

Local TypeScript and production build passed. Immutable migration manifest, complete Linux browser/role/PDF suites and native production-container/history gates must pass for the reconciled source SHA before merging. Push the annotated archive tags first, verify that their peeled tips match this table, then remove only the three historical names using expected-tip leases. Record actual run URLs and final publication/retirement state in the companion completion record. Never rewrite migrations or infer the outstanding Controller, bank/WPS, live ZATCA or cloud-object recovery acceptance.
