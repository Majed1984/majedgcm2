import React, { useState } from "react";
import { Calculator, FileCheck, Layers } from "lucide-react";
import PayrollReadyList from "./PayrollReadyList";
import InvoiceReadyList from "./InvoiceReadyList";
import { PageBreadcrumb } from "../SharedComponents";

export default function ProcessingHub() {
  const [activeTab, setActiveTab] = useState<"payroll" | "invoice">("payroll");

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white px-5 py-4 sm:px-6 sm:py-5 rounded-xl border border-brand-border shadow-xs">
        <div className="space-y-1 min-w-0">
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Processing & Billing Hub" }]} />
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">Manpower Processing & Billing Hub</h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Transform verified craftsman timesheets into KSA WPS compliant payroll archives and ZATCA tax invoice batches.
              </p>
            </div>
          </div>
        </div>

        {/* Tab Switcher Pills */}
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100/90 rounded-xl border border-slate-200/80 shrink-0">
          <button
            onClick={() => setActiveTab("payroll")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold text-xs transition-all cursor-pointer ${
              activeTab === "payroll"
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            WPS Payroll Export
          </button>
          <button
            onClick={() => setActiveTab("invoice")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold text-xs transition-all cursor-pointer ${
              activeTab === "invoice"
                ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <FileCheck className="w-3.5 h-3.5" />
            Client Invoicing Queue
          </button>
        </div>
      </div>

      {/* Active Tab View */}
      <div>
        {activeTab === "payroll" && <PayrollReadyList />}
        {activeTab === "invoice" && <InvoiceReadyList />}
      </div>
    </div>
  );
}
