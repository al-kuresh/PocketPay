import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { TransactionType } from '../src/generated/prisma/enums';
import { prisma } from '../src/lib/prisma';
import { MemoryStorage } from '../src/lib/storage/memory';
import { createActor } from './helpers/actors';
import { resetDb } from './helpers/db';
import { seedSystem } from './helpers/seed';
import { postAt } from './helpers/wallets';

// Task 4 (Phase 7b): POST /admin/transactions/search and GET /admin/transactions/:trxId.

const API = '/api/v1/admin/transactions';
const at = (iso: string) => new Date(iso);

type Actor = Awaited<ReturnType<typeof createActor>>;
let app: ReturnType<typeof createApp>;
let admin: Actor;
let rahim: Actor;
let karim: Actor;
let agent: Actor;
let shop: Actor;
let wallets: { fees: string; float: string };
/** The trxIds, oldest first: T1 … T5. */
let trx: Record<'T1' | 'T2' | 'T3' | 'T4' | 'T5', string>;
let t3Key: string;

const move = async (
  when: Date,
  type: TransactionType,
  by: Actor,
  postings: [string, bigint][],
  a: { amount: bigint; fee?: bigint; note?: string; key?: string },
) =>
  (
    await postAt(when, {
      type,
      amount: a.amount,
      fee: a.fee ?? 0n,
      fromWalletId: postings[0]![0],
      toWalletId: postings[1]![0],
      postings: postings.map(([walletId, amount]) => ({ walletId, amount })),
      initiatedById: by.user.id,
      idempotencyKey: a.key ?? randomUUID(),
      note: a.note,
    })
  ).transaction.trxId;

beforeEach(async () => {
  await resetDb();
  const sys = await seedSystem();
  wallets = { fees: sys.fees.id, float: sys.float.id };
  app = createApp({ storage: new MemoryStorage() });
  admin = await createActor({ phone: '01900000001', nid: '3000000001', role: 'ADMIN', name: 'Ayesha Admin' });
  rahim = await createActor({ phone: '01711111111', nid: '1111111111', role: 'CUSTOMER', name: 'Rahim Uddin' });
  karim = await createActor({ phone: '01722222222', nid: '2222222222', role: 'CUSTOMER', name: 'Karim Hossain' });
  agent = await createActor({ phone: '01733333333', nid: '3333333333', role: 'AGENT', name: 'Jamal Agent' });
  shop = await createActor({ phone: '01744444444', nid: '4444444444', role: 'MERCHANT', name: 'Nila Begum', shopName: 'Nila Store' });

  t3Key = randomUUID();
  trx = {
    T1: await move(at('2026-12-01T10:00:00+06:00'), 'FLOAT_TOPUP', admin, [[wallets.float, -10_000_000n], [agent.wallet!.id, 10_000_000n]], { amount: 10_000_000n }),
    T2: await move(at('2026-12-01T11:00:00+06:00'), 'FLOAT_TOPUP', admin, [[wallets.float, -1_000_000n], [rahim.wallet!.id, 1_000_000n]], { amount: 1_000_000n }),
    T3: await move(
      at('2026-12-02T10:00:00+06:00'),
      'SEND_MONEY',
      rahim,
      [[rahim.wallet!.id, -50_500n], [karim.wallet!.id, 50_000n], [wallets.fees, 500n]],
      { amount: 50_000n, fee: 500n, note: 'Rent', key: t3Key },
    ),
    T4: await move(
      at('2026-12-03T10:00:00+06:00'),
      'CASH_OUT',
      rahim,
      [[rahim.wallet!.id, -101_850n], [agent.wallet!.id, 100_400n], [wallets.fees, 1_450n]],
      { amount: 100_000n, fee: 1_850n },
    ),
    T5: await move(at('2026-12-03T11:00:00+06:00'), 'PAYMENT', karim, [[karim.wallet!.id, -10_000n], [shop.wallet!.id, 10_000n]], { amount: 10_000n }),
  };
});
afterAll(() => prisma.$disconnect());

const as = (a: Actor) => ({ Authorization: `Bearer ${a.token}` });
const search = (body: object, by: Actor = admin) => request(app).post(`${API}/search`).set(as(by)).send(body);
const ids = (res: request.Response) => (res.body.data.items as { trxId: string }[]).map((i) => i.trxId);

