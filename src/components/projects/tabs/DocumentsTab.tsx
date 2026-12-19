import {getAuthenticatedRole as sessionRoleValue} from "../../../lib/authUtils";
import { useState } from "react";
import { formatSafe } from "../../../lib/dateUtils";
import { FileText, Plus, X, UploadCloud, Download, CheckCircle, AlertCircle, File, FolderOpen } from "lucide-react";
import { ActionButton, EmptyState } from "../../SharedComponents";
import { apiFetch } from "../../../lib/api";
import { hasPermission } from "../../../lib/erp-engines";

const getRole = () => sessionRoleValue() || "Viewer";

export default function DocumentsTab({ project, onUpdate }: { project: any; onUpdate: () => void }) {
  const role = getRole();
  const canUpload = hasPermission(role, "projects", "edit") || hasPermission(role, "documents", "create");

  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const [formData, setFormData] = useState({
    title: "",
    category: "Technical Specification",
    fileType: "application/pdf",
    notes: "",
  });

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const idx = result.indexOf(",");
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error("Failed to read selected file."));
      reader.readAsDataURL(file);
    });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setSelectedFile(file);
    if (file) {
      setFormData((prev) => ({
        ...prev,
        title: prev.title || file.name.replace(/\.[^.]+$/, ""),
        fileType: file.type || prev.fileType || "application/octet-stream",
      }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) {
      setError("Please enter a document title.");
      return;
    }
    if (!selectedFile) {
      setError("Please select a file to upload (up to 10 MiB).");
      return;
    }
    if (selectedFile.size > 10 * 1024 * 1024) {
      setError("Selected file exceeds the 10 MiB maximum limit.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const fileBase64 = await readFileAsBase64(selectedFile);
      const res = await apiFetch("/api/documents/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType: "Project",
          entityId: project.id,
          name: formData.title.trim(),
          title: formData.title.trim(),
          category: formData.category,
          fileType: selectedFile.type || formData.fileType || "application/octet-stream",
          fileBase64,
          notes: formData.notes || undefined,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to upload document");
      }

      setSuccess(`Document "${selectedFile.name}" (${(selectedFile.size / 1024).toFixed(1)} KB) stored with SHA-256 verification.`);
      setShowForm(false);
      setSelectedFile(null);
      setFormData({
        title: "",
        category: "Technical Specification",
        fileType: "application/pdf",
        notes: "",
      });
      onUpdate();
    } catch (err: any) {
      setError(err.message || "Failed to upload document");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownload = async (doc: any) => {
    setError(null);
    const docId = doc.documentId || doc.id;
    const resourcePath = doc.documentId ? `/api/documents/${docId}/download` : (doc.fileUrl || `/api/documents/${docId}/download`);
    try {
      const tokenRes = await apiFetch("/api/auth/download-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourcePath }),
      });
      if (!tokenRes.ok) {
        throw new Error("Unable to authorize document download.");
      }
      const { downloadToken } = await tokenRes.json();
      const sep = resourcePath.includes("?") ? "&" : "?";
      window.open(`${resourcePath}${sep}downloadToken=${encodeURIComponent(downloadToken)}`, "_blank");
    } catch (err: any) {
      setError(err.message || "Failed to download document.");
    }
  };

  const documents = project.documents || [];

  return (
    <div className="space-y-6 w-full animate-fade-in">
      {/* Header and Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-800 flex items-center gap-2">
            <FolderOpen size={18} className="text-brand-purple" />
            <span>Project Technical Documents & Drawings</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Specifications, blueprints, permits, and engineering submittals for {project.title}
          </p>
        </div>
        {canUpload && (
          <ActionButton
            icon={showForm ? X : Plus}
            variant={showForm ? "outline" : "primary"}
            onClick={() => setShowForm(!showForm)}
          >
            {showForm ? "Cancel" : "Upload Document"}
          </ActionButton>
        )}
      </div>

      {success && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-700 flex items-center gap-2">
          <CheckCircle size={14} className="shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs flex items-center gap-2">
          <AlertCircle size={14} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Inline Upload Form */}
      {showForm && (
        <form onSubmit={handleSubmit} className="bg-slate-50 border border-indigo-200 rounded-xl p-6 space-y-4 shadow-xs animate-fade-in">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <h4 className="text-sm font-bold text-brand-purple flex items-center gap-2">
              <UploadCloud size={16} />
              <span>Upload New Project Document</span>
            </h4>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs text-slate-400 hover:text-slate-600 font-bold"
            >
              ✕
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Document Title *</label>
              <input
                type="text"
                required
                placeholder="e.g. Foundation Structural Detail Rev B"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Document Category</label>
              <select
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              >
                <option value="Technical Specification">Technical Specification</option>
                <option value="Architectural & Structural">Architectural & Structural</option>
                <option value="Site Permit & License">Site Permit & License</option>
                <option value="Contract & Agreement">Contract & Agreement</option>
                <option value="QA / QC Report">QA / QC Report</option>
                <option value="Handover & As-Built">Handover & As-Built</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Attach File (Max 10 MiB) *</label>
              <input
                type="file"
                required
                accept=".pdf,.png,.jpg,.jpeg,.xlsx,.xls,.csv,.doc,.docx,.dwg,.txt"
                onChange={handleFileChange}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 file:me-3 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-xs file:font-bold file:bg-indigo-50 file:text-brand-purple hover:file:bg-indigo-100"
              />
              {selectedFile && (
                <p className="text-[11px] text-emerald-700 font-semibold mt-1">
                  {selectedFile.name} ({(selectedFile.size / 1024).toFixed(1)} KB)
                </p>
              )}
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-bold text-slate-700 mb-1">Notes / Description</label>
              <input
                type="text"
                placeholder="e.g. Approved by Lead Consultant on site. Complies with Saudi Building Code (SBC)."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-purple/20 focus:border-brand-purple"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <ActionButton
              type="button"
              variant="outline"
              onClick={() => setShowForm(false)}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              icon={UploadCloud}
              variant="primary"
              loading={submitting}
            >
              {submitting ? "Uploading..." : "Save & Upload"}
            </ActionButton>
          </div>
        </form>
      )}

      {/* Documents Table */}
      <div className="bg-white rounded-xl border border-brand-border shadow-xs overflow-hidden">
        {documents.length === 0 ? (
          <EmptyState
            title="No Documents Uploaded"
            description="Upload technical drawings, permits, or quality inspection submittals for this project."
            icon={FileText}
            action={
              <ActionButton
                icon={Plus}
                variant="primary"
                onClick={() => setShowForm(true)}
              >
                Upload Document
              </ActionButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs border-collapse">
              <thead className="bg-slate-50/90 border-b border-brand-border text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3.5">Category</th>
                  <th className="px-5 py-3.5">Document Title</th>
                  <th className="px-5 py-3.5">Code</th>
                  <th className="px-5 py-3.5">Date Uploaded</th>
                  <th className="px-5 py-3.5 text-end">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {documents.map((d: any) => (
                  <tr key={d.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-5 py-3.5">
                      <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded bg-slate-100 text-slate-700">
                        {d.category || "General"}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <File size={16} className="text-brand-purple shrink-0" />
                        <div>
                          <div className="font-bold text-slate-900 text-xs">{d.title || d.name}</div>
                          {d.notes && <div className="text-[11px] text-slate-400 mt-0.5">{d.notes}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-[11px] text-slate-600 font-semibold">{d.code || "DOC-REF"}</td>
                    <td className="px-5 py-3.5 text-slate-500">{formatSafe(d.createdAt, "MMM d, yyyy")}</td>
                    <td className="px-5 py-3.5 text-end">
                      <button
                        onClick={() => handleDownload(d)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold text-brand-purple bg-indigo-50 hover:bg-indigo-100 border border-indigo-100 rounded-lg transition-colors cursor-pointer"
                      >
                        <Download size={13} /> Download
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
