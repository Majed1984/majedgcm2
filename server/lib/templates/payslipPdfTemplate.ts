import { escapeHtml } from "../../utils";

export interface PayslipTemplateData {
  payslip: any;
  company?: {
    name: string;
    address: string;
    vatNumber: string;
    crNumber: string;
  };
}

export function generatePayslipHtml(data: PayslipTemplateData): string {
  const { payslip, company } = data;

  const sellerName = escapeHtml(company?.name || "Gulf Contracting & Manpower Co. / شركة الخليج للمقاولات والقوى العاملة");
  const sellerAddress = escapeHtml(company?.address || "Yanbu Industrial City / مدينة ينبع الصناعية, KSA");
  const sellerCr = escapeHtml(company?.crNumber || "2050012345");

  const worker = payslip.worker || {};
  const workerName = escapeHtml(worker.full_name || `${worker.first_name || "Employee"} ${worker.last_name || ""}`.trim());
  const iqamaNumber = escapeHtml(worker.iqama_number || worker.passport_number || "—");
  const trade = escapeHtml(worker.trade || worker.job_title || "Site Specialist");
  const bankName = escapeHtml(worker.bank_name || "—");
  const iban = escapeHtml(worker.iban || "Not Configured");

  const basicSalary = Number(payslip.basicSalary || 0);
  const overtimeSalary = Number(payslip.overtimeSalary || 0);
  const totalAllowances = Number(payslip.allowances || 0);
  const housingAllowance = Math.min(Number(worker.housing_allowance || 0), totalAllowances);
  const allowances = Math.max(0, totalAllowances - housingAllowance);
  const totalEarnings = basicSalary + overtimeSalary + totalAllowances;

  const gosiEmployee = Number(payslip.gosiEmployee || 0);
  const otherDeductions = Math.max(0, Number(payslip.deductions || 0) - gosiEmployee);
  const deductions = Number(payslip.deductions || 0);
  const netSalary = Number(payslip.netSalary || (totalEarnings - deductions));

  const issueDate = new Date(payslip.createdAt || Date.now()).toLocaleDateString("en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  return `
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>EMPLOYEE PAYSLIP - ${escapeHtml(payslip.code || "PAYSLIP")}</title>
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
          border-bottom: 3px solid #7c3aed;
          padding-bottom: 20px;
          margin-bottom: 24px;
        }
        .header-brand h1 {
          font-size: 20px;
          font-weight: 800;
          color: #7c3aed;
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
          color: #7c3aed;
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
          background-color: #ede9fe;
          color: #6d28d9;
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
          color: #7c3aed;
        }
        .party-row {
          display: flex;
          justify-content: space-between;
          margin-bottom: 4px;
          font-size: 11.5px;
        }
        .party-row .label { color: #64748b; font-weight: 500; }
        .party-row .value { font-weight: 600; color: #0f172a; }

        .salary-breakdown-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 20px;
          margin-bottom: 24px;
        }
        .breakdown-box {
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          overflow: hidden;
        }
        .breakdown-header {
          padding: 8px 14px;
          font-weight: 700;
          font-size: 12px;
          color: #ffffff;
        }
        .breakdown-header.earnings { background-color: #047857; }
        .breakdown-header.deductions { background-color: #b91c1c; }
        .breakdown-row {
          display: flex;
          justify-content: space-between;
          padding: 8px 14px;
          font-size: 12px;
          border-bottom: 1px solid #f1f5f9;
        }
        .breakdown-row.total-row {
          font-weight: 800;
          background-color: #f8fafc;
          border-bottom: none;
        }

        .net-payable-card {
          background-color: #7c3aed;
          color: #ffffff;
          border-radius: 8px;
          padding: 18px 24px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 30px;
        }
        .net-payable-card h3 {
          margin: 0 0 4px 0;
          font-size: 15px;
          font-weight: 800;
        }
        .net-payable-card p {
          margin: 0;
          font-size: 11px;
          opacity: 0.9;
        }
        .net-payable-amount {
          font-family: 'Inter', monospace;
          font-size: 22px;
          font-weight: 800;
          direction: ltr;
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
            <p><strong>السجل التجاري / CR No:</strong> <span style="font-family: 'Inter', monospace">${sellerCr}</span></p>
            <p><strong>نظام حماية الأجور / WPS Compliant:</strong> MHRSD Approved File (SIF)</p>
          </div>
          <div class="header-title-box">
            <h2>MONTHLY SALARY PAYSLIP</h2>
            <h3>قسيمة صرف الرواتب الشهرية</h3>
            <span class="status-badge">${escapeHtml(payslip.status || "APPROVED")}</span>
          </div>
        </div>

        <!-- Meta Bar -->
        <div class="meta-bar">
          <div class="meta-item">
            <div class="meta-label">Payslip Code / كود القسيمة</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${escapeHtml(payslip.code || "PS-REC")}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Issue Date / تاريخ الإصدار</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${issueDate}</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Regular Hours / ساعات العمل</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${payslip.regularHours || 0} Hours</div>
          </div>
          <div class="meta-item">
            <div class="meta-label">Overtime / ساعات إضافية</div>
            <div class="meta-val" style="font-family: 'Inter', monospace">${payslip.overtimeHours || 0} Hours</div>
          </div>
        </div>

        <!-- Parties / Employee Details -->
        <div class="parties-grid">
          <div class="party-card">
            <div class="party-header">
              <h4>بيانات الموظف / Employee Information</h4>
              <span>WORKER</span>
            </div>
            <div class="party-row"><span class="label">Worker Code:</span><span class="value" style="font-family: 'Inter'">${escapeHtml(worker.code || "W-REF")}</span></div>
            <div class="party-row"><span class="label">Full Name:</span><span class="value">${workerName}</span></div>
            <div class="party-row"><span class="label">Iqama / National ID:</span><span class="value" style="font-family: 'Inter'">${iqamaNumber}</span></div>
            <div class="party-row"><span class="label">Trade / Designation:</span><span class="value">${trade}</span></div>
          </div>

          <div class="party-card">
            <div class="party-header">
              <h4>البيانات البنكية وحماية الأجور / Bank & WPS Details</h4>
              <span>WPS</span>
            </div>
            <div class="party-row"><span class="label">Bank Name:</span><span class="value">${bankName}</span></div>
            <div class="party-row"><span class="label">IBAN:</span><span class="value" style="font-family: 'Inter'; font-size: 10px;">${iban}</span></div>
            <div class="party-row"><span class="label">Disbursement Channel:</span><span class="value">Direct WPS Bank Transfer</span></div>
            <div class="party-row"><span class="label">Currency:</span><span class="value">SAR (ر.س)</span></div>
          </div>
        </div>

        <!-- Salary Breakdown Grid -->
        <div class="salary-breakdown-grid">
          <!-- Earnings -->
          <div class="breakdown-box">
            <div class="breakdown-header earnings">الاستحقاقات / Earnings (SAR)</div>
            <div class="breakdown-row">
              <span>الراتب الأساسي / Basic Salary</span>
              <span style="font-family: 'Inter'; font-weight: 600">SAR ${basicSalary.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            <div class="breakdown-row">
              <span>أجر الساعات الإضافية / Overtime Pay</span>
              <span style="font-family: 'Inter'; font-weight: 600">SAR ${overtimeSalary.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            ${housingAllowance > 0 ? `
              <div class="breakdown-row">
                <span>بدل السكن / Housing Allowance</span>
                <span style="font-family: 'Inter'; font-weight: 600">SAR ${housingAllowance.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
              </div>
            ` : ""}
            <div class="breakdown-row">
              <span>بدلات أخرى / Allowances</span>
              <span style="font-family: 'Inter'; font-weight: 600">SAR ${allowances.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            <div class="breakdown-row total-row">
              <span>إجمالي الاستحقاقات / Total Earnings</span>
              <span style="font-family: 'Inter'; font-weight: 800; color: #047857">SAR ${totalEarnings.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
          </div>

          <!-- Deductions -->
          <div class="breakdown-box">
            <div class="breakdown-header deductions">الاستقطاعات / Deductions (SAR)</div>
            <div class="breakdown-row">
              <span>التأمينات الاجتماعية / GOSI Contribution</span>
              <span style="font-family: 'Inter'; font-weight: 600">SAR ${gosiEmployee.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            <div class="breakdown-row">
              <span>سلف وغرامات / Loans, Penalties &amp; Advances</span>
              <span style="font-family: 'Inter'; font-weight: 600">SAR ${otherDeductions.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
            <div class="breakdown-row total-row">
              <span>إجمالي الاستقطاعات / Total Deductions</span>
              <span style="font-family: 'Inter'; font-weight: 800; color: #b91c1c">SAR ${deductions.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            </div>
          </div>
        </div>

        <!-- Net Payable Card -->
        <div class="net-payable-card">
          <div>
            <h3>صافي الراتب المستحق للصرف / Net Payable Salary</h3>
            <p>Transferred via Wage Protection System (WPS) to registered IBAN</p>
          </div>
          <div class="net-payable-amount">
            SAR ${netSalary.toLocaleString("en-US", { minimumFractionDigits: 2 })}
          </div>
        </div>

        <!-- Signatures -->
        <div class="signatures">
          <div class="sig-block">
            <p style="margin: 0; font-weight: 700; color: #7c3aed;">إدارة الموارد البشرية والرواتب / HR & Payroll Department</p>
            <div class="sig-line">Prepared & Audited by GCM Payroll Unit</div>
          </div>
          <div class="sig-block">
            <p style="margin: 0; font-weight: 700; color: #475569;">توقيع الموظف / Employee Signature</p>
            <div class="sig-line">I acknowledge receipt of full monthly wages</div>
          </div>
        </div>
      </div>
    </body>
    </html>
  `;
}
