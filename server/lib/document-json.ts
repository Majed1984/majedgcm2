import express from 'express';
import { DOCUMENT_JSON_LIMIT } from '../../src/lib/document-policy';
const parser = express.json({ limit: DOCUMENT_JSON_LIMIT });
/** Called after authentication, so unauthenticated uploads never allocate the expanded body. */
export const documentJson: express.RequestHandler = (req, res, next) => {
  parser(req, res, error => {
    if (error) return res.status(error.type === 'entity.too.large' ? 413 : 400).json({ error: error.type === 'entity.too.large' ? 'Document request exceeds the upload limit.' : 'Invalid document JSON payload.' });
    next();
  });
};
