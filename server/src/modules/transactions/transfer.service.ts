import type { LimitRule, UserStatus } from '../../generated/prisma/client';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { poishaToString } from '../../utils/money';
import { invalidPin, verifyPinWithLockout } from '../auth/pinLockout';
import { postTransaction } from '../ledger/ledger.service';
import type { PostTransactionInput } from '../ledger/ledger.types';
import { calculateFee } from './fees';
import { FLOWS, type FlowType } from './flows';
import { checkAmountBounds, checkBalanceCap, checkPeriodLimits } from './limits';
import {
  assertReceiver,
  findAccountByPhone,
  type Party,
  receiverNotActive,
  toParty,
} from './parties';
import { buildPostings } from './postings';
import { type PublicReceipt, toReceipt } from './receipt.presenter';
import { loadCustomerMaxBalance, loadRules } from './rules';

export interface TransferRequest {
  type: FlowType;
  initiatorId: string;
  receiverPhone: string;
  amount: bigint;
}

export interface TransferPreview {
  type: FlowType;
  amount: string;
  fee: string;
  /** What leaves the sender's wallet. */
  total: string;
  receiver: Party;
}

type Guard = NonNullable<PostTransactionInput['guard']>;

const forbidden = () => new AppError(403, 'FORBIDDEN', 'You do not have access to this');
const feeChanged = (fee: bigint, total: bigint) =>
  new AppError(409, 'FEE_CHANGED', 'The fee has changed. Check the new total and try again', {
    fee: poishaToString(fee),
    total: poishaToString(total),
  });
const insufficientBalance = () => new AppError(422, 'INSUFFICIENT_BALANCE', 'Insufficient balance');
/** Also used by GET /wallets/lookup. */
export const accountNotActive = (status: UserStatus | undefined) =>
  new AppError(403, 'ACCOUNT_NOT_ACTIVE', "Your account can't move money right now", { status });

/**
 * The checks that must hold under the ledger's wallet locks, in this order: the sender can pay
 * (first, so a sender who can't learns nothing about the receiver), both users still ACTIVE (a
 * freeze after the pre-checks, or under a still-valid token), the customer's period limits, and
 * the balance cap of a CUSTOMER receiver on its LOCKED balance. Every read uses `tx`.
 */
export function makeTransferGuard(a: {
  type: FlowType;
  initiatorId: string;
  receiverId: string;
  limit: LimitRule | null;
  /** The sender's wallet and what leaves it (−the from posting). */
  senderWalletId: string;
  debit: bigint;
  customerWalletId: string;
  receiverWalletId: string;
  /** The business amount: what the limits count. */
  amount: bigint;
  /** What the receiver's wallet gains: what the cap checks. */
  credit: bigint;
  /** Tests only. Default: the app's clock when the guard runs (the clock that stamps created_at). */
  now?: Date;
  /**
   * Preview only: run just the checks about the caller. An unlocked answer about the receiver
   * (their balance under the cap, their own Cash In limits) would let anyone probe it.
   */
  callerOnly?: boolean;
}): Guard {
  return async ({ tx, wallets }) => {
    // Present: every posting wallet is locked (or, in a preview, read). postTransaction's own
    // balance check stays as the backstop.
    const sender = wallets.get(a.senderWalletId)!;
    if (sender.type !== 'SYSTEM_FLOAT' && sender.balance < a.debit) throw insufficientBalance();

    const users = await tx.user.findMany({
      where: { id: { in: [a.initiatorId, a.receiverId] } },
      select: { id: true, status: true },
    });
    const statusOf = (id: string) => users.find((u) => u.id === id)?.status;
    const initiatorStatus = statusOf(a.initiatorId);
    if (initiatorStatus !== 'ACTIVE') throw accountNotActive(initiatorStatus);
    if (statusOf(a.receiverId) !== 'ACTIVE') throw receiverNotActive();

    // Sampled here, under the locks, just before the insert, and from the app's clock: Prisma
    // fills @default(now()) itself from that clock (not the DB's), so this is the day the row
    // lands in. An earlier `now` could only widen the window (no upper bound), never narrow it.
    const now = a.now ?? new Date();
    // 'from' is the initiator's own wallet, 'to' the receiver's.
    const side = FLOWS[a.type].limitSide;
    if (!(a.callerOnly && side === 'to')) {
      await checkPeriodLimits(tx, {
        type: a.type,
        limit: a.limit,
        customerWalletId: a.customerWalletId,
        side,
        amount: a.amount,
        now,
      });
    }

    const receiver = wallets.get(a.receiverWalletId)!; // present: every posting wallet is locked
    if (!a.callerOnly && receiver.type === 'CUSTOMER') {
      checkBalanceCap({
        receiverType: receiver.type,
        balance: receiver.balance,
        credit: a.credit,
        cap: await loadCustomerMaxBalance(tx),
      });
    }
  };
}

