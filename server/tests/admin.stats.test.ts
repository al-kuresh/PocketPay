import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { TransactionType } from '../src/generated/prisma/enums';
import { prisma } from '../src/lib/prisma';
import { MemoryStorage } from '../src/lib/storage/memory';
import { getStats } from '../src/modules/admin/stats.service';
import { createActor } from './helpers/actors';
import { resetDb } from './helpers/db';
import { createSubmission } from './helpers/kyc';
import { seedSystem } from './helpers/seed';
import { postAt } from './helpers/wallets';

// Task 4 (Phase 7b): GET /admin/stats. A known set of transactions on both sides of a Dhaka
// midnight (2026-12-03 00:00 +06:00 = 2026-12-02 18:00 UTC). created_at can't be edited after the
// insert (guard 9), so each one is written with postAt(), which fakes the clock for that insert.

const at = (iso: string) => new Date(iso);
const YESTERDAY_LATE = at('2026-12-02T23:59:59.999+06:00');
const MIDNIGHT = at('2026-12-03T00:00:00.000+06:00');

type Actor = Awaited<ReturnType<typeof createActor>>;
let app: ReturnType<typeof createApp>;
let admin: Actor;
let rahim: Actor;
let karim: Actor;
let agent: Actor;
let wallets: { fees: string; float: string };

beforeEach(async () => {
  await resetDb();
  const sys = await seedSystem();
  wallets = { fees: sys.fees.id, float: sys.float.id };
  app = createApp({ storage: new MemoryStorage() });
  admin = await createActor({ phone: '01900000001', nid: '3000000001', role: 'ADMIN' });
  rahim = await createActor({ phone: '01711111111', nid: '1111111111', role: 'CUSTOMER' });
  karim = await createActor({ phone: '01722222222', nid: '2222222222', role: 'CUSTOMER' });
  agent = await createActor({ phone: '01733333333', nid: '3333333333', role: 'AGENT' });
});
afterAll(() => prisma.$disconnect());

/** One transaction through the real ledger, stamped at `when`. Postings: [walletId, amount]. */
const move = (when: Date, type: TransactionType, postings: [string, bigint][], a: { amount: bigint; fee?: bigint }) =>
  postAt(when, {
    type,
    amount: a.amount,
    fee: a.fee ?? 0n,
    fromWalletId: postings[0]![0],
    toWalletId: postings[1]![0],
    postings: postings.map(([walletId, amount]) => ({ walletId, amount })),
    initiatedById: type === 'FLOAT_TOPUP' ? admin.user.id : rahim.user.id,
    idempotencyKey: randomUUID(),
  });
const topUp = (when: Date, to: Actor, amount: bigint) =>
  move(when, 'FLOAT_TOPUP', [[wallets.float, -amount], [to.wallet!.id, amount]], { amount });

/** The set: 3 transactions before the Dhaka midnight, 3 from it on. */
async function seedSet() {
  // Before midnight (yesterday, Dhaka).
  await topUp(at('2026-12-02T09:00:00+06:00'), agent, 10_000_000n);
  await topUp(at('2026-12-02T09:00:01+06:00'), rahim, 1_000_000n);
  await move(YESTERDAY_LATE, 'SEND_MONEY', [[rahim.wallet!.id, -20_500n], [karim.wallet!.id, 20_000n], [wallets.fees, 500n]], {
    amount: 20_000n,
    fee: 500n,
  });
  // From midnight on (today, Dhaka). The first one at exactly 00:00:00.000.
  await move(MIDNIGHT, 'SEND_MONEY', [[rahim.wallet!.id, -50_500n], [karim.wallet!.id, 50_000n], [wallets.fees, 500n]], {
    amount: 50_000n,
    fee: 500n,
  });
  // Cash Out ৳1,000: fee 1.85% = 1850, of which 400 is the agent's commission (1450 to fees).
  await move(at('2026-12-03T10:00:00+06:00'), 'CASH_OUT', [[rahim.wallet!.id, -101_850n], [agent.wallet!.id, 100_400n], [wallets.fees, 1_450n]], {
    amount: 100_000n,
    fee: 1_850n,
  });
  await topUp(at('2026-12-03T12:00:00+06:00'), agent, 2_000_000n);
}

const ZERO = { count: 0, amount: '0' };

