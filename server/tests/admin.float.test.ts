import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import express from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { httpLogger } from '../src/lib/httpLogger';
import { prisma } from '../src/lib/prisma';
import { MemoryStorage } from '../src/lib/storage/memory';
import { reconcileLedger } from '../src/modules/ledger/reconcile';
import { createActor } from './helpers/actors';
import { resetDb } from './helpers/db';
import { holdLock, lockWaiters } from './helpers/locks';
import { seedSystem } from './helpers/seed';
import { balanceOf } from './helpers/wallets';

// Task 3 (Phase 7b): POST /admin/agents/:id/float, the one place an admin creates e-money.
// Seed: FLOAT_TOPUP_MAX ৳10,00,000 = 100000000 poisha.

const PIN = '48213';
const WRONG_PIN = '48214';
const MAX = '100000000';

type Actor = Awaited<ReturnType<typeof createActor>>;
let app: ReturnType<typeof createApp>;
let admin: Actor;
let agent: Actor;
let rahim: Actor;
let floatWalletId: string;

beforeEach(async () => {
  await resetDb();
  floatWalletId = (await seedSystem()).float.id;
  app = createApp({ storage: new MemoryStorage() });
  admin = await createActor({ phone: '01900000001', nid: '3000000001', role: 'ADMIN' });
  agent = await createActor({ phone: '01733333333', nid: '3333333333', role: 'AGENT', name: 'Karim Store' });
  rahim = await createActor({ phone: '01711111111', nid: '1111111111', role: 'CUSTOMER' });
});
afterAll(() => prisma.$disconnect());

const topUp = (
  body: Record<string, unknown>,
  { to = agent.user.id, key = randomUUID(), by = admin, on = app }: { to?: string; key?: string | null; by?: Actor; on?: express.Express } = {},
) => {
  const req = request(on).post(`/api/v1/admin/agents/${to}/float`).set('Authorization', `Bearer ${by.token}`);
  if (key !== null) req.set('Idempotency-Key', key);
  return req.send(body);
};
const body = (extra: Record<string, unknown> = {}) => ({ amount: '5000000', pin: PIN, ...extra });

const topUps = () => prisma.transaction.findMany({ where: { type: 'FLOAT_TOPUP' }, include: { entries: true } });
const audits = (action: string) => prisma.auditLog.findMany({ where: { action } });
const failedAttempts = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } })).failedPinAttempts;
const nothingIssued = async () => {
  expect(await topUps()).toHaveLength(0);
  expect(await balanceOf(agent.wallet!.id)).toBe(0n);
  expect(await audits('FLOAT_TOPPED_UP')).toHaveLength(0);
};

describe('admin only', () => {
  it('a customer or an agent gets 403; nothing issued', async () => {
    for (const by of [rahim, agent]) {
      const res = await topUp(body(), { by });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.headers['cache-control']).toBe('no-store');
    }
    await nothingIssued();
  });
});

describe('a top-up', () => {
  it('moves the float to the agent: balances, ledger rows, initiatedBy, receipt, audit, reconcile', async () => {
    const res = await topUp(body({ note: 'Weekly float' }));

    expect(res.status).toBe(201);
    const { receipt, replayed } = res.body.data;
    expect(replayed).toBe(false);
    expect(receipt).toMatchObject({
      type: 'FLOAT_TOPUP',
      status: 'COMPLETED',
      amount: '5000000',
      fee: '0',
      note: 'Weekly float',
      from: { name: 'PocketPay', phone: null, role: 'SYSTEM' },
      to: { phone: agent.user.phone, role: 'AGENT' },
      // The agent's side: what their wallet gained and holds now.
      mine: { amount: '5000000', balanceAfter: '5000000' },
    });

    expect(await balanceOf(agent.wallet!.id)).toBe(5_000_000n);
    expect(await balanceOf(floatWalletId)).toBe(-5_000_000n);
    const [t] = await topUps();
    expect(t).toMatchObject({
      trxId: receipt.trxId,
      amount: 5_000_000n,
      fee: 0n,
      fromWalletId: floatWalletId,
      toWalletId: agent.wallet!.id,
      initiatedById: admin.user.id,
    });
    const entries = Object.fromEntries(t!.entries.map((e) => [e.walletId, e.amount]));
    expect(entries).toEqual({ [floatWalletId]: -5_000_000n, [agent.wallet!.id]: 5_000_000n });

    const [audit] = await audits('FLOAT_TOPPED_UP');
    expect(audit).toMatchObject({
      actorId: admin.user.id,
      targetType: 'user',
      targetId: agent.user.id,
      metadata: { agentId: agent.user.id, trxId: receipt.trxId, amount: '5000000' },
    });
    expect((await reconcileLedger()).ok).toBe(true);
  });

  it('no Idempotency-Key → 400 IDEMPOTENCY_KEY_REQUIRED, PIN untouched', async () => {
    const res = await topUp(body({ pin: WRONG_PIN }), { key: null });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(await failedAttempts()).toBe(0);
    await nothingIssued();
  });
});

