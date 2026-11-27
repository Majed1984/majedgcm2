import React, { useState } from "react";
import { Calculator, FileCheck, Layers } from "lucide-react";
import PayrollReadyList from "./PayrollReadyList";
import InvoiceReadyList from "./InvoiceReadyList";
import { PageBreadcrumb } from "../SharedComponents";

export default function ProcessingHub() {
  const [activeTab, setActiveTab] = useState<"payroll" | "invoice">("payroll");

  return (
    <div className="w-full space-y-6 animate-fade-in p-6 bg-slate-50 min-h-screen">
      {/* Top Header & Breadcrumb */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
        <div className="space-y-1">
          <PageBreadcrumb items={[{ label: "Logistics & Resources" }, { label: "Processing & Billing Hub" }]} />
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-purple-50 text-purple-700 rounded-lg">
              <Calculator className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Manpower Processing & Billing Hub</h1>
              <p className="text-sm text-slate-500">
                Transform verified craftsman timesheets into KSA WPS compliant payroll archives and ZATCA tax invoice batches.
              </p>
            </div>
          </div>
        </div>

        {/* Tab Switcher Pills */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
          <button
            onClick={() => setActiveTab("payroll")}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-xs transition-all ${
              activeTab === "payroll"
                ? "bg-white text-purple-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Calculator className="w-4 h-4" />
            WPS Payroll Export
          </button>
          <button
            onClick={() => setActiveTab("invoice")}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-xs transition-all ${
              activeTab === "invoice"
                ? "bg-white text-purple-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <FileCheck className="w-4 h-4" />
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
