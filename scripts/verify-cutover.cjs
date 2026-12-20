// Executed from the pruned production image. Never infer approvals or change records.
const { PrismaClient } = require('@prisma/client');
const required = [
  ['Proposal', 'Proposal_rfqId_unique_nonnull_idx'],
  ['VendorBill', 'supplier_bill_number_unique'],
  ['PurchaseOrder', 'active_requisition_po'],
];
async function inspect(db) {
  const indexes = await db.$queryRaw`
    SELECT tbl.relname::text AS relation, idx.relname::text AS name
    FROM pg_index i JOIN pg_class tbl ON tbl.oid=i.indrelid
    JOIN pg_class idx ON idx.oid=i.indexrelid
    WHERE tbl.relnamespace='public'::regnamespace AND i.indisvalid AND i.indisready AND i.indisunique`;
  const missing = required.filter(([table,name]) => !indexes.some(i => i.relation===table && i.name===name));
  const [counts] = await db.$queryRaw`
    SELECT (SELECT count(*)::int FROM "Payslip" p JOIN "PayrollBatch" b ON p."batchId"=b.id
             WHERE b.status IN ('APPROVED','PAID') AND coalesce(p."paymentIdentityHash",'')='') AS "missingIdentities",
           (SELECT count(*)::int FROM "Payment" WHERE status='POSTED' AND "journalEntryId" IS NULL) AS "unlinkedReceipts"`;
  return { missing, ...counts, passed: !missing.length && !counts.missingIdentities && !counts.unlinkedReceipts };
}
module.exports = {inspect};
if (require.main === module) {
  const db = new PrismaClient();
  db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    return inspect(tx);
  }, { timeout: 60000, isolationLevel: 'RepeatableRead' }).then(result => {
    console.log(JSON.stringify(result));
    if (!result.passed) process.exitCode = 1;
  }).catch(() => {
    console.error('Unable to verify cutover inventory. Check schema and database access.');
    process.exitCode = 1;
  }).finally(() => db.$disconnect());
}
