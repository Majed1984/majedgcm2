import { localizedText, type TranslationSnapshot } from "./localizedText";
import React, { createContext, useContext, useState, useEffect } from "react";

export type Language = "en" | "ar";

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  toggleLanguage: () => void;
  isRtl: boolean;
  t: (key: string, fallback?: string) => string;
  tTerm: (term: string) => string;
  formatCurrency: (amount: number | string | null | undefined) => string;
}

// Comprehensive Business Terms Dictionary for Arabic Localization
export const ARABIC_TERMS: Record<string, string> = {
  "Fiscal documents requiring recovery": "مستندات ضريبية تتطلب الاستعادة",
  "No unresolved documents found.": "لا توجد مستندات معلقة للمعالجة.",
  "Select verified outcome...": "اختر النتيجة التي تم التحقق منها...",
  "Gateway acceptance verified by Finance": "تحققت الإدارة المالية من قبول المنصة",
  "Definitive gateway rejection verified by Finance": "تحققت الإدارة المالية من الرفض النهائي للمنصة",
  "Abandon incomplete preparation (no transmission)": "إلغاء الإعداد غير المكتمل (لم يتم الإرسال)",
  "Record Finance Attestation": "تسجيل إقرار الإدارة المالية",
  "Edit Assignment Notes": "تعديل ملاحظات التكليف",
  "Save Assignment Notes": "حفظ ملاحظات التكليف",
  "Finalize Verified Reconciliation": "اعتماد التسوية التي تم التحقق منها",
  "Enter signed statement movements: deposits positive, withdrawals negative. Every line must match a posted bank journal.": "أدخل حركات كشف الحساب بإشارتها: الإيداعات موجبة والسحوبات سالبة. يجب مطابقة كل سطر بقيد بنكي مرحّل.",
  "Add statement line": "إضافة سطر إلى كشف الحساب",
  "Statement description": "وصف حركة كشف الحساب",
  "Signed amount": "المبلغ بإشارته",
  "Posted journal code": "رمز القيد المرحّل",
  "Match journal": "مطابقة القيد",
  "Unmatch": "إلغاء المطابقة",
  "Optional evidenced adjustment...": "تسوية اختيارية مدعومة بمستند...",
  "Verified bank fee": "رسوم بنكية تم التحقق منها",
  "Verified bank interest": "فوائد بنكية تم التحقق منها",
  "Statement / verification reference": "مرجع كشف الحساب / التحقق",
  "Approve & Post Adjustment": "اعتماد وترحيل التسوية",
  "Load more crew members": "تحميل المزيد من أفراد الفريق",
  "Record date from": "تاريخ السجل من",
  "Record date to": "تاريخ السجل إلى",
  "Apply record dates": "تطبيق تواريخ السجلات",
  "Create an active warehouse in Materials before receiving stock.": "أنشئ مستودعًا نشطًا في وحدة المواد قبل استلام المخزون.",
  "Direct to site: central stock is not updated.": "تسليم مباشر للموقع: لا يتم تحديث المخزون المركزي.",

  "Company employee registry": "سجل موظفي الشركة",
  "Manage company-employed office, administration and engineering staff here. Manpower supply, freelance and hourly workforce records remain in the separate Manpower workspace.": "إدارة موظفي الشركة الإداريين والمهندسين. تبقى سجلات العمالة المستقلة وبالساعة في مساحة تشغيل القوى العاملة المنفصلة.",
  "The company-employee classification is assigned by this HR registration flow. Portal accounts are managed separately under Contracts & Portal Access.": "يُصنف المسجلون هنا كموظفي شركة. تُدار حسابات الدخول من قسم عقود الموظفين والوصول للبوابة.",
  "Show archived": "عرض المؤرشفين",
  "Refresh records": "تحديث السجلات",
  "Search name, code or job title": "البحث بالاسم أو الرمز أو المسمى الوظيفي",
  "Job / status": "الوظيفة والحالة",
  "No matching records.": "لا توجد سجلات مطابقة.",
  "First name": "الاسم الأول",
  "Last name": "اسم العائلة",
  "Employment start date": "تاريخ بدء العمل",
  "Monthly basic salary": "الراتب الأساسي الشهري",
  "Housing allowance": "بدل السكن",
  "Transport allowance": "بدل النقل",
  "Other allowances": "البدلات الأخرى",
  "Annual leave balance (days)": "رصيد الإجازة السنوية بالأيام",
  "Company HR & Employee Services": "الموارد البشرية وخدمات الموظفين",
  "Company employees, leave, statutory payroll, contracts and self-service.": "موظفو الشركة والإجازات والرواتب النظامية والعقود والخدمة الذاتية.",
  "HR Workspace": "مساحة الموارد البشرية",
  "HR & Employee Portal": "الموارد البشرية وبوابة الموظف",
  "Refresh HR Data": "تحديث بيانات الموارد البشرية",
  "Company Employees": "موظفو الشركة",
  "Personnel Review Queue": "قائمة مراجعة تصنيف الأفراد",
  "Employee Self-Service Portal": "الخدمة الذاتية للموظف",
  "Leave & Vacation Salary": "الإجازات ومستحقاتها",
  "Statutory Payroll: GOSI & EOSB": "الرواتب النظامية والتأمينات ونهاية الخدمة",
  "Loans, Advances & Penalties": "القروض والسلف والجزاءات",
  "HR Contracts & Portal Access": "عقود الموظفين والوصول للبوابة",
  "Employee Profile Not Linked": "ملف الموظف غير مرتبط",
  "Operational Metrics": "مؤشرات التشغيل",
  "Quick Workflows": "إجراءات سريعة",
  "Company administrative staff and engineers": "الموظفون الإداريون والمهندسون بالشركة",
  "Personnel Awaiting HR Review": "أفراد بانتظار مراجعة الموارد البشرية",
  "Classification required before new operations": "يلزم التصنيف قبل العمليات الجديدة",
  "Payroll-Ready Records": "سجلات جاهزة للرواتب",
  "Awaiting payroll batch": "بانتظار دفعة الرواتب",
  "Payroll Batches Pending": "دفعات رواتب معلقة",
  "Draft status batches": "دفعات في حالة مسودة",
  "Payslips Pending": "قسائم رواتب معلقة",
  "Individual records": "سجلات فردية",
  "Advances Logged": "السلف المسجلة",
  "Worker advances YTD": "سلف العمال منذ بداية العام",
  "Deductions Logged": "الخصومات المسجلة",
  "Standard deductions YTD": "الخصومات منذ بداية العام",
  "Manpower": "القوى العاملة",
  "Equipment": "المعدات",
  "Material": "المواد",
  "Other": "أخرى",
  "Enquiry Type:": "نوع الاستفسار:",
  "Counts cover all enquiries matching the active filters.": "تشمل الأعداد جميع الاستفسارات المطابقة للفلاتر المحددة.",
  "Personnel & Timesheets": "الأفراد وسجلات الدوام",
  "Assign project personnel": "تعيين أفراد المشروع",
  "Assign to project": "تعيين في المشروع",
  "Person": "الشخص",
  "Search by name or code": "البحث بالاسم أو الرمز",
  "Assignment start": "بداية التعيين",
  "Assignment end (optional)": "نهاية التعيين (اختياري)",
  "Work date": "تاريخ العمل",
  "Assigned workers and employees": "العمال والموظفون المعينون",
  "Submit selected timesheets": "إرسال سجلات الدوام المحددة",
  "Regular hours": "الساعات العادية",
  "Overtime hours": "الساعات الإضافية",
  "Work notes": "ملاحظات العمل",
  "Fulfilment workflow": "مسار تنفيذ الطلب",
  "Department-linked — send to responsible module": "مرتبط بالقسم — إرسال إلى الوحدة المسؤولة",
  "Independent — project manager approves and fulfils": "مستقل — اعتماد وتنفيذ مدير المشروع",
  "Approve project request": "اعتماد طلب المشروع",
  "Record project fulfilment": "تسجيل تنفيذ طلب المشروع",
  "Supporting reference": "المرجع الداعم",
  "Create independent project request": "إنشاء طلب مشروع مستقل",
  "Request owner:": "مسؤول الطلب:",
  "Source Direction": "اتجاه الاستفسار",
  "Enquiry Type": "نوع الاستفسار",
  "Enquiry Type *": "نوع الاستفسار *",
  "Project Discipline *": "تخصص المشروع *",
  "Select enquiry type": "اختر نوع الاستفسار",
  "Select project discipline": "اختر تخصص المشروع",
  "All enquiry types": "جميع أنواع الاستفسارات",
  "Electrical": "كهرباء",
  "Civil": "مدني",
  "Mechanical": "ميكانيكا",
  "Instrumentation & Control": "أجهزة وتحكم",
  "MEP": "أعمال ميكانيكية وكهربائية وصحية",
  "Infrastructure": "بنية تحتية",
  "Multidiscipline": "متعدد التخصصات",
  "Unclassified": "غير مصنف",
  "Latest Payroll Batch": "أحدث دفعة رواتب",
  "No payroll batches recorded": "لا توجد دفعات رواتب مسجلة",
  "Register Company Employee": "تسجيل موظف بالشركة",
  "Review Personnel Classification": "مراجعة تصنيف الأفراد",
  "Prepare Company Monthly Salaries": "إعداد رواتب موظفي الشركة الشهرية",
  "Queue HR Adjustment": "إضافة تسوية للموارد البشرية",
  "Document Access Expiring": "صلاحية وصول مستندات قاربت الانتهاء",
  "Document Access Expired": "صلاحية وصول مستندات منتهية",
  "Registered Documents": "المستندات المسجلة",
  // Navigation & Breadcrumbs
  "ERP": "الرئيسية",
  "Commercial & Sales": "الشؤون التجارية والمبيعات",
  "Operations & Projects": "العمليات والمشاريع",
  "Logistics & Resources": "اللوجستيات والموارد",
  "Logistics & Supply Chain": "اللوجستيات وسلسلة الإمداد",
  "Logistics & HR": "الموارد البشرية وتشغيل العمالة",
  "Finance & Compliance": "المالية والامتثال والزكاة",
  "Finance & Invoices": "المالية وفواتير العملاء",
  "System & Governance": "إدارة النظام والحوكمة",
  "Executive & Governance": "الإدارة التنفيذية والحوكمة",
  "Executive Dashboard": "لوحة الإدارة التنفيذية",
  "Executive Command Dashboard": "لوحة القيادة التنفيذية",
  "Personal Workspace": "مساحة العمل الشخصية",
  "My Dashboard": "لوحة أعمالي",
  "Clients": "العملاء والشركاء",
  "Vendors": "الموردون المعتمدون",
  "Enquiries & RFQs": "طلبات التسعير (RFQs)",
  "RFQs & Enquiries": "طلبات التسعير والاستفسارات",
  "Proposals Matrix": "مصفوفة العروض الفنية والمالية",
  "Enterprise Quotes": "عروض الأسعار المؤسسية",
  "Contracts & Scope": "العقود ونطاق العمل",
  "Projects Control": "مراقبة وإدارة المشاريع",
  "Manpower Logistics": "تشغيل القوى العاملة",
  "Fleet & Heavy Machinery": "الأسطول والمعدات الثقيلة",
  "Heavy Fleet Logistics": "لوجستيات الأسطول والمعدات",
  "Procurement POs": "أوامر الشراء والمشتريات",
  "Procurement & Purchase Orders": "المشتريات وأوامر الشراء",
  "Materials & Stock": "المستودع ومخزون المواد",
  "Materials & Stock Inventory": "المواد ومخزون المستودعات",
  "Payroll & Comp": "الرواتب والتعويضات",
  "Payroll & Compensation": "الرواتب والأجور الشهرية",
  "Financial Hub & ZATCA Invoicing": "المركز المالي وفواتير الزكاة",
  "Scope Documents & Digital Vault": "وثائق النطاق والمستودع الرقمي",
  "Executive Reports & BI Analytics": "التقارير التنفيذية والتحليلات",
  "Master Admin Console": "لوحة التحكم الإدارية الرئيسية",
  "SOCPA Statutory Audit Trail": "سجل التدقيق النظامي (SOCPA)",
  "ERP AI Copilot & Advisory": "المساعد الذكي للمؤسسة والاستشارات",
  "ZATCA EGS Compliance": "الامتثال لمنظومة الزكاة (فاتورة)",
  "Pipeline Simulator & UAT": "محاكي دورة العمليات والفحص (UAT)",
  "Operational Scope Routing Matrix": "مصفوفة توجيه وتوزيع نطاق العمل التشغيلي",
  "Dispatched Functional Scopes": "الحزم التشغيلية الموجهة للأقسام",
  "Dispatch New Scope": "توجيه حزمة نطاق جديدة",
  "Apply Standard Yanbu Industrial Split": "تطبيق التوزيع المعياري لمشاريع ينبع الصناعية (40/25/20/15)",
  "Raise Manpower Requisition": "إصدار طلب احتياج قوى عاملة",
  "Mobilize Heavy Fleet Asset": "تخصيص وتشغيل معدات ثقيلة",
  "Draft Materials PO": "إصدار أمر شراء مواد (PO)",
  "Baseline Project WBS": "تدشين خطة المشروع وهيكل WBS",
  "Over-allocation Warning": "تحذير: تجاوز الميزانية الإجمالية للعقد",

  // Statuses (StatusBadge Dictionary)
  "DRAFT": "مسودة",
  "PENDING": "قيد الانتظار",
  "PENDING_APPROVAL": "قيد الاعتماد",
  "PENDING APPROVAL": "قيد الاعتماد",
  "PENDING_REVIEW": "قيد المراجعة",
  "PENDING REVIEW": "قيد المراجعة",
  "UNDER_REVIEW": "تحت المراجعة",
  "APPROVED": "معتمد",
  "REJECTED": "مرفوض",
  "ACTIVE": "نشط",
  "INACTIVE": "غير نشط",
  "ORDERED": "تم إصدار الطلب",
  "DISPATCHED": "تم الإرسال للمورد",
  "TRANSFERRED": "تم النقل لموقع آخر",
  "Transferred": "تم النقل",
  "POSTED": "مرحّل محاسبياً",
  "RECORDED": "مسجّل",
  "GRN_PENDING": "بانتظار الاستلام (GRN)",
  "FULLY_RECEIVED": "مستلم بالكامل",
  "RECEIVED": "مستلم",
  "CLOSED": "مغلق",
  "CANCELLED": "ملغي",
  "CANCELED": "ملغي",
  "PAID": "مسدد بالكامل",
  "UNPAID": "غير مسدد",
  "PARTIAL": "مسدد جزئياً",
  "OVERDUE": "متأخر عن السداد",
  "INVOICED": "مفوتر" ,
  "SUBMITTED": "مقدم للعميل",
  "WON": "فوز بالعقد",
  "LOST": "خسارة العرض",
  "ON_HOLD": "معلق مؤقتاً",
  "ON HOLD": "معلق مؤقتاً",
  "COMPLETED": "مكتمل",
  "IN_PROGRESS": "قيد التنفيذ",
  "IN PROGRESS": "قيد التنفيذ",
  "VERIFIED": "تم التحقق",
  "SETTLED": "تمت التسوية",
  "CLEARED": "معتمد ومفسوح",
  "MOBILIZED": "تم التوجيه للموقع",
  "AVAILABLE": "متاح في الساحة",
  "MAINTENANCE": "تحت الصيانة",
  "BREAKDOWN": "عطل طارئ",
  "RETURNED": "تم الإرجاع",
  "ARCHIVED": "مؤرشف",
  "LOW STOCK": "تحذير نقص المخزون",
  "LOW_STOCK": "تحذير نقص المخزون",
  "IN STOCK": "متوفر في المستودع",
  "IN_STOCK": "متوفر في المستودع",
  "OUT OF STOCK": "نفد من المستودع",
  "OUT_OF_STOCK": "نفد من المستودع",
  "DEPLETED": "مستنفد",
  "WPS READY": "مطابق لحماية الأجور (WPS)",
  "WPS_READY": "مطابق لحماية الأجور (WPS)",
  "IBAN INCOMPLETE": "الآيبان غير مكتمل",
  "IBAN_INCOMPLETE": "الآيبان غير مكتمل",
  "CRITICAL": "حرج",
  "HIGH": "عالي",
  "MEDIUM": "متوسط",
  "LOW": "منخفض",
  "CONFIDENTIAL": "سري",
  "INTERNAL": "داخلي",
  "PUBLIC": "عام",
  "Restricted": "محظور",

  // Workflow Steppers Labels & Stages
  "Client Directory": "دليل العملاء",
  "Contact Information": "بيانات الاتصال",
  "Credit & Commercial Terms": "الائتمان والشروط التجارية",
  "Active Contract Linkage": "ربط العقود النشطة",
  "Intake & Scope Specification": "استلام وتحديد النطاق",
  "Estimation & BoQ Costing": "التقدير وتسعير جدول الكميات",
  "Commercial Review & Pricing": "المراجعة التجارية والتسعير",
  "Client Submission": "التقديم للعميل",
  "Proposal Formulation": "صياغة العرض",
  "Technical & Legal Scope": "النطاق الفني والقانوني",
  "DOA Executive Review": "اعتماد الصلاحيات التنفيذية",
  "Formal Submission": "التقديم الرسمي",
  "Draft Agreement": "مسودة الاتفاقية",
  "Legal Scope & Clauses": "النطاق القانوني والبنود",
  "Executive Sign-off": "توقيع الإدارة التنفيذية",
  "Active Operations Handover": "التسليم للعمليات",
  "Project Charter & Setup": "ميثاق وتأسيس المشروع",
  "WBS Milestones & Scope": "معالم WBS والنطاق",
  "Site Mobilization": "تجهيز الموقع والتشغيل",
  "Execution & Progress Tracking": "التنفيذ ومتابعة الإنجاز",
  "Handover & Final Settlement": "التسليم والتسوية الختامية",
  "Demand Planning": "تخطيط الاحتياج",
  "Worker Deployment": "توجيه العمالة",
  "Timesheets & Attendance": "بطاقات الوقت والحضور",
  "Payroll & SIF Allocation": "الرواتب وحماية الأجور",
  "Operations & Action Center": "مركز العمليات والإجراءات",
  "Fleet Asset Registry": "سجل أصول الأسطول",
  "Project & Rental Mobilization": "توجيه المعدات والتأجير",
  "Daily Usage & Fuel Logs": "سجلات الاستخدام والوقود",
  "Preventive & Breakdown Maintenance": "الصيانة الوقائية والطارئة",
  "Draft PO & BoQ Lines": "مسودة أمر الشراء والبنود",
  "Executive DOA Approval": "اعتماد الصلاحيات التنفيذية",
  "Supplier Dispatch": "إرسال أمر الشراء للمورد",
  "Site Goods Receipt (GRN)": "استلام البضائع بالموقع GRN",
  "3-Way Invoice Matching & AP": "المطابقة الثلاثية وحسابات الموردين",
  "Material Catalog & Registry": "دليل المواد وسجل الأصناف",
  "GRN Warehouse Intake": "استلام المستودع وسندات الإدخال",
  "Project Dispatch & Reservation": "صرف وحجز المواد للمشاريع",
  "Stock Levels & Yard Reconciliation": "أرصدة المخزون وجرد الساحة",
  "Timesheet Compilation": "تجميع بطاقات الحضور",
  "Executive DOA Review": "مراجعة واعتماد الصلاحيات",
  "Individual Payslips": "مسيرات الرواتب الفردية",
  "Bank WPS SIF Export": "تصدير ملف حماية الأجور البنكي",
  "Milestone Claims & Unbilled Scope": "مطالبات المستخلصات والنطاق غير المفوتر",
  "Tax Invoices & ZATCA Clearance": "الفواتير الضريبية واعتماد الزكاة",
  "Subcontractor & Vendor AP": "حسابات المقاولين والموردين",
  "General Ledger & Chart of Accounts": "دفتر الأستاذ وشجرة الحسابات",
  "Statutory Audit & VAT Reports": "المراجعة النظامية وإقرارات الضريبة",
  "Document Directory": "دليل المستندات",
  "Secure Document Upload": "رفع المستندات الآمن",
  "Compliance Audit & Access": "التدقيق النظامي والتحقق",
  "Select Domain Category": "تحديد فئة التقرير",
  "Filter & Parameterize": "التصفية وتحديد المعايير",
  "Generate & Export Ledger": "إنشاء وتصدير السجل",
  "User Directory & RBAC": "دليل المستخدمين وصلاحيات RBAC",
  "Document Numbering Sequence Engines": "محركات ترقيم المستندات",
  "Document Numbering Engines": "محركات ترقيم المستندات",
  "ZATCA EGS Compliance Telemetry": "مؤشرات الامتثال لهيئة الزكاة",
  "ZATCA EGS Telemetry": "مؤشرات الامتثال لهيئة الزكاة",
  "System Settings & Configuration": "إعدادات وتكوين النظام",
  "System Settings": "إعدادات النظام",
  "Commercial Pipeline": "المسار التجاري",
  "Active Contracts": "العقود النشطة",
  "Project Execution": "تنفيذ المشاريع",
  "Manpower & Fleet": "القوى العاملة والأسطول",
  "Procurement & Stock": "المشتريات والمخزون",
  "Finance, ZATCA & GL": "المالية والزكاة ودفتر الأستاذ",
  "Role Overview & KPIs": "نظرة عامة على الدور والمؤشرات",
  "My Assigned Action Tasks": "المهام المسندة إلي",
  "Department Workflow Queue": "قائمة تدفق أعمال القسم",
  "Operational Alerts & SLA Warnings": "التنبيهات التشغيلية وتحذيرات SLA",
  "Invoice Formulation & BoQ": "صياغة الفاتورة وجدول الكميات",
  "Issuance & GL Double-Entry": "الإصدار والقيد المزدوج للأستاذ",
  "ZATCA Clearance & QR": "الفسح من الزكاة والرمز المشفر",
  "Payment Collection & Settlement": "تحصيل المدفوعات والتسوية",
  "Audit Trail & Cancellation Control": "سجل التدقيق وضبط الإلغاء",

  // Workflow Steppers Subtitles & Details
  "Depository & Revisions": "المستودع والإصدارات",
  "Secure File Ingestion": "الإدخال الآمن للملفات",
  "Regulatory & Integrity Check": "الفحص التنظيمي وسلامة البيانات",
  "Vault Depository": "مستودع الوثائق المشفر",
  "Ingestion & Entity Linking": "إدخال الوثيقة والربط بالنظام",
  "Cryptographic Verification": "التحقق الرقمي المشفر",
  "Real-time Records Loaded": "تم تحميل السجلات المباشرة",
  "Synchronizing Records": "مزامنة السجلات الحالية",
  "Enterprise Governance": "حوكمة المؤسسة والامتثال",
  "Phase 2 Clearance & CSID": "فسح المرحلة الثانية وشهادة CSID",
  "Position Scorecard & Metrics": "بطاقة أداء المنصب والمقاييس",
  "Action Queue": "قائمة الإجراءات المطلوبة",
  "Approvals Needed": "موافقات قيد الاعتماد",
  "RFQs, Costing & Quotes": "طلبات التسعير والتكاليف والعروض",
  "Binding Scope & Terms": "النطاق الملزم والشروط",
  "Milestones & Progress": "المعالم ونسب الإنجاز",
  "POs & Inventory": "أوامر الشراء والمخزون",
  "Invoicing & Books": "الفوترة ودفاتر الحسابات",
  "Line Verification": "التحقق من بنود الفاتورة",
  "Tax Invoice Issuance": "إصدار الفاتورة الضريبية",
  "ZATCA Phase 2 Telemetry": "مؤشرات المرحلة الثانية للزكاة",
  "Payment Settle": "تسوية المدفوعات",
  "Immutable Trail": "سجل التدقيق غير القابل للتعديل",

  // Common Table Headers & Labels
  "Code": "الرمز",
  "Name": "الاسم",
  "Client": "العميل",
  "Vendor": "المورد",
  "Project": "المشروع",
  "Amount": "المبلغ",
  "Total": "الإجمالي",
  "VAT": "ضريبة القيمة المضافة",
  "Status": "الحالة",
  "Actions": "الإجراءات",
  "Date": "التاريخ",
  "Hours": "الساعات",
  "Balance": "الرصيد",
  "Unit Price": "سعر الوحدة",
  "Details": "التفاصيل",
  "Review": "مراجعة",
  "Approve": "اعتماد",
  "Reject": "رفض",
  "Download": "تنزيل",
  "Export": "تصدير",
  "Print": "طباعة",
  "Receive Intake": "استلام وتوريد",
  "Issue Outtake": "صرف وتوجيه",
  "Save": "حفظ",
  "Cancel": "إلغاء",
  "Edit": "تعديل",
  "Delete": "حذف",
  "Search": "بحث",
  "Reload": "إعادة تحميل",
  "Active": "الحالي",
  "Done": "مكتمل",
  "Step": "خطوة",
  "Steps Complete": "خطوات مكتملة",
  "vs last month": "مقارنة بالشهر الماضي",
  "vs last year": "مقارنة بالعام الماضي",
  "No records found": "لا توجد سجلات مطابقة",
  "No matching records found.": "لا توجد سجلات مطابقة.",
  "Previous": "السابق",
  "Next": "التالي",

  // SummaryCard Titles
  "Total System Events": "إجمالي أحداث النظام",
  "Financial & GL Mutations": "الحركات المالية ودفتر الأستاذ",
  "Security & Session Events": "أحداث الأمان والجلسات",
  "Workflow State Transitions": "تحولات حالات العمليات",
  "Total Vaulted Files": "إجمالي الوثائق المحفوظة",
  "Commercial Contracts & BoQs": "العقود التجارية وجداول الكميات",
  "Site Drawings & Specs": "مخططات ومواصفات المواقع",
  "Compliance & Expiring Docs": "وثائق الامتثال والوثائق المنتهية",
  "Generated Reports YTD": "التقارير المنشأة منذ بداية العام",
  "Financial & ZATCA Exports": "صادرات المالية وهيئة الزكاة",
  "Logistics & Resource Audits": "عمليات تدقيق اللوجستيات والموارد",
  "Statutory Compliance Checks": "فحوصات الامتثال النظامي",
  "Active User Accounts": "حسابات المستخدمين النشطة",
  "Configured Security Roles": "الأدوار الأمنية المعرفة",
  "Active Sequence Engines": "محركات الترقيم النشطة",
  "Connected Modules": "الوحدات المتصلة",
  "Operational Context": "السياق التشغيلي",
  "Model Engine": "محرك الذكاء الاصطناعي",
  "Session Status": "حالة الجلسة",
  "Invoice Status": "حالة الفاتورة",
  "Net Subtotal (Ex-VAT)": "المجموع الصافي (قبل الضريبة)",
  "Standard 15% KSA VAT": "ضريبة القيمة المضافة 15%",
  "Gross Total Payable": "المبلغ الإجمالي المستحق",
  "Gross Invoiced Revenue": "إجمالي الإيرادات المفوترة",
  "Net Cash Collected": "صافي النقد المحصل",
  "Total Outstanding AR": "إجمالي الذمم المدينة المستحقة",
  "Output VAT (15% KSA)": "ضريبة المخرجات (15%)",

  // Enterprise Roles (RBAC)
  "Admin": "مدير النظام",
  "System Admin": "مسؤول النظام العام",
  "MD / Executive Director": "المدير التنفيذي / العضو المنتدب",
  "Executive Director": "المدير التنفيذي",
  "Finance Manager": "المدير المالي",
  "HR / Payroll": "مدير الموارد البشرية والرواتب",
  "Procurement": "المشتريات",
  "Procurement Manager": "مدير المشتريات",
  "Fleet Manager": "مدير الأسطول والمعدات",
  "Manpower Lead": "مسؤول القوى العاملة",
  "Manpower Manager": "مدير القوى العاملة",
  "Sales Manager": "مدير المبيعات",
  "Salesperson": "مسؤول المبيعات",
  "Team Lead": "قائد الفريق",
  "Project Manager": "مدير المشاريع",
  "Supervisor": "مشرف الموقع",
  "Collector": "مسؤول التحصيل",
  "Document Controller": "مراقب الوثائق",
  "Reports User": "محلل التقارير",
  "Viewer": "مشاهد / مدقق",

  // Value Chain Process Ribbon
  "Value Chain:": "سلسلة القيمة:",
  "Value Chain": "سلسلة القيمة",
  "1. CRM & Partners": "1. إدارة العملاء والشركاء",
  "2. Enquiries & Sourcing": "2. الاستفسارات وطلبات التسعير",
  "3. Costing & Proposals": "3. التكاليف والعروض الفنية والمالية",
  "4. Contracts & Scope": "4. العقود ونطاق العمل",
  "5. Execution (Projects, Manpower & Fleet)": "5. التنفيذ (المشاريع، العمالة والأسطول)",
  "6. Procurement, Billing, ZATCA & GL": "6. المشتريات، الفوترة، الزكاة والأستاذ العام",

  // Standard Action Triggers & Buttons
  "+ New Client": "+ إضافة عميل",
  "New Client": "عميل جديد",
  "+ Register Equipment": "+ تسجيل معدة جديدة",
  "Register Equipment": "تسجيل معدة جديدة",
  "+ Mobilize Asset": "+ توجيه وتسكين أصل",
  "Mobilize Asset": "توجيه وتسكين أصل",
  "+ Create RFQ": "+ طلب تسعير جديد",
  "Create RFQ": "طلب تسعير جديد",
  "+ New RFQ": "+ طلب تسعير جديد",
  "New RFQ": "طلب تسعير جديد",
  "+ New Proposal": "+ عرض سعر جديد",
  "New Proposal": "عرض سعر جديد",
  "+ New Project": "+ مشروع جديد",
  "New Project": "مشروع جديد",
  "+ New PO": "+ أمر شراء جديد",
  "New PO": "أمر شراء جديد",
  "+ Log Movement": "+ قيد حركة مخزون",
  "+ Log Material Movement": "+ قيد حركة مخزون",
  "Log Material Movement": "قيد حركة مخزون",
  "+ Run Payroll Batch": "+ تشغيل مسير رواتب",
  "Run Payroll Batch": "تشغيل مسير رواتب",
  "+ Create Invoice Request": "+ طلب فاتورة مستخلص",
  "Create Invoice Request": "طلب فاتورة مستخلص",
  "+ New Contract": "+ عقد جديد",
  "New Contract": "عقد جديد",
  "+ Upload Document": "+ رفع وثيقة",
  "Upload Document": "رفع وثيقة",
  "+ Generate Report": "+ إنشاء تقرير",
  "Generate Report": "إنشاء تقرير",
  "+ Add User": "+ إضافة مستخدم",
  "Add User": "إضافة مستخدم",
  "+ Add Worker": "+ إضافة عامل",
  "Add Worker": "إضافة عامل",
  "+ Deploy Worker": "+ توجيه عامل",
  "Deploy Worker": "توجيه عامل",
  "+ Add Stage": "+ إضافة مرحلة",
  "Add Stage": "إضافة مرحلة",
  "+ Add Milestone": "+ إضافة معلم",
  "Add Milestone": "إضافة معلم",
  "+ Add Line Item": "+ إضافة بند جديد",
  "Add Line Item": "إضافة بند جديد",
  "Export CSV": "تصدير CSV",
  "Export PDF": "تصدير PDF",
  "Export WPS SIF": "تصدير ملف WPS SIF",
  "Download PDF": "تحميل PDF",
  "Submit for Approval": "إرسال للاعتماد",
  "Approve Record": "اعتماد السجل",
  "Reject Record": "رفض السجل",
  "Quick Jump": "انتقال سريع",
  "Press Enter to Jump": "اضغط Enter للانتقال",
  "Search records...": "بحث في السجلات...",
  "Global ERP Search (RFQs, clients, POs, projects...)": "بحث شامل في النظام (طلبات، عملاء، أوامر، مشاريع...)",
  "Loading records...": "جاري تحميل السجلات...",
  "All Categories": "جميع الفئات",
  "All Statuses": "جميع الحالات",
  "All Types": "جميع الأنواع",
  "All Clients": "جميع العملاء",
  "All Vendors": "جميع الموردين",
  "All Projects": "جميع المشاريع",
  "All Departments": "جميع الأقسام",
  "All Roles": "جميع الأدوار",
  "Billing Requests": "طلبات الفوترة والمستخلصات",
  "Commercial & Contracts": "الشؤون التجارية والعقود",
  "Operations & Logistics": "العمليات واللوجستيات",
  "System & Admin": "النظام والإدارة العامة",
  "Scope Documents": "وثائق ومستندات المشاريع",
  "System Reports": "تقارير النظام والامتثال",
  "ERP AI Copilot": "المساعد الذكي للمؤسسة",

  // Table Columns, Entity Attributes & Financial Fields
  "ID": "المعرف",
  "Title": "العنوان",
  "Subject": "الموضوع",
  "Category": "الفئة",
  "Type": "النوع",
  "Description": "الوصف",
  "Quantity": "الكمية",
  "Total Amount": "المبلغ الإجمالي",
  "Total Cost": "التكلفة الإجمالية",
  "Grand Total": "الإجمالي الكلي",
  "Subtotal": "المجموع الفرعي",
  "Tax Amount": "مبلغ الضريبة",
  "Rate": "المعدل / السعر",
  "Hourly Rate": "معدل الساعة",
  "Daily Rate": "معدل اليوم",
  "Monthly Rate": "معدل الشهر",
  "Basic Salary": "الراتب الأساسي",
  "Net Salary": "صافي الراتب",
  "Deductions": "الاستقطاعات",
  "Allowances": "البدلات",
  "Overtime": "العمل الإضافي",
  "Overtime Hours": "ساعات الإضافي",
  "Overtime Amount": "مبلغ الإضافي",
  "Net Payable": "الصافي المستحق",
  "Payment Method": "طريقة الدفع",
  "Bank Name": "اسم البنك",
  "IBAN": "رقم الآيبان",
  "National ID": "الهوية الوطنية / الإقامة",
  "Iqama / National ID": "الإقامة / الهوية الوطنية",
  "Phone": "رقم الهاتف",
  "Email": "البريد الإلكتروني",
  "Created At": "تاريخ الإنشاء",
  "Updated At": "تاريخ التحديث",
  "Approved At": "تاريخ الاعتماد",
  "Submitted At": "تاريخ التقديم",
  "Start Date": "تاريخ البدء",
  "End Date": "تاريخ الانتهاء",
  "Due Date": "تاريخ الاستحقاق",
  "Issue Date": "تاريخ الإصدار",
  "Expiry Date": "تاريخ الانتهاء",
  "Priority": "الأولوية",
  "Location": "الموقع",
  "Site": "الموقع الميداني",
  "Warehouse": "المستودع",
  "Bin Location": "موقع الصندوق / الرف",
  "Serial Number": "الرقم التسلسلي",
  "Plate Number": "رقم اللوحة",
  "Model": "الموديل / الطراز",
  "Manufacturer": "الشركة المصنعة",
  "Year": "سنة الصنع",
  "Capacity": "الحمولة / السعة",
  "Odometer": "قراءة العداد",
  "Operating Hours": "ساعات التشغيل",
  "Fuel Consumption": "استهلاك الوقود",
  "Maintenance Type": "نوع الصيانة",
  "Next Service": "موعد الصيانة القادم",
  "Supplier": "المورد",
  "PO Number": "رقم أمر الشراء",
  "Invoice Number": "رقم الفاتورة",
  "Contract Code": "رمز العقد",
  "Project Code": "رمز المشروع",
  "RFQ Code": "رمز طلب التسعير",
  "Proposal Code": "رمز العرض",
  "Milestone": "معلم المشروع",
  "Stage": "المرحلة",
  "Completion %": "نسبة الإنجاز %",
  "Progress": "الإنجاز",
  "Assigned To": "مسند إلى",
  "Created By": "أنشئ بواسطة",
  "Approved By": "اعتمد بواسطة",
  "Verified By": "تم التحقق بواسطة",
  "Notes": "الملاحظات",
  "Remarks": "التعليقات",
  "Attachments": "المرفقات",
  "File Name": "اسم الملف",
  "File Size": "حجم الملف",
  "Version": "الإصدار",
  "ZATCA Status": "حالة الزكاة",
  "ZATCA Phase": "مرحلة الزكاة",
  "QR Code": "رمز الاستجابة السريعة (QR)",
  "Invoice Hash": "تجزئة الفاتورة (Hash)",
  "UUID": "المعرف الفريد (UUID)",
  "CR Number": "رقم السجل التجاري",
  "VAT Number": "الرقم الضريبي",
  "Payment Terms": "شروط السداد",
  "Credit Limit": "الحد الائتماني",
  "Debit": "مدين",
  "Credit": "دائن",
  "Balance Due": "الرصيد المستحق",
  "Paid Amount": "المبلغ المسدد",
  "Remaining Balance": "الرصيد المتبقي",
  "Account Name": "اسم الحساب",
  "Account Code": "رمز الحساب",
  "Account Type": "نوع الحساب",
  "Journal Entry": "قيد اليومية",
  "Reference": "المرجع",
  "Action Required": "إجراء مطلوب",
  "Audit Log": "سجل التدقيق",
  "IP Address": "عنوان IP",
  "Timestamp": "الوقت والتاريخ",

  // Metric & Summary Cards
  "Active Clients": "العملاء النشطون",
  "Total Clients": "إجمالي العملاء",
  "Total Vendors": "إجمالي الموردين",
  "Active Vendors": "الموردون المعتمدون",
  "Open RFQs": "طلبات التسعير المفتوحة",
  "Pending RFQs": "طلبات قيد المراجعة",
  "Won Proposals": "العروض الفائزة",
  "Active Proposals": "العروض النشطة",
  "Total Contract Value": "إجمالي قيمة العقود",
  "Active Projects": "المشاريع الجارية",
  "Completed Projects": "المشاريع المنجزة",
  "Total Manpower": "إجمالي القوى العاملة",
  "Deployed Workers": "العمالة الميدانية الموجهة",
  "Standby Workers": "العمالة في وضع الاستعداد",
  "Total Fleet Assets": "إجمالي معدات الأسطول",
  "Active Machinery": "المعدات النشطة بالموقع",
  "Equipment In Maintenance": "معدات تحت الصيانة",
  "Total Purchase Orders": "إجمالي أوامر الشراء",
  "Pending PO Approvals": "أوامر بانتظار الاعتماد",
  "Total Inventory Value": "إجمالي قيمة المخزون",
  "Low Stock Alerts": "تنبيهات نقص المخزون",
  "Monthly Payroll Gross": "إجمالي الرواتب الشهرية",
  "WPS Compliance Rate": "نسبة الامتثال لحماية الأجور",
  "Total Invoices Issued": "إجمالي الفواتير الصادرة",
  "Unpaid Invoices (AR)": "فواتير غير محصلة",
  "ZATCA Clearance Rate": "نسبة الاعتماد من هيئة الزكاة",
  "Total General Ledger Entries": "قيود اليومية العامة",

  // Executive Dashboard & Telemetry
  "Real-time multi-project performance, ZATCA clearance, workforce deployment, and cash telemetry.": "مؤشرات أداء المشاريع، اعتمادات هيئة الزكاة، تشغيل القوى العاملة والسيولة المباشرة.",
  "Run End-to-End Simulation (UAT)": "محاكي دورة العمليات والفحص (UAT)",
  "Export Report": "تصدير التقرير",
  "Executive Financial & Revenue Telemetry": "القياسات المالية والإيرادات التنفيذية",
  "Departmental Risk & Operational Alert Center": "مركز المخاطر والتنبيهات التشغيلية للأقسام",
  "Pending Executive Approval Gate": "بوابة الاعتمادات التنفيذية المعلقة",
  "Multi-Project Physical & Financial S-Curve Performance": "منحنى الأداء المالي والميداني للمشاريع",
  "Yanbu Industrial Resource Mobilization Ratios": "نسب تشغيل وتوجيه الموارد في ينبع",
  "Enquiry Pipeline Overview": "نظرة عامة على مسار طلبات التسعير",
  "Project Progress By Business Scope": "إنجاز المشاريع حسب نطاق الأعمال",
  "Fleet Utilization": "نسبة تشغيل الأسطول",
  "Fleet & Equipment Overview": "نظرة عامة على الأسطول والمعدات",
  "Manpower Deployment": "توزيع وتشغيل القوى العاملة",
  "Finance Overview (YTD)": "نظرة مالية شاملة (منذ بداية العام)",
  "Active ERP Alerts": "تنبيهات النظام النشطة",
  "Pending Executive Approvals": "اعتمادات تنفيذية معلقة",
  "Live Operations Timeline": "الجدول الزمني للعمليات المباشرة",
  "Active Enquiries": "طلبات التسعير النشطة",
  "Internal Approval Pending": "بانتظار الاعتماد الداخلي",
  "Ready For Submission": "جاهز للتقديم",
  "Submitted Proposals": "العروض المقدمة",
  "Sourcing RFQs": "طلبات استدراج العروض",
  "Revision Stage": "مرحلة المراجعة",
  "Closed Won": "عروض فائزة",
  "Closed Lost": "عروض غير موفقة",
  "Active Opportunity Value": "قيمة الفرص النشطة",
  "Project Progress": "نسبة إنجاز المشاريع",
  "Manpower Hours This Week": "ساعات القوى العاملة هذا الأسبوع",
  "Accounts Receivable": "الذمم المدينة",
  "Accounts Payable": "الذمم الدائنة",
  "Total Income YTD": "إجمالي الإيرادات منذ بداية العام",
  "Total Expenses YTD": "إجمالي المصروفات منذ بداية العام",
  "Total Income": "إجمالي الإيرادات",
  "Total Expenses": "إجمالي المصروفات",
  "Requires Action": "يتطلب اعتماد",
  "Queue Clear! No pending executive approvals.": "قائمة الانتظار خالية! لا توجد اعتمادات معلقة.",
  "No operational alerts": "لا توجد تنبيهات تشغيلية",
  "No recent activity logs": "لا توجد سجلات نشاط حديثة",
  "View full pipeline": "عرض كامل المسار",
  "View all projects": "عرض جميع المشاريع",
  "View all operational alerts": "عرض جميع التنبيهات التشغيلية",

  // Personal Workspace & User Command Center
  "Personal Command Center": "مركز العمليات الشخصي",
  "Active Role-Based Sync": "مزامنة الصلاحيات النشطة",
  "Role:": "الدور الوظيفي:",
  "Security Level: Authorized Workspace": "مستوى الأمان: مساحة عمل معتمدة",
  "Sensitive Categories Masked": "فئات مالية محظورة",
  "Switch to Executive Dashboard": "الانتقال إلى لوحة القيادة التنفيذية",
  "Role Scorecard Summary": "ملخص بطاقة أداء الدور",
  "Priority Action Tasks": "مهام الإجراءات ذات الأولوية",
  "Overview & Metrics": "نظرة عامة والمقاييس",
  "Client Follow-ups": "متابعات العملاء",
  "Compliance Alerts": "تنبيهات الامتثال",
  "Workspace Credentials": "بيانات اعتماد مساحة العمل",
  "Access Scope": "نطاق الوصول",
  "No Regulatory Violations": "لا توجد مخالفات تنظيمية",
  "Your department compliance logs are 100% complete.": "سجلات الامتثال لقسمك مكتملة بنسبة 100%.",
  "GCM Active Security Policies": "سياسات الأمان النشطة في جي سي إم",
  "No Pending Actions": "لا توجد إجراءات معلقة",
  "Your action queue is completely clear for today.": "قائمة المهام خالية تماماً لهذا اليوم.",
  "No Approvals Requested": "لا توجد طلبات اعتماد",
  "There are no pending documents awaiting your operational sign-off.": "لا توجد وثائق معلقة بانتظار توقيعك التشغيلي.",

  // Shared Components & Forms
  "System Error Occurred": "حدث خطأ في النظام",
  "Retry Request": "إعادة المحاولة",
  "No linked records found.": "لا توجد سجلات مرتبطة.",
  "Save Changes": "حفظ التغييرات",
  "Scope Documents & Blueprints": "وثائق ومخططات النطاق",
  "Audit Activity Timeline": "الجدول الزمني لأنشطة التدقيق",
  "Security & Compliance Audit Trail": "سجل التدقيق للأمان والامتثال",

  // Authentication & Login
  "Enterprise Management System • Sign In": "نظام الإدارة المؤسسية • تسجيل الدخول",
  "Quick Demo Accounts (Click to Fill)": "حسابات تجريبية سريعة (انقر للتعبئة)",
  "Password: Password123!": "كلمة المرور: Password123!",
  "Email Address": "البريد الإلكتروني",
  "Password": "كلمة المرور",
  "Signing in...": "جاري الدخول...",
  "Sign In to ERP": "تسجيل الدخول إلى النظام",

  // 3-Section Form Headers (Numbered & Unnumbered Across All 12 Modules)
  "1. Corporate Identification & Registration": "1. هوية المنشأة والتسجيل القانوني",
  "Corporate Identification & Registration": "هوية المنشأة والتسجيل القانوني",
  "2. Communication & Physical Address": "2. بيانات الاتصال والعنوان الوطني",
  "Communication & Physical Address": "بيانات الاتصال والعنوان الوطني",
  "3. Commercial Classification & Credit Terms": "3. التصنيف التجاري وشروط الائتمان",
  "Commercial Classification & Credit Terms": "التصنيف التجاري وشروط الائتمان",
  "1. Enquiry Identification & Classification": "1. تعريف طلب التسعير والتصنيف",
  "Enquiry Identification & Classification": "تعريف طلب التسعير والتصنيف",
  "2. Client Partner & Worksite Location": "2. الشريك العميل وموقع العمل",
  "Client Partner & Worksite Location": "الشريك العميل وموقع العمل",
  "3. Technical Scope & Deliverables": "3. النطاق الفني والمتطلبات",
  "Technical Scope & Deliverables": "النطاق الفني والمتطلبات",
  "1. Proposal Identification & Linked Enquiry": "1. تعريف العرض وربط طلب التسعير",
  "Proposal Identification & Linked Enquiry": "تعريف العرض وربط طلب التسعير",
  "2. Commercial Valuation & Margin Targets": "2. التقييم التجاري وهامش الربح المستهدف",
  "Commercial Valuation & Margin Targets": "التقييم التجاري وهامش الربح المستهدف",
  "3. Technical Scope & Execution Terms": "3. النطاق الفني وشروط التنفيذ",
  "Technical Scope & Execution Terms": "النطاق الفني وشروط التنفيذ",
  "1. Partner Identification & Legal Authority": "1. تعريف الشريك والصلاحية القانونية",
  "Partner Identification & Legal Authority": "تعريف الشريك والصلاحية القانونية",
  "2. Commercial Terms & Financial Scope": "2. الشروط التجارية والنطاق المالي",
  "Commercial Terms & Financial Scope": "الشروط التجارية والنطاق المالي",
  "3. Execution Schedule & Governance Clauses": "3. الجدول الزمني وبنود الحوكمة",
  "Execution Schedule & Governance Clauses": "الجدول الزمني وبنود الحوكمة",
  "1. Project Authority & Contract Linkage": "1. مرجعية المشروع وربط العقد",
  "Project Authority & Contract Linkage": "مرجعية المشروع وربط العقد",
  "2. Site Location & Execution Schedule": "2. موقع العمل والجدول الزمني للتنفيذ",
  "Site Location & Execution Schedule": "موقع العمل والجدول الزمني للتنفيذ",
  "3. Financial Baseline & Budget Controls": "3. خط الأساس المالي وضوابط الميزانية",
  "Financial Baseline & Budget Controls": "خط الأساس المالي وضوابط الميزانية",
  "1. Requisition Authority & Client Scope": "1. مرجعية الطلب ونطاق العميل",
  "Requisition Authority & Client Scope": "مرجعية الطلب ونطاق العميل",
  "2. Trade Quotas & Skill Specifications": "2. حصص المهن والمواصفات الفنية",
  "Trade Quotas & Skill Specifications": "حصص المهن والمواصفات الفنية",
  "3. Mobilization Schedule & Site Terms": "3. جدول التوجيه وشروط الموقع",
  "Mobilization Schedule & Site Terms": "جدول التوجيه وشروط الموقع",
  "1. Personal Identity & Regulatory KYC": "1. الهوية الشخصية وبيانات الإقامة (KYC)",
  "Personal Identity & Regulatory KYC": "الهوية الشخصية وبيانات الإقامة (KYC)",
  "2. Trade Competency & Skill Category": "2. الكفاءة المهنية وفئة المهارة",
  "Trade Competency & Skill Category": "الكفاءة المهنية وفئة المهارة",
  "3. WPS Banking & Compensation Rates": "3. بيانات بنك حماية الأجور ومعدلات الرواتب",
  "WPS Banking & Compensation Rates": "بيانات بنك حماية الأجور ومعدلات الرواتب",
  "1. Asset Identification & Classification": "1. تعريف الأصل والمعدة والتصنيف",
  "Asset Identification & Classification": "تعريف الأصل والمعدة والتصنيف",
  "2. Technical Specifications & Yard Location": "2. المواصفات الفنية وموقع الساحة",
  "Technical Specifications & Yard Location": "المواصفات الفنية وموقع الساحة",
  "3. Commercial Tariffs & Valuation (SAR)": "3. التعرفة التجارية والتقييم (ر.س)",
  "Commercial Tariffs & Valuation (SAR)": "التعرفة التجارية والتقييم (ر.س)",
  "Commercial Tariffs & Valuation": "التعرفة التجارية والتقييم",
  "1. Supplier & Project Allocation": "1. تخصيص المورد والمشروع",
  "Supplier & Project Allocation": "تخصيص المورد والمشروع",
  "2. Purchase Line Items & BoQ Specifications": "2. بنود أمر الشراء وجدول الكميات",
  "Purchase Line Items & BoQ Specifications": "بنود أمر الشراء وجدول الكميات",
  "3. Commercial Terms, 15% VAT & Summary": "3. الشروط التجارية وضريبة 15% والملخص",
  "Commercial Terms, 15% VAT & Summary": "الشروط التجارية وضريبة 15% والملخص",
  "1. Site Requisition Authority & Scope": "1. مرجعية طلب المواد والموقع",
  "Site Requisition Authority & Scope": "مرجعية طلب المواد والموقع",
  "2. Required Materials & BoQ Specifications": "2. المواد المطلوبة ومواصفات جدول الكميات",
  "Required Materials & BoQ Specifications": "المواد المطلوبة ومواصفات جدول الكميات",
  "3. Urgency, Site Delivery & Justification": "3. مستوى الأولوية والتسليم الموقعي والمبرر",
  "Urgency, Site Delivery & Justification": "مستوى الأولوية والتسليم الموقعي والمبرر",
  "1. Project & Stage Budget Allocation": "1. تخصيص المشروع وميزانية المرحلة",
  "Project & Stage Budget Allocation": "تخصيص المشروع وميزانية المرحلة",
  "2. Requested Materials & Estimated Cost": "2. المواد المطلوبة والتكلفة التقديرية",
  "Requested Materials & Estimated Cost": "المواد المطلوبة والتكلفة التقديرية",
  "1. Supplier Invoice Identification & PO Link": "1. بيانات فاتورة المورد وربط أمر الشراء",
  "Supplier Invoice Identification & PO Link": "بيانات فاتورة المورد وربط أمر الشراء",
  "2. 3-Way Match Verification & Line Items": "2. التحقق من المطابقة الثلاثية والبنود",
  "3-Way Match Verification & Line Items": "التحقق من المطابقة الثلاثية والبنود",
  "3. Commercial Terms & Settlement Schedule": "3. الشروط التجارية وجدول السداد",
  "Commercial Terms & Settlement Schedule": "الشروط التجارية وجدول السداد",
  "1. Item Master & Inventory Categorization": "1. بطاقة المادة والتصنيف المخزني",
  "Item Master & Inventory Categorization": "بطاقة المادة والتصنيف المخزني",
  "2. Warehouse Location & Storage Metrics": "2. موقع المستودع وبيانات التخزين",
  "Warehouse Location & Storage Metrics": "موقع المستودع وبيانات التخزين",
  "3. Reorder Baselines & Unit Valuation": "3. حدود إعادة الطلب وتقييم الوحدة",
  "Reorder Baselines & Unit Valuation": "حدود إعادة الطلب وتقييم الوحدة",
  "1. Cycle Authority & Departmental Scope": "1. مرجعية الدورة ونطاق القسم",
  "Cycle Authority & Departmental Scope": "مرجعية الدورة ونطاق القسم",
  "2. WPS Wage Protection File Generation": "2. إنشاء ملف حماية الأجور (WPS)",
  "WPS Wage Protection File Generation": "إنشاء ملف حماية الأجور (WPS)",
  "3. Executive Authorization & GL Posting": "3. الاعتماد التنفيذي والترحيل المالي",
  "Executive Authorization & GL Posting": "الاعتماد التنفيذي والترحيل المالي",
  "1. Billing Authority & Project Milestone": "1. مرجعية الفوترة ومعلم المشروع",
  "Billing Authority & Project Milestone": "مرجعية الفوترة ومعلم المشروع",
  "2. IPC Valuation & Deduction Offsets": "2. تقييم المستخلص واقتطاعات الدفعة المقدمة",
  "IPC Valuation & Deduction Offsets": "تقييم المستخلص واقتطاعات الدفعة المقدمة",
  "3. ZATCA Phase 2 Cryptographic Submission": "3. إرسال وتشفير فاتورة الزكاة (المرحلة 2)",
  "ZATCA Phase 2 Cryptographic Submission": "إرسال وتشفير فاتورة الزكاة (المرحلة 2)",
  "1. Vault Metadata & Classification": "1. بيانات المستودع الرقمي والتصنيف",
  "Vault Metadata & Classification": "بيانات المستودع الرقمي والتصنيف",
  "2. Digital File Payload & Checksum": "2. حمولة الملف الرقمي والتحقق",
  "Digital File Payload & Checksum": "حمولة الملف الرقمي والتحقق",
  "3. Access Control & Confidentiality": "3. صلاحيات الوصول والسرية",
  "Access Control & Confidentiality": "صلاحيات الوصول والسرية",
  "1. User Credentials & Identity": "1. بيانات المستخدم والهوية",
  "User Credentials & Identity": "بيانات المستخدم والهوية",
  "2. Organizational Role & Permissions": "2. الدور الوظيفي والصلاحيات",
  "Organizational Role & Permissions": "الدور الوظيفي والصلاحيات",
  "3. Security Controls & Account Status": "3. ضوابط الأمان وحالة الحساب",
  "Security Controls & Account Status": "ضوابط الأمان وحالة الحساب",

  // Procurement & SMR & 3-Way Match
  "Site Requisitions (SMR)": "طلبات المواد الموقعية (SMR)",
  "Site Requisitions": "طلبات المواد الموقعية",
  "Purchase Orders (PO)": "أوامر الشراء (PO)",
  "Purchase Orders": "أوامر الشراء",
  "Vendor Bills & 3-Way Match": "فواتير الموردين والمطابقة الثلاثية",
  "Vendor Bills": "فواتير الموردين",
  "New Site Material Requisition (SMR)": "طلب مواد موقعي جديد (SMR)",
  "New SMR": "طلب مواد جديد",
  "+ New SMR": "+ طلب مواد جديد",
  "Submit bill of materials with stage budget validation": "تقديم جدول كميات المواد مع التحقق من ميزانية المرحلة",
  "Target Project": "المشروع المستهدف",
  "Project Stage (Budget Lock)": "مرحلة المشروع (قفل الميزانية)",
  "Required On Site Date": "تاريخ الحاجة بالموقع",
  "Requisition Notes": "ملاحظات طلب الاحتياج",
  "Total Estimated Requisition Value:": "إجمالي القيمة التقديرية للطلب:",
  "Submit Requisition": "إرسال طلب الاحتياج",
  "Issue Purchase Order from SMR": "إصدار أمر شراء من طلب المواد",
  "Issue PO from SMR": "إصدار أمر شراء من طلب المواد",
  "Issue PO": "إصدار أمر شراء",
  "Issue PO & Lock Budget": "إصدار أمر الشراء وقفل الميزانية",
  "Supplier / Vendor Company": "شركة المورد / المقاول",
  "Submit Supplier Bill & Run 3-Way Matching": "تقديم فاتورة المورد وإجراء المطابقة الثلاثية",
  "Submit Supplier Bill": "تقديم فاتورة المورد",
  "Cross-verify invoiced lines against authorized PO prices and accepted GRN intake": "التحقق المتقاطع بين بنود الفاتورة وأسعار أمر الشراء وكميات الاستلام",
  "Select Purchase Order": "اختر أمر الشراء",
  "Vendor Invoice Number": "رقم فاتورة المورد",
  "Invoiced Line Items (3-Way Matching Rules Applied)": "بنود الفاتورة (قواعد المطابقة الثلاثية مطبقة)",
  "Billed Quantity": "الكمية المفوترة",
  "Invoiced Unit Price (SAR)": "سعر الوحدة بالفاتورة (ر.س)",
  "Line Total Ex-VAT": "إجمالي البند بدون الضريبة",
  "Execute 3-Way Match & Post AP": "تنفيذ المطابقة الثلاثية والترحيل للموردين",
  "3-Way Match Failed": "فشلت المطابقة الثلاثية",
  "3-Way Match Passed": "نجحت المطابقة الثلاثية",
  "Lines Align": "البنود متطابقة",
  "Match Status": "حالة المطابقة",
  "PO Variance": "فرق أمر الشراء",
  "GRN Variance": "فرق سند الاستلام",

  // ZATCA & Invoicing
  "ZATCA Phase 2 Cryptographic Clearance & 9-Tag TLV QR": "المطابقة المشفرة للمرحلة الثانية للزكاة ورمز QR المكون من 9 وسوم",
  "ZATCA Phase 2 Cryptographic Clearance": "المطابقة المشفرة للمرحلة الثانية للزكاة",
  "ZATCA Phase 2 UBL 2.1 Tax Invoice XML Inspector": "فاحص ملف UBL 2.1 الضريبي المشفر لهيئة الزكاة",
  "ZATCA Cryptographic Invoice UUID:": "المعرف الفريد المشفر لفاتورة الزكاة (UUID):",
  "Invoice SHA-256 Hash:": "تجزئة الفاتورة (SHA-256):",
  "9-Tag Standard Phase 2 TLV QR Code": "رمز الاستجابة السريعة TLV القياسي للمرحلة الثانية (9 وسوم)",
  "Invoice Reference:": "مرجع الفاتورة:",
  "Copy XML": "نسخ ملف XML",
  "Copied!": "تم النسخ!",
  "Download File": "تحميل الملف",
  "Generating ZATCA Phase 2 XML...": "جاري إنشاء ملف XML للمرحلة الثانية...",
  "Phase 2 Enveloped XAdES Compliant": "مطابق لمعايير XAdES المدمجة للمرحلة الثانية",
  "Submit to ZATCA": "إرسال إلى هيئة الزكاة",
  "ZATCA Cleared (QR)": "معتمد من الزكاة (QR)",
  "Signing...": "جاري التوقيع والتشفير...",
  "Invoice Pending": "الفاتورة قيد المعالجة",

  // IPC Formula Breakdown
  "View IPC Formula Breakdown": "عرض تفاصيل معادلة المستخلص",
  "Hide IPC Formula": "إخفاء تفاصيل معادلة المستخلص",
  "Cumulative IPC Formula Breakdown:": "تفاصيل معادلة المستخلص التراكمي:",
  "Gross Cumulative Work:": "إجمالي الأعمال التراكمية:",
  "- Previous Approved Work:": "- الأعمال السابقة المعتمدة:",
  "= Current Period Work:": "= أعمال الفترة الحالية:",
  "Less: Retention (10%):": "يخصم: الدفعة المحتجزة (10%):",
  "Less: Advance Payment Recovery:": "يخصم: استرداد الدفعة المقدمة:",
  "= Net Payable to Contractor:": "= صافي المستحق للمقاول:",
  "+ 15% Statutory VAT:": "+ ضريبة القيمة المضافة 15%:",
  "= Total Certified Milestone Valuation:": "= إجمالي القيمة المعتمدة للمستخلص:",

  // Common Table Headers, Actions & Placeholders
  "Unit Price (SAR)": "سعر الوحدة (ر.س)",
  "Unit Price (SAR) *": "سعر الوحدة (ر.س) *",
  "Est. Unit Price (SAR) *": "سعر الوحدة التقديري (ر.س) *",
  "Quantity *": "الكمية *",
  "Description *": "الوصف *",
  "Target Project *": "المشروع المستهدف *",
  "Done / Close": "تم / إغلاق",
  "Close": "إغلاق",
  "Back": "رجوع",
  "Submit": "إرسال",
  "Confirm": "تأكيد",
  "Upload": "رفع ملف",
  "Export Excel": "تصدير Excel",
  "Filter by Status": "تصفية حسب الحالة",
  "Filter by Project": "تصفية حسب المشروع",
  "Filter by Vendor": "تصفية حسب المورد",
  "Filter by Client": "تصفية حسب العميل",
  "All Warehouses": "جميع المستودعات",
  "Search...": "بحث...",
  "Search by code, title, or client...": "بحث بالرمز، العنوان، أو العميل...",
  "Search by item code or name...": "بحث برمز المادة أو الاسم...",
  "Search by name, trade, or Iqama...": "بحث بالاسم، المهنة، أو رقم الإقامة...",
  "Search by equipment code, model, plate...": "بحث برمز المعدة، الطراز، أو اللوحة...",
  "Search by PO number, vendor...": "بحث برقم أمر الشراء، المورد...",

  // Enterprise WorkflowStep Labels & Subtitles
  "Enquiry Intake": "استلام طلب التسعير",
  "Specifications & Scope": "المواصفات ونطاق العمل",
  "Screening & Review": "الفحص والمراجعة",
  "Acceptance & Qualification": "القبول والتأهيل",
  "Team Assignment": "تعيين فريق العمل",
  "Lead & Technical Sourcing": "مسؤول العرض والتوريد الفني",
  "Sourcing & Estimation": "التوريد والتقدير المالي",
  "Fleet, Labour & Materials": "المعدات، العمالة والمواد",
  "Quotation & Costing": "التسعير والتكلفة",
  "Financial Margin Ledger": "سجل هوامش الربح والتسعير",
  "Proposal Handover": "تسليم العرض الفني والمالي",
  "Chat & Final Bid Package": "المناقشات وحزمة العطاء النهائية",
  "Draft & Overview": "المسودة والنظرة العامة",
  "Commercial Dossier": "الملف التجاري للعرض",
  "Quotation Ledger": "سجل عروض الأسعار المؤسسية",
  "Breakdown & Rate Card": "تفصيل البنود ولائحة الأسعار",
  "Internal Approval": "الاعتماد الداخلي",
  "Executive Risk & Pricing": "تقييم المخاطر واعتماد الأسعار",
  "Dispatch Formal Quotation": "إرسال العرض الرسمي للعميل",
  "Follow-Up & Win/Loss": "المتابعة وتحديد النتيجة (فوز/خسارة)",
  "Negotiation & Outcome": "التفاوض والنتيجة النهائية",
  "Revisions & History": "المراجعات وسجل النسخ",
  "Version Snapshots": "سجل التعديلات والنسخ السابقة",
  "Convert to Contract": "التحويل إلى عقد معتمد",
  "Binding Agreement Handover": "تسليم الاتفاقية الملزمة للعمليات",
  "Contract Draft & Terms": "مسودة العقد والشروط القانونية",
  "Legal Master & Clauses": "العقد الرئيسي والبنود النظامية",
  "Legal & Exec Approval": "اعتماد الشؤون القانونية والإدارة",
  "Compliance Sign-off": "توقيع الامتثال والحوكمة",
  "Contract Activation": "تفعيل العقد والبدء",
  "Execution & Countersign": "التوقيع والتصديق المشترك",
  "Scope Routing": "توجيه وتوزيع نطاق العمل",
  "Division Allocation": "تخصيص الحزم للأقسام التشغيلية",
  "Projects Handover": "تسليم العمليات للمشاريع",
  "Generate Flight Operations": "تدشين خطة العمليات الميدانية",
  "Bill of Quantities Check": "مطابقة جدول الكميات والإنجاز",
  "Issuance & GL Posting": "إصدار الفاتورة والترحيل لدفتر الأستاذ",
  "General Ledger Posting": "الترحيل لدفتر الأستاذ العام",
  "Phase 2 Cryptographic TLV": "المرحلة الثانية والتشفير الأمني TLV",
  "Payment Collection": "تحصيل ومتابعة الدفعات",
  "Wire & Bank Reconciliation": "المطابقة البنكية والتحويل",
  "Audit & Cancellation Control": "سجل التدقيق وضوابط الإلغاء",
  "Statutory SOCPA Trail": "سجل التدقيق النظامي (SOCPA)",
  "Requisition Overview": "نظرة عامة على طلب الاحتياج",
  "Demand Specs & Roles": "مواصفات الاحتياج والمهن المطلوبة",
  "Approval Gate": "بوابة الاعتماد والموافقة",
  "Departmental Verification": "التحقق الإداري والتشغيلي",
  "Worker Matching & Selection": "مطابقة واختيار العمالة",
  "Skill & Availability Pool": "مجمع المهارات والجاهزية",
  "Mobilization": "التوجيه والتشغيل بالموقع",
  "Transport & Gate Passes": "النقل وتصاريح الدخول للمنشآت",
  "Timesheets": "بطاقات وساعات العمل",
  "Daily Tracking & Approval": "المتابعة اليومية والاعتماد",
  "Documents & Audit": "المستندات والتدقيق النظامي",
  "Compliance & Approvals": "الامتثال والاعتمادات النظامية",
  "Draft & Line Items": "مسودة أمر الشراء وبنود المواد",
  "Supplier & Item Breakdown": "بيانات المورد وتفصيل الأصناف",
  "Executive Approval": "الاعتماد التنفيذي",
  "Internal Signature & Budget": "التوقيع الداخلي وضبط الميزانية",
  "Formal Order Dispatch": "إرسال التعميد الرسمي للمورد",
  "Goods Received Note (GRN)": "سند استلام البضائع (GRN)",
  "Warehouse Receipt & Verification": "استلام المستودع والفحص الفني",
  "3-Way Match & Vendor Invoice": "المطابقة الثلاثية وفاتورة المورد",
  "0% Price / 5% Qty Tolerance": "نسبة سماح 0% للسعر / 5% للكمية",
  "Material Master & Valuation": "بطاقة المادة الرئيسية والتقييم",
  "SKU, Category & Valuation": "رمز الصنف، الفئة وطريقة التقييم",
  "Receive Stock Intake": "تسجيل واردات المخزون",
  "Log Inbound Shipments": "تسجيل الشحنات الواردة للمستودع",
  "Issue Stock Outtake": "صرف المخزون للمشاريع",
  "Job Allocation & Site Dispatch": "تخصيص وصرف المواد للمواقع",
  "Movement & Audit History": "سجل الحركات والتدقيق",
  "FIFO / Average Cost Ledger": "سجل الوارد أولاً يصرف أولاً / متوسط التكلفة",
  "Compile Timesheets": "تجميع ومطابقة بطاقات الحضور",
  "Attendance Aggregation": "تجميع ساعات العمل الشهرية",
  "Review & Approval": "المراجعة والاعتماد المالي",
  "GOSI & Deductions Check": "مراجعة التأمينات الاجتماعية والاستقطاعات",
  "Salary Disbursement & Payslips": "صرف الرواتب ومسيرات الأجور",
  "Individual Worker Vouchers": "قسائم الرواتب الفردية للموظفين",
  "Saudi WPS SIF Bank Export": "تصدير ملف حماية الأجور (SIF)",
  "MOL Compliant TXT File": "ملف نصي معتمد من وزارة الموارد البشرية",
  "Access Restricted": "الوصول محظور",
  "[RESTRICTED]": "[محظور]",
  "SAR [RESTRICTED]": "[محظور] ر.س",
  // Projects Module (Waves P3-P4 Bilingual Coverage)
  "Actions & Governance": "المهام والحوكمة",
  "Overview & Resources": "نظرة عامة والموارد",
  "Resource Requisitions": "طلبات موارد المشروع",
  "Plan & WBS": "الخطة وهيكل تجزئة العمل",
  "Cost & Forecast": "التكاليف والتوقعات",
  "Claims & Changes": "المستخلصات والتغييرات",
  "Documents & Dossier": "المستندات والملف الفني",
  "Audit History": "سجل التدقيق",
  "My Project Actions": "مهامي في المشاريع",
  "Projects Control & Execution WBS": "إدارة المشاريع وهيكل تجزئة العمل",
  "Billing Claims Console": "لوحة مطالبات الفوترة",
  "Total Active Projects": "إجمالي المشاريع النشطة",
  "Average Physical Progress": "متوسط الإنجاز الفعلي",
  "Committed Portfolio Value": "قيمة المحفظة التعاقدية",
  "Critical Path / Risks": "المسار الحرج / المخاطر",
  "Edit Project": "تعديل المشروع",
  "Billing Request": "طلب مستخلص",
  "Commercial Billing Model": "نموذج الفوترة التعاقدي",
  "Lump Sum (FIDIC IPC)": "مقطوعية (مستخلص فيديك)",
  "Unit Rate (BOQ)": "سعر الوحدة (جدول الكميات)",
  "Time & Material": "الوقت والمواد (T&M)",
  "Cost Plus": "التكلفة مضافاً إليها نسبة",
  "Project Manager (PM Account)": "مدير المشروع (حساب المستخدم)",
  "Milestones & Stage Gates": "المراحل وبوابات الاعتماد",
  "Commercial BOQ & Scope": "جدول الكميات ونطاق العمل",
  "FIDIC IPC & Claims": "مستخلصات فيديك والمطالبات",
  "Gate Sign-Off Queue": "طابور الاعتمادات",
  "Technical Documents": "المستندات الفنية",
  "Official PDF Reports": "التقارير الرسمية PDF",
  "Bill of Quantities (BOQ) & Certified Measurement": "جدول الكميات (BOQ) والقياس المعتمد",
  "Add BOQ Item": "إضافة بند كميات",
  "Save BOQ Item": "حفظ بند الكميات",
  "Certified BOQ Value": "قيمة الكميات المعتمدة",
  "Certify Measurement": "اعتماد القياس",
  "4-Column Cost Control Ledger (Budget | Committed | Actual | Forecast EAC)": "سجل ضبط التكاليف الرباعي (الميزانية | الملتزم | الفعلي | التوقع)",
  "Budget (BAC)": "الميزانية (BAC)",
  "Committed": "الالتزامات",
  "Actual (AC)": "الفعلي (AC)",
  "Forecast (EAC)": "التوقع عند الإنجاز (EAC)",
  "Remaining / Variance": "المتبقي / الانحراف",
  "Variance at Completion (VAC)": "الانحراف عند الإنجاز (VAC)",
  "Retention Held (Net)": "صافي محتجز الضمان",
  "Unbilled Earned Value (WIP)": "القيمة المكتسبة غير المفوترة (WIP)",
  "Approved VOs Δ": "صافي أوامر التغيير المعتمدة",
  "Request Variation Order": "طلب أمر تغيير",
  "Submit Variation Order": "إرسال أمر التغيير",
  "Contract Value Δ (SAR, +/-)": "تعديل قيمة العقد (ر.س)",
  "Cost Budget Δ (SAR, +/-)": "تعديل ميزانية التكلفة (ر.س)",
  "Schedule Extension (EOT Days)": "تمديد المدة (بالأيام)",
  "Project Technical Documents & Drawings": "المستندات والمخططات الفنية للمشروع",
  "Attach File (Max 10 MiB) *": "إرفاق ملف (بحد أقصى 10 ميجابايت) *",
  "4-Col Cost Ledger & VOs": "سجل التكاليف الرباعي وأوامر التغيير",
  "Subcontracts & IFRS 15 WIP": "عقود الباطن والاعتراف بالإيرادات WIP",
  "Roster & Timesheets": "طاقم المشروع وساعات العمل",
  "Daily Reports, RFIs, Snags & PAC/FAC": "التقارير اليومية، الاستفسارات، الملاحظات والاستلام",
  "Award Subcontract": "ترسية عقد باطن",
  "Submit Sub-IPC": "تقديم مستخلص مقاول باطن",
  "Post Monthly WIP GL": "ترحيل قيد الإيرادات الشهري WIP",
  "Issue PAC Certificate": "إصدار شهادة الاستلام الابتدائي PAC",
  "Issue FAC Certificate": "إصدار شهادة الاستلام النهائي FAC",
  "Print PAC PDF": "طباعة شهادة PAC",
  "Print FAC PDF": "طباعة شهادة FAC",
  "Log Daily Report": "تسجيل التقرير اليومي",
  "Raise RFI": "رفع استفسار هندسي RFI",
  "Log Snag Item": "تسجيل ملاحظة جودة",
  "Control Tower": "برج التحكم والتشغيل",
  "Demand & Requisitions": "الطلبات والاحتياجات",
  "Workforce Pool": "مجمع القوى العاملة",
  "Crews & Mobilization": "الفرق الميدانية والتجهيز",
  "Muster & Timesheets": "الحضور والجداول الزمنية",
  "Billing, Payroll & Margin": "الفوترة والرواتب والهامش",
  "Active Crews": "الفرق النشطة",
  "Mobilization Gate": "بوابة التجهيز الميداني",
  "All Assignments": "جميع التكليفات",
  "Weekly Muster Matrix": "جدول الحضور الأسبوعي",
  "Monthly Muster Matrix": "جدول الحضور الشهري",
  "Daily Muster Log": "سجل الحضور اليومي",
  "Group Timesheets": "الجداول الزمنية للفرق",
  "Worker Master Registry": "السجل الرئيسي للعمالة",
  "Manpower Demand Requisitions": "طلبات احتياج القوى العاملة",
  "Gross Margin & Utilization": "الهامش الإجمالي ونسبة التشغيل",
  "Payroll & Billing Hub": "مركز الرواتب والفوترة",
  "Operational Reports": "التقارير التشغيلية",
  "All Deployment States": "جميع حالات التوزيع",
  "Bench / Idle": "احتياط / غير موزع",
  "Mobilized On-Site": "مجهز بالموقع",
  "KSA Compliance Radar": "رادار الامتثال السعودي",
  "Camps & Beds": "المجمعات السكنية والأسرة",
  "Labor Camps & Bed Roster": "سجل المجمعات السكنية وتوزيع الأسرة",
  "GOSI, EOSB & Outsourced AP": "التأمينات ومكافأة نهاية الخدمة وموردو العمالة",
  "GOSI Remittance": "سداد التأمينات الاجتماعية",
  "EOSB Settlements": "تسويات نهاية الخدمة",
  "Outsourced Labor AP": "مستحقات موردي العمالة الخارجية",
  "Gate Pass Badge PDF": "طباعة بطاقة وتصريح الدخول PDF",
  "Deployment Letter PDF": "خطاب التوجيه والمباشرة PDF",

  // Projects 3-Stage Planning, Execution, Readiness, Claims & Close-out
  "Plan & Schedule": "الخطة والجدول الزمني",
  "Execution & Readiness": "التنفيذ والجاهزية",
  "Claims Queue & Close-out": "قائمة المستخلصات والإغلاق",
  "Planning & Schedule": "التخطيط والجدول الزمني",
  "Full-Page Gantt": "مخطط جانت بملء الشاشة",
  "Exit Full Page": "الخروج من ملء الشاشة",
  "Simulate Draft CPM": "محاكاة المسار الحرج (مسودة)",
  "Publish Draft Forecast": "اعتماد ونشر التوقعات",
  "Submit Baseline": "إرسال خط الأساس للاعتماد",
  "Approve Baseline": "اعتماد خط الأساس",
  "Approve Revision": "اعتماد المراجعة",
  "Import CSV / Excel": "استيراد ملف جدول زمني",
  "Preview Import": "معاينة الاستيراد",
  "Apply Import": "تطبيق الاستيراد",
  "Project Calendar": "تقويم المشروع",
  "Calendar Days (Inclusive 7d/wk)": "أيام تقويمية (7 أيام/أسبوع)",
  "Working Days (Sun–Thu)": "أيام عمل (الأحد–الخميس)",
  "Baseline Finish": "تاريخ الانتهاء الأساسي",
  "Current Forecast": "التوقع الحالي",
  "Approved Progress": "التقدم المعتمد",
  "Shared scope": "نطاق مشترك",
  "BOQ Allocation": "توزيع جدول الكميات",
  "Allocate by Location / Sector": "التوزيع حسب الموقع / القطاع",
  "Daily Progress Entry": "تسجيل الإنجاز اليومي",
  "Readiness Gates": "بوابات الجاهزية",
  "Delay Events & EOT": "أحداث التأخير وتمديد المدة",
  "Invoice-Ready Quantity Queue": "كميات جاهزة للفوترة",
  "Reserve Selected Quantities": "حجز الكميات المحددة",
  "Release Reservation": "تحرير الكميات المحجوزة",
  "Close-out & Retention Gate": "إغلاق المشروع والإفراج عن المحتجز",
  "Final Acceptance": "الاستلام النهائي",
  "Punch-List Closure": "إغلاق قائمة الملاحظات",
  "As-Built Documents": "مستندات التنفيذ النهائية",
  "Retention Release": "الإفراج عن الضمان المحتجز",

  // General ERP Modules & Actions
  "Download Official PDF": "تحميل ملف PDF الرسمي",
  "Vault Directory": "دليل المستندات",
  "Upload & Link Document": "رفع وربط مستند",
  "Compliance & Integrity Audit": "تدقيق الامتثال وسلامة السجلات",
  "Archive Employee Record": "أرشفة سجل الموظف",
  "Clear Advisory Session": "مسح جلسة المستشار الذكي",
  "Convert Proposal to Contract": "تحويل العرض إلى عقد",
  "Revoke Operational Scope": "إلغاء النطاق التشغيلي",
  "Purge Simulation Records": "حذف سجلات المحاكاة",
  "Delete Equipment Asset": "حذف أصل المعدات",
  "Processing...": "جاري المعالجة..."
};

