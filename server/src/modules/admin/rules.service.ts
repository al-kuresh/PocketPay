import type { FeeRule, LimitRule, Prisma } from '../../generated/prisma/client';
import { writeAudit } from '../../lib/audit';
import { prisma } from '../../lib/prisma';
import { AppError } from '../../utils/AppError';
import { LEDGER_TX_OPTIONS } from '../ledger/ledger.service';
import { loadPoishaSetting } from '../transactions/rules';
import type { Actor } from './admin.shared';
import {
  type FeeRuleRow,
  type LimitRuleRow,
  RULE_TYPES,
  type RuleEdit,
  type RuleType,
} from './admin.schemas';

type Tx = Prisma.TransactionClient;
/** A 400 issue; `code` is stable (docs/api.md), `than` names the higher limit for ABOVE_HIGHER_LIMIT. */
type Issue = { path: string; code: string; message: string; than?: string };
type Row = Record<string, string | number | null>;

/** The poisha settings an admin can edit: the field in the API's row → the system_settings key. */
const SETTINGS = { customerMaxBalance: 'CUSTOMER_MAX_BALANCE', floatTopupMax: 'FLOAT_TOPUP_MAX' } as const;
export type SettingField = keyof typeof SETTINGS;
const str = (v: bigint | null) => (v === null ? null : v.toString());

const toFeeRow = (r: FeeRule): FeeRuleRow => ({
  flatFee: str(r.flatFee)!,
  percentBp: r.percentBp,
  agentCommissionBp: r.agentCommissionBp,
  minAmountForFee: str(r.minAmountForFee)!,
});
const toLimitRow = (r: LimitRule): LimitRuleRow => ({
  minAmount: str(r.minAmount)!,
  maxPerTxn: str(r.maxPerTxn),
  maxCountDay: r.maxCountDay,
  maxCountMonth: r.maxCountMonth,
  maxAmountDay: str(r.maxAmountDay),
  maxAmountMonth: str(r.maxAmountMonth),
});

const ruleChanged = (current: object) =>
  new AppError(409, 'RULE_CHANGED', 'Someone else changed this meanwhile. Reload and try again', { current });
const invalid = (issues: Issue[]) => new AppError(400, 'VALIDATION_ERROR', 'Invalid request', issues);
const same = (a: Row, b: Row) => Object.keys(a).every((k) => a[k] === b[k]);
const missingRow = (what: string) => new Error(`${what} has no row: run the seed`);

/** GET /admin/rules: the 4 flows' fees and limits, and the customer balance cap. */
export async function getRules() {
  const fees = await prisma.feeRule.findMany({ where: { type: { in: [...RULE_TYPES] } } });
  const limits = await prisma.limitRule.findMany({ where: { type: { in: [...RULE_TYPES] } } });
  const byFlow = <T extends { type: string }>(rows: T[]) =>
    RULE_TYPES.flatMap((t) => rows.filter((r) => r.type === t));
  return {
    fees: byFlow(fees).map((r) => ({ type: r.type, ...toFeeRow(r) })),
    limits: byFlow(limits).map((r) => ({ type: r.type, ...toLimitRow(r) })),
    settings: {
      customerMaxBalance: (await loadPoishaSetting(prisma, SETTINGS.customerMaxBalance)).toString(),
      floatTopupMax: (await loadPoishaSetting(prisma, SETTINGS.floatTopupMax)).toString(),
    },
  };
}

/**
 * The shared edit: in one transaction, lock the row (FOR UPDATE) and read it, compare it with
 * `before` (any difference → 409 RULE_CHANGED with the current row), check `after` (400), and
 * write and audit only if something changed. A parallel edit waits on the lock, then compares
 * against what the first one committed. The money engine reads rules without a lock, so it is
 * never blocked by an edit; it sees the old or the new row, never a mix.
 */
async function editRule<T extends Row>(a: {
  edit: RuleEdit<T>;
  actor: Actor;
  lockAndRead(tx: Tx): Promise<T>;
  issues(after: T): Issue[];
  write(tx: Tx, after: T): Promise<unknown>;
  present(row: T): object;
  audit: { action: string; targetType: string; type: string };
}) {
  return prisma.$transaction(async (tx) => {
    const current = await a.lockAndRead(tx);
    if (!same(current, a.edit.before)) throw ruleChanged(a.present(current));
    const issues = a.issues(a.edit.after);
    if (issues.length > 0) throw invalid(issues);
    if (same(current, a.edit.after)) return { changed: false, current: a.present(current) };

    await a.write(tx, a.edit.after);
    await writeAudit(tx, {
      actorId: a.actor.id,
      action: a.audit.action,
      targetType: a.audit.targetType,
      targetId: a.audit.type,
      metadata: { type: a.audit.type, before: current, after: a.edit.after, reason: a.edit.reason },
      ip: a.actor.ip,
    });
    return { changed: true, current: a.present(a.edit.after) };
  }, LEDGER_TX_OPTIONS);
}

