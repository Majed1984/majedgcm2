import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { ActionButton, FormError } from './SharedComponents';
export default function HrEmployeeDocuments({ employee, onClose }: { employee: { id: string; code: string; full_name: string; status?: string }; onClose: () => void }) {
  const [documents, setDocuments] = useState<any[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const results = await Promise.all(['HREmployee', 'Worker'].map(entityType => axios.get('/api/documents', { params: { entityType, entityId: employee.id } })));
    const list = results.flatMap(r => Array.isArray(r.data) ? r.data : []);
    setDocuments([...new Map(list.map(row => [row.id, row])).values()]);
  };
  useEffect(() => {
    let alive = true;
    setDocuments([]); setFile(null); setTitle(''); setError(null);
    Promise.all(['HREmployee', 'Worker'].map(entityType => axios.get('/api/documents', { params: { entityType, entityId: employee.id } })))
      .then(results => { if (alive) {
        const list = results.flatMap(r => Array.isArray(r.data) ? r.data : []);
        setDocuments([...new Map(list.map(row => [row.id, row])).values()]);
      } })
      .catch(e => { if (alive) setError(e.response?.data?.error || 'Unable to load the employee dossier files.'); });
    return () => { alive = false; };
  }, [employee.id]);
  const upload = async (event: React.FormEvent) => {
    event.preventDefault(); setError(null);
    if (employee.status === 'ARCHIVED') { setError('Archived employee files are read-only.'); return; }
    if (!file) { setError('Choose a file to upload.'); return; }
    if (file.size > 5 * 1024 * 1024) { setError('Choose a file of 5 MB or less.'); return; }
    setBusy(true);
    try {
      const fileBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('Unable to read selected file.'));
        reader.readAsDataURL(file);
      });
      await axios.post('/api/documents/upload', { name: title.trim() || file.name,
        title: title.trim() || file.name, fileBase64, fileType: file.type || 'application/octet-stream',
        fileSize: file.size, entityType: 'HREmployee', entityId: employee.id, category: 'HR dossier' });
      setFile(null); setTitle(''); await load();
    } catch (e: any) { setError(e.response?.data?.error || e.message || 'Unable to upload dossier file.'); }
    finally { setBusy(false); }
  };
  const download = async (doc: any) => {
    setError(null);
    try {
      const response = await axios.get(`/api/documents/${encodeURIComponent(doc.id)}/download?raw=true`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a'); link.href = url; link.download = doc.name || 'employee-document';
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    } catch { setError('Unable to download this employee document.'); }
  };
  return (
    <section className="border border-brand-border rounded-xl bg-white p-5 shadow-xs space-y-4" data-testid="hr-employee-documents">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div>
          <h3 className="font-semibold text-base text-slate-900">
            Dossier files - {employee.code} / {employee.full_name}
          </h3>
          <p className="text-xs text-brand-text-secondary mt-0.5">
            Files are linked to this company employee. Access is checked again by the server for each upload and download.
          </p>
        </div>
        <ActionButton variant="outline" size="sm" onClick={onClose}>
          Close files
        </ActionButton>
      </div>
      <FormError message={error} />
      <form onSubmit={upload} className="flex flex-wrap gap-3 items-end p-4 rounded-xl bg-slate-50/70 border border-brand-border">
        <label className="text-xs font-medium text-slate-700 space-y-1 flex-1 min-w-[200px]">
          <span>Document title</span>
          <input
            aria-label="Dossier document title"
            className="erp-input"
            value={title}
            onChange={e => setTitle(e.target.value)}
          />
        </label>
        <label className="text-xs font-medium text-slate-700 space-y-1">
          <span>File (up to 5 MB)</span>
          <input
            key={file ? 'selected' : 'empty'}
            aria-label="Dossier file"
            type="file"
            className="block text-xs text-slate-600 file:me-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-brand-border file:text-xs file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50"
            onChange={e => setFile(e.target.files?.[0] || null)}
          />
        </label>
        <ActionButton type="submit" variant="primary" size="sm" disabled={busy || !file || employee.status === 'ARCHIVED'}>
          {busy ? 'Uploading...' : 'Upload dossier file'}
        </ActionButton>
      </form>
      <ul className="divide-y divide-slate-100">
        {documents.map(doc => (
          <li key={doc.id} className="flex flex-wrap justify-between items-center gap-3 py-2.5 text-sm text-slate-800">
            <span className="font-medium break-all">{doc.name || doc.title || doc.code}</span>
            <ActionButton variant="outline" size="sm" onClick={() => download(doc)}>
              Download
            </ActionButton>
          </li>
        ))}
      </ul>
      {documents.length === 0 && !error && (
        <p className="text-xs text-brand-text-secondary">No dossier files are currently listed.</p>
      )}
    </section>
  );
}
