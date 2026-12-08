import { Role, TransactionType, UserStatus } from '../../generated/prisma/enums';
import { prisma } from '../../lib/prisma';
import { poishaToString } from '../../utils/money';
import { dhakaDateRange, dhakaToday } from '../../utils/time';

type Count = { count: number; amount: string };

/**
 * GET /admin/stats: the dashboard numbers. "Today" is the Dhaka day of `now` (tests pass it).
 * Fees are what reached SYSTEM_FEES (a Cash Out fee minus the agent's commission), so today's
 * fees and the all-time total (the SYSTEM_FEES balance) count the same thing.
 */
export async function getStats(now: Date = new Date()) {
  const date = dhakaToday(now);
  const today = dhakaDateRange(date, date);

  const [userRows, pendingKyc, todayRows, fees, float, agentFloat] = await Promise.all([
    prisma.user.groupBy({ by: ['role', 'status'], _count: { _all: true } }),
    prisma.kycSubmission.count({ where: { status: 'PENDING' } }),
    prisma.transaction.groupBy({
      by: ['type'],
      where: { status: 'COMPLETED', createdAt: today },
      _count: { _all: true },
      _sum: { amount: true },
    }),
    prisma.wallet.findFirstOrThrow({ where: { type: 'SYSTEM_FEES', userId: null } }),
    prisma.wallet.findFirstOrThrow({ where: { type: 'SYSTEM_FLOAT', userId: null } }),
    prisma.wallet.aggregate({ where: { type: 'AGENT' }, _sum: { balance: true } }),
  ]);
  const feesToday = await prisma.ledgerEntry.aggregate({
    where: { walletId: fees.id, transaction: { status: 'COMPLETED', createdAt: today } },
    _sum: { amount: true },
  });

  // Every role × status and every type, 0 when there is none: the dashboard never meets a gap.
  const users = Object.fromEntries(
    Object.values(Role).map((role) => [
      role,
      Object.fromEntries(
        Object.values(UserStatus).map((status) => [
          status,
          userRows.find((r) => r.role === role && r.status === status)?._count._all ?? 0,
        ]),
      ),
    ]),
  ) as Record<Role, Record<UserStatus, number>>;
  const byType = Object.fromEntries(
    Object.values(TransactionType).map((type) => {
      const row = todayRows.find((r) => r.type === type);
      return [type, { count: row?._count._all ?? 0, amount: poishaToString(row?._sum.amount ?? 0n) }];
    }),
  ) as Record<TransactionType, Count>;

  return {
    users,
    pendingKyc,
    today: { date, byType, fees: poishaToString(feesToday._sum.amount ?? 0n) },
    fees: { allTime: poishaToString(fees.balance) },
    eMoneyIssued: poishaToString(-float.balance),
    agentFloat: poishaToString(agentFloat._sum.balance ?? 0n),
  };
}