describe('GET /admin/stats', () => {
  it('a customer or an agent gets 403', async () => {
    for (const by of [rahim, agent]) {
      const res = await request(app).get('/api/v1/admin/stats').set('Authorization', `Bearer ${by.token}`);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('users by role × status, every pair present (0 when none), and the pending KYC queue', async () => {
    const storage = new MemoryStorage();
    const pending = await createActor({ phone: '01744444444', nid: '4444444444', role: 'CUSTOMER', status: 'PENDING_KYC' });
    const rejected = await createActor({ phone: '01755555555', nid: '5555555555', role: 'MERCHANT', status: 'REJECTED', shopName: 'Shop' });
    await createActor({ phone: '01766666666', nid: '6666666666', role: 'AGENT', status: 'FROZEN' });
    await createSubmission(storage, pending.user.id);
    await createSubmission(storage, rejected.user.id, { status: 'REJECTED', reason: 'Blurry photo' });

    const { users, pendingKyc } = await getStats();
    expect(users).toEqual({
      CUSTOMER: { PENDING_KYC: 1, ACTIVE: 2, REJECTED: 0, FROZEN: 0 },
      AGENT: { PENDING_KYC: 0, ACTIVE: 1, REJECTED: 0, FROZEN: 1 },
      MERCHANT: { PENDING_KYC: 0, ACTIVE: 0, REJECTED: 1, FROZEN: 0 },
      ADMIN: { PENDING_KYC: 0, ACTIVE: 1, REJECTED: 0, FROZEN: 0 },
    });
    expect(pendingKyc).toBe(1);
  });

  it('just after midnight: today is only what happened from 00:00 Dhaka; the totals are all-time', async () => {
    await seedSet();
    const stats = await getStats(at('2026-12-03T23:59:59.999+06:00'));

    expect(stats.today).toEqual({
      date: '2026-12-03',
      byType: {
        SEND_MONEY: { count: 1, amount: '50000' },
        CASH_IN: ZERO,
        CASH_OUT: { count: 1, amount: '100000' },
        PAYMENT: ZERO,
        FLOAT_TOPUP: { count: 1, amount: '2000000' },
      },
      // What reached SYSTEM_FEES today: 500 + 1450 (the agent kept 400 of the Cash Out fee).
      fees: '1950',
    });
    // SYSTEM_FEES balance: 500 (yesterday) + 500 + 1450.
    expect(stats.fees).toEqual({ allTime: '2450' });
    // −SYSTEM_FLOAT: 10,000,000 + 1,000,000 + 2,000,000.
    expect(stats.eMoneyIssued).toBe('13000000');
    // The agent: 10,000,000 + 100,400 + 2,000,000.
    expect(stats.agentFloat).toBe('12100400');
  });

  it('just before midnight: today is the day before, the 00:00:00.000 transaction is not in it', async () => {
    await seedSet();
    const stats = await getStats(YESTERDAY_LATE);

    expect(stats.today).toEqual({
      date: '2026-12-02',
      byType: {
        SEND_MONEY: { count: 1, amount: '20000' },
        CASH_IN: ZERO,
        CASH_OUT: ZERO,
        PAYMENT: ZERO,
        FLOAT_TOPUP: { count: 2, amount: '11000000' },
      },
      fees: '500',
    });
  });

  it('the next day: nothing yet today, all zeros as strings', async () => {
    await seedSet();
    const stats = await getStats(at('2026-12-04T00:00:00.000+06:00'));
    expect(stats.today).toEqual({
      date: '2026-12-04',
      byType: { SEND_MONEY: ZERO, CASH_IN: ZERO, CASH_OUT: ZERO, PAYMENT: ZERO, FLOAT_TOPUP: ZERO },
      fees: '0',
    });
  });

  it('over HTTP: 200, no-store, money as strings', async () => {
    await seedSet();
    const res = await request(app).get('/api/v1/admin/stats').set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const d = res.body.data;
    expect(d.fees.allTime).toBe('2450');
    expect(d.eMoneyIssued).toBe('13000000');
    expect(d.agentFloat).toBe('12100400');
    expect(typeof d.today.fees).toBe('string');
    expect(typeof d.today.byType.SEND_MONEY.amount).toBe('string');
  });
});
