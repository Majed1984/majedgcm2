# Production cutover checklist

The verification branch runs disposable CI only. Do not direct traffic to a release until the approved change record contains the following evidence for the exact candidate.

## Candidate controls

1. Check the merge commit in both GitHub workflows. Keep the tests, migration manifest, native PostgreSQL, historical upgrade, role matrix and browser results with the image digest. Require these on the final main commit as well.
2. Rehearse Cloud Build in an isolated project with a separate database, secrets, storage and scheduler. The checked-in service and host are production targets. The no-traffic flag protects service traffic only. Database migrations and scheduled jobs can still affect existing instances. Verify the previous app against the migrated schema first.
3. Cloud Build runs node scripts/verify-cutover.cjs inside the pruned image after migration. It fails if required unique indexes are absent or invalid, posted receipts are unlinked or approved/paid payslips have no identity snapshot. Review affected rows with the read-only queries in docs/FOURTH-REVIEW.md. Never bulk-accept changed bank details to obtain a pass. Verify the R12 discrepancy journal and signed fiscal cutover totals with Finance.
4. Configure live ZATCA credentials through Secret Manager only. The deployment expects gcm-erp-zatca-csid, gcm-erp-zatca-private-key and gcm-erp-zatca-secret. The CSID supplies the signing certificate. The production selector and disabled simulation are explicit. Check key matching and validity before issuing. Record provider acceptance for approval, rejection and retry. Test bank/WPS acceptance separately. Obtain HR and Finance references for payroll settings, classification, exceptions and R12 before release.
5. Test an authorized login, MFA, restricted navigation, project request, approval, receipt, bilingual PDF and logout on the tagged candidate. Verify the backup, queue, maintenance, reconciliation and cleanup executions in audit logs. Confirm failure alerts reach the designated operator.
6. Restore an isolated database and the exact document generations from off-site storage. Compare balances, owners, file sizes, hashes and access restrictions. Record the measured recovery time and data loss window. CI tests one generated local object and cannot establish provider recovery.
7. Preserve the last working revision and pre-migration backup. Cloud Build leaves the candidate tagged with no traffic on the existing service. Obtain approval before shifting traffic. For a runtime regression, route back to the previously validated revision and verify readiness and business checks again. For incompatible data changes, stop writers and reconcile a separately restored copy before any database switchover.

## Optional configuration

- PREVIEW_PARENT_ORIGIN accepts a single exact HTTPS origin without a path in an ephemeral preview. The normal app remains restricted to same-origin framing. Cookie-blocked embedded sessions expire on reload.
- DOCUMENT_RETENTION_DAYS is an integer from 0 to 36500. Unset means no additional deletion hold. Select a period only under an approved document policy. It applies to existing and new documents from their creation time. Expiry restricts downloads independently. The document directory shows the latest 100 upload and metadata edit events. Original file versions require storage versioning and recovery controls.
- Stock exceptions compare global warehouse totals with the material register only when all warehouses are selected. Seven-day inactivity, 30-day due dates and 90-day stock inactivity are operational prompts. They do not authorize transactions or establish contractual breaches.
