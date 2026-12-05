import { escapeHtml } from "../../utils";

export interface ReportPdfTemplateData {
  title: string;
  reportType: string;
  generatedBy?: string;
  filters?: Record<string, any>;
  summaryMetrics?: Array<{ label: string; value: string | number }>;
  columns: Array<{ header: string; key: string; align?: 'left' | 'center' | 'right' }>;
  rows: Array<Record<string, any>>;
  notes?: string;
}

export function generateReportHtml(data: ReportPdfTemplateData): string {
  const generatedAt = new Date().toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const translateStatus = (val: any): string => {
    if (val === undefined || val === null) return '-';
    const str = String(val);
    const statusMap: Record<string, string> = {
      'IN_PROGRESS': 'IN_PROGRESS / قيد التنفيذ',
      'COMPLETED': 'COMPLETED / مكتمل',
      'APPROVED': 'APPROVED / معتمد',
      'PENDING': 'PENDING / قيد المراجعة',
      'ACTIVE': 'ACTIVE / نشط',
      'DRAFT': 'DRAFT / مسودة',
      'ON_HOLD': 'ON_HOLD / معلق',
      'CANCELLED': 'CANCELLED / ملغي',
      'REJECTED': 'REJECTED / مرفوض',
      'PAID': 'PAID / مدفوع',
      'UNPAID': 'UNPAID / غير مدفوع',
      'PARTIAL': 'PARTIAL / مدفوع جزئياً',
      'FULLY_RECEIVED': 'FULLY RECEIVED / مستلم بالكامل',
      'GRN_PENDING': 'GRN PENDING / بانتظار سند الاستلام'
    };
    return statusMap[str] || str;
  };

  const metricsHtml = data.summaryMetrics && data.summaryMetrics.length > 0
    ? `
      <div class="metrics-grid">
        ${data.summaryMetrics.map(m => `
          <div class="metric-card">
            <div class="metric-label">${escapeHtml(m.label)}</div>
            <div class="metric-value">${escapeHtml(m.value)}</div>
          </div>
        `).join('')}
      </div>
    `
    : '';

  const tableHeadersHtml = data.columns.map(c => `
    <th style="text-align: ${c.align || 'left'}">${escapeHtml(c.header)}</th>
  `).join('');

  const tableRowsHtml = data.rows.map(row => `
    <tr>
      ${data.columns.map(c => {
        const rawVal = row[c.key];
        const displayVal = (c.key === 'status' || c.key.toLowerCase().includes('status'))
          ? translateStatus(rawVal)
          : (rawVal !== undefined && rawVal !== null ? String(rawVal) : '-');
        return `<td style="text-align: ${c.align || 'left'}">${escapeHtml(displayVal)}</td>`;
      }).join('')}
    </tr>
  `).join('');

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <title>${escapeHtml(data.title)} - GCM ERP</title>
      <style>
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;600;700&family=Inter:wght@400;500;600;700&display=swap');

        body {
          font-family: 'Noto Sans Arabic', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
          color: #1e293b;
          margin: 0;
          padding: 28px 32px;
          font-size: 12.5px;
          line-height: 1.45;
          background-color: #ffffff;
        }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          border-bottom: 2px solid #0f766e;
          padding-bottom: 16px;
          margin-bottom: 24px;
        }
        .brand-title {
          font-size: 19px;
          font-weight: 800;
          color: #0f766e;
          letter-spacing: -0.5px;
          margin: 0 0 4px 0;
        }
        .brand-subtitle {
          font-size: 10.5px;
          color: #475569;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          margin: 0;
        }
        .report-meta {
          text-align: right;
          font-size: 11px;
          color: #64748b;
        }
        .report-meta strong {
          color: #1e293b;
        }
        .report-title-section {
          margin-bottom: 20px;
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
        }
        .report-title {
          font-size: 20px;
          font-weight: 800;
          color: #0f172a;
          margin: 0;
        }
        .currency-badge {
          font-size: 10px;
          background-color: #f1f5f9;
          border: 1px solid #cbd5e1;
          color: #0f766e;
          font-weight: 700;
          padding: 3px 8px;
          border-radius: 4px;
        }
        .metrics-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 12px;
          margin-bottom: 24px;
        }
        .metric-card {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 12px 14px;
        }
        .metric-label {
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          color: #64748b;
          margin-bottom: 4px;
          font-weight: 600;
        }
        .metric-value {
          font-size: 17px;
          font-weight: 800;
          color: #0f766e;
          font-family: 'Inter', monospace;
        }
        table {
          width: 100%;
          border-collapse: collapse;
          margin-bottom: 24px;
          border: 1px solid #e2e8f0;
          border-radius: 6px;
          overflow: hidden;
        }
        th {
          background-color: #f1f5f9;
          color: #334155;
          font-size: 10.5px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          padding: 10px 12px;
          border-bottom: 2px solid #cbd5e1;
          font-weight: 700;
        }
        td {
          padding: 9px 12px;
          border-bottom: 1px solid #e2e8f0;
          font-size: 11.5px;
          color: #334155;
        }
        tr:nth-child(even) td {
          background-color: #f8fafc;
        }
        .footer {
          margin-top: 32px;
          border-top: 1px solid #e2e8f0;
          padding-top: 12px;
          display: flex;
          justify-content: space-between;
          font-size: 10px;
          color: #64748b;
        }
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <div class="brand-title">GCM SMART ERP / جي سي إم لإدارة الموارد</div>
          <div class="brand-subtitle">Gulf Contracting & Manpower Co. / شركة الخليج للمقاولات والقوى العاملة (AMOAGC) — Yanbu Industrial City / ينبع الصناعية</div>
        </div>
        <div class="report-meta">
          <div>Generated / تاريخ الإصدار: <strong>${generatedAt}</strong></div>
          ${data.generatedBy ? `<div>Generated By / المستخدم: <strong>${escapeHtml(data.generatedBy)}</strong></div>` : ''}
          <div>Document Type: <strong>Official Executive Export / تقرير رسمي معتمد</strong></div>
        </div>
      </div>

      <div class="report-title-section">
        <h1 class="report-title">${escapeHtml(data.title)}</h1>
        <div class="currency-badge">All Figures in Saudi Riyals (SAR / ر.س)</div>
      </div>

      ${metricsHtml}

      <table>
        <thead>
          <tr>
            ${tableHeadersHtml}
          </tr>
        </thead>
        <tbody>
          ${tableRowsHtml || '<tr><td colspan="' + data.columns.length + '" style="text-align: center; color: #94a3b8; padding: 24px;">No records found matching criteria / لا توجد سجلات مطابقة.</td></tr>'}
        </tbody>
      </table>

      ${data.notes ? `<div style="font-size: 11px; color: #64748b; margin-top: 16px;"><strong>Notes / ملاحظات:</strong> ${escapeHtml(data.notes)}</div>` : ''}

      <div class="footer">
        <div>ZATCA & SOCPA Statutory Compliance Framework (SAR / ر.س) • المملكة العربية السعودية</div>
        <div>Confidential — For Internal & Authorized Executive Use Only / سري للاستخدام المصرح به فقط</div>
      </div>
    </body>
    </html>
  `;
}
