import axios from 'axios';
/** Bounded API pages; never assume a large requested page size returned every project. */
export async function loadProjectOptions() {
  const items: any[] = [];
  for (let page=1;page<=100;page++) {
    const response=await axios.get('/api/projects',{params:{page,pageSize:100}}), data=response.data;
    if (Array.isArray(data)) return { data: { items:data,total:data.length } };
    if (!Array.isArray(data.items) || !Number.isFinite(data.total)) throw new Error('Project lookup response is invalid.');
    items.push(...data.items);
    if (items.length>=data.total) return {data:{items,total:data.total}};
    if (!data.items.length) throw new Error('Project lookup stopped before returning all available projects.');
  }
  throw new Error('More than 10,000 projects match. Use a filtered project workspace.');
}
