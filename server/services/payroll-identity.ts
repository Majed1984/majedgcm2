import {createHash} from "node:crypto";

// Bind approval to the destination without duplicating account numbers in payroll responses.
export function paymentIdentity(worker: {id:string; iban?:string|null; iqama_number?:string|null; full_name?:string|null; first_name?:string|null; last_name?:string|null}) {
  return createHash("sha256").update(JSON.stringify([
    worker.id, worker.iban?.toUpperCase().replace(/\s+/g,"") || "", worker.iqama_number?.trim() || "",
    worker.full_name || [worker.first_name,worker.last_name].join(" "),
  ])).digest("hex");
}

export function validSaudiIban(value:string) {
  if (!/^SA\d{22}$/.test(value)) return false;
  let remainder = 0;
  for (const digit of value.slice(4) + "2810" + value.slice(2,4)) remainder = (remainder*10+Number(digit))%97;
  return remainder === 1;
}
