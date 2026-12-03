import { escapeHtml } from "../../utils";

export interface PurchaseOrderTemplateData {
  po: any;
  company?: {
    name: string;
    address: string;
    vatNumber: string;
    crNumber: string;
  };
}

export function generatePurchaseOrderHtml(data: PurchaseOrderTemplateData): string {
  const { po, company } = data;

  const sellerName = escapeHtml(company?.name || "Gulf Contracting & Manpower Co. / شركة الخليج للمقاولات والقوى العاملة");
  const sellerAddress = escapeHtml(company?.address || "Yanbu Industrial City / مدينة ينبع الصناعية, KSA");
  const sellerVat = escapeHtml(company?.vatNumber || "310123456700003");
  const sellerCr = escapeHtml(company?.crNumber || "2050012345");

  const supplierName = escapeHtml(po.supplierName || "Approved Vendor / مورد معتمد");
  const poDate = new Date(po.createdAt || Date.now()).toLocaleDateString("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const items = po.items || [];
  const subtotal = items.reduce(
    (sum: number, it: any) => sum + Number(it.quantity || 0) * Number(it.unitPrice || 0),
    0
  ) || Number(po.totalAmount || 0);

  const vatRate = 0.15;
  const vatAmount = Number((subtotal * vatRate).toFixed(2));
  const grandTotal = Number((subtotal + vatAmount).toFixed(2));

  return `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>PURCHASE ORDER - ${escapeHtml(po.code)}</title>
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
          border-bottom: 3px solid #0284c7;
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .header-brand h1 {
          font-size: 20px;
          font-weight: 800;
          color: #0284c7;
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
          color: #0284c7;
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
          background-color: #e0f2fe;
          color: #0369a1;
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
          color: #0284c7;
        }
        .party-row {
          display: flex;
          justify-content: space-between;
          margin-bottom: 4px;
          font-size: 11.5px;
        }
        .party-row .label { color: #64748b; font-weight: 500; }
        .party-row .value { font-weight: 600; color: #0f172a; }

        table.items-table {
          width: 100%;
          border-collapse: collapse;
          margin-bottom: 24px;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          overflow: hidden;
        }
        table.items-table th {
          background-color: #0284c7;
          color: #ffffff;
          padding: 10px 12px;
          font-size: 11px;
          font-weight: 700;
          text-align: right;
        }
        table.items-table td {
          padding: 10px 12px;
          border-bottom: 1px solid #e2e8f0;
          font-size: 12px;
          color: #334155;
        }
        table.items-table td.num {
          font-family: 'Inter', monospace;
          direction: ltr;
          text-align: left;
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
          background-color: #0284c7;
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
            <h2>OFFICIAL PURCHASE ORDER</h2>
            <h3>أمر شراء وتوريد رسمي</h3>
            <span class="status-badge">${escapeHtml(po.status || "APPROVED")}</span>
          </div>
        </div>

        <!-- Meta Bar -->
        <div class="meta-bar">
          <div class="meta-item">
            <div class="meta-label">PO Code / رقم أمر الشراء</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(po.code)}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Date / تاريخ الأمر</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${poDate}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Project Code / المشروع</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(po.projectId || "CENTRAL-SUPPLY")}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Currency / العملة</div>
            <div class="meta-val">SAR (ر.س)</div>
          </div>
        </div>

        <!-- Parties Grid -->
        <div class="parties-grid">
          <div class="party-card">
            <div class="party-header">
              <h4>جهة الشراء / Buyer Details</h4>
              <span>GCM CO.</span>
            </div>
            <div class="party-row"><span class="label">Company:</span><span class="value">${sellerName}</span></div>
            <div class="party-row"><span class="label">CR Number:</span><span class="value" style="font-family: 'Inter'">${sellerCr}</span></div>
            <div class="party-row"><span class="label">VAT Number:</span><span class="value" style="font-family: 'Inter'">${sellerVat}</span></div>
          </div>

          <div class="party-card">
            <div class="party-header">
              <h4>المورد المعتمد / Supplier Details</h4>
              <span>VENDOR</span>
            </div>
            <div class="party-row"><span class="label">Vendor Name:</span><span class="value">${supplierName}</span></div>
            <div class="party-row"><span class="label">Delivery Location:</span><span class="value">Site Central Warehouse</span></div>
            <div class="party-row"><span class="label">Payment Terms:</span><span class="value">30 Days Net from GRN</span></div>
          </div>
        </div>

        <!-- Line Items Table -->
        <table class="items-table">
          <thead>
            <tr>
              <th style="width: 5%; text-align: center">#</th>
              <th style="width: 45%">الوصف / Description</th>
              <th style="width: 15%; text-align: center">الكمية / Qty</th>
              <th style="width: 15%; text-align: left">سعر الوحدة / Unit (SAR)</th>
              <th style="width: 20%; text-align: left">الإجمالي / Total (SAR)</th>
            </tr>
          </thead>
          <tbody>
            ${items.length === 0 ? `
              <tr>
                <td style="text-align: center">1</td>
                <td>General Project Materials & Equipment Procurement</td>
                <td style="text-align: center" class="num">1.00</td>
                <td class="num">SAR ${subtotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                <td class="num" style="font-weight: 700">SAR ${subtotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
              </tr>
            ` : items.map((it: any, idx: number) => {
              const lineTotal = Number(it.quantity || 0) * Number(it.unitPrice || 0);
              return `
                <tr>
                  <td style="text-align: center">${idx + 1}</td>
                  <td>${escapeHtml(it.description)}</td>
                  <td style="text-align: center" class="num">${Number(it.quantity || 0).toLocaleString()}</td>
                  <td class="num">SAR ${Number(it.unitPrice || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                  <td class="num" style="font-weight: 700">SAR ${lineTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}</td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>

        <!-- Totals Card -->
        <div class="totals-card">
          <div class="totals-row">
            <span>المجموع الفرعي / Subtotal (Excl. VAT)</span>
            <span style="font-family: 'Inter', monospace; font-weight: 700">SAR ${subtotal.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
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
            <p style="margin: 0; font-weight: 700; color: #0284c7;">مدير المشتريات / Procurement Manager</p>
            <div class="sig-line">Signature, Date & Official Stamp</div>
          </div>
          <div class="sig-block">
            <p style="margin: 0; font-weight: 700; color: #475569;">تأكيد استلام المورد / Vendor Acknowledgement</p>
            <div class="sig-line">Vendor Signature & Acceptance Date</div>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;
}
