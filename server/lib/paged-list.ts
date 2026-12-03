import type { Request, Response } from 'express';
/** Stable cursor paging with the existing array response contract. No silent unbounded fallback. */
export async function pagedList(req: Request, res: Response, model: any, args: any, sortField = 'createdAt', ascending = false) {
  const size = req.query.pageSize === undefined ? 50 : Number(req.query.pageSize);
  if (!Number.isInteger(size) || size < 1 || size > 100) throw Object.assign(new Error('pageSize must be 1–100.'),{httpStatus:400});
  let cursor: any;
  if (req.query.cursor) {
    try { const raw=String(req.query.cursor); if(raw.length>1000) throw Error(); cursor=JSON.parse(Buffer.from(raw,'base64url').toString()); if(typeof cursor.id!=='string'||cursor.id.length>255||typeof cursor.value!=='string'||cursor.value.length>255) throw Error(); if(sortField==='createdAt' && !Number.isFinite(new Date(cursor.value).getTime())) throw Error(); }
    catch { throw Object.assign(new Error('Invalid page cursor.'),{httpStatus:400}); }
  }
  const direction = ascending ? 'asc' : 'desc', comparison=ascending?'gt':'lt';
  const where = cursor ? { AND:[args.where || {},{OR:[{[sortField]:{[comparison]:sortField==='createdAt'?new Date(cursor.value):cursor.value}},{[sortField]:sortField==='createdAt'?new Date(cursor.value):cursor.value,id:{[comparison]:cursor.id}}]}] } : args.where;
  const rows=await model.findMany({...args,where,orderBy:[{[sortField]:direction},{id:direction}],take:size+1});
  const hasMore=rows.length>size,items=rows.slice(0,size),last=items.at(-1);
  const next=hasMore&&last?Buffer.from(JSON.stringify({id:last.id,value:last[sortField] instanceof Date?last[sortField].toISOString():String(last[sortField])})).toString('base64url'):'';
  res.setHeader('X-Next-Cursor',next);res.setHeader('X-Page-Size',size);res.setHeader('X-Has-More',String(hasMore));
  return items;
}
export function listSearch(req: Request) {
  const value=typeof req.query.search==='string'?req.query.search.trim():'';
  if(value.length>100) throw Object.assign(new Error('Search must be at most 100 characters.'),{httpStatus:400});return value;
}
