import React, { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Receipt,
  Plus,
  Search,
  Building2,
  CheckCircle2,
  DollarSign,
  FileText,
  Eye,
  TrendingUp,
  GitBranch
} from "lucide-react";
import axios from "axios";
import { clsx } from "clsx";
import {
  PageBreadcrumb,
  SummaryCardGrid,
  SummaryCard,
  ActionButton,
  StatusBadge,
  Pagination
} from "./SharedComponents";

export default function TransactionsList() {
  const [transactions, setTransactions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 25;
  const navigate = useNavigate();

  useEffect(() => {
    axios
      .get("/api/transactions")
      .then((res) => {
        setTransactions(Array.isArray(res.data) ? res.data : []);
        setLoading(false);
      })
      .catch(() => {
        setError("Failed to load commercial quotations and transactions.");
        setLoading(false);
      });
  }, []);

  const filteredTransactions = transactions.filter((tx) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      tx.code?.toLowerCase().includes(q) ||
      tx.subject?.toLowerCase().includes(q) ||
      tx.client?.name?.toLowerCase().includes(q) ||
      tx.status?.toLowerCase().includes(q);

    if (!matchesSearch) return false;
    if (statusFilter === "ALL") return true;
    if (statusFilter === "DRAFT") {
      return (
        tx.status === "Draft" ||
        tx.status === "DRAFT" ||
        tx.status === "Rejected"
      );
    }
    if (statusFilter === "NEEDS_MARGIN_APPROVAL") {
      return tx.status === "NEEDS_MARGIN_APPROVAL";
    }
    if (statusFilter === "PENDING") {
      return tx.status === "Pending Approval" || tx.status === "PENDING_APPROVAL" || tx.status === "Submitted";
    }
    if (statusFilter === "APPROVED") {
      return (
        tx.status === "Approved" ||
        tx.status === "APPROVED" ||
        tx.status === "Converted"
      );
    }
    if (statusFilter === "EXPIRED") {
      return tx.status === "Expired" || tx.status === "EXPIRED";
    }
    return tx.status === statusFilter;
  });

  const hasRestrictedFinance = transactions.some(
    (tx) =>
      tx.grandTotalInclVat === "Restricted" ||
      tx.totalSellingExVat === "Restricted" ||
      tx.totalVatAmount === "Restricted" ||
      tx.totalAmount === "Restricted" ||
      tx.financialSummary?.clientGrandTotalIncVat === "Restricted" ||
      tx.financialSummary?.totalRevenueExVat === "Restricted" ||
      tx.financialSummary?.clientVatAmount === "Restricted"
  );

  const formatSarOrRestricted = (val: any) => {
    if (val === "Restricted") return "SAR [RESTRICTED]";
    const num = parseFloat(val);
    if (isNaN(num)) return "SAR 0.00";
    return `SAR ${num.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  };

  const totalValue = transactions.reduce((acc, tx) => {
    const val =
      parseFloat(tx.grandTotalInclVat) ||
      parseFloat(tx.financialSummary?.clientGrandTotalIncVat) ||
      parseFloat(tx.financialSummary?.totalRevenueExVat) ||
      parseFloat(tx.totalAmount) ||
      0;
    return acc + val;
  }, 0);

  const draftCount = transactions.filter(
    (tx) => tx.status === "Draft" || tx.status === "DRAFT"
  ).length;
  const approvedCount = transactions.filter(
    (tx) =>
      tx.status === "Approved" ||
      tx.status === "APPROVED" ||
      tx.status === "Converted"
  ).length;

  const paginatedTransactions = filteredTransactions.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  return (
    <div className="w-full space-y-6 animate-fade-in">
      {/* Header Section */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white px-5 py-4 sm:px-6 sm:py-5 rounded-xl border border-brand-border shadow-xs">
        <div>
          <PageBreadcrumb
            items={[
              { label: "Commercial & Contracts" },
              { label: "Enterprise Quotes & Costing" }
            ]}
          />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Receipt size={18} />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
                Commercial Quotes & BoQ Costing
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Itemized pricing formulations, bill of quantities (BoQ), margin targets, approval governance, and 15% ZATCA VAT summaries
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton
            variant="primary"
            icon={Plus}
            onClick={() => navigate("/transactions/new")}
          >
            + Create New Quotation
          </ActionButton>
        </div>
      </div>

      {/* 4-Card Summary Grid */}
      <SummaryCardGrid>
        <SummaryCard
          title="Total Quotation Ledger Value"
          value={
            hasRestrictedFinance
              ? "SAR [RESTRICTED]"
              : `SAR ${totalValue.toLocaleString(undefined, {
                  minimumFractionDigits: 0,
                  maximumFractionDigits: 0
                })}`
          }
          icon={DollarSign}
          color="purple"
          trend={{ value: `${transactions.length} Total Quotes`, isPositive: true }}
        />
        <SummaryCard
          title="Draft / In Estimation"
          value={draftCount}
          icon={FileText}
          color="slate"
          trend={{ value: "Pricing in Progress", isPositive: true }}
        />
        <SummaryCard
          title="Approved / Converted"
          value={approvedCount}
          icon={CheckCircle2}
          color="green"
          trend={{ value: "Ready for Execution", isPositive: true }}
        />
        <SummaryCard
          title="Active Quotes"
          value={transactions.length - draftCount}
          icon={TrendingUp}
          color="blue"
          trend={{ value: "In Commercial Play", isPositive: true }}
        />
      </SummaryCardGrid>

      {/* Search & Segmented Filtering */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        <div className="p-4 border-b border-brand-border bg-slate-50/60 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
            <div className="relative flex-1 max-w-md w-full">
              <Search
                className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                size={15}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search quotes by code, subject, or customer..."
                className="w-full h-9 ps-9 pe-3 bg-white border border-brand-border rounded-lg text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-brand-purple transition-all"
              />
            </div>
            <div className="text-xs text-slate-500">
              Showing{" "}
              <span className="text-slate-900 font-semibold tabular-nums">
                {filteredTransactions.length}
              </span>{" "}
              of <span className="tabular-nums">{transactions.length}</span> records
            </div>
          </div>

          {/* Status Tabs */}
          <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100/90 border border-slate-200/80 p-1 rounded-xl">
            {[
              { id: "ALL", label: "All Quotes (جميع عروض الأسعار)" },
              { id: "DRAFT", label: "Draft & Costing (مسودات)" },
              { id: "NEEDS_MARGIN_APPROVAL", label: "Needs Margin Approval (اعتماد الهامش)" },
              { id: "PENDING", label: "Pending Approval (بانتظار الاعتماد)" },
              { id: "APPROVED", label: "Approved / Converted (معتمدة)" },
              { id: "EXPIRED", label: "Expired (منتهية)" }
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setStatusFilter(tab.id);
                  setCurrentPage(1);
                }}
                className={clsx(
                  "px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer",
                  statusFilter === tab.id
                    ? "bg-white text-brand-purple font-semibold shadow-xs ring-1 ring-slate-200/70"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse">
            <thead>
              <tr className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <th className="px-4 py-3 text-start whitespace-nowrap">
                  Quote Code
                </th>
                <th className="px-4 py-3 text-start">
                  Subject & Scope
                </th>
                <th className="px-4 py-3 text-start">
                  Client Partner
                </th>
                <th className="px-4 py-3 text-end whitespace-nowrap">
                  Total Selling Ex-VAT
                </th>
                <th className="px-4 py-3 text-end whitespace-nowrap">
                  15% VAT (SAR)
                </th>
                <th className="px-4 py-3 text-end whitespace-nowrap">
                  Grand Total (SAR)
                </th>
                <th className="px-4 py-3 text-start whitespace-nowrap">
                  Status
                </th>
                <th className="px-4 py-3 text-end whitespace-nowrap">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs sm:text-sm text-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="flex flex-col items-center justify-center space-y-2">
                      <div className="animate-spin text-brand-purple w-6 h-6 border-2 border-current border-t-transparent rounded-full" />
                      <p className="text-slate-500 font-medium text-xs">
                        Loading quotation ledger...
                      </p>
                    </div>
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-6 py-8 text-center text-red-700 bg-red-50/70 text-xs font-medium"
                  >
                    {error}
                  </td>
                </tr>
              ) : filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-14 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <div className="w-11 h-11 bg-slate-100 rounded-xl flex items-center justify-center text-slate-400 mb-3">
                        <Receipt size={22} />
                      </div>
                      <h3 className="text-slate-900 font-semibold text-sm mb-1">
                        No Quotations Found
                      </h3>
                      <p className="text-slate-500 text-xs max-w-sm mx-auto mb-4">
                        No transactions match your search or filter. Create a new quotation to get started.
                      </p>
                      <ActionButton
                        variant="primary"
                        icon={Plus}
                        onClick={() => navigate("/transactions/new")}
                      >
                        Create New Quotation
                      </ActionButton>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedTransactions.map((tx) => {
                  const rawSell = tx.totalSellingExVat ?? tx.financialSummary?.totalRevenueExVat;
                  const sellExVat = rawSell === "Restricted" ? "Restricted" : (Number(rawSell) || 0);
                  const rawVat = tx.totalVatAmount ?? tx.financialSummary?.clientVatAmount;
                  const vat =
                    rawVat === "Restricted" || sellExVat === "Restricted"
                      ? "Restricted"
                      : (Number(rawVat) || Number(sellExVat) * 0.15 || 0);
                  const rawGrand =
                    tx.grandTotalInclVat ??
                    tx.financialSummary?.clientGrandTotalIncVat ??
                    tx.totalAmount;
                  const grandTotal =
                    rawGrand === "Restricted" || sellExVat === "Restricted" || vat === "Restricted"
                      ? "Restricted"
                      : (Number(rawGrand) || (Number(sellExVat) + Number(vat)) || 0);

                  return (
                    <tr
                      key={tx.id}
                      className="hover:bg-slate-50/70 transition-colors group cursor-pointer"
                      onClick={() => navigate(`/transactions/${tx.id}`)}
                    >
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-brand-purple font-mono bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-100">
                            {tx.code}
                          </span>
                          {(tx.revisionCount || 0) > 0 && (
                            <span className="text-[11px] font-mono font-medium bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-md border border-slate-200 inline-flex items-center gap-0.5">
                              <GitBranch size={10} /> R{tx.revisionCount}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="font-semibold text-slate-900 text-xs sm:text-sm group-hover:text-brand-purple transition-colors block">
                          {tx.subject || "Quotation Package"}
                        </span>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                          <span>{tx.lineItems?.length || 0} line items</span>
                          {tx.rfq && (
                            <span className="font-mono text-indigo-600">
                              RFQ: {tx.rfq.code}
                            </span>
                          )}
                          {tx.proposal && (
                            <span className="font-mono text-emerald-700 font-medium">
                              Prop: {tx.proposal.code}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5">
                          <Building2
                            size={14}
                            className="text-slate-400 shrink-0"
                          />
                          <span className="text-xs sm:text-sm font-medium text-slate-800">
                            {tx.client?.name || "Corporate Client"}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-end font-mono font-medium text-xs text-slate-800 tabular-nums whitespace-nowrap">
                        {formatSarOrRestricted(sellExVat)}
                      </td>
                      <td className="px-4 py-3.5 text-end font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatSarOrRestricted(vat)}
                      </td>
                      <td className="px-4 py-3.5 text-end font-mono font-semibold text-xs sm:text-sm text-brand-purple tabular-nums whitespace-nowrap">
                        {formatSarOrRestricted(grandTotal)}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <StatusBadge
                          status={
                            tx.status === "NEEDS_MARGIN_APPROVAL"
                              ? "Needs Margin Approval"
                              : tx.status || "Draft"
                          }
                          variant={
                            tx.status === "Approved" || tx.status === "Converted"
                              ? "success"
                              : tx.status === "Pending Approval" || tx.status === "NEEDS_MARGIN_APPROVAL"
                              ? "warning"
                              : tx.status === "Rejected" || tx.status === "Expired"
                              ? "error"
                              : "purple"
                          }
                        />
                      </td>
                      <td
                        className="px-4 py-3.5 text-end whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Link
                            to={`/transactions/${tx.id}`}
                            className="px-2.5 py-1 text-xs font-medium text-brand-purple bg-white hover:bg-indigo-50 rounded-lg border border-brand-border transition-colors inline-flex items-center gap-1"
                          >
                            <Eye size={13} /> View
                          </Link>
                          {tx.proposalId && (
                            <Link
                              to={`/proposals/${tx.proposalId}`}
                              className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg border border-brand-border transition-colors"
                              title="Go to Proposal"
                            >
                              Proposal →
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <Pagination
          currentPage={currentPage}
          totalPages={Math.max(1, Math.ceil(filteredTransactions.length / pageSize))}
          totalItems={filteredTransactions.length}
          pageSize={pageSize}
          onPageChange={(page) => setCurrentPage(page)}
        />
      </div>
    </div>
  );
}
