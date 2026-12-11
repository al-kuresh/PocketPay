import express, { type Request } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/middlewares/errorHandler';
import { createLimiter } from '../../src/middlewares/rateLimit';

describe('createLimiter', () => {
  it('answers over-limit requests with 429 RATE_LIMITED in the API error shape', async () => {
    // skip: () => false forces the limiter on; the real limiters are skipped when NODE_ENV=test.
    const app = express();
    app.get('/x', createLimiter({ windowMs: 60_000, limit: 1, skip: () => false }), (_req, res) => {
      res.json({ success: true });
    });
    app.use(errorHandler);

    expect((await request(app).get('/x')).status).toBe(200);
    const limited = await request(app).get('/x');

    expect(limited.status).toBe(429);
    expect(limited.body).toEqual({
      success: false,
      error: { code: 'RATE_LIMITED', message: expect.any(String) },
    });
    // draft-8 standard headers: RateLimit-Policy + RateLimit; no legacy X-RateLimit-*.
    expect(limited.headers['ratelimit-policy']).toBeDefined();
    expect(limited.headers['x-ratelimit-limit']).toBeUndefined();
  });
});

// The real login, OTP and admin limiters, loaded with NODE_ENV=development (in test every limiter is skipped).
// env.ts reads process.env when it loads, so each case stubs it and imports fresh copies.
async function policies(relaxed: string) {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('E2E_RELAXED_LIMITS', relaxed);
  vi.resetModules();
  const { loginLimiter, otpLimiter, adminLimiter } = await import('../../src/middlewares/rateLimit');
  const app = express();
  app.get('/login', loginLimiter, (_req, res) => void res.json({ success: true }));
  app.get('/otp', otpLimiter, (_req, res) => void res.json({ success: true }));
  // adminLimiter counts per user (after requireAuth): a stand-in user for the key.
  app.get('/admin', (req, _res, next) => ((req.user = { id: 'admin-1' } as Request['user']), next()), adminLimiter, (_req, res) =>
    void res.json({ success: true }),
  );
  // draft-8: RateLimit-Policy: "<name>"; q=<limit>; w=<window s>; pk=<partition key>
  return {
    login: (await request(app).get('/login')).headers['ratelimit-policy'],
    otp: (await request(app).get('/otp')).headers['ratelimit-policy'],
    admin: (await request(app).get('/admin')).headers['ratelimit-policy'],
  };
}

describe('the login, OTP and admin limits', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('are 10 logins and 5 OTPs per 15 minutes when E2E_RELAXED_LIMITS is off', async () => {
    const p = await policies('false');
    expect(p.login).toMatch(/; q=10; w=900;/);
    expect(p.otp).toMatch(/; q=5; w=900;/);
  });

  it('admin is 120 per minute when E2E_RELAXED_LIMITS is off', async () => {
    expect((await policies('false')).admin).toMatch(/; q=120; w=60;/);
  });

  it('are raised to 1000 each when E2E_RELAXED_LIMITS is on (e2e only)', async () => {
    const p = await policies('true');
    expect(p.login).toMatch(/; q=1000; w=900;/);
    expect(p.otp).toMatch(/; q=1000; w=900;/);
  });

  it('admin is raised to 1000 per minute when E2E_RELAXED_LIMITS is on (e2e only)', async () => {
    expect((await policies('true')).admin).toMatch(/; q=1000; w=60;/);
  });
});
