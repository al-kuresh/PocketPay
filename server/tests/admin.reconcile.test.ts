import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/lib/prisma';
import { MemoryStorage } from '../src/lib/storage/memory';
import { createActor } from './helpers/actors';
import { resetDb } from './helpers/db';
import { seedSystem } from './helpers/seed';
import { balanceOf, fund } from './helpers/wallets';

// Task 4 (Phase 7b): POST /admin/reconcile. Read-only; audited; 6 a minute per admin.

const API = '/api/v1/admin/reconcile';
const CHECKS = ['WALLET_BALANCES', 'LATEST_BALANCE_AFTER', 'TRANSACTIONS_BALANCED', 'TOTALS_ZERO', 'BALANCE_CHAIN'];

type Actor = Awaited<ReturnType<typeof createActor>>;
let app: ReturnType<typeof createApp>;
let admin: Actor;
let admin2: Actor;
let agent: Actor;

beforeEach(async () => {
  await resetDb();
  await seedSystem();
  app = createApp({ storage: new MemoryStorage() });
  admin = await createActor({ phone: '01900000001', nid: '3000000001', role: 'ADMIN' });
  admin2 = await createActor({ phone: '01900000002', nid: '3000000002', role: 'ADMIN' });
  agent = await createActor({ phone: '01733333333', nid: '3333333333', role: 'AGENT' });
  await fund(agent.wallet!.id, 5_000_000n, admin.user.id);
});
afterAll(() => prisma.$disconnect());

const run = (by: Actor = admin) => request(app).post(API).set('Authorization', `Bearer ${by.token}`);
const runs = () => prisma.auditLog.findMany({ where: { action: 'RECONCILE_RUN' } });

describe('POST /admin/reconcile', () => {
  it('a customer or an agent gets 403, and no audit row', async () => {
    const rahim = await createActor({ phone: '01711111111', nid: '1111111111', role: 'CUSTOMER' });
    for (const by of [rahim, agent]) {
      const res = await run(by);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
    expect(await runs()).toHaveLength(0);
  });

  it('a clean ledger → ok, the 5 checks all pass with no mismatches; audited RECONCILE_RUN { ok: true }', async () => {
    const res = await run();
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toEqual({
      ok: true,
      checkedWallets: 3, // fees, float, the agent
      checkedTransactions: 1,
      ledgerTotal: '0',
      cachedTotal: '0',
      checks: CHECKS.map((name) => ({ name, ok: true, mismatches: [] })),
    });

    const [audit] = await runs();
    expect(audit).toMatchObject({ actorId: admin.user.id, targetType: 'ledger', metadata: { ok: true } });
  });

  it('read-only: balances, entries and transactions are the same after a run', async () => {
    const before = {
      balance: await balanceOf(agent.wallet!.id),
      entries: await prisma.ledgerEntry.count(),
      transactions: await prisma.transaction.count(),
    };
    await run();
    expect({
      balance: await balanceOf(agent.wallet!.id),
      entries: await prisma.ledgerEntry.count(),
      transactions: await prisma.transaction.count(),
    }).toEqual(before);
  });

  it('a corrupted cached balance (test DB only) → not ok, the mismatch listed; restored after', async () => {
    const walletId = agent.wallet!.id;
    // The only way to make it fail: write the cached balance behind the ledger's back.
    await prisma.wallet.update({ where: { id: walletId }, data: { balance: 5_000_100n } });
    try {
      const res = await run();
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.ok).toBe(false);
      expect(d.cachedTotal).toBe('100');
      const check = (name: string) => d.checks.find((c: { name: string }) => c.name === name);
      expect(check('WALLET_BALANCES')).toEqual({
        name: 'WALLET_BALANCES',
        ok: false,
        mismatches: [{ walletId, type: 'AGENT', cached: '5000100', ledger: '5000000' }],
      });
      expect(check('LATEST_BALANCE_AFTER')).toEqual({
        name: 'LATEST_BALANCE_AFTER',
        ok: false,
        mismatches: [{ walletId, cached: '5000100', lastBalanceAfter: '5000000' }],
      });
      expect(check('TOTALS_ZERO')).toMatchObject({ ok: false });
      expect(check('TRANSACTIONS_BALANCED')).toEqual({ name: 'TRANSACTIONS_BALANCED', ok: true, mismatches: [] });
      expect(check('BALANCE_CHAIN')).toEqual({ name: 'BALANCE_CHAIN', ok: true, mismatches: [] });
      expect((await runs()).map((a) => a.metadata)).toEqual([{ ok: false }]);
    } finally {
      await prisma.wallet.update({ where: { id: walletId }, data: { balance: 5_000_000n } });
    }
    expect((await run()).body.data.ok).toBe(true);
  });

  it('at most 6 a minute per admin: the 7th → 429; another admin still runs it', async () => {
    // Limiters skip when NODE_ENV is 'test'; switch that off for this test only.
    const nodeEnv = env.NODE_ENV;
    env.NODE_ENV = 'development';
    try {
      for (let i = 1; i <= 6; i++) expect((await run()).status, `run ${i}`).toBe(200);
      const blocked = await run();
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
      expect((await run(admin2)).status).toBe(200);
    } finally {
      env.NODE_ENV = nodeEnv;
    }
    expect(await runs()).toHaveLength(7); // 6 + admin2's; the refused one isn't a run
  });
});
