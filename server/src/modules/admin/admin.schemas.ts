import { z } from 'zod';
import { KycStatus, Role, UserStatus } from '../../generated/prisma/enums';
import { toAsciiDigits } from '../../utils/digits';
import { phoneSchema } from '../auth/auth.schemas';
import { historyQuery, transferBody, trxIdParams } from '../transactions/transactions.schemas';

export const idParams = z.object({ id: z.uuid() });

/** `cursor` is the `nextCursor` (an id) of the previous page. */
const page = {
  cursor: z.uuid('cursor must be the nextCursor of an earlier page').optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
};

/** Why an admin rejected or froze: shown to admins and, for KYC, to the user. */
export const reasonSchema = z.string().trim().min(5).max(200);

/** GET /admin/kyc */
export const kycListQuery = z.object({ status: z.enum(KycStatus).default('PENDING'), ...page });
export type KycListQuery = z.infer<typeof kycListQuery>;

/**
 * POST /admin/users/search. `q`: a phone prefix, part of a name, or a full 10-digit NID. A body, not a query
 * string: the full NID is never in a URL (hosting access logs keep URLs).
 */
export const usersSearchBody = z.object({
  q: z.string().trim().min(1).max(60).transform(toAsciiDigits).optional(),
  role: z.enum(Role).optional(),
  status: z.enum(UserStatus).optional(),
  ...page,
});
export type UsersSearchBody = z.infer<typeof usersSearchBody>;

/** PATCH /admin/users/:id/status. Approval is not here: it only happens through KYC review. */
export const userStatusBody = z.object({ action: z.enum(['FREEZE', 'UNFREEZE']), reason: reasonSchema });
export type UserStatusBody = z.infer<typeof userStatusBody>;

/** GET /admin/audit-logs. `from`/`to` are inclusive Dhaka days, as in history. */
export const auditListQuery = z.object({
  actorId: z.uuid().optional(),
  targetId: z.uuid().optional(),
  action: z.string().regex(/^[A-Z_]{1,40}$/, 'action is an audit action name, e.g. USER_FROZEN').optional(),
  from: historyQuery.shape.from,
  to: historyQuery.shape.to,
  ...page,
});
export type AuditListQuery = z.infer<typeof auditListQuery>;

/**
 * POST /admin/transactions/search. A body, not a query string: the phone is never in a URL.
 * `phone` matches the account on either side; `from`/`to` are inclusive Dhaka days.
 */
export const transactionsSearchBody = z.object({
  trxId: trxIdParams.shape.trxId.optional(),
  phone: phoneSchema.optional(),
  type: historyQuery.shape.type,
  from: historyQuery.shape.from,
  to: historyQuery.shape.to,
  ...page,
});
export type TransactionsSearchBody = z.infer<typeof transactionsSearchBody>;

/** PATCH /admin/kyc/:id */
export const kycReviewBody = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APPROVE') }),
  z.object({ decision: z.literal('REJECT'), reason: reasonSchema }),
]);
export type KycReviewBody = z.infer<typeof kycReviewBody>;

// Rules (GET /admin/rules, PUT /admin/rules/*). Rows as the API shows them: money as poisha digit
// strings (normalised, so "0500" is "500"), basis points and counts as numbers, null = no limit.
// Each check's 400 issue carries a stable `code` (docs/api.md) that clients translate; never match the message.
const coded = <T>(code: string, message: string, ok: (v: unknown) => boolean) =>
  z.custom<T>(ok, { message, params: { code } });
const wholeIn = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
const poisha = coded<string>('NOT_POISHA', 'Must be poisha as a digit string, e.g. "500" for ৳5', (v) =>
  typeof v === 'string' ? /^\d{1,15}$/.test(v) : false,
).transform((s) => BigInt(s).toString());
const bp = coded<number>('PERCENT_OUT_OF_RANGE', 'Must be whole basis points from 0 to 10000', (v) => wholeIn(v, 10_000));
// Postgres INT
const count = coded<number>('COUNT_OUT_OF_RANGE', 'Must be a whole number from 0 to 2147483647', (v) =>
  wholeIn(v, 2_147_483_647),
).nullable();

export const feeRuleRow = z.object({
  flatFee: poisha,
  percentBp: bp,
  agentCommissionBp: bp,
  minAmountForFee: poisha,
});
export type FeeRuleRow = z.infer<typeof feeRuleRow>;

export const limitRuleRow = z.object({
  minAmount: poisha,
  maxPerTxn: poisha.nullable(),
  maxCountDay: count,
  maxCountMonth: count,
  maxAmountDay: poisha.nullable(),
  maxAmountMonth: poisha.nullable(),
});
export type LimitRuleRow = z.infer<typeof limitRuleRow>;

// The poisha settings: the customer balance cap and the most one float top-up may issue.
export const capRow = z.object({ customerMaxBalance: poisha });
export const floatMaxRow = z.object({ floatTopupMax: poisha });

/** `before`: the row as the admin loaded it; `after`: what it should become. A `type` in them is ignored. */
const ruleEdit = <T extends z.ZodType>(row: T) => z.object({ before: row, after: row, reason: reasonSchema });
export const feeRuleEdit = ruleEdit(feeRuleRow);
export const limitRuleEdit = ruleEdit(limitRuleRow);
export const capEdit = ruleEdit(capRow);
export const floatMaxEdit = ruleEdit(floatMaxRow);
export interface RuleEdit<T> {
  before: T;
  after: T;
  reason: string;
}

/** The flows an admin can edit. FLOAT_TOPUP is not one: it is admin-only and free. */
export const RULE_TYPES = ['SEND_MONEY', 'CASH_IN', 'CASH_OUT', 'PAYMENT'] as const;
export type RuleType = (typeof RULE_TYPES)[number];
export const ruleTypeParams = z.object({ type: z.enum(RULE_TYPES) });

/** POST /admin/agents/:id/float: as a money POST's body, with the admin's own PIN. */
export const floatTopupBody = transferBody.pick({ amount: true, pin: true, note: true });
