export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
// Base64 expansion plus bounded record metadata.
export const DOCUMENT_JSON_LIMIT = Math.ceil(MAX_DOCUMENT_BYTES * 4 / 3) + 64 * 1024;
