import type { Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

const MINUTE = 60_000;

// Counts per client IP (req.ip) unless a keyGenerator says otherwise (the money and lookup
// limiters count per user). In production behind a proxy (Render, Railway…), every
// request would come from the proxy's IP unless the app sets app.set('trust proxy', 1)
// so req.ip is the real client: that's Phase 9.
export function createLimiter(opts: {
  windowMs: number;
  limit: number;
  skip?: () => boolean;
  /** Default: the client IP. */
  keyGenerator?: (req: Request) => string;
}) {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    keyGenerator: opts.keyGenerator, // undefined → express-rate-limit's own IP key
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: opts.skip ?? (() => env.NODE_ENV === 'test'),
    // Through errorHandler, so the 429 has the same { success: false, error } shape as the rest.
    handler: (_req, _res, next) => {
      next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later'));
    },
  });
}

// E2E_RELAXED_LIMITS (refused unless NODE_ENV is development or test, by env.ts): the e2e suite logs in
// through the UI once per test, from one IP, far more than 10 times in 15 minutes, and one admin drives
// every admin page and check (up to 111 requests in a minute were measured against the real 120).
const RELAXED_LIMIT = 1000;

/** POST /auth/register/request-otp: 5 per 15 minutes per IP (each one may send an SMS). */
export const otpLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: env.E2E_RELAXED_LIMITS ? RELAXED_LIMIT : 5,
});

/** POST /auth/login: 10 per 15 minutes per IP (on top of the 3-strike PIN lockout). */
export const loginLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: env.E2E_RELAXED_LIMITS ? RELAXED_LIMIT : 10,
});

// Per user, not per IP: Bangladeshi mobile networks put many phones behind one IP (CGNAT).
// Only for routes after requireAuth, which sets req.user.
const byUser = (req: Request) => req.user!.id;

/** The 4 money POSTs: 30 per minute per user, one budget shared by all four. */
export const moneyLimiter = createLimiter({ windowMs: MINUTE, limit: 30, keyGenerator: byUser });

/** POST /transactions/preview: 60 per minute per user, its own budget, so fee checks never use up the money POSTs'. */
export const previewLimiter = createLimiter({ windowMs: MINUTE, limit: 60, keyGenerator: byUser });

/** PATCH /auth/pin: 5 per 15 minutes per user (on top of the 3-strike PIN lockout). */
export const pinChangeLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: 5,
  keyGenerator: byUser,
});

/** PUT /me/photo: 10 per 15 minutes per user. Each upload holds up to 10 MB in memory and a sharp decode. */
export const photoUploadLimiter = createLimiter({
  windowMs: 15 * MINUTE,
  limit: 10,
  keyGenerator: byUser,
});

/** POST /kyc/resubmit: 5 per hour per user. Each one holds up to 3 × 10 MB in memory and 4 sharp decodes. */
export const kycResubmitLimiter = createLimiter({ windowMs: 60 * MINUTE, limit: 5, keyGenerator: byUser });

/** Every /admin/* route: 120 per minute per admin, its own budget. */
export const adminLimiter = createLimiter({
  windowMs: MINUTE,
  limit: env.E2E_RELAXED_LIMITS ? RELAXED_LIMIT : 120,
  keyGenerator: byUser,
});

/** POST /admin/reconcile: 6 per minute per admin, on top of adminLimiter. Each run scans the whole ledger. */
export const reconcileLimiter = createLimiter({ windowMs: MINUTE, limit: 6, keyGenerator: byUser });

/** GET /wallets/lookup: 30 per minute per user, to slow down phone-number enumeration. */
export const lookupLimiter = createLimiter({ windowMs: MINUTE, limit: 30, keyGenerator: byUser });

/** GET /files/private/* (no login, by design): 300 per minute per IP, its own budget. A page of KYC images is ~3. */
export const filesLimiter = createLimiter({ windowMs: MINUTE, limit: 300 });
