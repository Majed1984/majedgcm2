type WorkClaim = { requestType:string; amount:number; currentWorkVal:number };

// Advances and retention releases settle cash. Only work consumes the contract ceiling.
// Manual claims store gross in amount. Quantity and IPC claims store net in amount.
export function grossWorkTotal(claims: WorkClaim[]) {
  return claims.reduce((total, row) => {
    if (["ADVANCE_PAYMENT", "RETENTION_RELEASE"].includes(row.requestType)) return total;
    return total + Math.round((row.currentWorkVal || row.amount) * 100);
  }, 0) / 100;
}
