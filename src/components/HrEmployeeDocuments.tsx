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
  return <section className="border border-brand-border rounded-xl bg-white p-5 space-y-4" data-testid="hr-employee-documents">
    <div className="flex justify-between items-center gap-3"><h3 className="font-bold">Dossier files - {employee.code} / {employee.full_name}</h3><ActionButton variant="outline" onClick={onClose}>Close files</ActionButton></div>
    <p className="text-sm text-brand-text-secondary">Files are linked to this company employee. Access is checked again by the server for each upload and download.</p>
    <FormError message={error} />
    <form onSubmit={upload} className="flex flex-wrap gap-3 items-end">
      <label className="text-sm">Document title<input aria-label="Dossier document title" className="block border rounded p-2" value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label className="text-sm">File (up to 5 MB)<input key={file ? 'selected' : 'empty'} aria-label="Dossier file" type="file" className="block" onChange={e => setFile(e.target.files?.[0] || null)} /></label>
      <ActionButton type="submit" variant="primary" disabled={busy || !file || employee.status === 'ARCHIVED'}>{busy ? 'Uploading...' : 'Upload dossier file'}</ActionButton>
    </form>
    <ul className="space-y-2">{documents.map(doc => <li key={doc.id} className="flex justify-between gap-3 border-b pb-2 text-sm"><span>{doc.name || doc.title || doc.code}</span><ActionButton variant="outline" onClick={() => download(doc)}>Download</ActionButton></li>)}</ul>
    {documents.length === 0 && !error && <p className="text-sm text-brand-text-secondary">No dossier files are currently listed.</p>}
  </section>;
}
