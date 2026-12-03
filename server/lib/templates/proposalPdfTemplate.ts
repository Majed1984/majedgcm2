import { escapeHtml } from "../../utils";

export interface ProposalTemplateData {
  proposal: any;
  company?: {
    name: string;
    address: string;
    vatNumber: string;
    crNumber: string;
  };
}

export function generateProposalHtml(data: ProposalTemplateData): string {
  const { proposal, company } = data;

  const sellerName = escapeHtml(company?.name || "Gulf Contracting & Manpower Co. / شركة الخليج للمقاولات والقوى العاملة");
  const sellerAddress = escapeHtml(company?.address || "Yanbu Industrial City / مدينة ينبع الصناعية, KSA");
  const sellerVat = escapeHtml(company?.vatNumber || "310123456700003");
  const sellerCr = escapeHtml(company?.crNumber || "2050012345");

  const clientName = escapeHtml(proposal.client?.name || "Corporate Client / عميل معتمد");
  const clientVat = escapeHtml(proposal.client?.vatNumber || "300000000000003");
  const clientCr = escapeHtml(proposal.client?.crNumber || "1010000000");

  const proposalValue = Number(proposal.value || 0);
  const vatRate = 0.15;
  const vatAmount = Number((proposalValue * vatRate).toFixed(2));
  const grandTotal = Number((proposalValue + vatAmount).toFixed(2));

  const issueDate = new Date(proposal.createdAt || Date.now()).toLocaleDateString("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  return `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>COMMERCIAL & TECHNICAL PROPOSAL - ${escapeHtml(proposal.code)}</title>
      <style>
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;600;700;800&family=Inter:wght@400;500;600;700&display=swap');
        * { box-sizing: border-box; }
        body {
          font-family: 'Noto Sans Arabic', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
          color: #1e293b;
          line-height: 1.5;
          margin: 0;
          padding: 0;
          background-color: #ffffff;
          font-size: 13px;
        }
        .container {
          padding: 32px 36px;
          max-width: 900px;
          margin: 0 auto;
        }
        .header-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 3px solid #4f46e5;
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .header-brand h1 {
          font-size: 20px;
          font-weight: 800;
          color: #4f46e5;
          margin: 0 0 4px 0;
        }
        .header-brand p {
          margin: 2px 0;
          color: #475569;
          font-size: 11.5px;
        }
        .header-title-box {
          text-align: left;
          direction: ltr;
        }
        .header-title-box h2 {
          font-size: 20px;
          font-weight: 800;
          color: #0f172a;
          margin: 0 0 4px 0;
          text-transform: uppercase;
        }
        .header-title-box h3 {
          font-size: 16px;
          font-weight: 700;
          color: #4f46e5;
          margin: 0 0 8px 0;
          direction: rtl;
        }
        .status-badge {
          display: inline-block;
          padding: 3px 10px;
          border-radius: 9999px;
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          background-color: #e0e7ff;
          color: #4338ca;
        }
        .parties-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 20px;
          margin-bottom: 24px;
        }
        .party-card {
          background-color: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 16px;
        }
        .party-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 1px solid #cbd5e1;
          padding-bottom: 6px;
          margin-bottom: 10px;
        }
        .party-header h4 {
          margin: 0;
          font-size: 12.5px;
          font-weight: 700;
          color: #4f46e5;
        }
        .party-row {
          display: flex;
          justify-content: space-between;
          margin-bottom: 4px;
          font-size: 11.5px;
        }
        .party-row .label { color: #64748b; font-weight: 500; }
        .party-row .value { font-weight: 600; color: #0f172a; }

        .meta-bar {
          background-color: #f1f5f9;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 10px 16px;
          margin-bottom: 24px;
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 12px;
          font-size: 11.5px;
        }
        .meta-item .meta-label {
          color: #64748b;
          font-size: 10px;
          font-weight: 600;
          text-transform: uppercase;
        }
        .meta-item .meta-val {
          font-size: 12px;
          font-weight: 700;
          color: #0f172a;
          margin-top: 2px;
        }

        .scope-box {
          background-color: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 16px;
          margin-bottom: 24px;
        }
        .scope-box h4 {
          margin: 0 0 8px 0;
          font-size: 13px;
          color: #0f172a;
          border-bottom: 1px solid #e2e8f0;
          padding-bottom: 6px;
        }

        .totals-card {
          margin-left: auto;
          max-width: 360px;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          overflow: hidden;
          margin-bottom: 30px;
        }
        .totals-row {
          display: flex;
          justify-content: space-between;
          padding: 8px 14px;
          font-size: 12px;
          border-bottom: 1px solid #f1f5f9;
        }
        .totals-row.grand-total {
          background-color: #4f46e5;
          color: #ffffff;
          font-size: 13px;
          font-weight: 800;
          border-bottom: none;
        }

        .signatures {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 40px;
          margin-top: 40px;
          padding-top: 20px;
          border-top: 1px solid #e2e8f0;
        }
        .sig-block {
          border: 1px dashed #cbd5e1;
          border-radius: 8px;
          padding: 16px;
          text-align: center;
        }
        .sig-line {
          margin-top: 50px;
          border-top: 1px solid #94a3b8;
          font-size: 11px;
          color: #475569;
          padding-top: 6px;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <!-- Header -->
        <div class="header-bar">
          <div class="header-brand">
            <h1>${sellerName}</h1>
            <p><strong>العنوان / Address:</strong> ${sellerAddress}</p>
            <p><strong>الرقم الضريبي / VAT ID:</strong> <span style="font-family: 'Inter', monospace">${sellerVat}</span></p>
            <p><strong>السجل التجاري / CR No:</strong> <span style="font-family: 'Inter', monospace">${sellerCr}</span></p>
          </div>
          <div class="header-title-box">
            <h2>TECHNICAL & COMMERCIAL PROPOSAL</h2>
            <h3>عرض فني ومالي رسمي</h3>
            <span class="status-badge">${escapeHtml(proposal.status || "DRAFT")}</span>
          </div>
        </div>

        <!-- Meta Bar -->
        <div class="meta-bar">
          <div class="meta-item">
            <div class="meta-label">Proposal Code / كود العرض</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(proposal.code)}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Date / تاريخ الإصدار</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${issueDate}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">RFQ Reference / المرجع</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(proposal.rfq?.code || "DIRECT-INQUIRY")}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Validity / صلاحية العرض</div>
            <div class="meta-val">30 Calendar Days</div>
          </div>
        </div>

        <!-- Parties Grid -->
        <div class="parties-grid">
          <div class="party-card">
            <div class="party-header">
              <h4>مقدم العرض / Contractor</h4>
              <span>GCM CO.</span>
            </div>
            <div class="party-row"><span class="label">Company:</span><span class="value">${sellerName}</span></div>
            <div class="party-row"><span class="label">VAT ID:</span><span class="value" style="font-family: 'Inter'">${sellerVat}</span></div>
            <div class="party-row"><span class="label">CR No:</span><span class="value" style="font-family: 'Inter'">${sellerCr}</span></div>
          </div>

          <div class="party-card">
            <div class="party-header">
              <h4>العميل المستهدف / Client</h4>
              <span>CLIENT</span>
            </div>
            <div class="party-row"><span class="label">Client Name:</span><span class="value">${clientName}</span></div>
            <div class="party-row"><span class="label">VAT ID:</span><span class="value" style="font-family: 'Inter'">${clientVat}</span></div>
            <div class="party-row"><span class="label">CR No:</span><span class="value" style="font-family: 'Inter'">${clientCr}</span></div>
          </div>
        </div>

        <!-- Scope & Description -->
        <div class="scope-box">
          <h4>نطاق العمل والمواصفات / Scope of Works & Technical Summary</h4>
          <p style="font-size: 12.5px; color: #334155; margin: 8px 0 0 0; line-height: 1.6;">
            <strong>${escapeHtml(proposal.title || "Turnkey Engineering, Contracting & Specialized Manpower Services")}</strong><br>
            Gulf Contracting & Manpower Co. is pleased to present this technical and commercial proposal for the execution of civil, MEP, and specialized technical operations strictly in accordance with Saudi Building Code (SBC) and Royal Commission standards.
          </p>
        </div>

        <!-- Totals Card -->
        <div class="totals-card">
          <div class="totals-row">
            <span>قيمة العرض الأساسية / Subtotal (Excl. VAT)</span>
            <span style="font-family: 'Inter', monospace; font-weight: 700">SAR ${proposalValue.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
          </div>
          <div class="totals-row">
            <span>ضريبة القيمة المضافة / VAT (15%)</span>
            <span style="font-family: 'Inter', monospace; font-weight: 700">SAR ${vatAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
          </div>
          <div class="totals-row grand-total">
            <span>الإجمالي الشامل للضريبة / Total (Incl. VAT)</span>
            <span style="font-family: 'Inter', monospace; font-weight: 800">SAR ${grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
          </div>
        </div>

        <!-- Signatures -->
        <div class="signatures">
          <div class="sig-block">
            <p style="margin: 0; font-weight: 700; color: #4f46e5;">المفوض عن المقاول / Authorized Signatory (GCM)</p>
            <div class="sig-line">Name, Signature & Official Company Seal</div>
          </div>
          <div class="sig-block">
            <p style="margin: 0; font-weight: 700; color: #475569;">اعتماد العميل / Client Acceptance</p>
            <div class="sig-line">Authorized Client Signature & Date</div>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;
}
