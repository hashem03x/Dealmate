import { z } from 'zod';
import mongoose from 'mongoose';
import { AppError } from '../utils/errors.js';

/**
 * Validates and replaces req.body / req.params / req.query with parsed (and stripped) values.
 * Parsed query is stored on req.validQuery since Express 5's req.query is read-only.
 */
export const validate = (schemas) => (req, _res, next) => {
  try {
    for (const part of ['body', 'params', 'query']) {
      if (!schemas[part]) continue;
      const result = schemas[part].safeParse(req[part] ?? {});
      if (!result.success) {
        // `fields` carries the English message; `fieldCodes` lets clients show it in the user's language.
        const fields = {};
        const fieldCodes = {};
        for (const issue of result.error.issues) {
          const key = issue.path.join('.') || part;
          if (fields[key]) continue;
          fields[key] = issue.message;
          fieldCodes[key] = {
            code: issue.code,
            ...(issue.minimum !== undefined ? { minimum: Number(issue.minimum) } : {}),
            ...(issue.maximum !== undefined ? { maximum: Number(issue.maximum) } : {}),
          };
        }
        throw new AppError(400, 'VALIDATION_FAILED', 'Some fields need your attention.', { fields, fieldCodes });
      }
      if (part === 'query') req.validQuery = result.data;
      else req[part] = result.data;
    }
    next();
  } catch (e) {
    next(e);
  }
};

export const objectId = z.string().refine((v) => mongoose.isValidObjectId(v) && /^[a-f\d]{24}$/i.test(v), 'Invalid id');
export const idParams = z.object({ id: objectId });