describe('idempotency', () => {
  it('the same key twice in parallel → one 201, one 200 replay, one transaction, one audit row', async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([topUp(body(), { key }), topUp(body(), { key })]);

    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const replay = a.status === 200 ? a : b;
    expect(replay.body.data.replayed).toBe(true);
    expect(a.body.data.receipt.trxId).toBe(b.body.data.receipt.trxId);
    expect(await topUps()).toHaveLength(1);
    expect(await balanceOf(agent.wallet!.id)).toBe(5_000_000n);
    expect(await audits('FLOAT_TOPPED_UP')).toHaveLength(1);
  });

  it('the same key later → 200 with the original receipt, no second audit row', async () => {
    const key = randomUUID();
    const first = await topUp(body(), { key });
    const again = await topUp(body(), { key });

    expect(again.status).toBe(200);
    expect(again.body.data).toEqual({ receipt: first.body.data.receipt, replayed: true });
    expect(await audits('FLOAT_TOPPED_UP')).toHaveLength(1);
  });

  it('the same key with a different amount or agent → 409 IDEMPOTENCY_KEY_REUSED', async () => {
    const other = await createActor({ phone: '01744444444', nid: '4444444444', role: 'AGENT' });
    const key = randomUUID();
    expect((await topUp(body(), { key })).status).toBe(201);

    for (const res of [
      await topUp(body({ amount: '6000000' }), { key }),
      await topUp(body(), { key, to: other.user.id }),
    ]) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    }
    expect(await topUps()).toHaveLength(1);
    expect(await balanceOf(other.wallet!.id)).toBe(0n);
  });
});

describe('the target', () => {
  it('a customer, merchant or admin → 422 NOT_AN_AGENT; unknown → 404; not a UUID → 400', async () => {
    const shop = await createActor({ phone: '01755555555', nid: '5555555555', role: 'MERCHANT', shopName: 'Shop' });
    for (const to of [rahim.user.id, shop.user.id, admin.user.id]) {
      const res = await topUp(body(), { to });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('NOT_AN_AGENT');
    }
    const unknown = await topUp(body(), { to: randomUUID() });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('USER_NOT_FOUND');
    expect((await topUp(body(), { to: 'not-a-uuid' })).status).toBe(400);
    expect(await topUps()).toHaveLength(0);
  });

  it('a FROZEN or PENDING_KYC agent → 409 USER_STATUS_CHANGED with the status, no PIN attempt used', async () => {
    for (const status of ['FROZEN', 'PENDING_KYC'] as const) {
      await prisma.user.update({ where: { id: agent.user.id }, data: { status } });
      const res = await topUp(body({ pin: WRONG_PIN }));
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: 'USER_STATUS_CHANGED', details: { status } });
    }
    expect(await failedAttempts()).toBe(0);
    await nothingIssued();
  });

  it('frozen while the top-up waits on the wallet lock → the guard refuses it, nothing issued', async () => {
    const release = await holdLock(
      (tx) => tx.$queryRaw`SELECT 1 FROM wallets WHERE id = ${agent.wallet!.id}::uuid FOR NO KEY UPDATE`,
    );
    const pending = topUp(body()).then((r) => r); // .then sends it: supertest is lazy
    await lockWaiters(1); // past the pre-checks and the PIN, waiting in postTransaction
    await prisma.user.update({ where: { id: agent.user.id }, data: { status: 'FROZEN' } });
    await release();

    const res = await pending;
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'USER_STATUS_CHANGED', details: { status: 'FROZEN' } });
    await nothingIssued();
  });
});