describe('admin only', () => {
  it('a customer or an agent gets 403 on the search and the detail', async () => {
    for (const by of [rahim, agent]) {
      for (const res of [await search({}, by), await request(app).get(`${API}/${trx.T3}`).set(as(by))]) {
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    }
  });
});

describe('POST /admin/transactions/search', () => {
  it('no filters: every transaction, newest first, with the full parties and who started it', async () => {
    const res = await search({});
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(ids(res)).toEqual([trx.T5, trx.T4, trx.T3, trx.T2, trx.T1]);
    expect(res.body.data.nextCursor).toBeNull();

    const items = res.body.data.items;
    expect(items[2]).toEqual({
      trxId: trx.T3,
      type: 'SEND_MONEY',
      status: 'COMPLETED',
      amount: '50000',
      fee: '500',
      from: { userId: rahim.user.id, name: 'Rahim Uddin', phone: '01711111111', role: 'CUSTOMER' },
      to: { userId: karim.user.id, name: 'Karim Hossain', phone: '01722222222', role: 'CUSTOMER' },
      initiatedBy: { id: rahim.user.id, name: 'Rahim Uddin', role: 'CUSTOMER' },
      createdAt: '2026-12-02T04:00:00.000Z',
    });
    // A float top-up comes from the system float and was started by the admin.
    expect(items[4]).toMatchObject({
      type: 'FLOAT_TOPUP',
      from: { system: 'FLOAT' },
      to: { userId: agent.user.id, role: 'AGENT' },
      initiatedBy: { id: admin.user.id, name: 'Ayesha Admin', role: 'ADMIN' },
    });
  });

  it('by trxId: exactly that one; an unknown one → no items; a malformed one → 400', async () => {
    expect(ids(await search({ trxId: trx.T4 }))).toEqual([trx.T4]);
    expect(ids(await search({ trxId: 'PP22222222' }))).toEqual([]);
    const bad = await search({ trxId: 'not-a-trx-id' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('by phone: the account on either side; Bangla digits work; an unknown phone → no items', async () => {
    expect(ids(await search({ phone: karim.user.phone }))).toEqual([trx.T5, trx.T3]); // sent T5, got T3
    expect(ids(await search({ phone: rahim.user.phone }))).toEqual([trx.T4, trx.T3, trx.T2]);
    expect(ids(await search({ phone: agent.user.phone }))).toEqual([trx.T4, trx.T1]);
    expect(ids(await search({ phone: '০১৭৪৪৪৪৪৪৪৪' }))).toEqual([trx.T5]); // the shop, in Bangla digits
    expect(ids(await search({ phone: '01799999999' }))).toEqual([]);
    expect((await search({ phone: '1234' })).status).toBe(400);
  });

  it('by type, by Dhaka dates (inclusive), and all filters together', async () => {
    expect(ids(await search({ type: 'FLOAT_TOPUP' }))).toEqual([trx.T2, trx.T1]);
    expect(ids(await search({ from: '2026-12-02', to: '2026-12-02' }))).toEqual([trx.T3]);
    expect(ids(await search({ from: '2026-12-03' }))).toEqual([trx.T5, trx.T4]);
    expect(ids(await search({ to: '2026-12-01' }))).toEqual([trx.T2, trx.T1]);
    expect(ids(await search({ phone: rahim.user.phone, type: 'CASH_OUT', from: '2026-12-03', to: '2026-12-03' }))).toEqual([trx.T4]);
    expect((await search({ from: '2026-02-30' })).status).toBe(400);
    expect((await search({ type: 'REFUND' })).status).toBe(400);
  });

  it('pages with the keyset cursor: no repeats, no gaps, null at the end', async () => {
    const first = await search({ limit: 2 });
    expect(ids(first)).toEqual([trx.T5, trx.T4]);
    const second = await search({ limit: 2, cursor: first.body.data.nextCursor });
    expect(ids(second)).toEqual([trx.T3, trx.T2]);
    const third = await search({ limit: 2, cursor: second.body.data.nextCursor });
    expect(ids(third)).toEqual([trx.T1]);
    expect(third.body.data.nextCursor).toBeNull();

    expect((await search({ limit: 51 })).status).toBe(400);
    expect((await search({ cursor: 'abc' })).status).toBe(400);
  });

  it('the phone travels in the body only: no GET list takes it in the query string', async () => {
    expect((await search({ phone: rahim.user.phone })).status).toBe(200);
    const asQuery = await request(app).get(`${API}?phone=${rahim.user.phone}`).set(as(admin));
    expect(asQuery.status).toBe(404);
  });
});

describe('GET /admin/transactions/:trxId', () => {
  it('the item, the note, every ledger entry with balanceAfter (summing to 0), and only whether a key exists', async () => {
    const res = await request(app).get(`${API}/${trx.T4}`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const d = res.body.data;
    expect(d).toMatchObject({
      trxId: trx.T4,
      type: 'CASH_OUT',
      amount: '100000',
      fee: '1850',
      note: null,
      hasIdempotencyKey: true,
      from: { userId: rahim.user.id, role: 'CUSTOMER' },
      to: { userId: agent.user.id, role: 'AGENT' },
    });
    expect(d.entries).toEqual([
      { walletId: rahim.wallet!.id, wallet: { userId: rahim.user.id, name: 'Rahim Uddin', phone: '01711111111', role: 'CUSTOMER' }, amount: '-101850', balanceAfter: '847650' },
      { walletId: agent.wallet!.id, wallet: { userId: agent.user.id, name: 'Jamal Agent', phone: '01733333333', role: 'AGENT' }, amount: '100400', balanceAfter: '10100400' },
      { walletId: wallets.fees, wallet: { system: 'FEES' }, amount: '1450', balanceAfter: '1950' },
    ]);
    const sum = (d.entries as { amount: string }[]).reduce((s, e) => s + BigInt(e.amount), 0n);
    expect(sum).toBe(0n);
  });

  it('never the idempotency key itself', async () => {
    const res = await request(app).get(`${API}/${trx.T3}`).set(as(admin));
    expect(res.body.data).toMatchObject({ note: 'Rent', hasIdempotencyKey: true });
    expect(JSON.stringify(res.body)).not.toContain(t3Key);
    expect(JSON.stringify((await search({ trxId: trx.T3 })).body)).not.toContain(t3Key);
  });

  it('an unknown trxId → 404 TRANSACTION_NOT_FOUND; a malformed one → 400', async () => {
    const missing = await request(app).get(`${API}/PP22222222`).set(as(admin));
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('TRANSACTION_NOT_FOUND');
    expect((await request(app).get(`${API}/nope`).set(as(admin))).status).toBe(400);
  });
});
