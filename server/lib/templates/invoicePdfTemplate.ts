import QRCode from 'qrcode';
import { escapeHtml } from "../../utils";

export interface InvoiceTemplateData {
  invoice: any; // Full mapped invoice with client, payments, zatca fields, etc.
  company: {
    name: string;
    address: string;
    vatNumber: string;
    crNumber: string;
  };
}

export async function generateInvoiceHtml(data: InvoiceTemplateData): Promise<string> {
  const { invoice, company } = data;
  
  const issueDateObj = new Date(invoice.createdAt || Date.now());
  const issueDate = issueDateObj.toLocaleDateString('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const vatRate = Number(invoice.vatRate ?? 0.15);
  const subtotal = Number(invoice.amount || 0);
  const vatAmount = invoice.vatAmount !== undefined && invoice.vatAmount !== null
    ? Number(invoice.vatAmount)
    : Number((subtotal * vatRate).toFixed(2));
  const total = invoice.grossAmount !== undefined && invoice.grossAmount !== null
    ? Number(invoice.grossAmount)
    : Number((subtotal + vatAmount).toFixed(2));

  const totalPaid = (invoice.payments || []).reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0);
  const balance = Number((total - totalPaid).toFixed(2));

  let qrCodeDataUrl = '';
  if (invoice.zatcaQrCode) {
    try {
      qrCodeDataUrl = await QRCode.toDataURL(invoice.zatcaQrCode, { margin: 1, width: 140 });
    } catch (e) {
      console.error("Failed to generate QR Code data URL", e);
    }
  }

  const isZatcaCleared = invoice.zatcaClearanceStatus === "CLEARED";
  const watermark = !isZatcaCleared 
    ? `<div class="watermark">NOT ZATCA CLEARED - FOR INTERNAL USE ONLY<br><span style="font-size: 1.5rem">غير معتمد من هيئة الزكاة والضريبة والجمارك</span></div>` 
    : '';

  const sellerName = escapeHtml(company.name || "Company Not Configured");
  const sellerVat = escapeHtml(company.vatNumber || "Not Configured");
  const sellerCr = escapeHtml(company.crNumber || "Not Configured");
  const sellerAddress = escapeHtml(company.address || "—");

  const clientName = escapeHtml(invoice.client?.name || "Corporate Client");
  const clientVat = escapeHtml(invoice.client?.vatNumber || "Not Provided");
  const clientCr = escapeHtml(invoice.client?.crNumber || "Not Provided");
  const clientAddress = escapeHtml(
    [invoice.client?.street, invoice.client?.city, invoice.client?.country].filter(Boolean).join(", ") ||
    invoice.client?.address ||
    "Kingdom of Saudi Arabia"
  );

  const invoiceUuid = escapeHtml(invoice.zatcaUuid || invoice.id || "N/A");
  const prevInvoiceHash = escapeHtml(invoice.zatcaPreviousInvoiceHash || "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjAzZTk4ZmEzMDc0NzgwMQ==");
  const invoiceHashDisplay = invoice.zatcaInvoiceHash
    ? `${escapeHtml(invoice.zatcaInvoiceHash).substring(0, 48)}...`
    : "Pending ZATCA Cryptographic Signing";

  const persistedLines: any[] = Array.isArray(invoice.lines) && invoice.lines.length > 0 ? invoice.lines : [];

  return `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>TAX INVOICE / فاتورة ضريبية - ${escapeHtml(invoice.code)}</title>
      <style>
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;600;700;800&family=Inter:wght@400;500;600;700&display=swap');

        * {
          box-sizing: border-box;
        }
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
          position: relative;
          max-width: 900px;
          margin: 0 auto;
        }
        .watermark {
          position: absolute;
          top: 45%;
          left: 50%;
          transform: translate(-50%, -50%) rotate(-30deg);
          font-size: 2.2rem;
          color: rgba(239, 68, 68, 0.12);
          border: 4px dashed rgba(239, 68, 68, 0.25);
          padding: 24px 32px;
          border-radius: 12px;
          pointer-events: none;
          z-index: 10;
          text-align: center;
          font-weight: 800;
          line-height: 1.3;
        }
        
        /* Header Section */
        .header-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 3px solid #0f766e; /* ZATCA Emerald */
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .header-brand {
          flex: 1;
          text-align: right;
        }
        .header-brand h1 {
          font-size: 20px;
          font-weight: 800;
          color: #0f766e;
          margin: 0 0 4px 0;
        }
        .header-brand p {
          margin: 2px 0;
          color: #475569;
          font-size: 11.5px;
        }
        .header-center-qr {
          flex: 0 0 auto;
          text-align: center;
          padding: 0 20px;
        }
        .header-center-qr img {
          width: 120px;
          height: 120px;
          border: 1px solid #cbd5e1;
          border-radius: 6px;
          padding: 4px;
          background: #fff;
        }
        .header-title-box {
          flex: 1;
          text-align: left;
          direction: ltr;
        }
        .header-title-box h2 {
          font-size: 22px;
          font-weight: 800;
          color: #0f172a;
          margin: 0 0 4px 0;
          text-transform: uppercase;
        }
        .header-title-box h3 {
          font-size: 18px;
          font-weight: 700;
          color: #0f766e;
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
        }
        .status-badge.paid { background-color: #dcfce7; color: #15803d; border: 1px solid #86efac; }
        .status-badge.unpaid { background-color: #fee2e2; color: #b91c1c; border: 1px solid #fca5a5; }
        .status-badge.partial { background-color: #e0e7ff; color: #4338ca; border: 1px solid #a5b4fc; }
        .status-badge.draft { background-color: #fef3c7; color: #b45309; border: 1px solid #fde68a; }

        /* Party Details Grid */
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
          color: #0f766e;
        }
        .party-row {
          display: flex;
          justify-content: space-between;
          margin-bottom: 4px;
          font-size: 11.5px;
        }
        .party-row .label {
          color: #64748b;
          font-weight: 500;
        }
        .party-row .value {
          font-weight: 600;
          color: #0f172a;
          text-align: left;
        }

        /* Invoice Meta Bar */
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

        /* Line Items Table */
        .table-container {
          margin-bottom: 24px;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          overflow: hidden;
        }
        table.items-table {
          width: 100%;
          border-collapse: collapse;
          text-align: right;
        }
        table.items-table th {
          background-color: #0f766e;
          color: #ffffff;
          padding: 10px 12px;
          font-size: 11px;
          font-weight: 700;
          border: none;
        }
        table.items-table th.en-ar {
          line-height: 1.3;
        }
        table.items-table td {
          padding: 12px;
          border-bottom: 1px solid #e2e8f0;
          font-size: 12px;
          color: #334155;
        }
        table.items-table tr:last-child td {
          border-bottom: none;
        }
        table.items-table td.num {
          font-family: 'Inter', monospace;
          font-weight: 600;
          direction: ltr;
          text-align: left;
        }

        /* Summary / Totals */
        .summary-wrapper {
          display: grid;
          grid-template-columns: 1.2fr 1fr;
          gap: 24px;
          align-items: start;
          margin-bottom: 24px;
        }
        .zatca-cryptographic-box {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          padding: 12px 14px;
          font-size: 10.5px;
          color: #475569;
          word-break: break-all;
        }
        .zatca-cryptographic-box h5 {
          margin: 0 0 6px 0;
          font-size: 11px;
          color: #0f766e;
          font-weight: 700;
        }
        .crypto-row {
          margin-bottom: 6px;
        }
        .crypto-label {
          font-weight: 600;
          color: #64748b;
          display: block;
          font-size: 9.5px;
          text-transform: uppercase;
        }
        .crypto-val {
          font-family: monospace;
          font-size: 9px;
          color: #1e293b;
        }

        .totals-card {
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          overflow: hidden;
        }
        .totals-row {
          display: flex;
          justify-content: space-between;
          padding: 8px 14px;
          font-size: 12px;
          border-bottom: 1px solid #f1f5f9;
        }
        .totals-row.grand-total {
          background-color: #0f766e;
          color: #ffffff;
          font-size: 14px;
          font-weight: 800;
          border-bottom: none;
        }
        .totals-row.balance-due {
          background-color: #fff1f2;
          color: #be123c;
          font-weight: 700;
        }
        .totals-val {
          font-family: 'Inter', monospace;
          font-weight: 700;
          direction: ltr;
        }

        /* Footer */
        .footer {
          border-top: 1px solid #e2e8f0;
          padding-top: 16px;
          text-align: center;
          font-size: 11px;
          color: #64748b;
          line-height: 1.6;
        }
      </style>
    </head>
    <body>
      <div class="container">
        ${watermark}

        <!-- Header -->
        <div class="header-bar">
          <div class="header-brand">
            <h1>${sellerName}</h1>
            <p><strong>العنوان / Address:</strong> ${sellerAddress}</p>
            <p><strong>الرقم الضريبي / VAT ID:</strong> <span style="font-family: 'Inter', monospace">${sellerVat}</span></p>
            <p><strong>السجل التجاري / CR No:</strong> <span style="font-family: 'Inter', monospace">${sellerCr}</span></p>
          </div>

          <div class="header-center-qr">
            ${qrCodeDataUrl ? `<img src="${qrCodeDataUrl}" alt="ZATCA Phase 2 QR" />` : '<div style="width:120px;height:120px;border:1px dashed #ccc;display:flex;align-items:center;justify-content:center;font-size:10px;color:#999;">ZATCA QR</div>'}
            <div style="font-size: 9px; color: #64748b; margin-top: 4px; font-weight: 600;">ZATCA Phase 2 EGS</div>
          </div>

          <div class="header-title-box">
            <h2>TAX INVOICE</h2>
            <h3>فاتورة ضريبية</h3>
            <span class="status-badge ${escapeHtml(invoice.status ? invoice.status.toLowerCase() : 'draft')}">
              ${escapeHtml(invoice.status || 'DRAFT')} / ${invoice.status === 'PAID' ? 'مدفوعة' : invoice.status === 'UNPAID' ? 'مستحقة' : 'مسودة'}
            </span>
          </div>
        </div>

        <!-- Meta Bar -->
        <div class="meta-bar">
          <div class="meta-item">
            <div class="meta-label">Invoice Number / رقم الفاتورة</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(invoice.code)}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Issue Date / تاريخ الإصدار</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${issueDate}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Supply Date / تاريخ التوريد</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${issueDate}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">ZATCA Clearance / حالة الاعتماد</div>
            <div class="meta-val" style="color: ${isZatcaCleared ? '#15803d' : '#b45309'}">
              ${escapeHtml(invoice.zatcaClearanceStatus || 'REPORTED')}
            </div>
          </div>
        </div>

        <!-- Parties Grid -->
        <div class="parties-grid">
          <!-- Seller Details -->
          <div class="party-card">
            <div class="party-header">
              <h4>بيانات المورد / Seller Details</h4>
              <span style="font-size: 10px; color: #0f766e; font-weight: 700;">GCM CO.</span>
            </div>
            <div class="party-row">
              <span class="label">الاسم / Name:</span>
              <span class="value">${sellerName}</span>
            </div>
            <div class="party-row">
              <span class="label">العنوان / Address:</span>
              <span class="value">${sellerAddress}</span>
            </div>
            <div class="party-row">
              <span class="label">الرقم الضريبي / VAT No:</span>
              <span class="value" style="font-family: 'Inter', monospace">${sellerVat}</span>
            </div>
            <div class="party-row">
              <span class="label">السجل التجاري / CR No:</span>
              <span class="value" style="font-family: 'Inter', monospace">${sellerCr}</span>
            </div>
          </div>

          <!-- Buyer Details -->
          <div class="party-card">
            <div class="party-header">
              <h4>بيانات العميل / Buyer Details</h4>
              <span style="font-size: 10px; color: #0f766e; font-weight: 700;">CLIENT</span>
            </div>
            <div class="party-row">
              <span class="label">الاسم / Name:</span>
              <span class="value">${clientName}</span>
            </div>
            <div class="party-row">
              <span class="label">العنوان / Address:</span>
              <span class="value">${clientAddress}</span>
            </div>
            <div class="party-row">
              <span class="label">الرقم الضريبي / VAT No:</span>
              <span class="value" style="font-family: 'Inter', monospace">${clientVat}</span>
            </div>
            <div class="party-row">
              <span class="label">السجل التجاري / CR No:</span>
              <span class="value" style="font-family: 'Inter', monospace">${clientCr}</span>
            </div>
          </div>
        </div>

        <!-- Line Items Table -->
        <div class="table-container">
          <table class="items-table">
            <thead>
              <tr>
                <th style="width: 5%">#</th>
                <th class="en-ar" style="width: 40%">الوصف<br><span style="font-size: 9.5px; opacity: 0.9">Description</span></th>
                <th class="en-ar" style="width: 10%; text-align: center">الكمية<br><span style="font-size: 9.5px; opacity: 0.9">Qty</span></th>
                <th class="en-ar" style="width: 15%; text-align: left">سعر الوحدة<br><span style="font-size: 9.5px; opacity: 0.9">Unit Price (SAR)</span></th>
                <th class="en-ar" style="width: 15%; text-align: left">ضريبة (15%)<br><span style="font-size: 9.5px; opacity: 0.9">VAT (SAR)</span></th>
                <th class="en-ar" style="width: 15%; text-align: left">الإجمالي<br><span style="font-size: 9.5px; opacity: 0.9">Total (SAR / ر.س)</span></th>
              </tr>
            </thead>
            <tbody>
              ${persistedLines.length > 0
                ? persistedLines.map((ln, idx) => {
                    const qty = Number(ln.quantity || 1);
                    const unit = Number(ln.unitPrice || 0);
                    const lineNet = Number(ln.lineExtensionAmount ?? (qty * unit));
                    const lineVat = Number(ln.vatAmount ?? (lineNet * Number(ln.vatRate ?? vatRate)));
                    const lineGross = Number(ln.grossAmount ?? (lineNet + lineVat));
                    return `
              <tr>
                <td style="text-align: center">${ln.lineNumber || idx + 1}</td>
                <td>
                  <strong>${escapeHtml(ln.name || ln.description || "Billable Item")}</strong>
                  ${ln.description && ln.name && ln.description !== ln.name ? `<br><span style="color: #64748b; font-size: 10.5px">${escapeHtml(ln.description)}</span>` : ""}
                </td>
                <td style="text-align: center" class="num">${qty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td class="num">${unit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td class="num">${lineVat.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td class="num" style="font-weight: 700; color: #0f766e">${lineGross.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`;
                  }).join("")
                : `
              <tr>
                <td style="text-align: center">1</td>
                <td>
                  <strong>${invoice.request ? 'Project Milestone Execution Services / خدمات تنفيذ مراحل المشروع' : 
                     (invoice.invoiceReadyRecordId ? 'Specialized Contracting & Manpower Services / خدمات مقاولات وتوريد قوى عاملة متخصصة' : 'Commercial Contracting & Manpower Services / خدمات مقاولات وتوريد قوى عاملة')}</strong>
                  ${invoice.cancelReason ? `<br><span style="color: #dc2626; font-size: 10.5px">ملغاة: ${escapeHtml(invoice.cancelReason)}</span>` : ''}
                </td>
                <td style="text-align: center" class="num">1.00</td>
                <td class="num">${subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td class="num">${vatAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td class="num" style="font-weight: 700; color: #0f766e">${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`}
            </tbody>
          </table>
        </div>

        <!-- Summary & Cryptography -->
        <div class="summary-wrapper">
          <div class="zatca-cryptographic-box">
            <h5>بيانات الاعتماد المشفرة لهيئة الزكاة والضريبة والجمارك / ZATCA Cryptographic Proof</h5>
            <div class="crypto-row">
              <span class="crypto-label">Invoice UUID / المعرف الفريد:</span>
              <span class="crypto-val">${invoiceUuid}</span>
            </div>
            <div class="crypto-row">
              <span class="crypto-label">Cryptographic Stamp / الختم التشفيري:</span>
              <span class="crypto-val">${invoiceHashDisplay}</span>
            </div>
            <div class="crypto-row">
              <span class="crypto-label">Previous Invoice Hash (PIH) / تجزئة الفاتورة السابقة:</span>
              <span class="crypto-val">${prevInvoiceHash.substring(0, 48)}...</span>
            </div>
          </div>

          <div class="totals-card">
            <div class="totals-row">
              <span>المجموع الفرعي (غير شامل ضريبة القيمة المضافة)<br><span style="font-size: 10px; color: #64748b">Subtotal (Excl. VAT)</span></span>
              <span class="totals-val">SAR ${subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div class="totals-row">
              <span>ضريبة القيمة المضافة (15%)<br><span style="font-size: 10px; color: #64748b">Value Added Tax (15%)</span></span>
              <span class="totals-val">SAR ${vatAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div class="totals-row grand-total">
              <span>الإجمالي الشامل للضريبة<br><span style="font-size: 11px; opacity: 0.9">Total (Incl. VAT)</span></span>
              <span class="totals-val" style="color: #ffffff">SAR ${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (ر.س)</span>
            </div>
            <div class="totals-row">
              <span>إجمالي المدفوعات المستلمة<br><span style="font-size: 10px; color: #64748b">Total Paid</span></span>
              <span class="totals-val">SAR ${totalPaid.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
            <div class="totals-row balance-due">
              <span>الرصيد المتبقي المستحق<br><span style="font-size: 10px; opacity: 0.8">Balance Due</span></span>
              <span class="totals-val">SAR ${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="footer">
          <p>
            هذه الفاتورة تم إصدارها إلكترونياً وتتوافق مع متطلبات الفوترة الإلكترونية (فاتورة - المرحلة الثانية) الصادرة عن هيئة الزكاة والضريبة والجمارك بالمملكة العربية السعودية.
            <br>
            This tax invoice has been generated electronically in compliance with ZATCA Phase 2 (Fatoora) statutory requirements under the regulations of the Kingdom of Saudi Arabia.
          </p>
          <p style="font-weight: 700; color: #0f766e; margin-top: 6px;">
            شركة الخليج للمقاولات والقوى العاملة — Gulf Contracting & Manpower Co. (AMOAGC) | ينبع الصناعية — Yanbu Industrial City
          </p>
        </div>
      </div>
    </body>
    </html>
  `;
}
