import type { Prisma } from '../../src/generated/prisma/client';
import { prisma } from '../../src/lib/prisma';

/** Waits until `n` sessions wait on a row lock. Test files run one at a time, so they are this test's. */
export async function lockWaiters(n: number) {
  for (;;) {
    const [row] = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (row!.n >= BigInt(n)) return;
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Runs `sql` in a transaction that holds its lock until the returned `release()` is called. */
export async function holdLock(sql: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => (locked = r));
  const holder = prisma.$transaction(
    async (tx) => {
      await sql(tx);
      locked();
      await released;
    },
    { timeout: 15_000 },
  );
  await isLocked;
  return async () => {
    release();
    await holder;
  };
}
