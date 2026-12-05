import { apiFetch } from './apiFetch';
/** Walk bounded server pages and fail visibly instead of silently truncating a selector. */
export async function loadOptions(endpoint: string): Promise<any[]> {
  const items = new Map<string, any>();
  for (let page = 1; page <= 100; page++) {
    const response = await apiFetch(`${endpoint}${endpoint.includes('?') ? '&' : '?'}page=${page}&pageSize=100`);
    if (!response.ok) throw new Error(`Unable to load options (${response.status}).`);
    const data = await response.json();
    if (Array.isArray(data)) return data;
    if (!Array.isArray(data.items) || !Number.isFinite(data.total)) throw new Error('Invalid option response.');
    const before = items.size;
    for (const item of data.items) items.set(item.id, item);
    if (items.size >= data.total) return [...items.values()];
    if (items.size === before) throw new Error('Option list stopped before all records were loaded.');
  }
  throw new Error('More than 10,000 records match. Use a filtered workspace.');
}
