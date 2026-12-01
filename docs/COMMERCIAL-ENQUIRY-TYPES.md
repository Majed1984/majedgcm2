# Commercial enquiry classification

Commercial Enquiries & RFQs now have a separate Enquiry Type: Manpower, Equipment, Material or Project. Source Direction remains Inbound/Outbound and is not reused as classification.

Project enquiries require one discipline: Electrical, Civil, Mechanical, Instrumentation & Control, MEP, Infrastructure, Multidiscipline or Other. Use the scope description for more specific requirements. Switching away from Project clears its discipline. Changing to Project requires a discipline in the same save.

The form saves both fields; the registry displays classification in a dedicated Enquiry Type column beside the enquiry code, with distinct text-and-colour badges, and filters it before pagination; the detail page and linked proposal display it. Proposal classification is read through its source RFQ, so corrections remain consistent without copying stale values. This classification does not automatically approve an enquiry, create a department requisition or grant module permissions.

Historical records remain nullable and display Unclassified. API updates unrelated to classification remain compatible with those records; new records and form saves require a type. Review and classify existing enquiries rather than guessing from their text.

## Deployment

Apply additive migration `20261204000000_enquiry_classification` with the normal production PostgreSQL migration process before running the updated application. Regenerate Prisma clients from the canonical schema. No historical SQL was edited. The checksum manifest contains 21 migrations. The additive SQL was exercised against a disposable SQLite table and preserved the old row and direction; native PostgreSQL deployment was not executed in this pass.

## Verification

- Five isolated API tests passed: all four types/detail retrieval; invalid and inconsistent classification rejection; merged-update validation and clearing; filtering before pagination and legacy compatibility; unauthorized creation rejected.
- TypeScript and production build passed, with existing bundle-size warnings.
- Existing enquiry-to-contract API workflow fixture now supplies Project/Mechanical classification. The browser fixture was updated for the required selects; actual browser execution is not claimed for this change.