// Lowercase index for case-insensitive lookup
const ARABIC_TERMS_LOWER: Record<string, string> = {};
Object.entries(ARABIC_TERMS).forEach(([key, val]) => {
  ARABIC_TERMS_LOWER[key.toLowerCase()] = val;
});

// Helper Function: translate any term, status, breadcrumb, or step title
export function translateTerm(term: string | null | undefined, lang: Language = "en"): string {
  if (!term || typeof term !== "string") return "";
  if (lang !== "ar") return term;

  // 1. Direct exact match
  if (ARABIC_TERMS[term]) {
    return ARABIC_TERMS[term];
  }

  const trimmed = term.trim();
  if (ARABIC_TERMS[trimmed]) {
    const leading = term.match(/^\s*/)?.[0] || "";
    const trailing = term.match(/\s*$/)?.[0] || "";
    return leading + ARABIC_TERMS[trimmed] + trailing;
  }

  // 2. Direct lowercase index match FIRST
  const lower = trimmed.toLowerCase();
  if (ARABIC_TERMS_LOWER[lower]) {
    const leading = term.match(/^\s*/)?.[0] || "";
    const trailing = term.match(/\s*$/)?.[0] || "";
    return leading + ARABIC_TERMS_LOWER[lower] + trailing;
  }

  // Normalized underscore/hyphen match
  const cleanKey = lower.replace(/[-_]/g, " ");
  if (ARABIC_TERMS_LOWER[cleanKey]) {
    const leading = term.match(/^\s*/)?.[0] || "";
    const trailing = term.match(/\s*$/)?.[0] || "";
    return leading + ARABIC_TERMS_LOWER[cleanKey] + trailing;
  }

  // 3. Suffix Extraction & Preservation (e.g. " *", ":", " →", " (SAR)", " (Optional)", count badges "(25)")
  let core = trimmed;
  let suffix = "";

  const countBadgeMatch = core.match(/\s*(\(\d+\))$/);
  if (countBadgeMatch) {
    suffix = " " + countBadgeMatch[1];
    core = core.slice(0, -countBadgeMatch[0].length).trim();
  }

  const trailingPunctMatch = core.match(/(\s*\*|\s*:\s*|\s*→|\s*\(SAR\b[^\)]*\)|\s*\(Optional\))$/i);
  if (trailingPunctMatch) {
    suffix = trailingPunctMatch[0] + suffix;
    core = core.slice(0, -trailingPunctMatch[0].length).trim();
  }

  if (core !== trimmed) {
    const translatedCore = translateTerm(core, lang);
    if (translatedCore && translatedCore !== core) {
      const leading = term.match(/^\s*/)?.[0] || "";
      return leading + translatedCore + suffix;
    }
  }

  // 4. Handle leading "+ " or "+" prefixes (e.g. "+ New Client" -> "+ إضافة عميل")
  if (trimmed.startsWith("+ ") || trimmed.startsWith("+")) {
    const stripped = trimmed.replace(/^\+\s*/, "");
    const subTranslation = translateTerm(stripped, lang);
    if (subTranslation !== stripped) {
      return `+ ${subTranslation}`;
    }
  }

  // 5. Numbered section headers: "1. Section Title", "2. Title", etc.
  const numberedMatch = trimmed.match(/^(\d+[\.\:\-]\s*)(.+)$/);
  if (numberedMatch) {
    const numPrefix = numberedMatch[1];
    const rest = numberedMatch[2].trim();
    const subTranslation = translateTerm(rest, lang);
    if (subTranslation !== rest) {
      const leading = term.match(/^\s*/)?.[0] || "";
      const trailing = term.match(/\s*$/)?.[0] || "";
      return leading + numPrefix + subTranslation + trailing;
    }
  }

  // 6. Step X of Y pattern
  const stepOfMatch = trimmed.match(/^(?:Step|Section)\s+(\d+)\s+of\s+(\d+)(?:\s*[\:\-]\s*(.+))?$/i);
  if (stepOfMatch) {
    const stepNum = stepOfMatch[1];
    const totalSteps = stepOfMatch[2];
    const remainder = stepOfMatch[3] ? ` - ${translateTerm(stepOfMatch[3], lang)}` : "";
    return `الخطوة ${stepNum} من ${totalSteps}${remainder}`;
  }

  // 7. Showing X of Y / Showing X to Y of Z / Showing X records in Y
  const showingRangeMatch = trimmed.match(/^Showing\s+(\d+)\s+to\s+(\d+)\s+of\s+(\d+)(?:\s+(.+))?$/i);
  if (showingRangeMatch) {
    const entity = showingRangeMatch[4] ? ` ${translateTerm(showingRangeMatch[4], lang)}` : "";
    return `عرض ${showingRangeMatch[1]} إلى ${showingRangeMatch[2]} من ${showingRangeMatch[3]}${entity}`;
  }
  const showingOfMatch = trimmed.match(/^Showing\s+(\d+)\s+of\s+(\d+)(?:\s+(.+))?$/i);
  if (showingOfMatch) {
    const entity = showingOfMatch[3] ? ` ${translateTerm(showingOfMatch[3], lang)}` : "";
    return `عرض ${showingOfMatch[1]} من ${showingOfMatch[2]}${entity}`;
  }
  const showingRecordsInMatch = trimmed.match(/^Showing\s+(\d+)\s+records?\s+in\s+(.+)$/i);
  if (showingRecordsInMatch) {
    const entity = translateTerm(showingRecordsInMatch[2], lang);
    return `عرض ${showingRecordsInMatch[1]} سجلات في ${entity}`;
  }
  const showingRecordsMatch = trimmed.match(/^Showing\s+(\d+)\s+records?$/i);
  if (showingRecordsMatch) {
    return `عرض ${showingRecordsMatch[1]} سجلات`;
  }

  // Dynamic Run ID pattern
  const runIdMatch = trimmed.match(/^Run\s*ID\s*:\s*(.+)$/i);
  if (runIdMatch) {
    return `معرف التشغيل: ${runIdMatch[1]}`;
  }

  // Dynamic Invoice pattern
  const invoiceMatch = trimmed.match(/^Invoice\s+(#?[A-Za-z0-9\-_]+)$/i);
  if (invoiceMatch) {
    return `فاتورة ${invoiceMatch[1]}`;
  }

  // Dynamic hours / hrs pattern
  const hrsMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*(?:hrs?|hours?)$/i);
  if (hrsMatch) {
    return `${hrsMatch[1]} ساعة`;
  }

  // Dynamic Workers pattern
  const workersMatch = trimmed.match(/^(\d+)\s*Workers?$/i);
  if (workersMatch) {
    return `${workersMatch[1]} عامل`;
  }

  // 8. Regex prefix matchers — ONLY apply if the remainder sub actually translated!
  const searchByMatch = trimmed.match(/^Search\s+by\s+(.+)$/i);
  if (searchByMatch) {
    const sub = translateTerm(searchByMatch[1], lang);
    if (sub !== searchByMatch[1]) {
      return `بحث حسب ${sub}`;
    }
  }

  const filterByMatch = trimmed.match(/^Filter\s+by\s+(.+)$/i);
  if (filterByMatch) {
    const sub = translateTerm(filterByMatch[1], lang);
    if (sub !== filterByMatch[1]) {
      return `تصفية حسب ${sub}`;
    }
  }

  const allMatch = trimmed.match(/^All\s+(.+)$/i);
  if (allMatch) {
    const sub = translateTerm(allMatch[1], lang);
    if (sub !== allMatch[1]) {
      return `جميع ${sub}`;
    }
  }

  const createMatch = trimmed.match(/^(?:Create|New|Add)\s+(.+)$/i);
  if (createMatch) {
    const sub = translateTerm(createMatch[1], lang);
    if (sub !== createMatch[1]) {
      return `إضافة ${sub}`;
    }
  }

  // 9. Status prefixes
  if (/^Loading\b/i.test(trimmed)) return "جاري التحميل...";
  if (/^Saving\b/i.test(trimmed)) return "جاري الحفظ...";
  if (/^Updating\b/i.test(trimmed)) return "جاري التحديث...";
  if (/^Processing\b/i.test(trimmed)) return "جاري المعالجة...";
  if (/^Submitting\b/i.test(trimmed)) return "جاري الإرسال...";
  if (/^Signing\b/i.test(trimmed)) return "جاري التوقيع...";

  return term;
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
    "nav.hr_module": "HR Compliance & Employee Services",
    "nav.hr_section": "Human Resources",
    "nav.finance_invoices": "Finance & Invoices",
    "nav.billing_requests": "Billing Requests",
    "nav.documents": "Scope Documents",
    "nav.reports": "System Reports",
    "nav.admin": "Master Admin Console",
    "nav.audit": "SOCPA Audit Trail",
    "nav.zatca": "ZATCA EGS Compliance",
    "nav.simulator": "Pipeline Simulator & UAT",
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
    "common.currency": "SAR",
    "common.currency_name": "Saudi Riyal",
    "common.sign_out": "Sign Out",
    "common.language_toggle": "العربية",
    "common.value_chain": "Value Chain:",
    "common.quick_jump": "Quick Jump",
    "common.press_enter": "Press Enter to Jump",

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

    // Login screen
    "login.subtitle": "Enterprise Management System • Sign In",
    "login.demo_header": "Quick Demo Accounts (Click to Fill)",
    "login.password_label": "Password: Password123!",
    "login.email_field": "Email Address",
    "login.password_field": "Password",
    "login.sign_in_btn": "Sign In to ERP",
    "login.failed": "Login failed. Please verify credentials."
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
    "nav.hr_module": "الموارد البشرية والامتثال وخدمات الموظفين",
    "nav.hr_section": "الموارد البشرية",
    "nav.finance_invoices": "المالية وفواتير العملاء",
    "nav.billing_requests": "طلبات الفوترة والمستخلصات",
    "nav.documents": "مستندات المشاريع والمستودع",
    "nav.reports": "تقارير النظام والامتثال",
    "nav.admin": "لوحة التحكم الإدارية",
    "nav.audit": "سجل التدقيق النظامي (SOCPA)",
    "nav.zatca": "الربط والامتثال لهيئة الزكاة (ZATCA)",
    "nav.simulator": "محاكي دورة العمليات والفحص (UAT)",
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
    "common.currency": "ر.س",
    "common.currency_name": "ريال سعودي",
    "common.sign_out": "تسجيل الخروج",
    "common.language_toggle": "English",
    "common.value_chain": "سلسلة القيمة:",
    "common.quick_jump": "انتقال سريع",
    "common.press_enter": "اضغط Enter للانتقال",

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

    // Login screen
    "login.subtitle": "نظام الإدارة المؤسسية • تسجيل الدخول",
    "login.demo_header": "حسابات تجريبية سريعة (انقر للتعبئة)",
    "login.password_label": "كلمة المرور: Password123!",
    "login.email_field": "البريد الإلكتروني",
    "login.password_field": "كلمة المرور",
    "login.sign_in_btn": "تسجيل الدخول إلى النظام",
    "login.failed": "فشل تسجيل الدخول. يرجى التحقق من صحة البيانات."
  }
};

