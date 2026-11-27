import React, { useState } from "react";
import { Calculator, FileCheck } from "lucide-react";
import PayrollReadyList from "./PayrollReadyList";
import InvoiceReadyList from "./InvoiceReadyList";

export default function ProcessingHub() {
  const [activeTab, setActiveTab] = useState<"payroll" | "invoice">("payroll");

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-col gap-2 mb-4">
        <h2 className="text-xl font-bold text-slate-800">Approve & Process</h2>
        <p className="text-sm text-slate-500">Process finalized timesheets into payroll and client invoices.</p>
      </div>
      
      <div className="flex gap-4 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab("payroll")}
          className={`flex items-center gap-2 px-4 py-2 font-semibold text-sm rounded-t-lg transition-colors ${
            activeTab === "payroll" ? "bg-indigo-50 text-indigo-700 border-b-2 border-indigo-600" : "text-slate-500 hover:text-slate-800"
          }`}
        >
          <Calculator size={16} />
          Payroll Processing
        </button>
        <button
          onClick={() => setActiveTab("invoice")}
          className={`flex items-center gap-2 px-4 py-2 font-semibold text-sm rounded-t-lg transition-colors ${
            activeTab === "invoice" ? "bg-indigo-50 text-indigo-700 border-b-2 border-indigo-600" : "text-slate-500 hover:text-slate-800"
          }`}
        >
          <FileCheck size={16} />
          Invoice Processing
        </button>
      </div>

      <div className="pt-2">
        {activeTab === "payroll" && <PayrollReadyList />}
        {activeTab === "invoice" && <InvoiceReadyList />}
      </div>
    </div>
  );
}
