import type { Prisma, User, Wallet } from '../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { poishaToString } from '../../utils/money';
import { dhakaDateRange } from '../../utils/time';
import { pageArgs, toPage } from './admin.shared';
import type { TransactionsSearchBody } from './admin.schemas';

const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
const withParties = {
  fromWallet: { include: { user: true } },
  toWallet: { include: { user: true } },
  initiatedBy: { select: { id: true, name: true, role: true } },
} as const;
type Row = Prisma.TransactionGetPayload<{ include: typeof withParties }>;

const notFound = () => new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found');

/** A wallet's owner as an admin sees it: the full name and phone, or which system wallet. */
const toParty = (w: Wallet & { user: User | null }) =>
  w.user
    ? { userId: w.user.id, name: w.user.name, phone: w.user.phone, role: w.user.role }
    : { system: w.type === 'SYSTEM_FEES' ? ('FEES' as const) : ('FLOAT' as const) };

// An allowlist: never the idempotency key (only whether there is one, in the detail).
const toItem = (t: Row) => ({
  trxId: t.trxId,
  type: t.type,
  status: t.status,
  amount: poishaToString(t.amount),
  fee: poishaToString(t.fee),
  from: toParty(t.fromWallet),
  to: toParty(t.toWallet),
  initiatedBy: t.initiatedBy,
  createdAt: t.createdAt,
});

/** POST /admin/transactions/search: newest first, keyset-paged. A phone matches either side. */
export async function searchTransactions(q: TransactionsSearchBody) {
  let side: Prisma.TransactionWhereInput = {};
  if (q.phone !== undefined) {
    const wallet = await prisma.wallet.findFirst({ where: { user: { phone: q.phone } } });
    if (!wallet) return { items: [], nextCursor: null };
    side = { OR: [{ fromWalletId: wallet.id }, { toWalletId: wallet.id }] };
  }
  const rows = await prisma.transaction.findMany({
    where: { trxId: q.trxId, type: q.type, createdAt: dhakaDateRange(q.from, q.to), ...side },
    orderBy: NEWEST_FIRST,
    include: withParties,
    ...pageArgs(q.cursor, q.limit),
  });
  const { page, nextCursor } = toPage(rows, q.cursor, q.limit);
  return { items: page.map(toItem), nextCursor };
}

/** GET /admin/transactions/:trxId: the item, the note and every ledger entry, in posting order. */
export async function getTransaction(trxId: string) {
  const t = await prisma.transaction.findUnique({
    where: { trxId },
    include: { ...withParties, entries: { orderBy: { seq: 'asc' }, include: { wallet: { include: { user: true } } } } },
  });
  if (!t) throw notFound();
  return {
    ...toItem(t),
    note: t.note,
    hasIdempotencyKey: t.idempotencyKey.length > 0,
    entries: t.entries.map((e) => ({
      walletId: e.walletId,
      wallet: toParty(e.wallet),
      amount: poishaToString(e.amount),
      balanceAfter: poishaToString(e.balanceAfter),
    })),
  };
}
