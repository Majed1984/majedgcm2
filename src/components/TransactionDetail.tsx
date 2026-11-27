import React, { useState, useEffect } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { 
  ArrowLeft, Save, FileText, Plus, Trash2, ShieldCheck, 
  Receipt, DollarSign, Building2, CheckCircle2, Clock, 
  Percent, ArrowRight, AlertCircle, FileCode2
} from "lucide-react";
import axios from "axios";
import { 
  PageBreadcrumb, 
  WorkflowStepper, 
  WorkflowStep, 
  SummaryCardGrid, 
  SummaryCard, 
  ActionButton, 
  StatusBadge, 
  FormError 
} from "./SharedComponents";

export default function TransactionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [tx, setTx] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [addingLine, setAddingLine] = useState(false);

  // New line item draft state
  const [newLineItem, setNewLineItem] = useState({
    description: "",
    quantity: 1,
    unit: "PCS",
    costPricePerUnitExVat: 0,
    sellingPricePerUnitExVat: 0,
    vatRatePercentage: 15
  });

  useEffect(() => {
    fetchTx();
  }, [id]);

  const fetchTx = async () => {
    try {
      const res = await axios.get(`/api/transactions/${id}`);
      setTx(res.data);
    } catch (err: any) {
      setFormError("Failed to load commercial quotation.");
    } finally {
      setLoading(false);
    }
  };

  const handleAddLineItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLineItem.description.trim()) {
      setFormError("Line item description is required.");
      return;
    }

    setFormError(null);
    setAddingLine(true);
    try {
      await axios.post(`/api/transactions/${id}/line-items`, {
        itemNumber: (tx.lineItems?.length || 0) + 1,
        description: newLineItem.description,
        quantity: Number(newLineItem.quantity) || 1,
        unit: newLineItem.unit || "PCS",
        costPricePerUnitExVat: Number(newLineItem.costPricePerUnitExVat) || 0,
        sellingPricePerUnitExVat: Number(newLineItem.sellingPricePerUnitExVat) || 0,
        vatRatePercentage: newLineItem.vatRatePercentage === ("" as any) || newLineItem.vatRatePercentage === undefined || newLineItem.vatRatePercentage === null ? 15 : Number(newLineItem.vatRatePercentage)
      });
      setNewLineItem({
        description: "",
        quantity: 1,
        unit: "PCS",
        costPricePerUnitExVat: 0,
        sellingPricePerUnitExVat: 0,
        vatRatePercentage: 15
      });
      fetchTx();
    } catch (err: any) {
      setFormError(err.response?.data?.error || "Failed to add line item to quotation.");
    } finally {
      setAddingLine(false);
    }
  };

  const handleDeleteLineItem = async (liId: string) => {
    setFormError(null);
    try {
      await axios.delete(`/api/transactions/${id}/line-items/${liId}`);
      fetchTx();
    } catch (err: any) {
      setFormError("Failed to delete line item.");
    }
  };

  if (loading) {
    return (
      <div className="w-full space-y-6 animate-pulse">
        <div className="h-6 bg-slate-200 rounded w-1/4 mb-4"></div>
        <div className="h-32 bg-slate-200 rounded-2xl"></div>
      </div>
    );
  }

  if (!tx) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb items={[{ label: "Commercial & Contracts" }, { label: "Enterprise Quotes & Costing", href: "/transactions" }]} />
        <div className="p-8 text-center bg-red-50 text-red-700 rounded-2xl max-w-xl mx-auto border border-red-200">
          <AlertCircle className="mx-auto mb-2 text-red-600" size={32} />
          <h3 className="font-extrabold text-sm">Quotation Not Found</h3>
          <div className="mt-4">
            <ActionButton variant="outline" onClick={() => navigate("/transactions")}>
              Back to Transactions
            </ActionButton>
          </div>
        </div>
      </div>
    );
  }

  const workflowSteps: WorkflowStep[] = [
    { id: "quote-header", stepNumber: 1, label: "Quotation Header", subtitle: "Customer & Terms", state: "completed" },
    { id: "boq-lines", stepNumber: 2, label: "BoQ Line Items", subtitle: `${tx.lineItems?.length || 0} Cost Lines Formulated`, state: "current" },
    { id: "margin-vat", stepNumber: 3, label: "Margin & 15% VAT", subtitle: "Financial Ledger Sync", state: tx.lineItems?.length > 0 ? "completed" : "upcoming" },
    { id: "proposal-link", stepNumber: 4, label: "Link to Proposal", subtitle: tx.proposalId ? "Bound to Proposal" : "Ready to Attach", href: tx.proposalId ? `/proposals/${tx.proposalId}` : undefined, state: tx.proposalId ? "completed" : "upcoming" },
  ];

  const totalCost = tx.totalCostExVat || tx.lineItems?.reduce((acc: number, item: any) => acc + ((item.costPricePerUnitExVat || 0) * (item.quantity || 1)), 0) || 0;
  const totalSell = tx.totalSellingExVat || tx.financialSummary?.totalRevenueExVat || tx.lineItems?.reduce((acc: number, item: any) => acc + ((item.sellingPricePerUnitExVat || 0) * (item.quantity || 1)), 0) || 0;
  const vatAmount = tx.totalVatAmount || (totalSell * 0.15) || 0;
  const grandTotal = tx.grandTotalInclVat || (totalSell + vatAmount) || 0;
  const grossMargin = totalSell > 0 ? (((totalSell - totalCost) / totalSell) * 100).toFixed(1) : "0.0";

  return (
    <div className="w-full space-y-6 animate-fade-in">
      <PageBreadcrumb 
        items={[
          { label: "Commercial & Contracts" }, 
          { label: "Enterprise Quotes & Costing", href: "/transactions" }, 
          { label: tx.code }
        ]} 
      />

      <WorkflowStepper 
        title="Commercial Quotation Pipeline • مسار تسعير جدول الكميات"
        steps={workflowSteps} 
      />

      <FormError message={formError} />

      {/* Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-brand-border shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center shadow-xs shrink-0">
            <Receipt size={28} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold text-brand-purple bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                {tx.code}
              </span>
              <StatusBadge status={tx.status || "Draft"} variant={tx.status === "Approved" ? "success" : "purple"} />
              <span className="text-[11px] font-bold text-brand-text-secondary">
                Currency: SAR (Saudi Riyal)
              </span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-brand-text-primary mt-1">
              {tx.subject || "Quotation & Bill of Quantities"}
            </h1>
            <div className="flex items-center gap-4 text-xs text-brand-text-secondary mt-1 flex-wrap">
              <span className="flex items-center gap-1.5 font-semibold text-brand-text-primary">
                <Building2 size={13} className="text-brand-text-secondary" />
                {tx.client?.name || "Corporate Client"}
              </span>
              {tx.rfq && (
                <Link to={`/rfqs/${tx.rfq.id}`} className="hover:text-brand-purple font-mono underline">
                  RFQ: {tx.rfq?.code || tx.rfq?.rfqNumber}
                </Link>
              )}
              {tx.proposal && (
                <Link to={`/proposals/${tx.proposal.id}`} className="hover:text-brand-purple font-mono underline">
                  Proposal: {tx.proposal?.code || tx.proposal?.proposalNumber}
                </Link>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {tx.proposalId && (
            <Link
              to={`/proposals/${tx.proposalId}`}
              className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-brand-purple border border-indigo-200 rounded-xl font-bold flex items-center gap-1.5 transition-colors text-xs shadow-xs"
            >
              <FileCode2 size={14} /> Open Proposal Dossier →
            </Link>
          )}
          <ActionButton
            variant="outline"
            icon={ArrowLeft}
            onClick={() => navigate("/transactions")}
          >
            Back to Quotes
          </ActionButton>
        </div>
      </div>

      {/* 4-Card Financial Summary Grid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Cost Excl. VAT"
          value={`SAR ${Number(totalCost).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          icon={DollarSign}
          color="slate"
          trend={{ value: "Direct & Indirect Cost", isPositive: true }}
        />
        <SummaryCard
          title="Total Selling Excl. VAT"
          value={`SAR ${Number(totalSell).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          icon={Receipt}
          color="blue"
          trend={{ value: `Gross Margin: ${grossMargin}%`, isPositive: true }}
        />
        <SummaryCard
          title="15% ZATCA VAT Amount"
          value={`SAR ${Number(vatAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          icon={Percent}
          color="amber"
          trend={{ value: "Standard Tax Rate", isPositive: true }}
        />
        <SummaryCard
          title="Grand Total (Incl. VAT)"
          value={`SAR ${Number(grandTotal).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          icon={CheckCircle2}
          color="purple"
          trend={{ value: "Customer Payable Amount", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Interactive Bill of Quantities (BoQ) Table */}
      <div className="bg-white rounded-2xl border border-brand-border shadow-xs overflow-hidden space-y-4">
        <div className="p-5 border-b border-brand-border bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-brand-text-primary">Itemized Bill of Quantities (BoQ)</h3>
            <p className="text-xs text-brand-text-secondary mt-0.5">
              Line-by-line technical specification, unit cost, sales price, and markup percentage
            </p>
          </div>
          <span className="text-xs font-bold text-brand-purple bg-indigo-50 border border-indigo-100 px-3 py-1 rounded-lg self-start sm:self-auto">
            {tx.lineItems?.length || 0} Line Items
          </span>
        </div>

        {/* Line Items Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-brand-border">
                <th className="px-4 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">#</th>
                <th className="px-4 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">Description</th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">Qty</th>
                <th className="px-4 py-3 text-[10px] font-extrabold text-brand-text-secondary uppercase">Unit</th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">Unit Cost (SAR)</th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">Unit Sell (SAR)</th>
                <th className="px-4 py-3 text-center text-[10px] font-extrabold text-brand-text-secondary uppercase">Margin %</th>
                <th className="px-4 py-3 text-right text-[10px] font-extrabold text-brand-text-secondary uppercase">Total Sell (SAR)</th>
                <th className="px-4 py-3 text-center text-[10px] font-extrabold text-brand-text-secondary uppercase">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border text-xs">
              {(!tx.lineItems || tx.lineItems.length === 0) ? (
                <tr>
                  <td colSpan={9} className="px-6 py-12 text-center text-brand-text-secondary">
                    No line items added yet. Use the formulation form below to add itemized costs.
                  </td>
                </tr>
              ) : (
                tx.lineItems.map((li: any, idx: number) => {
                  const lineCost = (li.costPricePerUnitExVat || 0) * (li.quantity || 1);
                  const lineSell = (li.sellingPricePerUnitExVat || 0) * (li.quantity || 1);
                  const lineMargin = lineSell > 0 ? (((lineSell - lineCost) / lineSell) * 100).toFixed(1) : "0.0";

                  return (
                    <tr key={li.id || idx} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-brand-text-secondary">{idx + 1}</td>
                      <td className="px-4 py-3 font-semibold text-brand-text-primary">{li.description}</td>
                      <td className="px-4 py-3 text-right font-mono">{li.quantity}</td>
                      <td className="px-4 py-3 font-mono text-brand-text-secondary uppercase">{li.unit || "PCS"}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        SAR {Number(li.costPricePerUnitExVat || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                        SAR {Number(li.sellingPricePerUnitExVat || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 text-slate-700">
                          {lineMargin}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-black text-brand-text-primary">
                        SAR {Number(lineSell).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <button
                          onClick={() => handleDeleteLineItem(li.id)}
                          className="p-1 hover:text-red-600 text-brand-text-secondary transition-colors cursor-pointer"
                          title="Remove Line Item"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Add Line Item Subform */}
        <div className="p-5 bg-slate-50 border-t border-brand-border">
          <h4 className="text-xs font-bold uppercase tracking-wider text-brand-text-primary mb-3">
            + Add Bill of Quantities (BoQ) Line Item
          </h4>
          <form onSubmit={handleAddLineItem} className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] font-bold text-brand-text-secondary">Description *</label>
              <input
                type="text"
                required
                value={newLineItem.description}
                onChange={(e) => setNewLineItem({ ...newLineItem, description: e.target.value })}
                placeholder="e.g. Heavy Crawler Crane 250T (Daily Shift)"
                className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-medium text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-brand-text-secondary">Quantity</label>
              <input
                type="number"
                min="1"
                step="1"
                required
                value={newLineItem.quantity}
                onChange={(e) => setNewLineItem({ ...newLineItem, quantity: Number(e.target.value) })}
                className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-mono font-bold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-brand-text-secondary">Unit</label>
              <select
                value={newLineItem.unit}
                onChange={(e) => setNewLineItem({ ...newLineItem, unit: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-semibold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
              >
                <option value="PCS">PCS</option>
                <option value="HOURS">HOURS</option>
                <option value="DAYS">DAYS</option>
                <option value="MONTHS">MONTHS</option>
                <option value="LOT">LOT</option>
                <option value="TRIPS">TRIPS</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-brand-text-secondary">Cost Price (SAR)</label>
              <input
                type="number"
                step="0.01"
                value={newLineItem.costPricePerUnitExVat}
                onChange={(e) => setNewLineItem({ ...newLineItem, costPricePerUnitExVat: Number(e.target.value) })}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-mono font-bold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-brand-text-secondary">Selling Price (SAR) *</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step="0.01"
                  required
                  value={newLineItem.sellingPricePerUnitExVat}
                  onChange={(e) => setNewLineItem({ ...newLineItem, sellingPricePerUnitExVat: Number(e.target.value) })}
                  placeholder="0.00"
                  className="w-full px-3 py-2 bg-white border border-brand-border rounded-xl text-xs font-mono font-bold text-brand-text-primary focus:outline-none focus:ring-1 focus:ring-brand-purple"
                />
                <ActionButton
                  type="submit"
                  variant="primary"
                  icon={Plus}
                  loading={addingLine}
                  className="shrink-0"
                >
                  Add
                </ActionButton>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
