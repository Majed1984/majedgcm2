import { describe, it, expect } from "vitest";
import { translateTerm, formatCurrency } from "./i18n";
import { generateCode } from "./erp-engines";
import { resolveNotificationTargetRoute } from "./approvalRouting";

describe("Enterprise ERP UI & Engine Contracts", () => {
  it("translates core Projects Planning, Execution, Claims and ConfirmModal terms into Arabic", () => {
    expect(translateTerm("Plan & Schedule", "ar")).toBe("الخطة والجدول الزمني");
    expect(translateTerm("Execution & Readiness", "ar")).toBe("التنفيذ والجاهزية");
    expect(translateTerm("Claims Queue & Close-out", "ar")).toBe("قائمة المستخلصات والإغلاق");
    expect(translateTerm("Shared scope", "ar")).toBe("نطاق مشترك");
    expect(translateTerm("Download Official PDF", "ar")).toBe("تحميل ملف PDF الرسمي");
    expect(translateTerm("Vault Directory", "ar")).toBe("دليل المستندات");
  });

  it("formats masked and numeric currency cleanly across EN and AR", () => {
    expect(formatCurrency("Restricted", "en")).toBe("Restricted");
    expect(formatCurrency("Restricted", "ar")).toBe("محظور");
    expect(formatCurrency(1250.5, "en")).toContain("SAR");
    expect(formatCurrency(1250.5, "ar")).toContain("ر.س");
  });

  it("uses distinct numbering prefixes for StockTransfer (TRF) vs StockAdjustment (ADJ)", async () => {
    const transferCode = await generateCode("StockTransfer", "Inventory");
    const adjustmentCode = await generateCode("StockAdjustment", "Inventory");
    expect(transferCode.startsWith("TRF-")).toBe(true);
    expect(adjustmentCode.startsWith("ADJ-")).toBe(true);
  });

  it("prioritizes specific entity IDs before keyword fallback in notification deep-links", () => {
    expect(
      resolveNotificationTargetRoute({
        title: "Proposal PROP-2026-001",
        message: "Approved proposal",
        proposalId: "prop-123",
      })
    ).toBe("/proposals/prop-123");

    expect(
      resolveNotificationTargetRoute({
        title: "Contract scope alert",
        message: "Check project controls",
        projectId: "prj-456",
      })
    ).toBe("/projects/prj-456");
  });
});
