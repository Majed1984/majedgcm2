import crypto from 'node:crypto';
import { prisma, withSerializableTransaction } from '../utils';
import { zatcaProvider, ZATCA_GENESIS_PIH, type ZatcaInvoiceInput, type ZatcaClearanceResult, type ZatcaPreparedDocument } from '../lib/zatcaProvider';

const sequenceId = 'PRIMARY_EGS'; // This installation has one configured issuing system.
const fault = (message: string, code: string, httpStatus = 409) => Object.assign(new Error(message), { code, httpStatus });

/**
 * Reserve identity before generation; commit signed artifacts and advance PIH before HTTP.
 * Generation is serialized across processes. Network acceptance is deliberately not claimed
 * to be exactly once: uncertain transmissions are held for evidenced reconciliation.
 * Rejected generated documents remain in the chain and retain their original identity.
 */
export async function submitFiscalDocument(input: ZatcaInvoiceInput, reporting = false): Promise<ZatcaClearanceResult> {
  const prior = await prisma.fiscalDocument.findFirst({ where: { invoiceId: input.id }, orderBy: [{ counter: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }] });
  if (prior?.state === 'ACCEPTED' && prior.responseJson) return JSON.parse(prior.responseJson);
  if (prior && !['REJECTED', 'PREPARATION_FAILED'].includes(prior.state)) {
    throw fault('A fiscal document already exists with unresolved transmission. Reconcile its stored UUID with the gateway; do not generate a replacement.', 'FISCAL_OUTCOME_UNCERTAIN');
  }
  // Short contention is retried outside a database transaction. Never hold a DB transaction across HTTP.
  let reserved: any;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      reserved = await withSerializableTransaction(async tx => {
        await tx.fiscalSequence.upsert({ where: { id: sequenceId }, create: { id: sequenceId }, update: { id: sequenceId } });
        let sequence = await tx.fiscalSequence.findUniqueOrThrow({ where: { id: sequenceId } });
        if (sequence.preparingDocumentId) throw fault('Fiscal generation is busy.', 'FISCAL_GENERATION_BUSY');
        // Re-read under the stream lock: concurrent calls for the same invoice cannot allocate twice.
        const current = await tx.fiscalDocument.findFirst({ where: { invoiceId: input.id }, orderBy: [{ counter: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }] });
        if (current && !['REJECTED', 'PREPARATION_FAILED'].includes(current.state)) throw fault('Invoice already has a fiscal attempt.', 'FISCAL_OUTCOME_UNCERTAIN');
        if (sequence.lastCounter === 0) {
          const historical = await tx.financeInvoice.aggregate({ _max: { icv: true } });
          const previous = await tx.financeInvoice.findFirst({ where: { zatcaInvoiceHash: { not: null } }, orderBy: [{ icv: 'desc' }, { zatcaSubmittedAt: 'desc' }] });
          sequence = await tx.fiscalSequence.update({ where: { id: sequenceId }, data: { lastCounter: historical._max.icv || 0, lastHash: previous?.zatcaInvoiceHash || null } });
        }
        const uuid = crypto.randomUUID(), issuedAt = new Date(), counter = sequence.lastCounter + 1;
        const payload = { ...input, uuid, icv: counter, previousInvoiceHash: sequence.lastHash || ZATCA_GENESIS_PIH, issueDate: issuedAt };
        delete payload.onPrepared;
        const requestJson = JSON.stringify(payload);
        const document = await tx.fiscalDocument.create({ data: { id: uuid, sequenceId, invoiceId: input.id, counter,
          previousHash: payload.previousInvoiceHash, issuedAt, requestJson, requestHash: crypto.createHash('sha256').update(requestJson).digest('hex') } });
        await tx.fiscalSequence.update({ where: { id: sequenceId }, data: { preparingDocumentId: uuid } });
        await tx.financeInvoice.update({ where: { id: input.id }, data: { zatcaUuid: uuid, icv: counter, zatcaPreviousInvoiceHash: payload.previousInvoiceHash, zatcaSubmissionPayload: requestJson, zatcaInvoiceHash: null, zatcaSignedXml: null, zatcaQrCode: null, zatcaGatewayResponse: null, zatcaClearanceStatus: "PENDING" } });
        return document;
      });
      break;
    } catch (error: any) {
      if (error.code !== 'FISCAL_GENERATION_BUSY' || attempt === 99) throw error;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
  const payload = JSON.parse(reserved.requestJson);
  payload.issueDate = new Date(payload.issueDate);
  const prepared = async (document: ZatcaPreparedDocument) => {
    if (document.uuid !== reserved.id || document.previousInvoiceHash !== reserved.previousHash || !document.invoiceHash || !document.signedXml) throw fault('Invalid prepared fiscal identity.', 'FISCAL_PREPARATION_INVALID', 500);
    await withSerializableTransaction(async tx => {
      await tx.fiscalSequence.updateMany({ where: { id: sequenceId }, data: { id: sequenceId } });
      const sequence = await tx.fiscalSequence.findUniqueOrThrow({ where: { id: sequenceId } });
      const existing = await tx.fiscalDocument.findUniqueOrThrow({ where: { id: reserved.id } });
      if (existing.invoiceHash) {
        if (existing.invoiceHash !== document.invoiceHash || existing.signedXml !== document.signedXml) throw fault('Fiscal artifacts are immutable.', 'FISCAL_ARTIFACT_MISMATCH', 500);
        return;
      }
      if (sequence.preparingDocumentId !== reserved.id) throw fault('Fiscal stream ownership was lost.', 'FISCAL_STREAM_CONFLICT', 500);
      await tx.fiscalDocument.update({ where: { id: reserved.id }, data: { state: 'SUBMITTING', invoiceHash: document.invoiceHash, signedXml: document.signedXml, qrCode: document.qrCode } });
      await tx.fiscalSequence.update({ where: { id: sequenceId }, data: { lastCounter: reserved.counter, lastHash: document.invoiceHash, preparingDocumentId: null } });
      await tx.financeInvoice.update({ where: { id: input.id }, data: { zatcaInvoiceHash: document.invoiceHash, zatcaSignedXml: document.signedXml, zatcaQrCode: document.qrCode } });
    });
  };
  try {
    const result = await (reporting ? zatcaProvider.submitInvoiceForReporting({ ...payload, onPrepared: prepared }) : zatcaProvider.submitInvoiceForClearance({ ...payload, onPrepared: prepared }));
    // Compatibility with deterministic test providers. The real provider always calls the hook before HTTP.
    const document = await prisma.fiscalDocument.findUniqueOrThrow({ where: { id: reserved.id } });
    if (!document.invoiceHash && result.clearedInvoiceXml) await prepared({ uuid: result.uuid, invoiceHash: result.invoiceHash, previousInvoiceHash: result.previousInvoiceHash, qrCode: result.qrCode, signedXml: result.clearedInvoiceXml });
    if (!document.invoiceHash && !result.clearedInvoiceXml && result.status === 'REJECTED') {
      await withSerializableTransaction(async tx => {
        await tx.fiscalDocument.update({where:{id:reserved.id},data:{state:'PREPARATION_FAILED',counter:null,responseJson:JSON.stringify(result),lastError:result.rejectionReason || 'Local validation rejected before generation'}});
        await tx.fiscalSequence.updateMany({where:{id:sequenceId,preparingDocumentId:reserved.id},data:{preparingDocumentId:null}});
        await tx.financeInvoice.updateMany({where:{id:input.id,zatcaUuid:reserved.id},data:{icv:null}});
      });
      return result;
    }
    if (!document.invoiceHash && !result.clearedInvoiceXml) throw fault('Provider returned no durable generated artifacts.', 'FISCAL_PREPARATION_INVALID', 502);
    if (result.uuid !== reserved.id || (document.invoiceHash && result.invoiceHash !== document.invoiceHash)) throw fault('Gateway returned a different fiscal UUID.', 'FISCAL_ARTIFACT_MISMATCH', 502);
    await prisma.fiscalDocument.update({ where: { id: reserved.id }, data: { state: result.status === 'REJECTED' ? 'REJECTED' : 'ACCEPTED', responseJson: JSON.stringify(result) } });
    return result;
  } catch (error: any) {
    await withSerializableTransaction(async tx => {
      const document = await tx.fiscalDocument.findUniqueOrThrow({ where: { id: reserved.id } });
      const uncertain = Boolean(document.invoiceHash);
      await tx.fiscalDocument.update({ where: { id: reserved.id }, data: { state: uncertain ? 'UNCERTAIN' : 'PREPARATION_FAILED', counter: uncertain ? document.counter : null, lastError: String(error.message).slice(0, 2000) } });
      if (!uncertain) {
        await tx.fiscalSequence.updateMany({ where: { id: sequenceId, preparingDocumentId: reserved.id }, data: { preparingDocumentId: null } });
        await tx.financeInvoice.updateMany({where:{id:input.id,zatcaUuid:reserved.id},data:{icv:null}});
      }
    }).catch(() => { /* Durable PREPARING/SUBMITTING remains fail-closed if the database is unavailable. */ });
    const held = await prisma.fiscalDocument.findUnique({ where: { id: reserved.id }, select: { state: true } }).catch(() => null);
    if (held?.state === 'UNCERTAIN') throw fault('Transmission outcome is uncertain. Verify the stored UUID with the gateway before any further submission.', 'FISCAL_OUTCOME_UNCERTAIN');
    throw error;
  }
}

