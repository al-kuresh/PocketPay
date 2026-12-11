import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { MemoryStorage } from '../src/lib/storage/memory';
import { executeTransfer } from '../src/modules/transactions/transfer.service';
import { createActor } from './helpers/actors';
import { resetDb } from './helpers/db';
import { seedSystem } from './helpers/seed';
import { holdLock, lockWaiters } from './helpers/locks';
import { fund } from './helpers/wallets';

// Task 2 (Phase 7b): GET /admin/rules and the 3 PUTs. Seed values from src/db/seed.ts.

const API = '/api/v1/admin/rules';
const PIN = '48213';
const REASON = 'Eid promotion, approved by ops.';

type Actor = Awaited<ReturnType<typeof createActor>>;
let app: ReturnType<typeof createApp>;
let admin: Actor;
let admin2: Actor;
let rahim: Actor;
let karim: Actor;

beforeEach(async () => {
  await resetDb();
  await seedSystem();
  app = createApp({ storage: new MemoryStorage() });
  admin = await createActor({ phone: '01900000001', nid: '3000000001', role: 'ADMIN' });
  admin2 = await createActor({ phone: '01900000002', nid: '3000000002', role: 'ADMIN' });
  rahim = await createActor({ phone: '01711111111', nid: '1111111111', role: 'CUSTOMER' });
  karim = await createActor({ phone: '01722222222', nid: '2222222222', role: 'CUSTOMER' });
});
afterAll(() => prisma.$disconnect());

const as = (a: Actor) => ({ Authorization: `Bearer ${a.token}` });
const put = (path: string, body: object, by: Actor = admin) =>
  request(app).put(`${API}/${path}`).set(as(by)).send(body);

const SEND_FEE = { flatFee: '500', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '10000' };
const CASH_OUT_FEE = { flatFee: '0', percentBp: 185, agentCommissionBp: 40, minAmountForFee: '0' };
const FREE = { flatFee: '0', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '0' };
const SEND_LIMIT = {
  minAmount: '1000',
  maxPerTxn: '5000000',
  maxCountDay: 100,
  maxCountMonth: 250,
  maxAmountDay: '5000000',
  maxAmountMonth: '30000000',
};
const CAP = { customerMaxBalance: '50000000' };

const audits = (action?: string) => prisma.auditLog.findMany({ where: action ? { action } : {} });
const sendFeeRow = () => prisma.feeRule.findUniqueOrThrow({ where: { type: 'SEND_MONEY' } });
const sendLimitRow = () => prisma.limitRule.findUniqueOrThrow({ where: { type: 'SEND_MONEY' } });

describe('admin only', () => {
  it('a customer gets 403 on GET and every PUT; nothing changes', async () => {
    const responses = [
      await request(app).get(API).set(as(rahim)),
      await put('fees/SEND_MONEY', { before: SEND_FEE, after: { ...SEND_FEE, flatFee: '0' }, reason: REASON }, rahim),
      await put('limits/SEND_MONEY', { before: SEND_LIMIT, after: { ...SEND_LIMIT, maxCountDay: 1 }, reason: REASON }, rahim),
      await put('settings/customer-max-balance', { before: CAP, after: { customerMaxBalance: '1' }, reason: REASON }, rahim),
    ];
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect((await sendFeeRow()).flatFee).toBe(500n);
    expect((await sendLimitRow()).maxCountDay).toBe(100);
    expect(await audits()).toHaveLength(0);
  });
});

describe('GET /admin/rules', () => {
  it('the 4 flows (no FLOAT_TOPUP) and the cap, money as strings, null = no limit', async () => {
    const res = await request(app).get(API).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data).toEqual({
      fees: [
        { type: 'SEND_MONEY', ...SEND_FEE },
        { type: 'CASH_IN', ...FREE },
        { type: 'CASH_OUT', ...CASH_OUT_FEE },
        { type: 'PAYMENT', ...FREE },
      ],
      limits: [
        { type: 'SEND_MONEY', ...SEND_LIMIT },
        {
          type: 'CASH_IN',
          minAmount: '5000',
          maxPerTxn: '5000000',
          maxCountDay: 100,
          maxCountMonth: 250,
          maxAmountDay: '5000000',
          maxAmountMonth: '30000000',
        },
        {
          type: 'CASH_OUT',
          minAmount: '5000',
          maxPerTxn: '3000000',
          maxCountDay: 100,
          maxCountMonth: 250,
          maxAmountDay: '3000000',
          maxAmountMonth: '20000000',
        },
        {
          type: 'PAYMENT',
          minAmount: '100',
          maxPerTxn: null,
          maxCountDay: null,
          maxCountMonth: null,
          maxAmountDay: null,
          maxAmountMonth: null,
        },
      ],
      settings: { ...CAP, floatTopupMax: '100000000' },
    });
  });
});

