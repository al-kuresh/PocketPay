import type { RequestHandler } from 'express';
import type { ZodError, ZodType } from 'zod';
import { AppError } from '../utils/AppError';

const validationError = (error: ZodError) =>
  new AppError(
    400,
    'VALIDATION_ERROR',
    'Invalid request',
    error.issues.map((i) => {
      // A schema's own stable code (z.custom params), e.g. the rules' NOT_POISHA; see docs/api.md.
      const code = i.code === 'custom' ? (i.params?.code as string | undefined) : undefined;
      return { path: i.path.join('.'), message: i.message, ...(code && { code }) };
    }),
  );

/** Validate `req.body` against `schema`; on success replace it with the parsed (trimmed, typed) data. */
export function validateBody(schema: ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(validationError(result.error));
      return;
    }
    req.body = result.data;
    next();
  };
}

/** Validate `req.params` against `schema`; the parsed data goes on `res.locals.params`. */
export function validateParams(schema: ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(validationError(result.error));
      return;
    }
    res.locals.params = result.data;
    next();
  };
}

/** Validate `req.query` against `schema`; the parsed data goes on `res.locals.query`. */
export function validateQuery(schema: ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(validationError(result.error));
      return;
    }
    // Never req.query: in Express 5 it's a getter, so assigning to it throws.
    res.locals.query = result.data;
    next();
  };
}
