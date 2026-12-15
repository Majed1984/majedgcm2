import { expect, it } from "vitest";
import { X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { calculateSaudiEosb, isSaudiWorker } from "./services/saudi-payroll-engine";
import { extractX509CertDetails } from "./modules/zatca/zatca-qr-tlv.service";

it("uses the reviewed national flag and falls back only when missing", () => {
  expect(isSaudiWorker(false, "Saudi")).toBe(false);
  expect(isSaudiWorker(true, null)).toBe(true);
  expect(isSaudiWorker(null, "KSA")).toBe(true);
});

it("rejects invalid service dates instead of returning non-finite benefits", () => {
  expect(() => calculateSaudiEosb({ monthlyWageBase: 5000, hireDate: "invalid" })).toThrow(/date/);
  expect(() => calculateSaudiEosb({ monthlyWageBase: 5000, asOfDate: new Date(NaN) })).toThrow(/date/);
});

it("extracts the entire X509 signature when it contains a BIT STRING marker", () => {
  // Use a bundled RSA root whose signature length is known from the modulus.
  for (const pem of rootCertificates) {
    const cert = new X509Certificate(pem);
    if (cert.publicKey.asymmetricKeyType !== "rsa" || !cert.verify(cert.publicKey)) continue;
    const signature = cert.raw.subarray(-cert.publicKey.asymmetricKeyDetails!.modulusLength! / 8);
    if (!signature.includes(3)) continue;
    const result = extractX509CertDetails(pem);
    expect(result.signatureBytes).toEqual(signature);
    expect(result.publicKeyDer).toEqual(cert.publicKey.export({ type: "spki", format: "der" }));
    return;
  }
  throw Error("No suitable bundled certificate");
});