describe('each PUT writes and audits before/after', () => {
  it('PUT /fees/:type', async () => {
    const after = { ...SEND_FEE, flatFee: '1000' };
    const res = await put('fees/SEND_MONEY', { before: SEND_FEE, after, reason: REASON });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ changed: true, current: { type: 'SEND_MONEY', ...after } });
    expect((await sendFeeRow()).flatFee).toBe(1000n);
    const [row] = await audits('FEE_RULE_UPDATED');
    expect(row).toMatchObject({
      actorId: admin.user.id,
      targetType: 'fee_rule',
      targetId: 'SEND_MONEY',
      metadata: { type: 'SEND_MONEY', before: SEND_FEE, after, reason: REASON },
    });
  });

  it('PUT /limits/:type (a max cleared to null = no limit)', async () => {
    const after = { ...SEND_LIMIT, maxCountDay: 5, maxAmountMonth: null };
    const res = await put('limits/SEND_MONEY', { before: SEND_LIMIT, after, reason: REASON });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ changed: true, current: { type: 'SEND_MONEY', ...after } });
    expect(await sendLimitRow()).toMatchObject({ maxCountDay: 5, maxAmountMonth: null });
    const [row] = await audits('LIMIT_RULE_UPDATED');
    expect(row).toMatchObject({
      actorId: admin.user.id,
      targetType: 'limit_rule',
      targetId: 'SEND_MONEY',
      metadata: { type: 'SEND_MONEY', before: SEND_LIMIT, after, reason: REASON },
    });
  });

  it('PUT /settings/customer-max-balance', async () => {
    const after = { customerMaxBalance: '30000000' };
    const res = await put('settings/customer-max-balance', { before: CAP, after, reason: REASON });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ changed: true, current: after });
    const setting = await prisma.systemSetting.findUniqueOrThrow({ where: { key: 'CUSTOMER_MAX_BALANCE' } });
    expect(setting.value).toBe('30000000');
    const [row] = await audits('SETTING_UPDATED');
    expect(row).toMatchObject({
      actorId: admin.user.id,
      targetType: 'setting',
      targetId: 'CUSTOMER_MAX_BALANCE',
      metadata: { type: 'CUSTOMER_MAX_BALANCE', before: CAP, after, reason: REASON },
    });
  });

  it('an unchanged after → 200 changed: false, no write, no audit row', async () => {
    const before = await sendFeeRow();
    const res = await put('fees/SEND_MONEY', { before: SEND_FEE, after: SEND_FEE, reason: REASON });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ changed: false, current: { type: 'SEND_MONEY', ...SEND_FEE } });
    expect((await sendFeeRow()).updatedAt).toEqual(before.updatedAt);
    expect(await audits()).toHaveLength(0);
  });
});

