import {afterEach, expect, it, vi} from 'vitest';
vi.mock('./apiFetch',()=>({apiFetch:vi.fn()}));
import {apiFetch} from './apiFetch';
import {loadOptions} from './loadOptions';
afterEach(()=>vi.resetAllMocks());
it('makes records beyond the first server page selectable',async()=>{
 const rows=Array.from({length:205},(_,id)=>({id:String(id)}));
 vi.mocked(apiFetch).mockImplementation(async path=>{const page=Number(new URL(String(path),'https://fixture.invalid').searchParams.get('page'));return new Response(JSON.stringify({items:rows.slice((page-1)*100,page*100),total:205}),{status:200});});
 expect((await loadOptions('/api/manpower/workers')).at(-1)?.id).toBe('204');expect(apiFetch).toHaveBeenCalledTimes(3);
});
it('does not return a partial selector when access is denied during continuation',async()=>{
 vi.mocked(apiFetch).mockResolvedValueOnce(new Response(JSON.stringify({items:[{id:'first'}],total:2}),{status:200})).mockResolvedValueOnce(new Response('{}',{status:403}));
 await expect(loadOptions('/api/manpower/workers')).rejects.toThrow('403');
});
it('rejects a stalled continuation rather than claiming the list is complete',async()=>{
 vi.mocked(apiFetch).mockResolvedValue(new Response(JSON.stringify({items:[{id:'repeat'}],total:2}),{status:200}));
 // A distinct response body is required for each request.
 vi.mocked(apiFetch).mockImplementation(async()=>new Response(JSON.stringify({items:[{id:'repeat'}],total:2}),{status:200}));
 await expect(loadOptions('/api/manpower/workers')).rejects.toThrow('stopped');
});
