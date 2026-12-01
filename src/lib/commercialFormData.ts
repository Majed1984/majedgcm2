type ApiGet = (url: string) => Promise<{ data: any }>;

/** Resolve a selected record directly rather than assuming it is in the first page. */
export async function loadCommercialOptions(get: ApiGet, collection: '/api/clients' | '/api/rfqs', selectedId = '') {
  const response = await get(collection);
  const records: any[] = Array.isArray(response.data) ? response.data : response.data?.items;
  if (!Array.isArray(records)) throw new Error('Invalid commercial directory response.');
  if (!selectedId || records.some(record => record.id === selectedId)) return records;
  // Propagate 403/404; never substitute another partner or enquiry.
  const { data: selected } = await get(`${collection}/${encodeURIComponent(selectedId)}`);
  if (!selected || selected.id !== selectedId) throw new Error('Selected commercial record could not be verified.');
  return [selected, ...records];
}

export function commercialEnquiryPayload(form: {
  title: string; clientId: string; type: string; enquiryCategory: string; projectDiscipline: string;
  priority: string; status: string; description: string; requestedScope: string; notes: string;
  submissionDeadline: string;
}, originalDeadline?: string | null) {
  return {
    title: form.title.trim(), clientId: form.clientId, type: form.type,
    enquiryCategory: form.enquiryCategory,
    projectDiscipline: form.enquiryCategory === 'PROJECT' ? form.projectDiscipline : null,
    priority: form.priority, status: form.status, description: form.description.trim(),
    // Scope can contain arbitrary legacy specifications, spacing and Arabic text.
    requestedScope: form.requestedScope === '' ? null : form.requestedScope,
    notes: form.notes === '' ? null : form.notes,
    submissionDeadline: !form.submissionDeadline ? null
      : originalDeadline && form.submissionDeadline === originalDeadline.slice(0, 10)
        ? originalDeadline : new Date(form.submissionDeadline).toISOString(),
  };
}
