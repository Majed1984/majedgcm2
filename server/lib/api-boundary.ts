import {isPublicServerError} from "./http-runtime";
import type {RequestHandler} from 'express';
import {cookieCsrf} from '../utils';

// Install once before all business routers, including auth, documents and aliases.
// Decide at send time so computed status codes and nested exception data are covered.
export const apiBoundary: RequestHandler = (req,res,next) => {
  const send = res.send.bind(res);
  const json = res.json.bind(res);
  const safe = () => {
    res.removeHeader('Content-Length');
    res.removeHeader('Content-Disposition');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    return send(JSON.stringify({error:'Service temporarily unavailable',code:'SERVICE_UNAVAILABLE'}));
  };
  res.send = body => res.statusCode >= 500 ? safe() : send(body);
  res.json = body => res.statusCode < 500 ? json(body) : isPublicServerError(body) ? send(JSON.stringify(body)) : safe();
  cookieCsrf(req,res,next);
};
