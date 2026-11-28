export class AppError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code machine-readable error code
   * @param {string} message user-safe message
   * @param {object} [details] user-safe structured details
   */
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

export const badRequest = (code, message, details) => new AppError(400, code, message, details);
export const unauthorized = (message = 'Please sign in to continue.') => new AppError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = "You don't have access to this.") => new AppError(403, 'FORBIDDEN', message);
export const notFound = (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found.`, { resource: what });
export const conflict = (code, message, details) => new AppError(409, code, message, details);
export const unprocessable = (code, message, details) => new AppError(422, code, message, details);
export const unavailable = (code, message, details) => new AppError(503, code, message, details);

export const UNSUPPORTED_STORE_MESSAGE =
  "This store isn't supported by DealMate yet. We're continuously adding new stores. Check back later!";

export const unsupportedStore = (reasonCode = 'STORE_NOT_SUPPORTED') =>
  new AppError(422, 'STORE_NOT_SUPPORTED', UNSUPPORTED_STORE_MESSAGE, { reason: reasonCode });

/** Wraps an async route handler so rejections reach the error middleware. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