/** Request-order steps 2–4 (initiator, receiver, amount and fee), then the postings and guard. */
async function prepare(req: TransferRequest) {
  const flow = FLOWS[req.type];

  const initiator = await prisma.user.findUnique({
    where: { id: req.initiatorId },
    include: { wallet: true },
  });
  // Users are never deleted, so a missing one is a forged or stale token: no access either way.
  if (!initiator?.wallet || initiator.role !== flow.initiator) throw forbidden();
  if (initiator.status !== 'ACTIVE') throw accountNotActive(initiator.status);

  // The full user row: only toParty()/toReceipt() output may leave this module.
  const receiver = await findAccountByPhone(prisma, req.receiverPhone);
  assertReceiver(req.type, initiator, receiver);

  const rules = await loadRules(prisma, req.type);
  checkAmountBounds(rules.limit, req.amount);
  const { fee, commission } = calculateFee(rules.fee, req.amount);
  // A receiver-paid fee comes out of the amount: the merchant must still get more than 0.
  if (flow.feePaidBy === 'receiver' && fee >= req.amount) {
    throw new AppError(422, 'AMOUNT_BELOW_MINIMUM', 'The amount must be more than its fee', {
      min: poishaToString(fee + 1n),
    });
  }

  const fees = await prisma.wallet.findFirstOrThrow({ where: { type: 'SYSTEM_FEES' } });
  const fromWalletId = initiator.wallet.id;
  const toWalletId = receiver.wallet.id;
  const postings = buildPostings(
    req.type,
    { fromWalletId, toWalletId, feesWalletId: fees.id },
    { amount: req.amount, fee, commission },
  );
  const postingOf = (id: string) => postings.find((p) => p.walletId === id)!.amount;
  const total = -postingOf(fromWalletId);

  const guardArgs = {
    type: req.type,
    initiatorId: initiator.id,
    receiverId: receiver.id,
    limit: rules.limit,
    senderWalletId: fromWalletId,
    debit: total,
    customerWalletId: flow.limitSide === 'from' ? fromWalletId : toWalletId,
    receiverWalletId: toWalletId,
    amount: req.amount,
    credit: postingOf(toWalletId),
  };
  return { initiator, receiver, fee, postings, fromWalletId, toWalletId, total, guardArgs };
}

/** What a transfer would cost and whether it would pass right now. Binding only in executeTransfer. */
export async function previewTransfer(req: TransferRequest): Promise<TransferPreview> {
  const p = await prepare(req);

  // The guard's checks on plain reads, without locks: a parallel request can still change them.
  // It starts with the sender's balance. Only checks about the caller: no cap and no receiver
  // (Cash In) limits; the real POST enforces those.
  const wallets = await prisma.wallet.findMany({
    where: { id: { in: p.postings.map((x) => x.walletId) } },
    select: { id: true, type: true, balance: true },
  });
  const guard = makeTransferGuard({ ...p.guardArgs, callerOnly: true });
  await guard({ tx: prisma, wallets: new Map(wallets.map((w) => [w.id, w])) });

  return {
    type: req.type,
    amount: poishaToString(req.amount),
    fee: poishaToString(p.fee),
    total: poishaToString(p.total),
    receiver: toParty(p.receiver),
  };
}

/**
 * Moves the money. The PIN is checked only after every request check passed, so a typo in the
 * phone or amount never costs an attempt. Limits and the cap are checked again in the guard.
 * Order: prepare (rules read, fee fixed) → PIN → wallet locks → idempotency replay → guard
 * (fee check first). So a replay never meets the fee check, and a FEE_CHANGED comes after a
 * correct PIN: it never counts as a failed attempt.
 */
export async function executeTransfer(
  req: TransferRequest & {
    pin: string;
    note?: string;
    /** The fee the client showed on Confirm. */
    expectedFee: bigint;
    idempotencyKey: string;
    meta: { ip?: string };
  },
): Promise<{ receipt: PublicReceipt; replayed: boolean }> {
  const p = await prepare(req);

  await verifyPinWithLockout(p.initiator, req.pin, {
    meta: req.meta,
    wrongPin: invalidPin,
    failedAction: 'TRANSACTION_PIN_FAILED',
  });

  // A replay returns before the guard runs, so a used-up limit or a changed fee can't block it.
  const guard = makeTransferGuard(p.guardArgs);
  const { transaction, replayed } = await postTransaction({
    type: req.type,
    amount: req.amount,
    fee: p.fee,
    fromWalletId: p.fromWalletId,
    toWalletId: p.toWalletId,
    postings: p.postings,
    initiatedById: p.initiator.id,
    idempotencyKey: req.idempotencyKey,
    note: req.note,
    guard: async (ctx) => {
      // The fee was fixed in prepare(), from the rules as read then (a later rules edit doesn't
      // reach this request). The user must have seen exactly it.
      if (p.fee !== req.expectedFee) throw feeChanged(p.fee, p.total);
      await guard(ctx);
    },
  });
  const receipt = toReceipt(transaction, { from: p.initiator, to: p.receiver }, p.fromWalletId);
  return { receipt, replayed };
}
