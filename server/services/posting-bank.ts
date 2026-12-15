// A missing selection is a general cash posting. A supplied bank must never
// silently fall back to another ledger or currency.
export async function postingBank(tx: any, raw: unknown) {
  if (raw == null || raw === "") return null;
  const id = typeof raw === "string" ? raw.trim() : "";
  const bank = id && await tx.bankAccount.findUnique({
    where: { id }, include: { glAccount: true }
  });
  if (!bank || !bank.isActive) {
    throw Object.assign(new Error("Select an active bank account."), {httpStatus:400, code:"INVALID_BANK_ACCOUNT"});
  }
  const account = bank.glAccount;
  if (bank.currency !== "SAR" || !account?.isActive || account.currency !== "SAR" ||
      account.type !== "ASSET" || ["1200","1050"].includes(account.code)) {
    throw Object.assign(new Error("Configure an active SAR bank ledger for this account before posting."), {
      httpStatus:409, code:"INVALID_BANK_LEDGER"
    });
  }
  return bank;
}
