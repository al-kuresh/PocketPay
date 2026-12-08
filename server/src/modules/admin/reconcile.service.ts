import { writeAudit } from '../../lib/audit';
import { prisma } from '../../lib/prisma';
import { reconcileLedger } from '../ledger/reconcile';
import type { Actor } from './admin.shared';

/**
 * POST /admin/reconcile: reconcileLedger() (read-only, one REPEATABLE READ snapshot) as 5 named
 * checks, each with its mismatches. The audit row is the only write.
 */
export async function runReconcile(actor: Actor) {
  const r = await reconcileLedger();
  const check = (name: string, mismatches: object[]) => ({ name, ok: mismatches.length === 0, mismatches });
  const totalsOff = r.ledgerTotal !== '0' || r.cachedTotal !== '0';
  const report = {
    ok: r.ok,
    checkedWallets: r.checkedWallets,
    checkedTransactions: r.checkedTransactions,
    ledgerTotal: r.ledgerTotal,
    cachedTotal: r.cachedTotal,
    checks: [
      check('WALLET_BALANCES', r.walletMismatches),
      check('LATEST_BALANCE_AFTER', r.lastBalanceMismatches),
      check('TRANSACTIONS_BALANCED', r.unbalancedTransactions),
      check('TOTALS_ZERO', totalsOff ? [{ ledgerTotal: r.ledgerTotal, cachedTotal: r.cachedTotal }] : []),
      check('BALANCE_CHAIN', r.chainBreaks),
    ],
  };
  await writeAudit(prisma, {
    actorId: actor.id,
    action: 'RECONCILE_RUN',
    targetType: 'ledger',
    metadata: { ok: r.ok },
    ip: actor.ip,
  });
  return report;
}
