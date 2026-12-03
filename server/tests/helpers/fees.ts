import { prisma } from '../../src/lib/prisma';
import { calculateFee } from '../../src/modules/transactions/fees';
import type { FlowType } from '../../src/modules/transactions/flows';
import { loadRules } from '../../src/modules/transactions/rules';

/**
 * The fee the current rules charge on `amount`: the `expectedFee` a client would have shown.
 * Not digits (a test of a bad amount) → 0n: validation refuses the body before the fee matters.
 */
export async function feeFor(type: FlowType, amount: bigint | string): Promise<bigint> {
  if (typeof amount === 'string' && !/^\d{1,15}$/.test(amount)) return 0n;
  const { fee } = await loadRules(prisma, type);
  return calculateFee(fee, BigInt(amount)).fee;
}