describe('validation → 400 VALIDATION_ERROR naming the field, nothing written', () => {
  const cases: Array<[string, string, object, object, string, string]> = [
    // [name, path, before, after, the field in the error, its stable code (docs/api.md)]
    ['a negative flat fee', 'fees/SEND_MONEY', SEND_FEE, { ...SEND_FEE, flatFee: '-1' }, 'after.flatFee', 'NOT_POISHA'],
    ['a flat fee with decimals', 'fees/SEND_MONEY', SEND_FEE, { ...SEND_FEE, flatFee: '5.00' }, 'after.flatFee', 'NOT_POISHA'],
    ['a flat fee as a number', 'fees/SEND_MONEY', SEND_FEE, { ...SEND_FEE, flatFee: 500 }, 'after.flatFee', 'NOT_POISHA'],
    ['percentBp above 10000', 'fees/CASH_OUT', CASH_OUT_FEE, { ...CASH_OUT_FEE, percentBp: 10001 }, 'after.percentBp', 'PERCENT_OUT_OF_RANGE'],
    ['a negative percentBp', 'fees/CASH_OUT', CASH_OUT_FEE, { ...CASH_OUT_FEE, percentBp: -1 }, 'after.percentBp', 'PERCENT_OUT_OF_RANGE'],
    ['a fractional percentBp', 'fees/CASH_OUT', CASH_OUT_FEE, { ...CASH_OUT_FEE, percentBp: 1.5 }, 'after.percentBp', 'PERCENT_OUT_OF_RANGE'],
    ['a negative minAmountForFee', 'fees/SEND_MONEY', SEND_FEE, { ...SEND_FEE, minAmountForFee: '-100' }, 'after.minAmountForFee', 'NOT_POISHA'],
    ['a commission on a flow that is not Cash Out', 'fees/SEND_MONEY', SEND_FEE, { ...SEND_FEE, agentCommissionBp: 10 }, 'after.agentCommissionBp', 'COMMISSION_NOT_CASH_OUT'],
    ['a commission above the fee', 'fees/CASH_OUT', CASH_OUT_FEE, { ...CASH_OUT_FEE, agentCommissionBp: 186 }, 'after.agentCommissionBp', 'COMMISSION_ABOVE_FEE'],
    ['a flat fee and a percent both set', 'fees/CASH_OUT', CASH_OUT_FEE, { ...CASH_OUT_FEE, flatFee: '500' }, 'after.flatFee', 'FLAT_AND_PERCENT'],
    ['a min above the max per transaction', 'limits/SEND_MONEY', SEND_LIMIT, { ...SEND_LIMIT, minAmount: '5000001' }, 'after.minAmount', 'ABOVE_HIGHER_LIMIT'],
    ['a max per transaction above the daily max', 'limits/SEND_MONEY', SEND_LIMIT, { ...SEND_LIMIT, maxPerTxn: '5000001' }, 'after.maxPerTxn', 'ABOVE_HIGHER_LIMIT'],
    ['a daily max above the monthly', 'limits/SEND_MONEY', SEND_LIMIT, { ...SEND_LIMIT, maxAmountDay: '30000001', maxPerTxn: null }, 'after.maxAmountDay', 'ABOVE_HIGHER_LIMIT'],
    ['a min above the daily max, with no max per transaction', 'limits/SEND_MONEY', SEND_LIMIT, { ...SEND_LIMIT, maxPerTxn: null, minAmount: '5000001' }, 'after.minAmount', 'ABOVE_HIGHER_LIMIT'],
    ['a daily count above the monthly', 'limits/SEND_MONEY', SEND_LIMIT, { ...SEND_LIMIT, maxCountDay: 251 }, 'after.maxCountDay', 'ABOVE_HIGHER_LIMIT'],
    ['a negative count', 'limits/SEND_MONEY', SEND_LIMIT, { ...SEND_LIMIT, maxCountDay: -1 }, 'after.maxCountDay', 'COUNT_OUT_OF_RANGE'],
    ['a negative min', 'limits/SEND_MONEY', SEND_LIMIT, { ...SEND_LIMIT, minAmount: '-1' }, 'after.minAmount', 'NOT_POISHA'],
    ['a cap of 0', 'settings/customer-max-balance', CAP, { customerMaxBalance: '0' }, 'after.customerMaxBalance', 'NOT_POSITIVE'],
    ['a negative cap', 'settings/customer-max-balance', CAP, { customerMaxBalance: '-5' }, 'after.customerMaxBalance', 'NOT_POISHA'],
  ];

  it.each(cases)('%s', async (_name, path, before, after, field, code) => {
    const fee = await sendFeeRow();
    const limit = await sendLimitRow();
    const res = await put(path, { before, after, reason: REASON });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toContainEqual(expect.objectContaining({ path: field, code }));
    expect(await sendFeeRow()).toEqual(fee);
    expect(await sendLimitRow()).toEqual(limit);
    expect((await prisma.feeRule.findUniqueOrThrow({ where: { type: 'CASH_OUT' } })).percentBp).toBe(185);
    expect((await prisma.systemSetting.findUniqueOrThrow({ where: { key: 'CUSTOMER_MAX_BALANCE' } })).value).toBe(
      '50000000',
    );
    expect(await audits()).toHaveLength(0);
  });

  it('a limit above a higher one names that one in `than`', async () => {
    const after = { ...SEND_LIMIT, maxCountDay: 251 };
    const res = await put('limits/SEND_MONEY', { before: SEND_LIMIT, after, reason: REASON });
    expect(res.body.error.details).toContainEqual({
      path: 'after.maxCountDay',
      code: 'ABOVE_HIGHER_LIMIT',
      than: 'maxCountMonth',
      message: 'Must not be more than maxCountMonth',
    });
  });

  it('a reason under 5 or over 200 characters, or none → 400', async () => {
    for (const reason of ['abcd', 'x'.repeat(201), undefined]) {
      const res = await put('fees/SEND_MONEY', { before: SEND_FEE, after: { ...SEND_FEE, flatFee: '0' }, reason });
      expect(res.status).toBe(400);
      expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain('reason');
    }
    expect(await audits()).toHaveLength(0);
  });

  it('FLOAT_TOPUP or an unknown type in the path → 400', async () => {
    for (const path of ['fees/FLOAT_TOPUP', 'limits/FLOAT_TOPUP', 'fees/BOGUS']) {
      const res = await put(path, { before: FREE, after: FREE, reason: REASON });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('a rule row missing (seed not run) → 500, nothing written', () => {
  it('PUT /fees/:type', async () => {
    await prisma.feeRule.delete({ where: { type: 'SEND_MONEY' } });

    const res = await put('fees/SEND_MONEY', { before: SEND_FEE, after: FREE, reason: REASON });

    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe('fee_rules SEND_MONEY has no row: run the seed');
    expect(await prisma.feeRule.count({ where: { type: 'SEND_MONEY' } })).toBe(0);
    expect(await audits()).toHaveLength(0);
  });

  it('PUT /limits/:type', async () => {
    await prisma.limitRule.delete({ where: { type: 'SEND_MONEY' } });

    const res = await put('limits/SEND_MONEY', { before: SEND_LIMIT, after: SEND_LIMIT, reason: REASON });

    expect(res.status).toBe(500);
    expect(res.body.error.message).toBe('limit_rules SEND_MONEY has no row: run the seed');
    expect(await prisma.limitRule.count({ where: { type: 'SEND_MONEY' } })).toBe(0);
    expect(await audits()).toHaveLength(0);
  });
});

describe('concurrent edits: nothing is silently overwritten', () => {
  it('a stale before → 409 RULE_CHANGED with the current row; nothing written', async () => {
    await prisma.feeRule.update({ where: { type: 'SEND_MONEY' }, data: { flatFee: 700n } });
    const res = await put('fees/SEND_MONEY', { before: SEND_FEE, after: { ...SEND_FEE, flatFee: '1000' }, reason: REASON });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'RULE_CHANGED',
      details: { current: { type: 'SEND_MONEY', ...SEND_FEE, flatFee: '700' } },
    });
    expect((await sendFeeRow()).flatFee).toBe(700n);
    expect(await audits()).toHaveLength(0);
  });

  it('a stale before on a limit and on the cap → 409 too', async () => {
    await prisma.limitRule.update({ where: { type: 'SEND_MONEY' }, data: { maxCountDay: 50 } });
    await prisma.systemSetting.update({ where: { key: 'CUSTOMER_MAX_BALANCE' }, data: { value: '1' } });
    const limit = await put('limits/SEND_MONEY', { before: SEND_LIMIT, after: { ...SEND_LIMIT, maxCountDay: 7 }, reason: REASON });
    const cap = await put('settings/customer-max-balance', { before: CAP, after: { customerMaxBalance: '2' }, reason: REASON });

    expect(limit.status).toBe(409);
    expect(limit.body.error.details.current).toMatchObject({ maxCountDay: 50 });
    expect(cap.status).toBe(409);
    expect(cap.body.error.details.current).toEqual({ customerMaxBalance: '1' });
    expect(await audits()).toHaveLength(0);
  });

  it('Review focus #4: two admins PUT the same limit row in parallel from the same before → one 200, one 409, one audit row', async () => {
    // Forces the overlap: a FOR SHARE lock lets plain reads through but makes FOR UPDATE and UPDATE
    // wait. Both PUTs block, then run once it's released. With the row lock, the second waits at
    // its FOR UPDATE and then reads the first's commit; without it, both would already have read
    // the old row and both would write.
    const release = await holdLock(
      (tx) => tx.$queryRaw`SELECT 1 FROM limit_rules WHERE type = 'SEND_MONEY' FOR SHARE`,
    );
    const both = Promise.all([
      put('limits/SEND_MONEY', { before: SEND_LIMIT, after: { ...SEND_LIMIT, maxCountDay: 10 }, reason: REASON }, admin),
      put('limits/SEND_MONEY', { before: SEND_LIMIT, after: { ...SEND_LIMIT, maxCountDay: 20 }, reason: REASON }, admin2),
    ]);
    await lockWaiters(2);
    await release();
    const [a, b] = await both;

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    const winner = a.status === 200 ? a : b;
    expect(loser.body.error.code).toBe('RULE_CHANGED');
    expect(loser.body.error.details.current).toEqual(winner.body.data.current);
    expect((await sendLimitRow()).maxCountDay).toBe(winner.body.data.current.maxCountDay);
    expect(await audits('LIMIT_RULE_UPDATED')).toHaveLength(1);
  });
});

describe('the money engine uses the new rules', () => {
  const preview = (amount: string) =>
    request(app)
      .post('/api/v1/transactions/preview')
      .set(as(rahim))
      .send({ type: 'SEND_MONEY', receiverPhone: karim.user.phone, amount });

  it('after a fee change, the next preview and POST use the new fee', async () => {
    await fund(rahim.wallet!.id, 1_000_000n, rahim.user.id);
    expect((await preview('50000')).body.data.fee).toBe('500');

    await put('fees/SEND_MONEY', { before: SEND_FEE, after: { ...SEND_FEE, flatFee: '800' }, reason: REASON });

    const after = await preview('50000');
    expect(after.body.data).toMatchObject({ fee: '800', total: '50800' });
    const res = await request(app)
      .post('/api/v1/transactions/send-money')
      .set(as(rahim))
      .set('Idempotency-Key', randomUUID())
      .send({ receiverPhone: karim.user.phone, amount: '50000', pin: PIN, expectedFee: '800' });
    expect(res.status).toBe(201);
    expect(res.body.data.receipt.fee).toBe('800');
  });

  it('after a limit change, the next POST is held to it', async () => {
    await fund(rahim.wallet!.id, 1_000_000n, rahim.user.id);
    await put('limits/SEND_MONEY', { before: SEND_LIMIT, after: { ...SEND_LIMIT, maxPerTxn: '20000' }, reason: REASON });
    expect((await preview('50000')).body.error).toMatchObject({
      code: 'AMOUNT_ABOVE_MAXIMUM',
      details: { max: '20000' },
    });
  });

  /**
   * The boundary: a request reads the fee and limit rules once, before the PIN check
   * (prepare()); the cap it reads in the guard, under the wallet locks. So an edit that commits
   * while the request waits for the wallet lock doesn't change its fee or limits, but does
   * change its cap. These tests hold the sender's wallet lock to pause a request exactly there.
   */
  describe('a running request keeps the rules it read', () => {
    /** Runs `send` while the sender's wallet is locked; `meanwhile` runs once it waits on that lock. */
    async function pausedAtWalletLock<T>(send: () => Promise<T>, meanwhile: () => Promise<unknown>) {
      const release = await holdLock(
        (tx) => tx.$queryRaw`SELECT id FROM wallets WHERE id = ${rahim.wallet!.id}::uuid FOR NO KEY UPDATE`,
      );
      const result = send().then(
        (v) => ({ ok: true as const, v }),
        (e: unknown) => ({ ok: false as const, e }),
      );
      await lockWaiters(1); // the request has read its rules and passed the PIN
      await meanwhile();
      await release();
      return result;
    }

    const send = (expectedFee: bigint) =>
      executeTransfer({
        type: 'SEND_MONEY',
        initiatorId: rahim.user.id,
        receiverPhone: karim.user.phone,
        amount: 50_000n,
        pin: PIN,
        expectedFee,
        idempotencyKey: randomUUID(),
        meta: {},
      });

    it('a fee edit that commits while it waits → it is still charged the fee it read (and saw)', async () => {
      await fund(rahim.wallet!.id, 1_000_000n, rahim.user.id);
      const result = await pausedAtWalletLock(
        () => send(500n),
        () => put('fees/SEND_MONEY', { before: SEND_FEE, after: { ...SEND_FEE, flatFee: '900' }, reason: REASON }),
      );

      expect(result).toMatchObject({ ok: true, v: { receipt: { fee: '500' } } });
      expect((await sendFeeRow()).flatFee).toBe(900n); // the edit did commit
    });

    it('a cap edit that commits while it waits → the new cap applies (it is read under the lock)', async () => {
      await fund(rahim.wallet!.id, 1_000_000n, rahim.user.id);
      const result = await pausedAtWalletLock(
        () => send(500n),
        () =>
          put('settings/customer-max-balance', { before: CAP, after: { customerMaxBalance: '10000' }, reason: REASON }),
      );

      expect(result).toMatchObject({ ok: false, e: { code: 'RECEIVER_BALANCE_LIMIT' } });
    });
  });
});
