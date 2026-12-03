import React, { useState, useEffect } from "react";
import { useParams, Link, useLocation } from "react-router-dom";
import { ArrowLeft, Save, Plus, FileText, DollarSign, Calculator, Layers } from "lucide-react";
import axios from "axios";
import { PageBreadcrumb, ActionButton, WorkflowStepper, FormError, getRfqWorkflowSteps, getProposalWorkflowSteps } from "./SharedComponents";

export default function LinkedTransaction() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const isProposal = location.pathname.includes("/proposals/");
  
  const [parent, setParent] = useState<any>(null);
  const [transaction, setTransaction] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // Line item form
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [unit, setUnit] = useState("EA");
  const [costPrice, setCostPrice] = useState<number | string>(0);
  const [sellingPrice, setSellingPrice] = useState<number | string>(0);
  const [vatRate, setVatRate] = useState<number | string>(15);
  const [addingItem, setAddingItem] = useState(false);

  const parentType = isProposal ? "proposals" : "rfqs";
  const parentName = isProposal ? "Proposal" : "Enquiry";

  useEffect(() => {
    fetchData();
  }, [id, isProposal]);

  const fetchData = async () => {
    if (!id) return;
    try {
      const parentRes = await axios.get(`/api/${parentType}/${id}`);
      setParent(parentRes.data);
      try {
        const trxRes = await axios.get(`/api/${parentType}/${id}/transaction`);
        setTransaction(trxRes.data);
      } catch (e) {
        setTransaction(null);
      }
      setLoading(false);
    } catch (e) {
      console.warn(e);
      setLoading(false);
    }
  };

  const createTransaction = async () => {
    setFormError(null);
    try {
      const payload: any = {
        clientId: parent.clientId,
        subject: parent.title,
        transactionType: isProposal ? "PROPOSAL" : "RFQ",
        currency: "SAR"
      };
      if (isProposal && parent.rfqId) {
        payload.rfqId = parent.rfqId;
      }
      await axios.post(`/api/${parentType}/${id}/transaction`, payload);
      fetchData();
    } catch (e) {
      setFormError("Failed to initialize commercial transaction sheet.");
    }
  };

  const addLineItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transaction?.id || !description.trim()) return;
    setAddingItem(true);
    setFormError(null);
    try {
      await axios.post(`/api/transactions/${transaction.id}/line-items`, {
        description: description.trim(),
        quantity: Number(quantity),
        costPricePerUnitExVat: Number(costPrice),
        sellingPricePerUnitExVat: Number(sellingPrice),
        vatRatePercentage: Number(vatRate),
        unit,
        itemNumber: (transaction?.lineItems?.length || 0) + 1
      });
      setDescription("");
      setQuantity(1);
      setCostPrice(0);
      setSellingPrice(0);
      fetchData();
    } catch (e) {
      setFormError("Failed to register line item in quotation ledger.");
    } finally {
      setAddingItem(false);
    }
  };

  if (loading) {
    return (
      <div className="w-full p-16 text-center text-xs font-bold text-slate-500">
        <div className="flex items-center justify-center gap-2">
          <div className="w-4 h-4 border-2 border-brand-purple border-t-transparent rounded-full animate-spin"></div>
          Retrieving quotation & BoQ costing sheet...
        </div>
      </div>
    );
  }

  if (!parent) {
    return (
      <div className="w-full p-8 text-center text-red-600 bg-red-50 border border-red-200 rounded-2xl">
        {parentName} record not found.
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 animate-fade-in pb-16">
      <FormError message={formError} />

      {/* Breadcrumb Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <PageBreadcrumb items={[
          { label: "Sales & CRM", href: `/${parentType}` },
          { label: isProposal ? "Proposals Matrix" : "Enquiries & RFQs", href: `/${parentType}` },
          { label: parent.code, href: `/${parentType}/${parent.id}` },
          { label: "Quotation & BoQ Sheet" }
        ]} />
        <Link 
          to={`/${parentType}/${id}`} 
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-brand-purple transition-colors self-start sm:self-auto"
        >
          <ArrowLeft size={14} /> Back to Dossier
        </Link>
      </div>

      {/* Persistent 6-step Workflow Stepper */}
      <div className="bg-white rounded-2xl border border-brand-border p-5 shadow-xs">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Commercial Lifecycle
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              {isProposal ? "Step 2 of 7: Rate Card Breakdown" : "Step 5 of 6: Costing & Quotation BoQ"}
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            Dossier: {parent.code}
          </span>
        </div>
        <WorkflowStepper 
          steps={isProposal 
            ? getProposalWorkflowSteps(parent.id, parent.status, "transaction") 
            : getRfqWorkflowSteps(parent.id, parent.status, "transaction")
          } 
        />
      </div>

      {!transaction ? (
        <div className="bg-white p-12 text-center rounded-2xl border border-brand-border shadow-xs space-y-4">
          <div className="w-16 h-16 bg-indigo-50 border border-indigo-100 rounded-2xl flex items-center justify-center text-brand-purple mx-auto">
            <Calculator size={32} />
          </div>
          <h2 className="text-lg font-black text-slate-900">No Transaction Ledger Initialized</h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
            Initialize the financial costing and quotation BoQ ledger for this {parentName.toLowerCase()} to add line items, calculate markup margins, and generate client pricing.
          </p>
          <ActionButton onClick={createTransaction} variant="primary" icon={Plus}>
            Initialize Transaction Ledger
          </ActionButton>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-brand-border shadow-xs p-6 space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4 flex-wrap gap-4">
            <div>
              <h2 className="text-lg font-black text-slate-900 tracking-tight">Financial Line Items & Margin Sheet</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Itemized breakdown of labor, mobilization, machinery, and equipment rates in <strong className="font-mono text-slate-800">SAR</strong>.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold px-3 py-1 bg-slate-100 rounded-lg text-slate-700">
                Currency: <strong className="font-mono text-indigo-700">SAR (Saudi Riyal)</strong>
              </span>
              <Link
                to={`/transactions/${transaction.id}`}
                className="px-3.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-200 rounded-xl text-xs font-bold transition-colors"
              >
                Open Full Quotation Workspace ({transaction.code}) →
              </Link>
            </div>
          </div>

          {/* Add Line Item Form */}
          <form onSubmit={addLineItem} className="bg-slate-50/70 p-4 rounded-xl border border-slate-200 space-y-3">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 block">
              + Append New BoQ Quotation Line Item
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end text-xs">
              <div className="lg:col-span-4">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Item Description *</label>
                <input 
                  required 
                  placeholder="e.g. 100-Ton All-Terrain Mobile Crane (12h Shift)"
                  value={description} 
                  onChange={e => setDescription(e.target.value)} 
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold focus:border-indigo-600 focus:outline-none" 
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Qty</label>
                <input 
                  required 
                  type="number" 
                  min="1"
                  value={quantity} 
                  onChange={e => setQuantity(Number(e.target.value))} 
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold font-mono focus:border-indigo-600 focus:outline-none" 
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Unit</label>
                <input 
                  required 
                  placeholder="Shift"
                  value={unit} 
                  onChange={e => setUnit(e.target.value)} 
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold focus:border-indigo-600 focus:outline-none" 
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Cost Rate (SAR)</label>
                <input 
                  required 
                  type="number" 
                  step="0.01" 
                  value={costPrice} 
                  onChange={e => setCostPrice(e.target.value)} 
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold font-mono focus:border-indigo-600 focus:outline-none" 
                />
              </div>

              <div className="lg:col-span-2">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Selling Rate (SAR)</label>
                <input 
                  required 
                  type="number" 
                  step="0.01" 
                  value={sellingPrice} 
                  onChange={e => setSellingPrice(e.target.value)} 
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold font-mono focus:border-indigo-600 focus:outline-none" 
                />
              </div>

              <div className="lg:col-span-1">
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">VAT %</label>
                <input 
                  required 
                  type="number" 
                  step="0.01" 
                  value={vatRate} 
                  onChange={e => setVatRate(e.target.value)} 
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold font-mono focus:border-indigo-600 focus:outline-none" 
                />
              </div>

              <div className="lg:col-span-1">
                <ActionButton 
                  type="submit" 
                  variant="primary" 
                  loading={addingItem}
                  className="w-full h-[38px]"
                  icon={Plus}
                >
                  Add
                </ActionButton>
              </div>
            </div>
          </form>

          {/* Line Items Table */}
          <div className="overflow-x-auto border border-brand-border rounded-xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-brand-border text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3 text-right">Cost Rate (SAR)</th>
                  <th className="px-4 py-3 text-right">Selling Rate (SAR)</th>
                  <th className="px-4 py-3 text-right">Markup %</th>
                  <th className="px-4 py-3 text-right">Gross Margin %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-border font-semibold">
                {transaction.lineItems?.map((item: any) => {
                  const isRestricted = (v: unknown) => typeof v === "string" && v.toLowerCase().includes("restrict");
                  const fmtRate = (v: unknown) => {
                    if (isRestricted(v)) return "Restricted";
                    const n = Number(v ?? 0);
                    return Number.isFinite(n)
                      ? `SAR ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : "Restricted";
                  };
                  const fmtPct = (v: unknown) => {
                    if (isRestricted(v)) return "Restricted";
                    if (v === null || v === undefined || v === "") return "0.00%";
                    const n = Number(v);
                    return Number.isFinite(n) ? `${n.toFixed(2)}%` : "Restricted";
                  };
                  return (
                  <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                    <td className="px-4 py-3 font-extrabold text-slate-900">{item.description}</td>
                    <td className="px-4 py-3 text-right font-mono">{item.quantity} {item.unit || "EA"}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-700">{fmtRate(item.costPricePerUnitExVat)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-brand-purple">{fmtRate(item.sellingPricePerUnitExVat)}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">{fmtPct(item.markupPercentage)}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-emerald-600">{fmtPct(item.grossMarginPercentage)}</td>
                  </tr>
                  );
                })}
                {(!transaction.lineItems || transaction.lineItems.length === 0) && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400 italic">
                      No line items registered in this transaction ledger yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
