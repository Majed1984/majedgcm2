import {afterEach,expect,it,vi} from 'vitest';
import axios from 'axios';
import {createRequire} from 'node:module';
import {beginPreviewSession,clearAuthStorage,getInMemoryAuthToken} from '../src/lib/authUtils';
import {installAuthAxiosInterceptors} from '../src/lib/authSessionOwnership';
import {apiFetch} from '../src/lib/apiFetch';
import {liveFiscalError} from './lib/live-fiscal-config';
const {inspect}=createRequire(import.meta.url)('../scripts/verify-cutover.cjs');
afterEach(()=>{clearAuthStorage();vi.unstubAllGlobals()});
function frame(cookie='') {
  vi.stubGlobal('window',{self:{},top:{},location:new URL('https://example.test/app')});
  vi.stubGlobal('document',{cookie});
}
it('retains only a cookie-blocked preview session, including logout before local cleanup',async()=>{
  frame();
  beginPreviewSession('ordinary',false);
  expect(getInMemoryAuthToken()).toBeNull();
  frame('gcm_csrf=test');
  beginPreviewSession('cookie',true);
  expect(getInMemoryAuthToken()).toBeNull();
  frame();
  beginPreviewSession('previous',true);
  beginPreviewSession('current',true);
  const send=vi.fn(async (_url:any,_init:any)=>new Response('{}'));
  vi.stubGlobal('fetch',send);
  await apiFetch('https://elsewhere.test/api/me');
  await apiFetch('/api/auth/login');
  const logout=apiFetch('/api/auth/logout',{method:'POST'});
  clearAuthStorage();
  await logout;
  expect(send.mock.calls.map(c=>c[1].headers.Authorization)).toEqual([undefined,undefined,'Bearer current']);
  expect(getInMemoryAuthToken()).toBeNull();
});
it('keeps Axios fallback on the same origin and avoids public login',async()=>{
  frame();
  beginPreviewSession('embedded',true);
  const client=axios.create({adapter:async config=>({status:200,statusText:'OK',config,headers:{},data:config.headers.Authorization})});
  const hook=installAuthAxiosInterceptors(client);
  try {
    expect((await client.get('/api/auth/me')).data).toBe('Bearer embedded');
    expect((await client.get('/api/auth/login')).data).toBeUndefined();
    expect((await client.get('/api/auth/me',{baseURL:'https://other.test'})).data).toBeUndefined();
  }finally{hook.eject()}
});
it('rejects sandbox, missing and invalid live credentials without revealing values',()=>{
  expect(liveFiscalError({})).toBeTruthy();
  const env={ZATCA_ENVIRONMENT:'production',ZATCA_SIMULATION_MODE:'false'};
  expect(liveFiscalError(env)).toBeTruthy();
  const error=liveFiscalError({...env,ZATCA_CSID:'invalid-cert',ZATCA_SECRET:'sensitive-value',ZATCA_PRIVATE_KEY:'invalid-key'});
  expect(error).toBeTruthy();
  expect(error).not.toContain('sensitive-value');
});
it('blocks cutover on absent indexes, unmatched receipts or missing approved payroll identities',async()=>{
  const rows=[['Proposal','Proposal_rfqId_unique_nonnull_idx'],['VendorBill','supplier_bill_number_unique'],['PurchaseOrder','active_requisition_po']].map(([relation,name])=>({relation,name}));
  for(const [limit,missingIdentities,unlinkedReceipts] of [[3,0,0],[2,0,0],[3,1,0],[3,0,1]]){
    const db={$queryRaw:vi.fn().mockResolvedValueOnce(rows.slice(0,limit)).mockResolvedValueOnce([{missingIdentities,unlinkedReceipts}])};
    expect((await inspect(db)).passed).toBe(limit===3&&!missingIdentities&&!unlinkedReceipts);
  }
});

import {remainingFleetCommitment} from './modules/projects/project-cost-control.service';
it('releases commitments per dispatch while preserving unmatched estimates',()=>{
  const dispatch=(id:string,status='ACTIVE')=>({sourceModule:'FLEET_COMMITMENT',estimatedCost:100,actualCost:0,
    requisitionDispatch:{assignment:{status,usages:[{id}]}}});
  const actual=(id:string,actualCost:number)=>({sourceModule:'FLEET',sourceKey:'FLEET-USAGE-'+id,estimatedCost:0,actualCost});
  expect(remainingFleetCommitment([dispatch('a'),dispatch('b'),dispatch('c','RETURNED'),actual('a',150),actual('b',10.25),actual('other',300)])).toBe(89.75);
  expect(remainingFleetCommitment([{...dispatch('x'),requisitionDispatch:null},actual('x',150)])).toBe(100);
});

import {previewParent} from './lib/http-runtime';
it('only permits an explicitly configured parent in preview',()=>{
  expect(previewParent(false,'https://studio.example')).toBeUndefined();
  expect(previewParent(true)).toBeUndefined();
  expect(previewParent(true,'https://studio.example')).toBe('https://studio.example');
  for (const bad of ['https://*.example','https://studio.example/embed','http://example.test'])
    expect(()=>previewParent(true,bad)).toThrow();
});
