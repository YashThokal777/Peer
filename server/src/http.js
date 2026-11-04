// Small helpers shared by every route: typed errors, async wrapper, validation.
export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const bad = (msg, details) => new HttpError(400, msg, details);
export const notFound = (what = 'Resource') => new HttpError(404, `${what} not found`);
export const forbidden = (msg = 'Forbidden') => new HttpError(403, msg);

/** Wrap an async handler so rejected promises reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

export function uuidParam(value, name = 'id') {
  if (!isUuid(value)) throw bad(`Invalid ${name}`);
  return value;
}

export function str(value, name, { min = 0, max = 10000, optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    if (min > 0) throw bad(`${name} is required`);
    return '';
  }
  if (typeof value !== 'string') throw bad(`${name} must be text`);
  const v = value.trim();
  if (v.length < min) throw bad(`${name} must be at least ${min} characters`);
  if (v.length > max) throw bad(`${name} must be at most ${max} characters`);
  return v;
}

export function oneOf(value, name, allowed, { optional = false } = {}) {
  if ((value === undefined || value === null || value === '') && optional) return null;
  if (!allowed.includes(value)) throw bad(`${name} must be one of: ${allowed.join(', ')}`);
  return value;
}

export function num01(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw bad(`${name} must be between 0 and 1`);
  return n;
}

export function errorHandler(err, req, res, _next) {
  // Postgres constraint violations -> client errors, not 500s.
  if (err?.code === '23505') err = new HttpError(409, 'Already exists');
  if (err?.code === '23503') err = new HttpError(400, 'Referenced item does not exist');
  if (err?.code === '23514') err = new HttpError(400, 'Invalid value');
  if (err?.name === 'MulterError') err = new HttpError(400, err.message);
  if (err?.type === 'entity.parse.failed') err = new HttpError(400, 'Malformed JSON');

  const status = err.status || 500;
  if (status >= 500 && !(err instanceof HttpError)) console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  res.status(status).json({
    // Our own HttpErrors carry user-facing text even at 5xx (e.g. "AI isn't set up"); anything else stays generic.
    error: status >= 500 && !(err instanceof HttpError) ? 'Something went wrong on our side' : err.message,
    ...(err.details ? { details: err.details } : {}),
  });
}
