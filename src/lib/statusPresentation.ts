export type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'purple' | 'neutral';
export function statusTone(status: string): StatusTone {
  const key = status.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (['APPROVED', 'ACCEPTED', 'ACTIVE', 'PAID', 'COMPLETED', 'FULFILLED', 'DELIVERED', 'FULLY_RECEIVED', 'CLOSED_WON', 'POSTED', 'MATCHED'].includes(key)) return 'success';
  if (['REJECTED', 'FAILED', 'ERROR', 'CANCELLED', 'CANCELED', 'CLOSED_LOST', 'EXPIRED', 'INVALID'].includes(key)) return 'error';
  if (['PENDING', 'PENDING_APPROVAL', 'PENDING_REVIEW', 'OVERDUE', 'DISCREPANCY', 'DISCREPANCY_REVIEW', 'PARTIALLY_DISPATCHED', 'PARTIALLY_DELIVERED', 'PARTIALLY_FULFILLED', 'WAITING_PARTS', 'GRN_PENDING'].includes(key)) return 'warning';
  if (['SUBMITTED', 'IN_PROGRESS', 'ON_SOURCING', 'SOURCING', 'DISPATCHED', 'ASSIGNED', 'INVOICE_READY', 'INVOICED', 'PO_CREATED', 'ORDERED'].includes(key)) return 'info';
  return 'neutral';
}
export const statusLabel = (status: string) => status.replace(/_/g, ' ');