const LanguageContext = createContext<LanguageContextType>({
  language: "en",
  setLanguage: () => {},
  toggleLanguage: () => {},
  isRtl: false,
  t: (key) => key,
  tTerm: (term) => term,
  formatCurrency: (amount) => `SAR ${amount ?? 0}`
});

// WeakMap to track original English text of Text nodes for seamless bi-directional switching
const originalTextNodes = new WeakMap<Node, TranslationSnapshot>();
const originalPlaceholders = new WeakMap<Element, TranslationSnapshot>();

function shouldSkipNode(node: Node): boolean {
  const parent = node.parentElement;
  if (!parent) return false;
  const tag = parent.tagName.toUpperCase();
  if (
    tag === "SCRIPT" ||
    tag === "STYLE" ||
    tag === "SVG" ||
    tag === "CODE" ||
    tag === "PRE" ||
    tag === "NOSCRIPT"
  ) {
    return true;
  }
  // Don't modify user inputs/textareas content (only placeholders)
  if (tag === "TEXTAREA" || tag === "INPUT") {
    return true;
  }
  // Skip if within pre, code, or svg tree
  if (parent.closest("code, pre, svg")) {
    return true;
  }
  return false;
}

function processTextNode(node: Node, lang: Language) {
  if (shouldSkipNode(node) || !node.nodeValue) return;
  const result = localizedText(node.nodeValue, lang, originalTextNodes.get(node), value => translateTerm(value, "ar"));
  if (result.snapshot) originalTextNodes.set(node, result.snapshot); else originalTextNodes.delete(node);
  if (node.nodeValue !== result.text) node.nodeValue = result.text;
}

