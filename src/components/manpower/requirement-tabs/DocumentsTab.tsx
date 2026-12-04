import { useState, useEffect } from "react";
import { FileText, Upload, Plus, Download, CheckCircle, AlertCircle, File } from "lucide-react";
import { formatSafe } from "../../../lib/dateUtils";
import { apiFetch } from "../../../lib/api";

export default function DocumentsTab({ requirementId }: { requirementId: string }) {
  const [documents, setDocuments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [formData, setFormData] = useState({
    title: "",
    category: "Client Mobilization Agreement",
    fileType: "application/pdf",
    notes: "",
  });

  const fetchDocuments = async () => {
    try {
      setLoading(true);
      const res = await apiFetch(`/api/documents?entityType=ManpowerRequirement&entityId=${requirementId}`);
      if (res.ok) {
        const data = await res.json();
        setDocuments(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error("Failed to load requirement documents", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (requirementId) {
      fetchDocuments();
    }
  }, [requirementId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      setError("Please enter a document title.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      let res: Response;
      if (selectedFile) {
        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const raw = String(reader.result || "");
            resolve(raw.includes(",") ? raw.split(",")[1] : raw);
          };
          reader.onerror = () => reject(new Error("Failed to read selected file"));
          reader.readAsDataURL(selectedFile);
        });
        res = await apiFetch("/api/documents/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entityType: "ManpowerRequirement",
            entityId: requirementId,
            title: formData.title.trim(),
            name: selectedFile.name,
            category: formData.category,
            mimeType: selectedFile.type || formData.fileType,
            base64Data,
            notes: formData.notes || undefined,
          }),
        });
      } else {
        res = await apiFetch("/api/documents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entityType: "ManpowerRequirement",
            entityId: requirementId,
            name: formData.title.trim(),
            title: formData.title.trim(),
            category: formData.category,
            fileType: formData.fileType,
            fileSize: 0,
            notes: formData.notes || undefined,
          }),
        });
      }

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to upload document");
      }

      setSuccess("Document uploaded successfully.");
      setShowForm(false);
      setSelectedFile(null);
      setFormData({
        title: "",
        category: "Client Mobilization Agreement",
        fileType: "application/pdf",
        notes: "",
      });
      fetchDocuments();
    } catch (err: any) {
      setError(err.message || "Failed to upload document");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownload = (doc: any) => {
    const targetUrl = doc.signedUrl || doc.fileUrl || doc.url || `/api/documents/${doc.id}/download`;
    window.open(targetUrl, "_blank");
  };

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div>
          <h3 className="font-bold text-slate-800">Requirement Documents</h3>
          <p className="text-sm text-slate-500">
            Mobilization agreements, Aramco / SABIC vendor approvals, gate passes, and worker compliance dossiers
          </p>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="px-4 py-2 bg-indigo-600 text-white hover:bg-indigo-700 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors"
        >
          {showForm ? "Cancel" : <><Plus size={15} /> Upload Document</>}
        </button>
      </div>

      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-700 flex items-center gap-2">
          <CheckCircle size={16} />
          {success}
        </div>
      )}

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 flex items-center gap-2">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      {/* Inline Upload Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="bg-slate-50 border border-indigo-200 rounded-xl p-6 space-y-4 shadow-sm">
          <h4 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Upload size={18} className="text-indigo-600" />
            Upload Document for Requirement Context
          </h4>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Document Title *</label>
              <input
                type="text"
                required
                placeholder="e.g. Aramco Vendor Gate Pass Matrix"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
              <select
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="Client Mobilization Agreement">Client Mobilization Agreement</option>
                <option value="Security Gate Passes">Security Gate Passes</option>
                <option value="Safety Induction Certificates">Safety Induction Certificates</option>
                <option value="Medical Clearance Dossier">Medical Clearance Dossier</option>
                <option value="Trade Certification / Card">Trade Certification / Card</option>
                <option value="Client Work Order">Client Work Order</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">File Type</label>
              <select
                value={formData.fileType}
                onChange={(e) => setFormData({ ...formData, fileType: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="application/pdf">PDF Document (.pdf)</option>
                <option value="application/vnd.ms-excel">Excel Spreadsheet (.xlsx)</option>
                <option value="image/jpeg">Scanned Certificate (.jpg / .png)</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Attach File (PDF / Image / Excel, max 10 MB)</label>
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.xlsx,.xls,.doc,.docx"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setSelectedFile(file);
                  if (file && !formData.title.trim()) {
                    setFormData((prev) => ({ ...prev, title: file.name, fileType: file.type || prev.fileType }));
                  }
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white file:mr-3 file:py-1 file:px-3 file:rounded-md file:border-0 file:bg-indigo-50 file:text-indigo-700 file:font-semibold"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Notes / Reference Info</label>
              <input
                type="text"
                placeholder="e.g. Valid until Q4 2026. Signed by site safety officer."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 border border-slate-300 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-indigo-600 text-white rounded-lg text-sm font-bold hover:bg-indigo-700 disabled:opacity-50 transition-colors flex items-center gap-1.5"
            >
              <Upload size={15} />
              {submitting ? "Uploading..." : "Save Document"}
            </button>
          </div>
        </form>
      )}

      {/* Documents List */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-slate-500 text-sm">Loading requirement documents...</div>
        ) : documents.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-16 h-16 bg-purple-50 text-purple-500 rounded-full flex items-center justify-center mx-auto mb-4">
              <FileText size={32} />
            </div>
            <h3 className="text-base font-bold text-slate-800">No Documents Uploaded</h3>
            <p className="text-slate-500 mt-1 text-sm">
              Upload compliance documents, permits, or contracts directly to this requirement context.
            </p>
          </div>
        ) : (
          <table className="w-full text-left">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-6 py-3 text-xs font-bold text-slate-600 uppercase">Category</th>
                <th className="px-6 py-3 text-xs font-bold text-slate-600 uppercase">Document Name</th>
                <th className="px-6 py-3 text-xs font-bold text-slate-600 uppercase">Code</th>
                <th className="px-6 py-3 text-xs font-bold text-slate-600 uppercase">Uploaded At</th>
                <th className="px-6 py-3 text-xs font-bold text-slate-600 uppercase text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {documents.map((d: any) => (
                <tr key={d.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-6 py-4">
                    <span className="inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-md bg-purple-50 text-purple-700 border border-purple-200">
                      {d.category || "General"}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <File size={16} className="text-indigo-600 shrink-0" />
                      <div>
                        <div className="font-semibold text-slate-900 text-sm">{d.name || d.title}</div>
                        {d.notes && <div className="text-xs text-slate-400">{d.notes}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 font-mono text-xs text-slate-600">{d.code || "DOC-REF"}</td>
                  <td className="px-6 py-4 text-slate-600 text-sm">{formatSafe(d.createdAt, "MMM d, yyyy")}</td>
                  <td className="px-6 py-4 text-right">
                    <button
                      onClick={() => handleDownload(d)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors"
                    >
                      <Download size={14} /> Download
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
