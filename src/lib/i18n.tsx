import React, { createContext, useContext, useState, useEffect } from "react";

export type Language = "en" | "ar";

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  isRtl: boolean;
  t: (key: string, fallback?: string) => string;
  formatCurrency: (amount: number | string | null | undefined) => string;
}

const translations: Record<Language, Record<string, string>> = {
  en: {
    // Brand & App
    "app.title": "GCM Smart ERP",
    "app.subtitle": "Gulf Contracting & Manpower Co. (AMOAGC)",
    "app.tagline": "Saudi Enterprise ERP System - Yanbu Industrial City",

    // Navigation Groups
    "nav.overview": "Overview",
    "nav.sales_crm": "Sales & CRM",
    "nav.commercial": "Commercial & Contracts",
    "nav.operations": "Operations & Projects",
    "nav.resources": "Logistics & Resources",
    "nav.finance": "Finance & Accounting",
    "nav.system": "System Administration",

    // Navigation Items
    "nav.executive_dashboard": "Executive Dashboard",
    "nav.my_dashboard": "My Dashboard",
    "nav.clients": "Clients",
    "nav.vendors": "Vendors",
    "nav.rfqs": "Enquiries & RFQs",
    "nav.proposals": "Proposals Matrix",
    "nav.transactions": "Enterprise Quotes",
    "nav.contracts": "Contracts & Scope",
    "nav.projects": "Projects Control",
    "nav.manpower": "Manpower Logistics",
    "nav.fleet": "Heavy Fleet Logistics",
    "nav.procurement": "Procurement POs",
    "nav.materials": "Materials & Stock",
    "nav.payroll": "Payroll & Comp",
    "nav.finance_invoices": "Finance & Invoices",
    "nav.documents": "Scope Documents",
    "nav.reports": "System Reports",
    "nav.admin": "Master Admin Console",
    "nav.zatca": "ZATCA EGS Compliance",
    "nav.ai_copilot": "ERP AI Copilot",

    // Common UI Labels
    "common.search": "Search...",
    "common.actions": "Actions",
    "common.status": "Status",
    "common.code": "Code",
    "common.name": "Name",
    "common.date": "Date",
    "common.amount": "Amount",
    "common.total": "Total",
    "common.vat": "15% VAT",
    "common.save": "Save",
    "common.cancel": "Cancel",
    "common.delete": "Delete",
    "common.edit": "Edit",
    "common.view": "View",
    "common.refresh": "Refresh",
    "common.loading": "Loading...",
    "common.active_role": "Active Role",
    "common.sign_out": "Sign Out",
    "common.currency": "SR",
    "common.currency_name": "Saudi Riyal",
    "common.language_toggle": "العربية",

    // Financial & ZATCA
    "finance.ar": "Accounts Receivable",
    "finance.ap": "Accounts Payable",
    "finance.coa": "Chart of Accounts",
    "finance.gl": "General Ledger",
    "finance.jv": "Journal Voucher",
    "finance.zatca_phase2": "ZATCA Phase 2 Certified",
    "finance.csid_active": "Production CSID Active",
    "finance.cleared": "Cleared",
    "finance.unpaid": "Unpaid",
    "finance.paid": "Paid",
    "finance.draft": "Draft",
  },
  ar: {
    // Brand & App
    "app.title": "نظام جي سي إم الذكي",
    "app.subtitle": "شركة الخليج للمقاولات والقوى العاملة (AMOAGC)",
    "app.tagline": "نظام تخطيط الموارد المؤسسية للمملكة العربية السعودية - مدينة ينبع الصناعية",

    // Navigation Groups
    "nav.overview": "لوحة المعلومات العامة",
    "nav.sales_crm": "المبيعات وإدارة العملاء",
    "nav.commercial": "الشؤون التجارية والعقود",
    "nav.operations": "العمليات والمشاريع",
    "nav.resources": "اللوجستيات والموارد",
    "nav.finance": "المالية والحسابات والزكاة",
    "nav.system": "إدارة النظام والإعدادات",

    // Navigation Items
    "nav.executive_dashboard": "لوحة الإدارة التنفيذية",
    "nav.my_dashboard": "لوحة أعمالي",
    "nav.clients": "العملاء والشركاء",
    "nav.vendors": "الموردون المعتمدون",
    "nav.rfqs": "طلبات التسعير (RFQs)",
    "nav.proposals": "العروض الفنية والمالية",
    "nav.transactions": "عروض الأسعار المؤسسية",
    "nav.contracts": "العقود ونطاق العمل",
    "nav.projects": "مراقبة وإدارة المشاريع",
    "nav.manpower": "تشغيل القوى العاملة",
    "nav.fleet": "أسطول المعدات الثقيلة",
    "nav.procurement": "أوامر الشراء والمشتريات",
    "nav.materials": "المستودع ومخزون المواد",
    "nav.payroll": "الرواتب والأجور الشهرية",
    "nav.finance_invoices": "المالية وفواتير العملاء",
    "nav.documents": "مستندات المشاريع والمستودع",
    "nav.reports": "تقارير النظام والامتثال",
    "nav.admin": "لوحة التحكم الإدارية",
    "nav.zatca": "الربط والامتثال لهيئة الزكاة (ZATCA)",
    "nav.ai_copilot": "المساعد الذكي للمؤسسة",

    // Common UI Labels
    "common.search": "بحث شامل...",
    "common.actions": "الإجراءات",
    "common.status": "الحالة",
    "common.code": "الرمز",
    "common.name": "الاسم",
    "common.date": "التاريخ",
    "common.amount": "المبلغ",
    "common.total": "الإجمالي",
    "common.vat": "ضريبة القيمة المضافة 15%",
    "common.save": "حفظ",
    "common.cancel": "إلغاء",
    "common.delete": "حذف",
    "common.edit": "تعديل",
    "common.view": "عرض التفاصيل",
    "common.refresh": "تحديث",
    "common.loading": "جاري التحميل...",
    "common.active_role": "الدور الحالي",
    "common.sign_out": "تسجيل الخروج",
    "common.currency": "ر.س",
    "common.currency_name": "ريال سعودي",
    "common.language_toggle": "English",

    // Financial & ZATCA
    "finance.ar": "الذمم المدينة (العملاء)",
    "finance.ap": "الذمم الدائنة (الموردين)",
    "finance.coa": "شجرة الحسابات (COA)",
    "finance.gl": "دفتر الأستاذ العام",
    "finance.jv": "سند قيد يومية",
    "finance.zatca_phase2": "معتمد ومطابق للمرحلة الثانية للزكاة",
    "finance.csid_active": "شهادة التشفير CSID سارية",
    "finance.cleared": "معتمد ومفسوح",
    "finance.unpaid": "مستحق وغير مسدد",
    "finance.paid": "مسدد بالكامل",
    "finance.draft": "مسودة غير معتمدة",
  }
};