function processPlaceholders(root: Element | Document, lang: Language) {
  const inputs = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[placeholder], textarea[placeholder]");
  inputs.forEach(el => {
    const result = localizedText(el.placeholder, lang, originalPlaceholders.get(el), value => translateTerm(value, "ar"));
    if (result.snapshot) originalPlaceholders.set(el, result.snapshot); else originalPlaceholders.delete(el);
    if (el.placeholder !== result.text) el.placeholder = result.text;
  });
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>(() => {
    let saved: string | null;
    try { saved = localStorage.getItem("gcm_erp_language"); } catch { saved = null; }
    return (saved === "ar" || saved === "en") ? saved : "en";
  });

  const isRtl = language === "ar";

  useEffect(() => {
    try { localStorage.setItem("gcm_erp_language", language); } catch { /* Embedded session only. */ }
    document.documentElement.dir = isRtl ? "rtl" : "ltr";
    document.documentElement.lang = language;
    if (isRtl) {
      document.body.classList.add("font-arabic");
    } else {
      document.body.classList.remove("font-arabic");
    }
  }, [language, isRtl]);

  // Universal DOM Auto-Localization Engine
  useEffect(() => {
    let observer: MutationObserver | null = null;
    let isSyncing = false;

    const translateSubtree = (root: Node, lang: Language) => {
      if (root.nodeType === Node.TEXT_NODE) {
        processTextNode(root, lang);
      } else if (root.nodeType === Node.ELEMENT_NODE) {
        const walker = document.createTreeWalker(
          root,
          NodeFilter.SHOW_TEXT,
          {
            acceptNode: (n) => (shouldSkipNode(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
          }
        );
        let current: Node | null = walker.currentNode;
        while (current) {
          if (current.nodeType === Node.TEXT_NODE) {
            processTextNode(current, lang);
          }
          current = walker.nextNode();
        }
        if (root instanceof Element) {
          processPlaceholders(root, lang);
        }
      }
    };

    const runSync = () => {
      if (isSyncing) return;
      isSyncing = true;
      if (observer) observer.disconnect();
      try {
        translateSubtree(document.body, language);
        processPlaceholders(document, language);
      } finally {
        if (observer) {
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true
          });
        }
        isSyncing = false;
      }
    };

    observer = new MutationObserver(() => {
      runSync();
    });

    // Initial run
    runSync();

    return () => {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    };
  }, [language]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
  };

  const toggleLanguage = () => {
    setLanguageState((prev) => (prev === "en" ? "ar" : "en"));
  };

  const t = (key: string, fallback?: string): string => {
    return translations[language][key] || fallback || translations["en"][key] || key;
  };

  const tTerm = (term: string): string => {
    return translateTerm(term, language);
  };

  const formatCurrency = (amount: number | string | null | undefined): string => {
    if (amount === "Restricted" || amount === "restricted") {
      return language === "ar" ? "محظور" : "Restricted";
    }
    const num = Number(amount);
    if (isNaN(num)) return language === "ar" ? "0.00 ر.س" : "SAR 0.00";

    const formatted = num.toLocaleString(language === "ar" ? "ar-SA" : "en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

    return language === "ar" ? `${formatted} ر.س` : `SAR ${formatted}`;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, toggleLanguage, isRtl, t, tTerm, formatCurrency }}>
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
  if (isNaN(num)) return lang === "ar" ? "0.00 ر.س" : "SAR 0.00";

  const formatted = num.toLocaleString(lang === "ar" ? "ar-SA" : "en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  return lang === "ar" ? `${formatted} ر.س` : `SAR ${formatted}`;
}
