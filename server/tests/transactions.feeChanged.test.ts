import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { MemoryStorage } from '../src/lib/storage/memory';
import { createActor } from './helpers/actors';
import { resetDb } from './helpers/db';
import { seedSystem } from './helpers/seed';
import { fund } from './helpers/wallets';

// Task 1 (Phase 7b): the fee the customer saw on Confirm is the fee charged.
// Seed: Send Money costs ৳5 (500 poisha) above ৳100; Cash Out 1.85%.

const PIN = '48213';
const WRONG_PIN = '48214';

type Actor = Awaited<ReturnType<typeof createActor>>;
let app: ReturnType<typeof createApp>;
let rahim: Actor;
let karim: Actor;
let agent: Actor;

beforeEach(async () => {
  await resetDb();
  await seedSystem();
  app = createApp({ storage: new MemoryStorage() });
  rahim = await createActor({ phone: '01711111111', nid: '1111111111', role: 'CUSTOMER' });
  karim = await createActor({ phone: '01722222222', nid: '2222222222', role: 'CUSTOMER' });
  agent = await createActor({ phone: '01733333333', nid: '3333333333', role: 'AGENT' });
  await fund(rahim.wallet!.id, 1_000_000n, rahim.user.id);
});
afterAll(() => prisma.$disconnect());

const post = (path: string, body: object, key = randomUUID()) =>
  request(app)
    .post(`/api/v1/transactions/${path}`)
    .set('Authorization', `Bearer ${rahim.token}`)
    .set('Idempotency-Key', key)
    .send(body);
const send = (extra: object = {}) => ({
  receiverPhone: karim.user.phone,
  amount: '50000',
  pin: PIN,
  ...extra,
});
/** An admin changes the Send Money fee (Task 2's route writes the same row). */
const setSendFee = (flatFee: bigint) =>
  prisma.feeRule.update({ where: { type: 'SEND_MONEY' }, data: { flatFee } });
const moneyRows = async () => ({
  transactions: await prisma.transaction.count({ where: { type: { not: 'FLOAT_TOPUP' } } }),
  entries: await prisma.ledgerEntry.count({ where: { transaction: { type: { not: 'FLOAT_TOPUP' } } } }),
});
const failedAttempts = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: rahim.user.id } })).failedPinAttempts;

describe('expectedFee on the money POSTs', () => {
  it('the matching fee → 201, charged that fee', async () => {
    const res = await post('send-money', send({ expectedFee: '500' }));
    expect(res.status).toBe(201);
    expect(res.body.data.receipt.fee).toBe('500');

    const cashOut = await post('cash-out', {
      receiverPhone: agent.user.phone,
      amount: '100000',
      pin: PIN,
      expectedFee: '1850',
    });
    expect(cashOut.status).toBe(201);
    expect(cashOut.body.data.receipt.fee).toBe('1850');
  });

  it('a different fee → 409 FEE_CHANGED with the new fee and total, nothing written', async () => {
    await setSendFee(1000n); // the admin's change, after the customer's preview showed ৳5
    const res = await post('send-money', send({ expectedFee: '500' }));

    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'FEE_CHANGED',
      details: { fee: '1000', total: '51000' },
    });
    expect(await moneyRows()).toEqual({ transactions: 0, entries: 0 });
  });

  it('the same key with the new fee then goes through and pays the new fee', async () => {
    const key = randomUUID();
    await setSendFee(1000n);
    expect((await post('send-money', send({ expectedFee: '500' }), key)).status).toBe(409);

    const retry = await post('send-money', send({ expectedFee: '1000' }), key);
    expect(retry.status).toBe(201);
    expect(retry.body.data.receipt.fee).toBe('1000');
    expect(await moneyRows()).toMatchObject({ transactions: 1 });
  });

  it('a missing or malformed expectedFee → 400 VALIDATION_ERROR, no PIN attempt used', async () => {
    for (const expectedFee of [undefined, '', '5.00', '-500', 'abc', 500]) {
      const res = await post('send-money', send({ expectedFee, pin: WRONG_PIN }));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(await failedAttempts()).toBe(0);
  });
});

describe('the PIN check runs before the guard', () => {
  it('a correct PIN with a changed fee is never counted as a PIN failure', async () => {
    await prisma.user.update({ where: { id: rahim.user.id }, data: { failedPinAttempts: 0 } });
    await setSendFee(1000n);

    // 3 in a row: if any counted, the 3rd would lock the account (423).
    for (let i = 0; i < 3; i++) {
      const res = await post('send-money', send({ expectedFee: '500' }));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('FEE_CHANGED');
    }
    const user = await prisma.user.findUniqueOrThrow({ where: { id: rahim.user.id } });
    expect(user.failedPinAttempts).toBe(0);
    expect(user.lockedUntil).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'TRANSACTION_PIN_FAILED' } })).toBe(0);
  });

  it('a wrong PIN with a changed fee → INVALID_PIN (the PIN is checked first)', async () => {
    await setSendFee(1000n);
    const res = await post('send-money', send({ expectedFee: '500', pin: WRONG_PIN }));
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'INVALID_PIN', details: { attemptsLeft: 2 } });
  });
});

describe('a replay never hits the fee check', () => {
  it('a committed payment replayed after a fee change → 200 with its original receipt', async () => {
    const key = randomUUID();
    const first = await post('send-money', send({ expectedFee: '500' }), key);
    expect(first.status).toBe(201);

    await setSendFee(1000n);
    const replay = await post('send-money', send({ expectedFee: '500' }), key);

    expect(replay.status).toBe(200);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.receipt).toEqual(first.body.data.receipt);
    expect(replay.body.data.receipt.fee).toBe('500');
    expect(await moneyRows()).toMatchObject({ transactions: 1 });
  });
});
