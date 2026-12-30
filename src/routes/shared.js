// What several route files need.

/** An error the page shows as written, with its HTTP status. */
export class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}

/** How many rows of a list, from its top. The page asks for more as it is scrolled, and for all it shows when something changed. */
export const listLimit = { type: 'integer', minimum: 1, maximum: 100_000, default: 100 };
export const idParams = { type: 'object', properties: { id: { type: 'integer' } } };
export const mailQuery = { type: 'object', required: ['folder', 'uid'], properties: { folder: { type: 'string' }, uid: { type: 'integer', minimum: 1 }, images: { type: 'boolean' }, index: { type: 'integer', minimum: 0 } } };