/** Rules the money engine needs (calculateFee throws on a commission above the fee). */
export function feeIssues(type: RuleType, r: FeeRuleRow): Issue[] {
  const issues: Issue[] = [];
  if (r.agentCommissionBp > 0 && type !== 'CASH_OUT') {
    issues.push({
      path: 'after.agentCommissionBp',
      code: 'COMMISSION_NOT_CASH_OUT',
      message: 'Only Cash Out has an agent commission',
    });
  }
  if (r.agentCommissionBp > r.percentBp) {
    issues.push({
      path: 'after.agentCommissionBp',
      code: 'COMMISSION_ABOVE_FEE',
      message: 'The commission must not be more than the fee percent',
    });
  }
  if (BigInt(r.flatFee) > 0n && r.percentBp > 0) {
    issues.push({ path: 'after.flatFee', code: 'FLAT_AND_PERCENT', message: 'Set a flat fee or a percent, not both' });
  }
  return issues;
}

/** Where both are set: minAmount ≤ maxPerTxn ≤ maxAmountDay ≤ maxAmountMonth; maxCountDay ≤ maxCountMonth. */
export function limitIssues(r: LimitRuleRow): Issue[] {
  const issues: Issue[] = [];
  const order = (fields: (keyof LimitRuleRow)[]) => {
    fields.forEach((low, i) =>
      fields.slice(i + 1).forEach((high) => {
        const [l, h] = [r[low], r[high]];
        if (l !== null && h !== null && BigInt(l) > BigInt(h)) {
          issues.push({ path: `after.${low}`, code: 'ABOVE_HIGHER_LIMIT', than: high, message: `Must not be more than ${high}` });
        }
      }),
    );
  };
  order(['minAmount', 'maxPerTxn', 'maxAmountDay', 'maxAmountMonth']);
  order(['maxCountDay', 'maxCountMonth']);
  return issues;
}

export function updateFeeRule(type: RuleType, edit: RuleEdit<FeeRuleRow>, actor: Actor) {
  return editRule({
    edit,
    actor,
    lockAndRead: async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM fee_rules WHERE type = ${type}::"TransactionType" FOR UPDATE`;
      const row = await tx.feeRule.findUnique({ where: { type } });
      if (!row) throw missingRow(`fee_rules ${type}`);
      return toFeeRow(row);
    },
    issues: (after) => feeIssues(type, after),
    write: (tx, r) =>
      tx.feeRule.update({
        where: { type },
        data: {
          flatFee: BigInt(r.flatFee),
          percentBp: r.percentBp,
          agentCommissionBp: r.agentCommissionBp,
          minAmountForFee: BigInt(r.minAmountForFee),
        },
      }),
    present: (row) => ({ type, ...row }),
    audit: { action: 'FEE_RULE_UPDATED', targetType: 'fee_rule', type },
  });
}

export function updateLimitRule(type: RuleType, edit: RuleEdit<LimitRuleRow>, actor: Actor) {
  const big = (v: string | null) => (v === null ? null : BigInt(v));
  return editRule({
    edit,
    actor,
    lockAndRead: async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM limit_rules WHERE type = ${type}::"TransactionType" FOR UPDATE`;
      const row = await tx.limitRule.findUnique({ where: { type } });
      if (!row) throw missingRow(`limit_rules ${type}`);
      return toLimitRow(row);
    },
    issues: limitIssues,
    write: (tx, r) =>
      tx.limitRule.update({
        where: { type },
        data: {
          minAmount: BigInt(r.minAmount),
          maxPerTxn: big(r.maxPerTxn),
          maxCountDay: r.maxCountDay,
          maxCountMonth: r.maxCountMonth,
          maxAmountDay: big(r.maxAmountDay),
          maxAmountMonth: big(r.maxAmountMonth),
        },
      }),
    present: (row) => ({ type, ...row }),
    audit: { action: 'LIMIT_RULE_UPDATED', targetType: 'limit_rule', type },
  });
}

export function updateSetting<F extends SettingField>(field: F, edit: RuleEdit<Record<F, string>>, actor: Actor) {
  const key = SETTINGS[field];
  return editRule({
    edit,
    actor,
    lockAndRead: async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM system_settings WHERE key = ${key} FOR UPDATE`;
      return { [field]: (await loadPoishaSetting(tx, key)).toString() } as Record<F, string>;
    },
    issues: (r) => (BigInt(r[field]) > 0n ? [] : [{ path: `after.${field}`, code: 'NOT_POSITIVE', message: 'Must be more than 0' }]),
    write: (tx, r) => tx.systemSetting.update({ where: { key }, data: { value: r[field] } }),
    present: (row) => row,
    audit: { action: 'SETTING_UPDATED', targetType: 'setting', type: key },
  });
}