/** Recorded Finance attestation; this does not perform or claim an online gateway lookup. */
export async function reconcileFiscalDocument(documentId: string, decision: 'ACCEPTED' | 'REJECTED' | 'ABANDON_PREPARATION', evidenceReference: string, actor: any) {
  const { logAudit } = await import('../utils');
  if (typeof evidenceReference !== 'string' || evidenceReference.trim().length < 10 || evidenceReference.length > 4000) throw fault('A gateway evidence reference and verification note are required.', 'FISCAL_EVIDENCE_REQUIRED', 400);
  return withSerializableTransaction(async tx => {
    await tx.fiscalSequence.updateMany({ where: { id: sequenceId }, data: { id: sequenceId } });
    await tx.fiscalDocument.updateMany({ where: { id: documentId }, data: { id: documentId } });
    const document = await tx.fiscalDocument.findUnique({ where: { id: documentId } });
    if (!document) throw fault('Fiscal document not found.', 'FISCAL_DOCUMENT_NOT_FOUND', 404);
    if (!['PREPARING', 'SUBMITTING', 'UNCERTAIN'].includes(document.state)) throw fault('This document does not need manual reconciliation.', 'FISCAL_RECONCILIATION_CONFLICT');
    if (document.state !== 'UNCERTAIN' && Date.now() - document.updatedAt.getTime() < 60000) throw fault('The fiscal operation may still be running. Wait for its recovery window before attesting an outcome.', 'FISCAL_OPERATION_ACTIVE');
    const payload = JSON.parse(document.requestJson);
    if (decision === 'ABANDON_PREPARATION') {
      if (document.invoiceHash || document.signedXml) throw fault('Generated documents cannot be abandoned as untransmitted.', 'FISCAL_ALREADY_GENERATED');
      await tx.fiscalDocument.update({ where: { id: documentId }, data: { state: 'PREPARATION_FAILED', counter: null, lastError: evidenceReference } });
      await tx.fiscalSequence.updateMany({ where: { id: sequenceId, preparingDocumentId: documentId }, data: { preparingDocumentId: null } });
      await tx.financeInvoice.update({ where: { id: document.invoiceId }, data: { issuanceStatus: 'FAILED_RETRYABLE', issuanceClaimToken: null, icv: null } });
    } else {
      if (!document.counter || !document.invoiceHash || !document.signedXml || !document.qrCode) throw fault('No complete generated artifacts exist. Resolve preparation first.', 'FISCAL_ARTIFACTS_REQUIRED');
      const response = { uuid: document.id, invoiceHash: document.invoiceHash, previousInvoiceHash: document.previousHash, qrCode: document.qrCode,
        status: decision === 'REJECTED' ? 'REJECTED' : payload.invoiceSubtype === '0200000' ? 'REPORTED' : 'CLEARED',
        clearedInvoiceXml: document.signedXml, clearedAt: new Date().toISOString(), simulationMode: false,
        complianceStatus: 'MANUAL_FINANCE_ATTESTATION', manualAttestation: { actorId: actor.id, evidenceReference: evidenceReference.trim() } };
      await tx.fiscalDocument.update({ where: { id: documentId }, data: { state: decision, responseJson: JSON.stringify(response), lastError: null } });
      const invoice = await tx.financeInvoice.findUniqueOrThrow({where:{id:document.invoiceId},select:{isIssued:true}});
      await tx.financeInvoice.update({ where: { id: document.invoiceId }, data: { issuanceStatus: decision === 'ACCEPTED' ? (invoice.isIssued ? 'ISSUED' : 'SUBMITTED_ACCEPTED') : 'REJECTED', issuanceClaimToken: null,
        zatcaClearanceStatus: response.status, zatcaGatewayResponse: JSON.stringify(response), zatcaUuid: document.id,
        zatcaInvoiceHash: document.invoiceHash, zatcaPreviousInvoiceHash: document.previousHash, zatcaQrCode: document.qrCode, zatcaSignedXml: document.signedXml } });
    }
    if (decision !== 'ABANDON_PREPARATION') await tx.posSale.updateMany({where:{invoiceId:document.invoiceId},data:{zatcaReportingState:decision === 'ACCEPTED' ? 'REPORTED' : 'REJECTED',zatcaReportedAt:decision === 'ACCEPTED' ? new Date() : null,zatcaLastError:decision === 'ACCEPTED' ? null : evidenceReference.trim()}});
    await logAudit('FISCAL_MANUAL_RECONCILIATION', 'FiscalDocument', document.id, JSON.stringify({ decision, evidenceReference: evidenceReference.trim(), verification: 'Finance operator attestation; no automatic gateway lookup' }), actor, tx);
    return { documentId, invoiceId: document.invoiceId, decision, verification: 'FINANCE_OPERATOR_ATTESTATION' };
  });
}
