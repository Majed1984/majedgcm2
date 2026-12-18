import { expect, it } from "vitest";
import { formatSar } from "../src/lib/money";

it("distinguishes missing or invalid amounts from zero", () => {
  for (const amount of [null, undefined, "", "  ", NaN, Infinity, "abc"]) {
    expect(formatSar(amount)).toBe("—");
  }
  expect(formatSar(0)).toBe("SAR 0.00");
});

it("formats project amounts with Latin digits and two decimal places in both languages", () => {
  for (const lang of ["en", "ar"]) {
    expect(formatSar("1234.5", lang)).toBe("SAR 1,234.50");
    // Arabic Intl output may place a directional mark before the minus sign.
    expect(formatSar(-12.346, lang)).toMatch(/^SAR [\u200e\u061c]?-12\.35$/);
  }
});
