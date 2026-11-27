import { useState, useEffect } from "react";
import { FileText, UploadCloud, Download, Plus, CheckCircle, ShieldAlert } from "lucide-react";
import axios from "axios";
import { format } from "date-fns";
import { FormError } from "./SharedComponents";
import { formatSafe } from "../lib/dateUtils";

interface DocumentManagerProps {
  entityType: string;
  entityId: string;
  title?: string;
}

export default function DocumentManager({ entityType, entityId, title = "Project Deliverables & Documents" }: DocumentManagerProps) {
  const [documents, setDocuments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  // Upload Form State
  const [newDoc, setNewDoc] = useState({ name: "", fileType: "PDF", fileSize: 1024 * 1024 * 2 }); // Mocking size 2MB
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    fetchDocuments();
  }, [entityId, entityType]);

  const fetchDocuments = async () => {
    setLoading(true);
    setError(null);
    setFormError(null);
    try {
      const res = await axios.get(`/api/documents/${entityType}/${entityId}`);
      setDocuments(res.data || []);
    } catch (err: any) {
      console.warn(err);
      setError("Failed to load documents.");
    } finally {
      setLoading(false);
    }
  };

  const handleUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!newDoc.name.trim()) return;
    setUploading(true);
    try {
      // Mock upload URL or standard file structure
      const fileExt = newDoc.fileType.toLowerCase();
      const mockUrl = `https://example.com/uploads/${entityType}/${entityId}/${newDoc.name.replace(/\s+/g, "_").toLowerCase()}.${fileExt}`;
      
      await axios.post("/api/documents", {
        name: newDoc.name,
        fileType: newDoc.fileType,
        fileSize: newDoc.fileSize,
        url: mockUrl,
        entityType,
        entityId
      });

      setNewDoc({ name: "", fileType: "PDF", fileSize: 1024 * 1024 * 2 });
      fetchDocuments();
    } catch (err: any) {
      console.warn(err);
      setFormError("Failed to upload document record.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-6">
      <FormError message={formError} />
      <div className="flex justify-between items-center border-b pb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
            <FileText size={16} className="text-indigo-600" /> {title}
          </h3>
          <p className="text-[10px] text-slate-400 mt-0.5">Legally integrated document files with auto-codes and full audit trail registration.</p>
        </div>
        <span className="text-[10px] font-mono bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded font-bold uppercase">{entityType}</span>
      </div>

      {/* Upload Drag & Drop and manual form */}
      <form onSubmit={handleUploadDocument} className="bg-slate-50 border border-slate-200/60 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase">Document / File Name</label>
          <input
            type="text"
            required
            value={newDoc.name}
            onChange={e => setNewDoc({ ...newDoc, name: e.target.value })}
            placeholder="e.g. Approved Structural Drawing, Signed Agreement"
            className="w-full mt-1 border border-slate-200 bg-white rounded-md px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-indigo-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10px] font-bold text-slate-500 uppercase">Document Type</label>
          <select
            value={newDoc.fileType}
            onChange={e => setNewDoc({ ...newDoc, fileType: e.target.value })}
            className="w-full mt-1 border border-slate-200 bg-white rounded-md px-2.5 py-1.5 text-xs focus:ring-1 focus:ring-indigo-500 focus:outline-none"
          >
            <option value="PDF">PDF Document</option>
            <option value="DWG">AutoCAD Drawing (DWG)</option>
            <option value="XLSX">Excel Spreadsheet (XLSX)</option>
            <option value="DOCX">Word Document (DOCX)</option>
            <option value="PNG">Image File (PNG/JPG)</option>
          </select>
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={uploading}
            className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-bold text-xs px-4 py-2 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <UploadCloud size={14} /> {uploading ? "Registering..." : "Upload & Register"}
          </button>
        </div>
      </form>

      {/* Document List */}
      <div className="space-y-2">
        {loading ? (
          <div className="flex justify-center py-4">
            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-indigo-600"></div>
          </div>
        ) : documents.length === 0 ? (
          <div className="text-center py-8 text-slate-400 border border-dashed border-slate-200 rounded-xl bg-slate-50/40">
            <p className="text-xs font-semibold">No documents uploaded for this record.</p>
            <p className="text-[10px] text-slate-400 mt-1">Submit legal attachments above to start archiving files securely.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[300px] overflow-y-auto">
            {documents.map(doc => (
              <div key={doc.id} className="py-3 flex items-center justify-between first:pt-0 last:pb-0">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold text-[10px] font-mono">
                    {doc.fileType}
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-800">{doc.name}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5 font-mono">
                      {doc.code} • {(doc.fileSize / (1024 * 1024)).toFixed(1)} MB • {formatSafe(doc.createdAt, "yyyy-MM-dd HH:mm")}
                    </p>
                  </div>
                </div>
                <a
                  href={doc.url}
                  target="_blank"
                  referrerPolicy="no-referrer"
                  rel="noreferrer"
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 p-2 rounded-lg transition-colors flex items-center justify-center gap-1 text-[10px] font-semibold"
                >
                  <Download size={12} /> Download
                </a>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
