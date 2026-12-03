import { escapeHtml } from "../../utils";

export interface ContractTemplateData {
  contract: any;
  company?: {
    name: string;
    address: string;
    vatNumber: string;
    crNumber: string;
  };
}

export function generateContractHtml(data: ContractTemplateData): string {
  const { contract, company } = data;

  const sellerName = escapeHtml(company?.name || "Gulf Contracting & Manpower Co. / شركة الخليج للمقاولات والقوى العاملة");
  const sellerAddress = escapeHtml(company?.address || "Yanbu Industrial City / مدينة ينبع الصناعية, KSA");
  const sellerVat = escapeHtml(company?.vatNumber || "310123456700003");
  const sellerCr = escapeHtml(company?.crNumber || "2050012345");

  const clientName = escapeHtml(contract.client?.name || "Corporate Client / عميل معتمد");
  const clientVat = escapeHtml(contract.client?.vatNumber || "300000000000003");
  const clientCr = escapeHtml(contract.client?.crNumber || "1010000000");

  const contractValue = Number(contract.value || 0);
  const vatRate = 0.15;
  const vatAmount = Number((contractValue * vatRate).toFixed(2));
  const grandTotal = Number((contractValue + vatAmount).toFixed(2));

  const contractDate = new Date(contract.createdAt || Date.now()).toLocaleDateString("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  return `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>OFFICIAL EXECUTION CONTRACT - ${escapeHtml(contract.code)}</title>
      <style>
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;600;700;800&family=Inter:wght@400;500;600;700&display=swap');
        * { box-sizing: border-box; }
        body {
          font-family: 'Noto Sans Arabic', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
          color: #1e293b;
          line-height: 1.6;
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
          border-bottom: 3px solid #047857;
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .header-brand h1 {
          font-size: 20px;
          font-weight: 800;
          color: #047857;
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
          color: #047857;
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
          background-color: #d1fae5;
          color: #065f46;
        }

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
          color: #047857;
        }
        .party-row {
          display: flex;
          justify-content: space-between;
          margin-bottom: 4px;
          font-size: 11.5px;
        }
        .party-row .label { color: #64748b; font-weight: 500; }
        .party-row .value { font-weight: 600; color: #0f172a; }

        .article {
          margin-bottom: 18px;
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 14px 18px;
        }
        .article h4 {
          margin: 0 0 6px 0;
          font-size: 13px;
          color: #047857;
          font-weight: 700;
        }
        .article p {
          margin: 0;
          font-size: 12px;
          color: #334155;
          text-align: justify;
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
          background-color: #047857;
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
            <h2>MASTER EXECUTION CONTRACT</h2>
            <h3>عقد تنفيذ وأعمال مقاولات رسمي</h3>
            <span class="status-badge">${escapeHtml(contract.status || "ACTIVE")}</span>
          </div>
        </div>

        <!-- Meta Bar -->
        <div class="meta-bar">
          <div class="meta-item">
            <div class="meta-label">Contract Code / رقم العقد</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(contract.code)}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Execution Date / تاريخ العقد</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${contractDate}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Proposal Link / العرض الفني</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(contract.proposal?.code || "PROP-EXEC")}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Governing Law / النظام المعتمد</div>
            <div class="meta-val">KSA Regulations</div>
          </div>
        </div>

        <!-- Parties Grid -->
        <div class="parties-grid">
          <div class="party-card">
            <div class="party-header">
              <h4>الطرف الأول: المقاول المنفذ / First Party (Contractor)</h4>
              <span>GCM</span>
            </div>
            <div class="party-row"><span class="label">Legal Name:</span><span class="value">${sellerName}</span></div>
            <div class="party-row"><span class="label">CR Number:</span><span class="value" style="font-family: 'Inter'">${sellerCr}</span></div>
            <div class="party-row"><span class="label">VAT Number:</span><span class="value" style="font-family: 'Inter'">${sellerVat}</span></div>
          </div>

          <div class="party-card">
            <div class="party-header">
              <h4>الطرف الثاني: صاحب العمل / Second Party (Client)</h4>
              <span>CLIENT</span>
            </div>
            <div class="party-row"><span class="label">Legal Name:</span><span class="value">${clientName}</span></div>
            <div class="party-row"><span class="label">CR Number:</span><span class="value" style="font-family: 'Inter'">${clientCr}</span></div>
            <div class="party-row"><span class="label">VAT Number:</span><span class="value" style="font-family: 'Inter'">${clientVat}</span></div>
          </div>
        </div>

        <!-- Articles -->
        <div class="article">
          <h4>المادة الأولى: موضوع ونطاق العقد / Article 1: Scope of Work</h4>
          <p>
            اتفق الطرفان على قيام الطرف الأول بتنفيذ وإنجاز الأعمال المحددة في: <strong>${escapeHtml(contract.title)}</strong>، بما يشمل كافة التوريدات الإنشائية، وإدارة القوى العاملة الفنية، والآليات الثقيلة وفق المخططات المعتمدة وشروط السلامة المهنية المطبقة في المملكة العربية السعودية.
          </p>
        </div>

        <div class="article">
          <h4>المادة الثانية: القيمة الإجمالية وشروط الدفع / Article 2: Contract Value & Payment Milestones</h4>
          <p>
            القيمة المتفق عليها لهذا العقد محددة بالريال السعودي وتخضع لنظام ضريبة القيمة المضافة (15%). يتم الصرف وفقاً لمستخلصات تقدم الإنجاز المرحلي المعتمدة من الاستشاري المشرف ووفق الدفعات المستحقة.
          </p>
        </div>

        <div class="article">
          <h4>المادة الثالثة: الاختصاص القضائي والنظام الحاكم / Article 3: Governing Law & Jurisdiction</h4>
          <p>
            يخضع هذا العقد وتفسيره لأنظمة المملكة العربية السعودية، وتختص المحاكم التجارية بالمملكة بالفصل في أي نزاع ينشأ عن تفسير أو تنفيذ بنود هذا العقد.
          </p>
        </div>

        <!-- Financial Summary -->
        <div class="totals-card">
          <div class="totals-row">
            <span>قيمة العقد الأساسية / Contract Value (Excl. VAT)</span>
            <span style="font-family: 'Inter', monospace; font-weight: 700">SAR ${contractValue.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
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
            <p style="margin: 0; font-weight: 700; color: #047857;">المفوض عن الطرف الأول / First Party Signatory</p>
            <div class="sig-line">Gulf Contracting & Manpower Co. — Official Stamp</div>
          </div>
          <div class="sig-block">
            <p style="margin: 0; font-weight: 700; color: #475569;">المفوض عن الطرف الثاني / Second Party Signatory</p>
            <div class="sig-line">${clientName} — Authorized Signature</div>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;
}
