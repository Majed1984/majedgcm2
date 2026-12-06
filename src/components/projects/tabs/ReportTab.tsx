import React, { useState } from 'react';
import { FileText, Download, Loader2, CheckCircle2, TrendingUp, DollarSign, Receipt, ShieldCheck, FileArchive } from 'lucide-react';
import { apiFetch } from '../../../lib/apiFetch';
import { FormError, ActionButton } from '../../SharedComponents';

interface ReportTabProps {
  project: {
    id: string;
    code: string;
    title: string;
    status?: string;
    progress?: number;
    contractValue?: number;
    estimatedCost?: number;
    actualCost?: number;
    [key: string]: any;
  };
}

interface ReportOption {
  id: string;
  subType: string;
  title: string;
  description: string;
  icon: React.ElementType;
  badge: string;
}

const REPORT_OPTIONS: ReportOption[] = [
  {
    id: 'summary',
    subType: 'summary',
    title: 'Executive Project Summary',
    description: 'Executive overview covering project scope, timelines, milestone completion, and financial totals.',
    icon: FileText,
    badge: 'Executive',
  },
  {
    id: 'progress',
    subType: 'progress',
    title: 'Physical Progress Report',
    description: 'Detailed milestone completion rates, scheduled timelines, progress weighting, and delivery pace.',
    icon: TrendingUp,
    badge: 'Operations',
  },
  {
    id: 'cost',
    subType: 'cost',
    title: 'Cost Variance & Accounting Report',
    description: 'Actual vs. estimated expenditure breakdown, category allocations, supplier references, and variance.',
    icon: DollarSign,
    badge: 'Finance',
  },
  {
    id: 'billing',
    subType: 'billing',
    title: 'Invoicing & Claims Report',
    description: 'Customer invoices issued, pending invoice-ready amounts, and accounts receivable tracking.',
    icon: Receipt,
    badge: 'Billing & AR',
  },
  {
    id: 'audit',
    subType: 'audit',
    title: 'Governance & Audit Trail',
    description: 'Complete governance log, scope changes, budget adjustments, and administrative approvals.',
    icon: ShieldCheck,
    badge: 'Governance',
  },
];

export default function ReportTab({ project }: ReportTabProps) {
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [completedId, setCompletedId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleGeneratePdf = async (report: ReportOption) => {
    setGeneratingId(report.id);
    setErrorMessage(null);
    setCompletedId(null);

    try {
      const response = await apiFetch('/api/reports/projects/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: 'pdf',
          filters: {
            projectId: project.id,
            subType: report.subType,
            title: `${project.title} (${project.code}) — ${report.title}`,
          },
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `Failed to export ${report.title}`);
      }

      const data = await response.json();
      if (!data.downloadUrl) {
        throw new Error('Server did not return a valid download URL.');
      }

      // Trigger standard browser download using the base64 data URL
      const downloadLink = document.createElement('a');
      downloadLink.href = data.downloadUrl;
      downloadLink.download = `${project.code}_${report.subType}_report_${Date.now()}.pdf`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);

      setCompletedId(report.id);
      setTimeout(() => setCompletedId(null), 4000);
    } catch (err: any) {
      console.error(`Export failed for ${report.title}:`, err);
      setErrorMessage(err.message || 'An error occurred while generating the PDF.');
    } finally {
      setGeneratingId(null);
    }
  };

  return (
    <div className="space-y-6 w-full animate-fade-in">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <FileArchive size={18} className="text-brand-purple" />
            <span>Project Reports & Official PDF Dossier</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Generate and export official compliance-ready PDF documentation for {project.title} ({project.code}).
          </p>
        </div>
      </div>

      <FormError message={errorMessage} />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {REPORT_OPTIONS.map((report) => {
          const Icon = report.icon;
          const isGenerating = generatingId === report.id;
          const isDone = completedId === report.id;

          return (
            <div
              key={report.id}
              className="p-5 bg-white border border-slate-200 rounded-xl shadow-xs hover:border-indigo-300 hover:shadow-sm transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 text-brand-purple flex items-center justify-center">
                    <Icon size={18} />
                  </div>
                  <span className="px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider bg-slate-100 text-slate-600 rounded-full">
                    {report.badge}
                  </span>
                </div>

                <h4 className="font-bold text-slate-800 text-sm mb-1">{report.title}</h4>
                <p className="text-xs text-slate-500 leading-relaxed line-clamp-3 mb-4">
                  {report.description}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleGeneratePdf(report)}
                  disabled={isGenerating || generatingId !== null}
                  className={`w-full py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    isDone
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : isGenerating
                      ? 'bg-indigo-50 text-brand-purple cursor-not-allowed border border-indigo-200'
                      : 'bg-brand-purple hover:bg-indigo-700 text-white shadow-xs'
                  }`}
                >
                  {isGenerating ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Generating PDF...</span>
                    </>
                  ) : isDone ? (
                    <>
                      <CheckCircle2 size={14} className="text-emerald-600" />
                      <span>Downloaded!</span>
                    </>
                  ) : (
                    <>
                      <Download size={14} />
                      <span>Download PDF</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