const LanguageContext = createContext<LanguageContextType>({
  language: "en",
  setLanguage: () => {},
  toggleLanguage: () => {},
  isRtl: false,
  t: (key) => key,
  formatCurrency: (amount) => `SR ${amount ?? 0}`
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    const saved = localStorage.getItem("gcm_erp_language");
    return (saved === "ar" || saved === "en") ? saved : "en";
  });

  const isRtl = language === "ar";

  useEffect(() => {
    localStorage.setItem("gcm_erp_language", language);
    document.documentElement.dir = isRtl ? "rtl" : "ltr";
    document.documentElement.lang = language;
    if (isRtl) {
      document.body.classList.add("font-arabic");
    } else {
      document.body.classList.remove("font-arabic");
    }
  }, [language, isRtl]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
  };

  const toggleLanguage = () => {
    setLanguageState((prev) => (prev === "en" ? "ar" : "en"));
  };

  const t = (key: string, fallback?: string): string => {
    return translations[language][key] || fallback || translations["en"][key] || key;
  };

  const formatCurrency = (amount: number | string | null | undefined): string => {
    if (amount === "Restricted" || amount === "restricted") {
      return language === "ar" ? "محظور" : "Restricted";
    }
    const num = Number(amount);
    if (isNaN(num)) return language === "ar" ? "0.00 ر.س" : "SR 0.00";

    const formatted = num.toLocaleString(language === "ar" ? "ar-SA" : "en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

    return language === "ar" ? `${formatted} ر.س` : `SR ${formatted}`;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, toggleLanguage, isRtl, t, formatCurrency }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);

export function formatCurrency(amount: number | string | null | undefined, lang: Language = "en"): string {
  if (amount === "Restricted" || amount === "restricted") {
    return lang === "ar" ? "محظور" : "Restricted";
  }
  const num = Number(amount);
  if (isNaN(num)) return lang === "ar" ? "0.00 ر.س" : "SR 0.00";

  const formatted = num.toLocaleString(lang === "ar" ? "ar-SA" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  return lang === "ar" ? `${formatted} ر.س` : `SR ${formatted}`;
}
