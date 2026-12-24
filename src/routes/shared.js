// What several route files need.

/** An error the page shows as written, with its HTTP status. */
export class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

export const idParams = { type: 'object', properties: { id: { type: 'integer' } } };
export const mailQuery = { type: 'object', required: ['folder', 'uid'], properties: { folder: { type: 'string' }, uid: { type: 'integer', minimum: 1 }, images: { type: 'boolean' }, index: { type: 'integer', minimum: 0 } } };