describe('the amount', () => {
  it.each([
    ['0', 400, 'VALIDATION_ERROR'],
    ['-100', 400, 'VALIDATION_ERROR'],
    ['100.5', 400, 'VALIDATION_ERROR'],
    ['5000.00', 400, 'VALIDATION_ERROR'],
    ['abc', 400, 'VALIDATION_ERROR'],
    [500, 400, 'VALIDATION_ERROR'],
    ['99', 422, 'AMOUNT_BELOW_MINIMUM'],
    ['100000001', 422, 'AMOUNT_ABOVE_MAXIMUM'],
  ])('%s → %i %s, no PIN attempt used', async (amount, status, code) => {
    const res = await topUp(body({ amount, pin: WRONG_PIN }));
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(await failedAttempts()).toBe(0);
    await nothingIssued();
  });

  it('the bounds carry the limit: min ৳1, max FLOAT_TOPUP_MAX; both ends are allowed', async () => {
    expect((await topUp(body({ amount: '99' }))).body.error.details).toEqual({ min: '100' });
    expect((await topUp(body({ amount: '100000001' }))).body.error.details).toEqual({ max: MAX });
    expect((await topUp(body({ amount: '100' }))).status).toBe(201);
    expect((await topUp(body({ amount: MAX }))).status).toBe(201);
  });

  it('a note over 50 characters → 400', async () => {
    expect((await topUp(body({ note: 'x'.repeat(51) }))).status).toBe(400);
  });
});

describe("the admin's PIN", () => {
  it('a wrong PIN → 403 INVALID_PIN with attempts left, audited on the admin, nothing issued', async () => {
    const res = await topUp(body({ pin: WRONG_PIN }));
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'INVALID_PIN', details: { attemptsLeft: 2 } });
    const [failed] = await audits('TRANSACTION_PIN_FAILED');
    expect(failed).toMatchObject({ actorId: admin.user.id, targetId: admin.user.id });
    await nothingIssued();
  });

  it('3 wrong → the admin is locked (423), login says so, and the right PIN no longer works', async () => {
    await topUp(body({ pin: WRONG_PIN }));
    await topUp(body({ pin: WRONG_PIN }));
    const third = await topUp(body({ pin: WRONG_PIN }));
    expect(third.status).toBe(423);
    expect(third.body.error.code).toBe('ACCOUNT_LOCKED');

    expect((await topUp(body())).status).toBe(423);
    const login = await request(app).post('/api/v1/auth/login').send({ phone: admin.user.phone, pin: PIN });
    expect(login.status).toBe(423);
    expect(login.body.error.code).toBe('ACCOUNT_LOCKED');
    await nothingIssued();
  });
});

describe('FLOAT_TOPUP_MAX is a setting', () => {
  it('GET /admin/rules shows it; the settings PUT changes it; the next top-up uses it', async () => {
    const rules = await request(app).get('/api/v1/admin/rules').set('Authorization', `Bearer ${admin.token}`);
    expect(rules.body.data.settings.floatTopupMax).toBe(MAX);

    const put = await request(app)
      .put('/api/v1/admin/rules/settings/float-topup-max')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ before: { floatTopupMax: MAX }, after: { floatTopupMax: '1000000' }, reason: 'Lower risk this week.' });
    expect(put.status).toBe(200);
    const [audit] = await audits('SETTING_UPDATED');
    expect(audit!.metadata).toMatchObject({
      type: 'FLOAT_TOPUP_MAX',
      before: { floatTopupMax: MAX },
      after: { floatTopupMax: '1000000' },
    });

    const res = await topUp(body({ amount: '1000001' }));
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'AMOUNT_ABOVE_MAXIMUM', details: { max: '1000000' } });
  });
});

describe('logs', () => {
  it('no PIN, amount or Idempotency-Key in any log line', async () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const logged = express().use(httpLogger(pino(sink))).use(app);
    const key = randomUUID();
    const amount = '1234567';

    expect((await topUp(body({ amount, pin: WRONG_PIN }), { key, on: logged })).status).toBe(403);
    expect((await topUp(body({ amount }), { key, on: logged })).status).toBe(201);
    expect((await topUp(body({ amount }), { key, on: logged })).status).toBe(200);

    expect(lines).toHaveLength(3);
    const output = lines.join('');
    for (const secret of [PIN, WRONG_PIN, amount, key]) expect(output).not.toContain(secret);
  });
});
