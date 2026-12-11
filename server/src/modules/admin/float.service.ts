import { writeAudit } from '../../lib/audit';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { poishaToString } from '../../utils/money';
import { invalidPin, verifyPinWithLockout } from '../auth/pinLockout';
import { postTransaction } from '../ledger/ledger.service';
import { type PublicReceipt, toReceipt } from '../transactions/receipt.presenter';
import { loadPoishaSetting } from '../transactions/rules';
import { type Actor, userNotFound, userStatusChanged } from './admin.shared';

const MIN_TOPUP = 100n; // ৳1

const notAnAgent = () => new AppError(422, 'NOT_AN_AGENT', 'Float can only go to an agent');

/**
 * POST /admin/agents/:id/float: SYSTEM_FLOAT → the agent, the one place an admin issues e-money.
 * Order (§8.4): the agent (exists, AGENT, ACTIVE) → the amount (৳1 to FLOAT_TOPUP_MAX) → the
 * admin's own PIN (shared lockout) → postTransaction, whose guard re-reads the agent's status under
 * the lock. So a bad target or amount never costs a PIN attempt. The audit row is written after the
 * commit, and not for a replay: one top-up, one row.
 */
export async function topUpFloat(
  agentId: string,
  req: { amount: bigint; pin: string; note?: string; idempotencyKey: string },
  actor: Actor,
): Promise<{ receipt: PublicReceipt; replayed: boolean }> {
  const agent = await prisma.user.findUnique({ where: { id: agentId }, include: { wallet: true } });
  if (!agent) throw userNotFound();
  if (agent.role !== 'AGENT' || !agent.wallet) throw notAnAgent();
  if (agent.status !== 'ACTIVE') throw userStatusChanged(agent.status);

  const max = await loadPoishaSetting(prisma, 'FLOAT_TOPUP_MAX');
  if (req.amount < MIN_TOPUP) {
    throw new AppError(422, 'AMOUNT_BELOW_MINIMUM', 'The amount is below the minimum', {
      min: poishaToString(MIN_TOPUP),
    });
  }
  if (req.amount > max) {
    throw new AppError(422, 'AMOUNT_ABOVE_MAXIMUM', 'The amount is above the maximum', {
      max: poishaToString(max),
    });
  }

  const admin = await prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
  await verifyPinWithLockout(admin, req.pin, {
    meta: { ip: actor.ip },
    wrongPin: invalidPin,
    failedAction: 'TRANSACTION_PIN_FAILED',
  });

  const float = await prisma.wallet.findFirstOrThrow({ where: { type: 'SYSTEM_FLOAT', userId: null } });
  const agentWalletId = agent.wallet.id;
  const { transaction, replayed } = await postTransaction({
    type: 'FLOAT_TOPUP',
    amount: req.amount,
    fee: 0n,
    fromWalletId: float.id,
    toWalletId: agentWalletId,
    postings: [
      { walletId: float.id, amount: -req.amount },
      { walletId: agentWalletId, amount: req.amount },
    ],
    initiatedById: admin.id,
    idempotencyKey: req.idempotencyKey,
    note: req.note,
    // A freeze after the check above (another admin, meanwhile) must still stop the money.
    guard: async ({ tx }) => {
      const { status } = await tx.user.findUniqueOrThrow({ where: { id: agentId }, select: { status: true } });
      if (status !== 'ACTIVE') throw userStatusChanged(status);
    },
  });

  // shortcut: a crash between the commit and this write leaves a top-up without its audit row (the
  // transaction row still records who and when); move it into the ledger transaction if that matters.
  if (!replayed) {
    await writeAudit(prisma, {
      actorId: admin.id,
      action: 'FLOAT_TOPPED_UP',
      targetType: 'user',
      targetId: agentId,
      metadata: { agentId, trxId: transaction.trxId, amount: poishaToString(req.amount) },
      ip: actor.ip,
    });
  }
  // The agent's side: what their wallet gained and holds now (the admin has no wallet).
  const receipt = toReceipt(transaction, { from: null, to: agent }, agentWalletId);
  return { receipt, replayed };
}
