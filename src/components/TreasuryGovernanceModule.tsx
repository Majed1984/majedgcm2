import {getAuthenticatedRole as sessionRoleValue} from "../lib/authUtils";
import { hasPermission, shouldMask } from "../lib/erp-engines";
import { exportCsvSafe } from "../lib/csvExport";
import React, { useState, useEffect, useCallback, useRef } from "react";
import axios from "axios";
import { runWithConcurrency } from "../lib/clientRequestCache";
import {
  Landmark,
  FileCheck,
  Truck,
  Globe,
  Lock,
  Unlock,
  BarChart3,
  Receipt,
  RefreshCw,
  Plus,
  Download,
  CheckCircle2,
  XCircle,
  Scale,
  DollarSign,
  ArrowLeftRight,
} from "lucide-react";
import { formatSafe } from "../lib/dateUtils";
import {
  PageBreadcrumb,
  SummaryCardGrid,
  SummaryCard,
  StatusBadge,
  ActionButton,
  FormError,
  FormSuccess,
} from "./SharedComponents";

type TabId = "BANKS" | "PDC" | "COD_ADJ" | "FX" | "FISCAL_BUDGET" | "TAX_RETENTION";

const formatSAR = (val: unknown) => {
  if (typeof val === "string" && val.toLowerCase().includes("restrict")) return "SAR [RESTRICTED]";
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return "SAR 0.00";
  return `SAR ${num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const makeIdempotencyKey = (prefix: string) => {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
};

export default function TreasuryGovernanceModule() {
  const role = sessionRoleValue() || "Viewer";
  const isFinanceMasked = shouldMask(role, "finance_totals");
  const canEditReconciliation = hasPermission(role, "finance", "edit");
  const canApproveReconciliation = hasPermission(role, "finance", "approve");
  const [activeTab, setActiveTab] = useState<TabId>("BANKS");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [banks, setBanks] = useState<any[]>([]);
  const [statementLines, setStatementLines] = useState<Array<{description: string; amount: string; reference: string}>>([{description: "", amount: "", reference: ""}]);
  const [bankAdjustments, setBankAdjustments] = useState<Record<string, {category: string; evidenceReference: string}>>({});
  const [matchCodes, setMatchCodes] = useState<Record<string, string>>({});
  const [recons, setRecons] = useState<any[]>([]);
  const [pdcs, setPdcs] = useState<any[]>([]);
  const [cods, setCods] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [fxData, setFxData] = useState<{ rates: any[]; settlements: any[] }>({ rates: [], settlements: [] });
  const [fiscalYears, setFiscalYears] = useState<any[]>([]);
  const [budgetReport, setBudgetReport] = useState<any>(null);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [taxCodes, setTaxCodes] = useState<any[]>([]);
  const [contractLedger, setContractLedger] = useState<any[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);

  // Form states
  const [bankForm, setBankForm] = useState({ bankName: "Al Rajhi Bank", accountName: "Main Operating SAR", accountNumber: "", iban: "", currency: "SAR", openingBalance: "250000" });
  const [reconForm, setReconForm] = useState({ bankAccountId: "", statementDate: new Date().toISOString().slice(0, 10), statementBalance: "249750", notes: "Monthly Bank Statement" });
  const [pdcForm, setPdcForm] = useState({ direction: "RECEIVABLE", chequeNumber: "", bankName: "SNB", bankAccountId: "", partyName: "", amount: "25000", maturityDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10) });
  const [codForm, setCodForm] = useState({ customerName: "", courierName: "SMSA Express", trackingNumber: "", codAmount: "1500" });
  const [adjForm, setAdjForm] = useState({ adjustmentType: "CUSTOMER_REFUND", invoiceCode:"", partyName: "", bankAccountId: "", amount: "500", reason: "" });
  const [rateForm, setRateForm] = useState({ currencyCode: "USD", currencyName: "US Dollar", rateToSar: "3.75" });
  const [fxForm, setFxForm] = useState({ direction: "RECEIVABLE", partyName: "", currencyCode: "USD", foreignAmount: "10000", bookingRate: "3.75", settlementRate: "3.77" });
  const [fyYearInput, setFyYearInput] = useState(String(new Date().getFullYear() + 1));
  const [budgetForm, setBudgetForm] = useState({ fiscalYearId: "", accountId: "", annualAmount: "500000", notes: "" });
  const [taxForm, setTaxForm] = useState({ code: "WHT-5", name: "Withholding Tax 5% (Technical Services)", taxType: "WHT", rate: "0.05", zatcaCategory: "", glAccountCode: "2050" });
  const [cblForm, setCblForm] = useState({ contractId: "", bankAccountId: "", amount: "100000", notes: "" });
  const [cblIdempotencyKey, setCblIdempotencyKey] = useState(() => makeIdempotencyKey("cbl-adv"));
  const [pdcIdempotencyKey, setPdcIdempotencyKey] = useState(() => makeIdempotencyKey("pdc"));
  const [codIdempotencyKey, setCodIdempotencyKey] = useState(() => makeIdempotencyKey("cod"));
  const [adjIdempotencyKey, setAdjIdempotencyKey] = useState(() => makeIdempotencyKey("adj"));
  const [fxIdempotencyKey, setFxIdempotencyKey] = useState(() => makeIdempotencyKey("fx"));
  const actionKeysRef = useRef<Record<string, string>>({});
  const getActionKey = (slot: string) => {
    if (!actionKeysRef.current[slot]) {
      actionKeysRef.current[slot] = makeIdempotencyKey(slot);
    }
    return actionKeysRef.current[slot];
  };
  const clearActionKey = (slot: string) => {
    delete actionKeysRef.current[slot];
  };
  const [submittingCbl, setSubmittingCbl] = useState(false);
  const [approvingCblId, setApprovingCblId] = useState<string | null>(null);
  const [codSettleFees, setCodSettleFees] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [bRes, rRes, pRes, cRes, aRes, fxRes, fyRes, budRes, accRes, taxRes, cblRes, conRes] = await runWithConcurrency([
        () => axios.get("/api/treasury/banks").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/reconciliations").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/pdcs").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/cod").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/adjustments").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/currencies").catch(() => ({ data: { rates: [], settlements: [] } })),
        () => axios.get("/api/treasury/fiscal-years").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/budgets/variance").catch(() => ({ data: null })),
        () => axios.get("/api/finance/accounts").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/tax-codes").catch(() => ({ data: [] })),
        () => axios.get("/api/treasury/contract-billing").catch(() => ({ data: [] })),
        () => axios.get("/api/contracts").catch(() => ({ data: [] })),
      ], 3);
      const bankList = Array.isArray(bRes.data) ? bRes.data : [];
      const fyList = Array.isArray(fyRes.data) ? fyRes.data : [];
      const conList = Array.isArray(conRes.data) ? conRes.data : (conRes.data?.items || []);

      setBanks(bankList);
      setRecons(Array.isArray(rRes.data) ? rRes.data : []);
      setPdcs(Array.isArray(pRes.data) ? pRes.data : []);
      setCods(Array.isArray(cRes.data) ? cRes.data : []);
      setAdjustments(Array.isArray(aRes.data) ? aRes.data : []);
      setFxData(fxRes.data || { rates: [], settlements: [] });
      setFiscalYears(fyList);
      setBudgetReport(budRes.data || null);
      setAccounts(Array.isArray(accRes.data) ? accRes.data : []);
      setTaxCodes(Array.isArray(taxRes.data) ? taxRes.data : []);
      setContractLedger(Array.isArray(cblRes.data) ? cblRes.data : []);
      setContracts(conList);

      const activeBanks = bankList.filter((b: any) => b.isActive !== false);
      if (bankList.length > 0) {
        setReconForm((f) => (f.bankAccountId ? f : { ...f, bankAccountId: bankList[0].id }));
        setPdcForm((f) => (f.bankAccountId ? f : { ...f, bankAccountId: bankList[0].id }));
      }
      if (activeBanks.length > 0) {
        setCblForm((f) => (f.bankAccountId ? f : { ...f, bankAccountId: activeBanks[0].id }));
      }
      if (fyList.length > 0) {
        setBudgetForm((f) => (f.fiscalYearId ? f : { ...f, fiscalYearId: fyList[0].id }));
      }
      if (conList.length > 0) {
        setCblForm((f) => (f.contractId ? f : { ...f, contractId: conList[0].id }));
      }
    } catch (e: any) {
      setError(e.response?.data?.error || "Failed to load Treasury & Fiscal Governance data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleAction = async (fn: () => Promise<string>) => {
    setError(null);
    setSuccess(null);
    try {
      const msg = await fn();
      setSuccess(msg);
      await loadAll();
    } catch (err: any) {
      setError(err.response?.data?.error || err.message || "Operation failed.");
    }
  };

  const tabs: Array<{ id: TabId; label: string; icon: any }> = [
    { id: "BANKS", label: `Banks & Reconciliation (${banks.length})`, icon: Landmark },
    { id: "PDC", label: `Post-Dated Cheques (${pdcs.length})`, icon: FileCheck },
    { id: "COD_ADJ", label: `COD & Refunds/Adjustments (${cods.length + adjustments.length})`, icon: Truck },
    { id: "FX", label: `Multi-Currency & FX (${fxData.rates.length})`, icon: Globe },
    { id: "FISCAL_BUDGET", label: `Fiscal Years, Locks & Budgets (${fiscalYears.length})`, icon: Lock },
    { id: "TAX_RETENTION", label: `Tax Codes & Advances/Retention (${contractLedger.length})`, icon: Receipt },
  ];

  const totalBankBalance = banks.reduce((s, b) => s + Number(b.currentBalance || 0), 0);
  const openPdcTotal = pdcs.filter((p) => !["CLEARED", "BOUNCED", "CANCELLED"].includes(p.status)).reduce((s, p) => s + Number(p.amount || 0), 0);
  const pendingCodTotal = cods.filter((c) => c.status !== "SETTLED_TO_BANK").reduce((s, c) => s + Number(c.codAmount || 0), 0);

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="bg-white rounded-xl border border-brand-border px-5 py-4 sm:px-6 sm:py-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <PageBreadcrumb items={[{ label: "Finance & Compliance", href: "/finance" }, { label: "Treasury & Fiscal Governance" }]} />
          <div className="flex items-center gap-3 mt-1">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-brand-purple shrink-0">
              <Landmark size={18} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 tracking-tight">
                Treasury, Multi-Currency FX, Fiscal Closing & Retention Hub
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Bank Reconciliation • PDC Register • COD Settlement • Customer Refunds • FX Gain/Loss • Period Locks • Budget vs. Actual • IPC Retention
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ActionButton variant="outline" icon={RefreshCw} onClick={loadAll}>
            Refresh Treasury
          </ActionButton>
        </div>
      </div>

      <FormError message={error} />
      <FormSuccess message={success} />

      <SummaryCardGrid>
        <SummaryCard title="Total Bank Balances" value={formatSAR(totalBankBalance)} icon={Landmark} color="green" />
        <SummaryCard title="Active PDC Pipeline" value={formatSAR(openPdcTotal)} icon={FileCheck} color="purple" />
        <SummaryCard title="Unsettled COD Balance" value={formatSAR(pendingCodTotal)} icon={Truck} color="amber" />
        <SummaryCard
          title="Fiscal Years Managed"
          value={`${fiscalYears.length} (${fiscalYears.filter((f) => f.status === "OPEN").length} open)`}
          icon={Scale}
          color="blue"
        />
      </SummaryCardGrid>

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 border border-slate-200/80 rounded-xl max-w-full overflow-x-auto">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                activeTab === t.id ? "bg-white text-brand-purple shadow-xs ring-1 ring-slate-200/70" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="py-16 text-center text-xs text-brand-text-secondary">
          <RefreshCw className="animate-spin mx-auto mb-2 text-brand-purple" size={24} />
          Loading Treasury & Governance ledger...
        </div>
      ) : (
        <>
          {/* TAB 1: BANKS & RECONCILIATION */}
          {activeTab === "BANKS" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                  <Landmark size={16} className="text-brand-purple" /> Corporate Bank Accounts
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      const res = await axios.post("/api/treasury/banks", { ...bankForm, openingBalance: Number(bankForm.openingBalance) });
                      setBankForm((f) => ({ ...f, accountNumber: "", iban: "" }));
                      return `Registered bank account ${res.data.code} (${res.data.bankName}).`;
                    });
                  }}
                  className="grid grid-cols-2 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs"
                >
                  <input placeholder="Bank Name (e.g. Al Rajhi)" value={bankForm.bankName} onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input placeholder="Account Title" value={bankForm.accountName} onChange={(e) => setBankForm({ ...bankForm, accountName: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input placeholder="Account Number" value={bankForm.accountNumber} onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input placeholder="Saudi IBAN (SA + 22 digits)" value={bankForm.iban} onChange={(e) => setBankForm({ ...bankForm, iban: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" />
                  <select value={bankForm.currency} onChange={(e) => setBankForm({ ...bankForm, currency: e.target.value })} className="px-3 py-2 border rounded-lg bg-white">
                    <option value="SAR">SAR</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="AED">AED</option>
                  </select>
                  <input type="number" step="0.01" placeholder="Opening Balance" value={bankForm.openingBalance} onChange={(e) => setBankForm({ ...bankForm, openingBalance: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" />
                  <div className="col-span-2">
                    <ActionButton type="submit" variant="primary" icon={Plus} className="w-full justify-center text-xs">Register Bank Account</ActionButton>
                  </div>
                </form>

                <div className="space-y-2">
                  {banks.map((b) => (
                    <div key={b.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs flex justify-between items-center">
                      <div>
                        <div className="font-bold"><span className="font-mono text-brand-purple">{b.code}</span> • {b.bankName} — {b.accountName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{b.iban || b.accountNumber} • {b.currency}</div>
                      </div>
                      <div className="text-right font-mono font-semibold text-emerald-700">{formatSAR(b.currentBalance)}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                    <Scale size={16} className="text-brand-purple" /> Bank Statement Reconciliation
                  </h3>
                  <ActionButton
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={Download}
                    onClick={() => {
                      exportCsvSafe(
                        `GCM_Bank_Reconciliations_${new Date().toISOString().slice(0, 10)}.csv`,
                        ["Code", "Bank", "Statement Date", "Statement Balance (SAR)", "Book Balance (SAR)", "Variance (SAR)", "Status"],
                        recons.map((r) => [
                          r.code || "",
                          r.bankAccount?.bankName || "",
                          r.statementDate ? formatSafe(r.statementDate, "yyyy-MM-dd") : "",
                          isFinanceMasked ? "[RESTRICTED]" : Number(r.statementBalance || 0).toFixed(2),
                          isFinanceMasked ? "[RESTRICTED]" : Number(r.bookBalance || 0).toFixed(2),
                          isFinanceMasked ? "[RESTRICTED]" : Number(r.difference || 0).toFixed(2),
                          r.status || "",
                        ])
                      );
                    }}
                  >
                    Export CSV
                  </ActionButton>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      const res = await axios.post("/api/treasury/reconciliations", {
                        ...reconForm,
                        statementBalance: Number(reconForm.statementBalance),
                        lines: statementLines.map(line => ({...line, amount: Number(line.amount), transactionDate: reconForm.statementDate})),
                      });
                      return `Opened Bank Reconciliation ${res.data.code} (Variance: ${formatSAR(res.data.difference)}).`;
                    });
                  }}
                  className="grid grid-cols-2 gap-2.5 p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs"
                >
                  <select value={reconForm.bankAccountId} onChange={(e) => setReconForm({ ...reconForm, bankAccountId: e.target.value })} className="col-span-2 px-3 py-2 border rounded-lg bg-white" required>
                    <option value="">Select bank account...</option>
                    {banks.map((b) => <option key={b.id} value={b.id}>{b.code} — {b.bankName} (Book: {formatSAR(b.currentBalance)})</option>)}
                  </select>
                  <input type="date" value={reconForm.statementDate} onChange={(e) => setReconForm({ ...reconForm, statementDate: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input type="number" step="0.01" placeholder="Statement Ending Balance" value={reconForm.statementBalance} onChange={(e) => setReconForm({ ...reconForm, statementBalance: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <div className="col-span-2 space-y-2">
                    <p>Enter signed statement movements: deposits positive, withdrawals negative. Every line must match a posted bank journal.</p>
                    {statementLines.map((line, index) => <div className="flex gap-2" key={index}>
                      <input required aria-label={`Statement description ${index+1}`} placeholder="Statement description" value={line.description} onChange={e=>setStatementLines(prev=>prev.map((row,i)=>i===index?{...row,description:e.target.value}:row))} className="min-w-0 flex-1 border rounded p-2" />
                      <input required type="number" step="0.01" aria-label={`Statement amount ${index+1}`} placeholder="Signed amount" value={line.amount} onChange={e=>setStatementLines(prev=>prev.map((row,i)=>i===index?{...row,amount:e.target.value}:row))} className="w-28 border rounded p-2" />
                      <input aria-label={`Statement reference ${index+1}`} placeholder="Reference" value={line.reference} onChange={e=>setStatementLines(prev=>prev.map((row,i)=>i===index?{...row,reference:e.target.value}:row))} className="min-w-0 flex-1 border rounded p-2" />
                      <button type="button" aria-label={`Remove statement line ${index+1}`} disabled={statementLines.length===1} onClick={()=>setStatementLines(prev=>prev.filter((_,i)=>i!==index))}>Remove</button>
                    </div>)}
                    <button type="button" onClick={()=>setStatementLines(prev=>[...prev,{description:"",amount:"",reference:""}])}>Add statement line</button>
                    <ActionButton type="submit" disabled={!canEditReconciliation} variant="primary" className="w-full justify-center text-xs">Start Bank Reconciliation</ActionButton>
                  </div>
                </form>

                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {recons.map((r) => (
                    <div key={r.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs flex justify-between items-center gap-2">
                      <div>
                        <div className="font-bold"><span className="font-mono text-brand-purple">{r.code}</span> • {r.bankAccount?.bankName}</div>
                        <div className="text-[11px] text-slate-600">
                          Stmt: {formatSAR(r.statementBalance)} | Book: {formatSAR(r.bookBalance)} | Diff: <strong>{formatSAR(r.difference)}</strong>
                        </div>
                        {r.status === "OPEN" && <p className="text-slate-600 my-2">Unexplained differences remain open. Record approved bank adjustments through Finance; finalization never creates a balancing entry.</p>}
                        {(r.lines || []).map((line: any) => <div key={line.id} className="flex flex-wrap items-center gap-2 my-2">
                          <span>{line.description} · {formatSAR(line.amount)} · {line.isMatched ? "Matched" : "Unmatched"}</span>
                          {r.status === "OPEN" && <>
                            {!line.isMatched && <input aria-label={`Posted journal code for ${line.description}`} placeholder="Posted journal code" value={matchCodes[line.id] || ""} onChange={e=>setMatchCodes(prev=>({...prev,[line.id]:e.target.value}))} className="border rounded p-2" />}
                            <button type="button" disabled={!canEditReconciliation} onClick={()=>handleAction(async()=>{await axios.put(`/api/treasury/reconciliations/${r.id}/match-line`,{lineId:line.id,isMatched:!line.isMatched,journalEntryCode:matchCodes[line.id]});return line.isMatched ? "Statement line unmatched." : "Statement line matched to posted bank evidence.";})} className="border rounded p-2">{line.isMatched ? "Unmatch" : "Match journal"}</button>
                            {!line.isMatched && <div className="flex flex-wrap gap-2">
                              <select aria-label={`Bank adjustment category for ${line.description}`} value={bankAdjustments[line.id]?.category || ""} onChange={e=>setBankAdjustments(prev=>({...prev,[line.id]:{category:e.target.value,evidenceReference:prev[line.id]?.evidenceReference || ""}}))} className="border rounded p-2">
                                <option value="">Optional evidenced adjustment...</option><option value="BANK_FEE">Verified bank fee</option><option value="BANK_INTEREST">Verified bank interest</option>
                              </select>
                              <input aria-label={`Bank evidence for ${line.description}`} placeholder="Statement / verification reference" value={bankAdjustments[line.id]?.evidenceReference || ""} onChange={e=>setBankAdjustments(prev=>({...prev,[line.id]:{category:prev[line.id]?.category || "",evidenceReference:e.target.value}}))} className="border rounded p-2" />
                              <button type="button" disabled={!canApproveReconciliation || !bankAdjustments[line.id]?.category || (bankAdjustments[line.id]?.evidenceReference.length || 0)<10} onClick={()=>handleAction(async()=>{const response=await axios.post(`/api/treasury/reconciliations/${r.id}/adjustments`,{lineId:line.id,...bankAdjustments[line.id]});return `Finance adjustment posted: ${response.data.journalEntry.code}`;})} className="border rounded p-2">Approve & Post Adjustment</button>
                            </div>}

                          </>}
                        </div>)}
                      </div>
                      {r.status === "OPEN" ? (
                        <button
                          disabled={!canApproveReconciliation}
                          title={canApproveReconciliation ? "" : "Finance approval permission required"}
                          onClick={() => handleAction(async () => {
                            const slot = `recon-fin-${r.id}`;
                            const res = await axios.post(
                              `/api/treasury/reconciliations/${r.id}/finalize`,
                              {},
                              { headers: { "Idempotency-Key": getActionKey(slot) } }
                            );
                            clearActionKey(slot);
                            return `Finalized ${r.code}${res.data.journalEntry ? ` with GL ${res.data.journalEntry.code}` : ""}.`;
                          })}
                          className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-lg text-[11px] font-bold hover:bg-emerald-700 cursor-pointer shrink-0"
                        >
                          Finalize Verified Reconciliation
                        </button>
                      ) : (
                        <StatusBadge status="RECONCILED" variant="success" />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: POST-DATED CHEQUES */}
          {activeTab === "PDC" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAction(async () => {
                    const res = await axios.post(
                      "/api/treasury/pdcs",
                      { ...pdcForm, amount: Number(pdcForm.amount) },
                      { headers: { "Idempotency-Key": pdcIdempotencyKey } }
                    );
                    setPdcForm((f) => ({ ...f, chequeNumber: "", partyName: "" }));
                    setPdcIdempotencyKey(makeIdempotencyKey("pdc"));
                    return `Registered ${res.data.pdc.direction} PDC ${res.data.pdc.code} (GL: ${res.data.journalEntry?.code || "Pending clearance"}).`;
                  });
                }}
                className="bg-white rounded-xl border border-brand-border p-5 space-y-3 h-fit text-xs"
              >
                <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                  <FileCheck size={16} className="text-brand-purple" /> Register Post-Dated Cheque
                </h3>
                <select value={pdcForm.direction} onChange={(e) => { setPdcForm({ ...pdcForm, direction: e.target.value }); setPdcIdempotencyKey(makeIdempotencyKey("pdc")); }} className="w-full px-3 py-2 border rounded-xl bg-slate-50">
                  <option value="RECEIVABLE">Customer PDC Receivable (Dr 1120 / Cr 1200)</option>
                  <option value="PAYABLE">Vendor PDC Payable (Dr 2010 / Cr 2120)</option>
                </select>
                <input placeholder="Cheque Number" value={pdcForm.chequeNumber} onChange={(e) => { setPdcForm({ ...pdcForm, chequeNumber: e.target.value }); setPdcIdempotencyKey(makeIdempotencyKey("pdc")); }} className="w-full px-3 py-2 border rounded-xl" required />
                <input placeholder="Drawer / Drawee Bank" value={pdcForm.bankName} onChange={(e) => { setPdcForm({ ...pdcForm, bankName: e.target.value }); setPdcIdempotencyKey(makeIdempotencyKey("pdc")); }} className="w-full px-3 py-2 border rounded-xl" required />
                <input placeholder="Customer / Vendor Name" value={pdcForm.partyName} onChange={(e) => { setPdcForm({ ...pdcForm, partyName: e.target.value }); setPdcIdempotencyKey(makeIdempotencyKey("pdc")); }} className="w-full px-3 py-2 border rounded-xl" required />
                <input type="number" step="0.01" placeholder="Amount SAR" value={pdcForm.amount} onChange={(e) => { setPdcForm({ ...pdcForm, amount: e.target.value }); setPdcIdempotencyKey(makeIdempotencyKey("pdc")); }} className="w-full px-3 py-2 border rounded-xl" required />
                <input type="date" value={pdcForm.maturityDate} onChange={(e) => { setPdcForm({ ...pdcForm, maturityDate: e.target.value }); setPdcIdempotencyKey(makeIdempotencyKey("pdc")); }} className="w-full px-3 py-2 border rounded-xl" required />
                <select value={pdcForm.bankAccountId} onChange={(e) => { setPdcForm({ ...pdcForm, bankAccountId: e.target.value }); setPdcIdempotencyKey(makeIdempotencyKey("pdc")); }} className="w-full px-3 py-2 border rounded-xl bg-slate-50">
                  <option value="">Clearing Bank Account (optional)</option>
                  {banks.map((b) => <option key={b.id} value={b.id}>{b.code} — {b.bankName}</option>)}
                </select>
                <ActionButton type="submit" variant="primary" className="w-full justify-center">Register PDC & Post GL</ActionButton>
              </form>

              <div className="lg:col-span-2 bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold uppercase">PDC Maturity & Clearing Register</h3>
                  <ActionButton
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={Download}
                    onClick={() => {
                      exportCsvSafe(
                        `GCM_PDC_Register_${new Date().toISOString().slice(0, 10)}.csv`,
                        ["Code", "Cheque #", "Bank", "Direction", "Party Name", "Maturity Date", "Amount (SAR)", "Status"],
                        pdcs.map((p) => [
                          p.code || "",
                          p.chequeNumber || "",
                          p.bankName || "",
                          p.direction || "",
                          p.partyName || "",
                          formatSafe(p.maturityDate, "yyyy-MM-dd"),
                          isFinanceMasked ? "[RESTRICTED]" : Number(p.amount || 0).toFixed(2),
                          p.status || "",
                        ])
                      );
                    }}
                  >
                    Export CSV
                  </ActionButton>
                </div>
                <div className="overflow-x-auto rounded-xl border border-brand-border">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50 border-b text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="p-3">Code / Cheque #</th>
                        <th className="p-3">Type & Party</th>
                        <th className="p-3">Maturity</th>
                        <th className="p-3">Amount</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pdcs.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50">
                          <td className="p-3"><div className="font-mono font-bold text-brand-purple">{p.code}</div><div className="text-[11px] text-slate-500">#{p.chequeNumber} • {p.bankName}</div></td>
                          <td className="p-3"><div className="font-bold">{p.partyName}</div><div className="text-[11px] font-mono text-slate-500">{p.direction}</div></td>
                          <td className="p-3 font-mono">{formatSafe(p.maturityDate, "yyyy-MM-dd")}</td>
                          <td className="p-3 font-mono font-bold">{formatSAR(p.amount)}</td>
                          <td className="p-3">
                            <StatusBadge status={p.status} variant={p.status === "CLEARED" ? "success" : p.status === "BOUNCED" ? "error" : "warning"} />
                          </td>
                          <td className="p-3 text-right space-x-1">
                            {!["CLEARED", "BOUNCED", "CANCELLED"].includes(p.status) && (
                              <>
                                <button onClick={() => handleAction(async () => { const slot = `pdc-clear-${p.id}`; const r = await axios.put(`/api/treasury/pdcs/${p.id}/transition`, { status: "CLEARED" }, { headers: { "Idempotency-Key": getActionKey(slot) } }); clearActionKey(slot); return `PDC ${p.code} cleared (${r.data.journalEntry?.code}).`; })} className="px-2 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer">Clear</button>
                                <button onClick={() => handleAction(async () => { const slot = `pdc-bounce-${p.id}`; const r = await axios.put(`/api/treasury/pdcs/${p.id}/transition`, { status: "BOUNCED" }, { headers: { "Idempotency-Key": getActionKey(slot) } }); clearActionKey(slot); return `PDC ${p.code} marked BOUNCED & reversed (${r.data.journalEntry?.code || "No GL"}).`; })} className="px-2 py-1 bg-red-50 text-red-700 border border-red-200 rounded-lg text-[11px] font-bold cursor-pointer">Bounce</button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: COD & CUSTOMER REFUNDS / VENDOR ADJUSTMENTS */}
          {activeTab === "COD_ADJ" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                    <Truck size={16} className="text-brand-purple" /> Cash on Delivery (COD) Collection & Settlement
                  </h3>
                  <ActionButton
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={Download}
                    onClick={() => {
                      exportCsvSafe(
                        `GCM_COD_Settlements_${new Date().toISOString().slice(0, 10)}.csv`,
                        ["Code", "Customer", "Courier", "Tracking #", "COD Amount (SAR)", "Courier Fee (SAR)", "Net Settlement (SAR)", "Status"],
                        cods.map((c) => [
                          c.code || "",
                          c.customerName || "",
                          c.courierName || "",
                          c.trackingNumber || "",
                          isFinanceMasked ? "[RESTRICTED]" : Number(c.codAmount || 0).toFixed(2),
                          isFinanceMasked ? "[RESTRICTED]" : Number(c.courierFee || 0).toFixed(2),
                          isFinanceMasked ? "[RESTRICTED]" : Number(c.netSettlementAmount ?? c.codAmount ?? 0).toFixed(2),
                          c.status || "",
                        ])
                      );
                    }}
                  >
                    Export CSV
                  </ActionButton>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      const res = await axios.post(
                        "/api/treasury/cod",
                        { ...codForm, codAmount: Number(codForm.codAmount) },
                        { headers: { "Idempotency-Key": codIdempotencyKey } }
                      );
                      setCodForm((f) => ({ ...f, customerName: "", trackingNumber: "" }));
                      setCodIdempotencyKey(makeIdempotencyKey("cod"));
                      return `Registered COD shipment ${res.data.code}.`;
                    });
                  }}
                  className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl border text-xs"
                >
                  <input placeholder="Customer Name" value={codForm.customerName} onChange={(e) => { setCodForm({ ...codForm, customerName: e.target.value }); setCodIdempotencyKey(makeIdempotencyKey("cod")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input placeholder="Courier (SMSA / Aramex)" value={codForm.courierName} onChange={(e) => { setCodForm({ ...codForm, courierName: e.target.value }); setCodIdempotencyKey(makeIdempotencyKey("cod")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input placeholder="AWB / Tracking #" value={codForm.trackingNumber} onChange={(e) => { setCodForm({ ...codForm, trackingNumber: e.target.value }); setCodIdempotencyKey(makeIdempotencyKey("cod")); }} className="px-3 py-2 border rounded-lg bg-white" />
                  <input type="number" step="0.01" placeholder="COD Amount SAR" value={codForm.codAmount} onChange={(e) => { setCodForm({ ...codForm, codAmount: e.target.value }); setCodIdempotencyKey(makeIdempotencyKey("cod")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <div className="col-span-2"><ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">Register COD Dispatch</ActionButton></div>
                </form>

                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {cods.map((c) => (
                    <div key={c.id} className="p-3 bg-slate-50 rounded-xl border text-xs flex justify-between items-center gap-2">
                      <div>
                        <div className="font-bold"><span className="font-mono text-brand-purple">{c.code}</span> • {c.customerName} ({c.courierName})</div>
                        <div className="text-[11px] font-mono text-slate-600">COD: {formatSAR(c.codAmount)} {c.courierFee > 0 ? `• Fee: ${formatSAR(c.courierFee)} • Net: ${formatSAR(c.netSettlementAmount)}` : ""}</div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {c.status === "PENDING_COLLECTION" && (
                          <button onClick={() => handleAction(async () => { const slot = `cod-collect-${c.id}`; const r = await axios.put(`/api/treasury/cod/${c.id}/collect`, {}, { headers: { "Idempotency-Key": getActionKey(slot) } }); clearActionKey(slot); return `COD ${c.code} collected (${r.data.journalEntry?.code}).`; })} className="px-2 py-1 bg-blue-600 text-white rounded-lg text-[11px] font-bold cursor-pointer">Mark Collected</button>
                        )}
                        {c.status === "COLLECTED_BY_COURIER" && (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Fee SAR"
                              title="Courier Fee (SAR)"
                              value={codSettleFees[c.id] ?? "0"}
                              onChange={(e) => setCodSettleFees((prev) => ({ ...prev, [c.id]: e.target.value }))}
                              className="w-20 px-1.5 py-1 border rounded-lg text-[11px] font-mono bg-white"
                            />
                            <button
                              onClick={() =>
                                handleAction(async () => {
                                  const fee = Math.max(0, Number(codSettleFees[c.id] ?? 0) || 0);
                                  const slot = `cod-settle-${c.id}-${fee.toFixed(2)}`;
                                  const r = await axios.put(
                                    `/api/treasury/cod/${c.id}/settle`,
                                    {
                                      bankAccountId: banks[0]?.id,
                                      courierFee: fee,
                                    },
                                    { headers: { "Idempotency-Key": getActionKey(slot) } }
                                  );
                                  clearActionKey(slot);
                                  return `COD ${c.code} settled to bank (${r.data.journalEntry?.code}).`;
                                })
                              }
                              className="px-2 py-1 bg-emerald-600 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              Settle to Bank
                            </button>
                          </div>
                        )}
                        <StatusBadge status={c.status} variant={c.status === "SETTLED_TO_BANK" ? "success" : "warning"} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                    <ArrowLeftRight size={16} className="text-brand-purple" /> Customer Refunds & Vendor Adjustments
                  </h3>
                  <ActionButton
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={Download}
                    onClick={() => {
                      exportCsvSafe(
                        `GCM_Treasury_Adjustments_${new Date().toISOString().slice(0, 10)}.csv`,
                        ["Code", "Adjustment Type", "Party Name", "Amount (SAR)", "Reason"],
                        adjustments.map((a) => [
                          a.code || "",
                          a.adjustmentType || "",
                          a.partyName || "",
                          isFinanceMasked ? "[RESTRICTED]" : Number(a.amount || 0).toFixed(2),
                          a.reason || "",
                        ])
                      );
                    }}
                  >
                    Export CSV
                  </ActionButton>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      const res = await axios.post(
                        "/api/treasury/adjustments",
                        { ...adjForm, bankAccountId:adjForm.adjustmentType==="CUSTOMER_REFUND"?adjForm.bankAccountId:undefined,amount: Number(adjForm.amount) },
                        { headers: { "Idempotency-Key": adjIdempotencyKey } }
                      );
                      setAdjForm((f) => ({ ...f, partyName: "", reason: "" }));
                      setAdjIdempotencyKey(makeIdempotencyKey("adj"));
                      if (res.data.adjustment.status==="PENDING") return "Refund submitted for independent approval.";
                      return `Posted ${res.data.adjustment.adjustmentType} ${res.data.adjustment.code} (GL: ${res.data.journalEntry?.code}).`;
                    });
                  }}
                  className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl border text-xs"
                >
                  <select value={adjForm.adjustmentType} onChange={(e) => { setAdjForm({ ...adjForm, adjustmentType: e.target.value }); setAdjIdempotencyKey(makeIdempotencyKey("adj")); }} className="col-span-2 px-3 py-2 border rounded-lg bg-white">
                    <option value="CUSTOMER_REFUND">Customer Refund (Dr 1200 AR / Cr 1010 Cash)</option>
                    <option value="VENDOR_ADJUSTMENT">Vendor Debit Adjustment / Rebate (Dr 2010 AP / Cr 5010 COGS)</option>
                  </select>
                  {adjForm.adjustmentType==="CUSTOMER_REFUND" ? <>
                    <input aria-label="Issued invoice code" placeholder="Issued invoice code" required value={adjForm.invoiceCode} onChange={e=>{ setAdjForm({...adjForm,invoiceCode:e.target.value}); setAdjIdempotencyKey(makeIdempotencyKey("adj")); }} className="border rounded-lg p-2" />
                    <select aria-label="Refund bank" required value={adjForm.bankAccountId} onChange={e=>{ setAdjForm({...adjForm,bankAccountId:e.target.value}); setAdjIdempotencyKey(makeIdempotencyKey("adj")); }} className="border rounded-lg p-2">
                      <option value="">Select refund bank</option>{banks.filter(b=>b.isActive).map(b=><option key={b.id} value={b.id}>{b.code} · {b.bankName}</option>)}
                    </select></> : <input placeholder="Vendor Name" value={adjForm.partyName} onChange={(e) => { setAdjForm({ ...adjForm, partyName: e.target.value }); setAdjIdempotencyKey(makeIdempotencyKey("adj")); }} className="px-3 py-2 border rounded-lg bg-white" required />}
                  <input type="number" step="0.01" placeholder="Amount SAR" value={adjForm.amount} onChange={(e) => { setAdjForm({ ...adjForm, amount: e.target.value }); setAdjIdempotencyKey(makeIdempotencyKey("adj")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input placeholder="Reason / Memo" value={adjForm.reason} onChange={(e) => { setAdjForm({ ...adjForm, reason: e.target.value }); setAdjIdempotencyKey(makeIdempotencyKey("adj")); }} className="col-span-2 px-3 py-2 border rounded-lg bg-white" required />
                  <div className="col-span-2"><ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">{adjForm.adjustmentType==="CUSTOMER_REFUND" ? "Submit refund for review" : "Post Voucher & GL Entry"}</ActionButton></div>
                </form>

                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {adjustments.map((a) => (
                    <div key={a.id} className="p-3 bg-slate-50 rounded-xl border text-xs flex justify-between items-center">
                      <div>
                        <div className="font-bold"><span className="font-mono text-brand-purple">{a.code}</span> • {a.partyName}</div>
                        <div className="text-[11px] text-slate-600">{a.adjustmentType} · {a.status} — {a.reason}</div>
                        {a.status==="PENDING" && canApproveReconciliation && ["approve","reject"].map(decision=>
                          <button type="button" key={decision} className="border rounded px-2 py-1 capitalize me-2" onClick={()=>handleAction(async()=>{
                            const slot = `adj-review-${a.id}-${decision}`;
                            await axios.post(`/api/treasury/adjustments/${a.id}/${decision}`, {}, { headers: { "Idempotency-Key": getActionKey(slot) } });
                            clearActionKey(slot);
                            return "Refund decision recorded.";
                          })}>{decision}</button>)}
                      </div>
                      <div className="font-mono font-bold text-slate-900">{formatSAR(a.amount)}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: MULTI-CURRENCY & FX GAIN/LOSS */}
          {activeTab === "FX" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                  <Globe size={16} className="text-brand-purple" /> Multi-Currency Exchange Rates (vs SAR)
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      const res = await axios.post("/api/treasury/currencies", { ...rateForm, rateToSar: Number(rateForm.rateToSar) });
                      return `Saved FX Rate: 1 ${res.data.currencyCode} = ${res.data.rateToSar} SAR.`;
                    });
                  }}
                  className="grid grid-cols-3 gap-2 p-3 bg-slate-50 rounded-xl border text-xs"
                >
                  <input placeholder="ISO (USD)" maxLength={3} value={rateForm.currencyCode} onChange={(e) => setRateForm({ ...rateForm, currencyCode: e.target.value.toUpperCase() })} className="px-3 py-2 border rounded-lg bg-white font-mono" required />
                  <input placeholder="Currency Name" value={rateForm.currencyName} onChange={(e) => setRateForm({ ...rateForm, currencyName: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input type="number" step="0.0001" placeholder="Rate to SAR" value={rateForm.rateToSar} onChange={(e) => setRateForm({ ...rateForm, rateToSar: e.target.value })} className="px-3 py-2 border rounded-lg bg-white font-mono" required />
                  <div className="col-span-3"><ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">Save Exchange Rate</ActionButton></div>
                </form>

                <div className="space-y-2">
                  {fxData.rates.map((r) => (
                    <div key={r.id} className="p-3 bg-slate-50 rounded-xl border text-xs flex justify-between items-center">
                      <div><span className="font-mono font-semibold text-brand-purple">{r.currencyCode}</span> — {r.currencyName}</div>
                      <div className="font-mono font-bold">1 {r.currencyCode} = {Number(r.rateToSar).toFixed(4)} SAR</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                  <DollarSign size={16} className="text-brand-purple" /> Foreign Currency Settlement & Realized FX Gain/Loss
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      const res = await axios.post(
                        "/api/treasury/fx/settle",
                        {
                          ...fxForm,
                          foreignAmount: Number(fxForm.foreignAmount),
                          bookingRate: Number(fxForm.bookingRate),
                          settlementRate: Number(fxForm.settlementRate),
                        },
                        { headers: { "Idempotency-Key": fxIdempotencyKey } }
                      );
                      setFxIdempotencyKey(makeIdempotencyKey("fx"));
                      const gl = res.data.fxSettlement.fxGainLossSar;
                      return `Posted FX Settlement ${res.data.fxSettlement.code} (${gl >= 0 ? "Gain" : "Loss"} ${formatSAR(Math.abs(gl))}, JV: ${res.data.journalEntry?.code}).`;
                    });
                  }}
                  className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl border text-xs"
                >
                  <select value={fxForm.direction} onChange={(e) => { setFxForm({ ...fxForm, direction: e.target.value }); setFxIdempotencyKey(makeIdempotencyKey("fx")); }} className="px-3 py-2 border rounded-lg bg-white">
                    <option value="RECEIVABLE">FX Customer Receipt</option>
                    <option value="PAYABLE">FX Vendor Payment</option>
                  </select>
                  <input placeholder="Party Name" value={fxForm.partyName} onChange={(e) => { setFxForm({ ...fxForm, partyName: e.target.value }); setFxIdempotencyKey(makeIdempotencyKey("fx")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input placeholder="Currency (USD/EUR)" value={fxForm.currencyCode} onChange={(e) => { setFxForm({ ...fxForm, currencyCode: e.target.value.toUpperCase() }); setFxIdempotencyKey(makeIdempotencyKey("fx")); }} className="px-3 py-2 border rounded-lg bg-white font-mono" required />
                  <input type="number" step="0.01" placeholder="Foreign Amount" value={fxForm.foreignAmount} onChange={(e) => { setFxForm({ ...fxForm, foreignAmount: e.target.value }); setFxIdempotencyKey(makeIdempotencyKey("fx")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input type="number" step="0.0001" placeholder="Booking Rate" value={fxForm.bookingRate} onChange={(e) => { setFxForm({ ...fxForm, bookingRate: e.target.value }); setFxIdempotencyKey(makeIdempotencyKey("fx")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input type="number" step="0.0001" placeholder="Settlement Rate" value={fxForm.settlementRate} onChange={(e) => { setFxForm({ ...fxForm, settlementRate: e.target.value }); setFxIdempotencyKey(makeIdempotencyKey("fx")); }} className="px-3 py-2 border rounded-lg bg-white" required />
                  <div className="col-span-2"><ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">Post FX Settlement & Realized Gain/Loss GL</ActionButton></div>
                </form>

                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {fxData.settlements.map((s) => (
                    <div key={s.id} className="p-3 bg-slate-50 rounded-xl border text-xs flex justify-between items-center">
                      <div>
                        <div className="font-bold"><span className="font-mono text-brand-purple">{s.code}</span> • {s.partyName} ({s.foreignAmount} {s.currencyCode})</div>
                        <div className="text-[11px] font-mono text-slate-500">Booked: {formatSAR(s.bookedSar)} → Settled: {formatSAR(s.settledSar)}</div>
                      </div>
                      <span className={`font-mono font-bold ${s.fxGainLossSar >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                        {s.fxGainLossSar >= 0 ? "+" : ""}{formatSAR(s.fxGainLossSar)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: FISCAL YEARS, PERIOD LOCKING & BUDGET VS ACTUAL */}
          {activeTab === "FISCAL_BUDGET" && (
            <div className="space-y-6">
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                    <Lock size={16} className="text-brand-purple" /> Fiscal Years & Monthly Period Locks
                  </h3>
                  <div className="flex items-center gap-2">
                    <input type="number" value={fyYearInput} onChange={(e) => setFyYearInput(e.target.value)} className="w-24 px-3 py-1.5 text-xs border rounded-lg font-mono" />
                    <ActionButton
                      variant="primary"
                      icon={Plus}
                      onClick={() => handleAction(async () => {
                        const res = await axios.post("/api/treasury/fiscal-years", { year: Number(fyYearInput) });
                        return `Created ${res.data.code} with 12 monthly accounting periods.`;
                      })}
                    >
                      Open Fiscal Year
                    </ActionButton>
                  </div>
                </div>

                {fiscalYears.map((fy) => (
                  <div key={fy.id} className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <div>
                        <span className="font-mono font-semibold text-brand-purple text-sm">{fy.code}</span> — <strong>{fy.name}</strong>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={fy.status} variant={fy.status === "OPEN" ? "success" : "neutral"} />
                        {fy.status === "OPEN" && (
                          <button
                            onClick={() => handleAction(async () => {
                              const res = await axios.post(`/api/treasury/fiscal-years/${fy.id}/close`);
                              return `Closed ${fy.code} (Net Income: ${formatSAR(res.data.summary.netIncome)})${res.data.closingJournalEntry ? ` via ${res.data.closingJournalEntry.code}` : ""}.`;
                            })}
                            className="px-3 py-1.5 bg-rose-600 text-white rounded-lg text-[11px] font-bold hover:bg-rose-700 cursor-pointer"
                          >
                            Run Year-End Closing (Retained Earnings 3020)
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-12 gap-2">
                      {(fy.periods || []).map((p: any) => (
                        <button
                          key={p.id}
                          onClick={() => handleAction(async () => {
                            await axios.put(`/api/treasury/periods/${p.id}/lock`, { isLocked: !p.isLocked });
                            return `${!p.isLocked ? "Locked" : "Unlocked"} accounting period ${p.name}.`;
                          })}
                          className={`p-2 rounded-lg border text-center text-[11px] font-mono font-bold cursor-pointer transition-all ${
                            p.isLocked
                              ? "bg-rose-50 border-rose-200 text-rose-700"
                              : "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                          }`}
                          title={p.isLocked ? "Click to Unlock" : "Click to Lock Period"}
                        >
                          <div>{p.name.slice(5)}</div>
                          <div className="flex justify-center mt-0.5">{p.isLocked ? <Lock size={11} /> : <Unlock size={11} />}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Budget vs Actual */}
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                  <BarChart3 size={16} className="text-brand-purple" /> GL Budget vs. Actual Variance Report
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      await axios.post("/api/treasury/budgets", { ...budgetForm, annualAmount: Number(budgetForm.annualAmount) });
                      return "Saved annual GL account budget.";
                    });
                  }}
                  className="grid grid-cols-1 sm:grid-cols-4 gap-2 p-3 bg-slate-50 rounded-xl border text-xs"
                >
                  <select value={budgetForm.fiscalYearId} onChange={(e) => setBudgetForm({ ...budgetForm, fiscalYearId: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required>
                    <option value="">Fiscal Year...</option>
                    {fiscalYears.map((fy) => <option key={fy.id} value={fy.id}>{fy.code}</option>)}
                  </select>
                  <select value={budgetForm.accountId} onChange={(e) => setBudgetForm({ ...budgetForm, accountId: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required>
                    <option value="">GL Account...</option>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
                  </select>
                  <input type="number" step="0.01" placeholder="Annual Budget SAR" value={budgetForm.annualAmount} onChange={(e) => setBudgetForm({ ...budgetForm, annualAmount: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <ActionButton type="submit" variant="primary" className="justify-center text-xs">Set Budget</ActionButton>
                </form>

                <div className="overflow-x-auto rounded-xl border border-brand-border">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50 border-b text-[11px] uppercase text-slate-500">
                      <tr>
                        <th className="p-3">GL Account</th>
                        <th className="p-3">Annual Budget</th>
                        <th className="p-3">Actual GL Posted</th>
                        <th className="p-3">Variance</th>
                        <th className="p-3">Utilization</th>
                        <th className="p-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(budgetReport?.rows || []).map((r: any) => (
                        <tr key={r.budgetId} className="hover:bg-slate-50">
                          <td className="p-3 font-bold"><span className="font-mono text-brand-purple">{r.accountCode}</span> • {r.accountName}</td>
                          <td className="p-3 font-mono">{formatSAR(r.budgeted)}</td>
                          <td className="p-3 font-mono font-bold">{formatSAR(r.actual)}</td>
                          <td className={`p-3 font-mono font-bold ${r.variance < 0 ? "text-red-600" : "text-emerald-700"}`}>{formatSAR(r.variance)}</td>
                          <td className="p-3 font-mono">{r.utilizationPct}%</td>
                          <td className="p-3"><StatusBadge status={r.status} variant={r.status === "OVER_BUDGET" ? "error" : "success"} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: TAX CODES & CONTRACT ADVANCES / IPC / RETENTION */}
          {activeTab === "TAX_RETENTION" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                  <Receipt size={16} className="text-brand-purple" /> Configurable Saudi Tax Codes (VAT / WHT / Zakat)
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAction(async () => {
                      const res = await axios.post("/api/treasury/tax-codes", { ...taxForm, rate: Number(taxForm.rate) });
                      return `Saved Tax Code ${res.data.code} (${(res.data.rate * 100).toFixed(2)}%).`;
                    });
                  }}
                  className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl border text-xs"
                >
                  <input placeholder="Code (e.g. WHT-5)" value={taxForm.code} onChange={(e) => setTaxForm({ ...taxForm, code: e.target.value.toUpperCase() })} className="px-3 py-2 border rounded-lg bg-white font-mono" required />
                  <select value={taxForm.taxType} onChange={(e) => setTaxForm({ ...taxForm, taxType: e.target.value })} className="px-3 py-2 border rounded-lg bg-white">
                    <option value="VAT">VAT (ZATCA)</option>
                    <option value="WHT">Withholding Tax (WHT)</option>
                    <option value="ZAKAT">Zakat</option>
                  </select>
                  <input placeholder="Tax Name" value={taxForm.name} onChange={(e) => setTaxForm({ ...taxForm, name: e.target.value })} className="px-3 py-2 border rounded-lg bg-white" required />
                  <input type="number" step="0.005" placeholder="Rate (0.15 = 15%)" value={taxForm.rate} onChange={(e) => setTaxForm({ ...taxForm, rate: e.target.value })} className="px-3 py-2 border rounded-lg bg-white font-mono" required />
                  <div className="col-span-2"><ActionButton type="submit" variant="primary" className="w-full justify-center text-xs">Save Tax Code</ActionButton></div>
                </form>

                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {taxCodes.map((tc) => (
                    <div key={tc.id} className="p-2.5 bg-slate-50 rounded-xl border text-xs flex justify-between items-center">
                      <div>
                        <span className="font-mono font-bold text-brand-purple">{tc.code}</span> • {tc.name}
                        <span className="ml-2 text-[11px] text-slate-500">({tc.taxType}{tc.zatcaCategory ? ` • ZATCA ${tc.zatcaCategory}` : ""})</span>
                      </div>
                      <span className="font-mono font-bold">{(Number(tc.rate) * 100).toFixed(2)}%</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white rounded-xl border border-brand-border p-5 space-y-4">
                <h3 className="text-sm font-bold uppercase flex items-center gap-2">
                  <FileCheck size={16} className="text-brand-purple" /> Customer Advance Payments & Contract Billing Sub-Ledger
                </h3>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Progress billing and retention release are created from the project claims workflow. Use this form only to record customer advance payments for second-person Finance approval.
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (submittingCbl) return;
                    setSubmittingCbl(true);
                    handleAction(async () => {
                      try {
                        const res = await axios.post(
                          "/api/treasury/contract-billing",
                          {
                            contractId: cblForm.contractId,
                            entryType: "ADVANCE_PAYMENT",
                            bankAccountId: cblForm.bankAccountId,
                            amount: Number(cblForm.amount),
                            notes: cblForm.notes || undefined,
                          },
                          {
                            headers: { "Idempotency-Key": cblIdempotencyKey },
                          }
                        );
                        setCblForm((f) => ({ ...f, notes: "" }));
                        setCblIdempotencyKey(`cbl-adv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
                        return `Recorded advance payment ${res.data.record.code} (Pending Finance Approval — no GL posted yet).`;
                      } finally {
                        setSubmittingCbl(false);
                      }
                    });
                  }}
                  className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl border text-xs"
                >
                  <select
                    value={cblForm.contractId}
                    onChange={(e) => {
                      setCblForm({ ...cblForm, contractId: e.target.value });
                      setCblIdempotencyKey(`cbl-adv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
                    }}
                    className="col-span-2 px-3 py-2 border rounded-lg bg-white"
                    required
                  >
                    <option value="">Select Contract...</option>
                    {contracts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.title}
                      </option>
                    ))}
                  </select>
                  <select
                    value={cblForm.bankAccountId}
                    onChange={(e) => {
                      setCblForm({ ...cblForm, bankAccountId: e.target.value });
                      setCblIdempotencyKey(`cbl-adv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
                    }}
                    className="col-span-2 px-3 py-2 border rounded-lg bg-white"
                    required
                  >
                    <option value="">Select Receiving Bank Account...</option>
                    {banks
                      .filter((b) => b.isActive !== false)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.code} — {b.bankName} ({b.accountName})
                        </option>
                      ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    placeholder="Advance Base Amount SAR (VAT applied from system settings)"
                    value={cblForm.amount}
                    onChange={(e) => {
                      setCblForm({ ...cblForm, amount: e.target.value });
                      setCblIdempotencyKey(`cbl-adv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
                    }}
                    className="col-span-2 px-3 py-2 border rounded-lg bg-white"
                    required
                  />
                  <input
                    placeholder="Advance Payment Reference / Notes"
                    value={cblForm.notes}
                    onChange={(e) => {
                      setCblForm({ ...cblForm, notes: e.target.value });
                      setCblIdempotencyKey(`cbl-adv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
                    }}
                    className="col-span-2 px-3 py-2 border rounded-lg bg-white"
                  />
                  <div className="col-span-2">
                    <ActionButton
                      type="submit"
                      variant="primary"
                      disabled={submittingCbl || !canEditReconciliation}
                      className="w-full justify-center text-xs"
                    >
                      {submittingCbl ? "Submitting Advance..." : "Record Advance Payment (For Approval)"}
                    </ActionButton>
                  </div>
                </form>

                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {contractLedger.map((item) => {
                    const isPendingAdvance = item.entryType === "ADVANCE_PAYMENT" && item.status === "PENDING_APPROVAL";
                    return (
                      <div key={item.id} className="p-2.5 bg-slate-50 rounded-xl border text-xs flex justify-between items-center gap-2">
                        <div className="min-w-0">
                          <div className="font-bold">
                            <span className="font-mono text-brand-purple">{item.code}</span> • {item.entryType}
                          </div>
                          <div className="text-[11px] font-mono text-slate-600">
                            Amt: {formatSAR(item.amount)} {item.vatAmount > 0 ? `+ VAT ${formatSAR(item.vatAmount)}` : ""}{" "}
                            {item.retentionHeld > 0 ? `• Retention Held: ${formatSAR(item.retentionHeld)} (${item.retentionPct}%)` : ""}
                          </div>
                          {item.approvedBy && (
                            <div className="text-[10px] text-slate-500">Approved by {item.approvedBy}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {isPendingAdvance && canApproveReconciliation && (
                            <ActionButton
                              type="button"
                              variant="primary"
                              disabled={approvingCblId === item.id}
                              onClick={() => {
                                setApprovingCblId(item.id);
                                handleAction(async () => {
                                  const slot = `cbl-approve-${item.id}`;
                                  try {
                                    const res = await axios.post(
                                      `/api/treasury/contract-billing/${item.id}/approve`,
                                      {},
                                      { headers: { "Idempotency-Key": getActionKey(slot) } }
                                    );
                                    clearActionKey(slot);
                                    return `Approved & posted advance ${res.data.record.code} (GL: ${res.data.journalEntry?.code}).`;
                                  } finally {
                                    setApprovingCblId(null);
                                  }
                                });
                              }}
                              className="text-[11px] px-2.5 py-1"
                            >
                              {approvingCblId === item.id ? "Posting..." : "Approve & Post GL"}
                            </ActionButton>
                          )}
                          <StatusBadge status={item.status} variant={isPendingAdvance ? "warning" : "success"} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
