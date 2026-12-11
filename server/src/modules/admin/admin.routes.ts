import { type Request, type RequestHandler, Router } from 'express';
import type { StorageProvider } from '../../lib/storage';
import { requireAuth, requireRole } from '../../middlewares/auth';
import { adminLimiter, reconcileLimiter } from '../../middlewares/rateLimit';
import { requireIdempotencyKey } from '../../middlewares/idempotency';
import { validateBody, validateParams, validateQuery } from '../../middlewares/validate';
import {
  type AuditListQuery,
  type KycListQuery,
  auditListQuery,
  capEdit,
  feeRuleEdit,
  floatMaxEdit,
  floatTopupBody,
  idParams,
  kycListQuery,
  kycReviewBody,
  limitRuleEdit,
  type RuleType,
  ruleTypeParams,
  type TransactionsSearchBody,
  transactionsSearchBody,
  userStatusBody,
  usersSearchBody,
} from './admin.schemas';
import { trxIdParams } from '../transactions/transactions.schemas';
import type { Actor } from './admin.shared';
import { listAudit } from './audit.service';
import { topUpFloat } from './float.service';
import { runReconcile } from './reconcile.service';
import { getStats } from './stats.service';
import { getTransaction, searchTransactions } from './transactions.service';
import { getKyc, listKyc, reviewKyc } from './kyc.service';
import { getRules, updateFeeRule, updateLimitRule, updateSetting } from './rules.service';
import { changeUserStatus, getUser, listUsers, unlockUser } from './users.service';

const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

const actor = (req: Request): Actor => ({ id: req.user!.id, ip: req.ip });
const typeOf = (res: { locals: Record<string, unknown> }) => (res.locals.params as { type: RuleType }).type;
const idOf = (res: { locals: Record<string, unknown> }) => (res.locals.params as { id: string }).id;

/**
 * /api/v1/admin/*: admins only, 120 requests a minute per admin. Every response, errors included,
 * is `no-store`: admin data (full phone numbers, the full NID, signed links) never sits in a cache.
 */
export function createAdminRouter(deps: { storage: StorageProvider }): Router {
  const router = Router();
  router.use(noStore, requireAuth, requireRole('ADMIN'), adminLimiter);

  router.get('/kyc', validateQuery(kycListQuery), async (_req, res) => {
    res.json({ success: true, data: await listKyc(res.locals.query as KycListQuery) });
  });

  // The full NID and signed image links (no-store, as every admin response).
  router.get('/kyc/:id', validateParams(idParams), async (req, res) => {
    res.json({ success: true, data: await getKyc(idOf(res), deps.storage, actor(req)) });
  });

  router.patch('/kyc/:id', validateParams(idParams), validateBody(kycReviewBody), async (req, res) => {
    res.json({ success: true, data: await reviewKyc(idOf(res), req.body, actor(req)) });
  });

  // A POST so the search term (it may be a full NID) travels in the body, never in the URL.
  router.post('/users/search', validateBody(usersSearchBody), async (req, res) => {
    res.json({ success: true, data: await listUsers(req.body) });
  });

  router.get('/users/:id', validateParams(idParams), async (_req, res) => {
    res.json({ success: true, data: await getUser(idOf(res)) });
  });

  router.patch('/users/:id/status', validateParams(idParams), validateBody(userStatusBody), async (req, res) => {
    res.json({ success: true, data: await changeUserStatus(idOf(res), req.body, actor(req)) });
  });

  router.post('/users/:id/unlock', validateParams(idParams), async (req, res) => {
    res.json({ success: true, data: await unlockUser(idOf(res), actor(req)) });
  });

  router.get('/audit-logs', validateQuery(auditListQuery), async (_req, res) => {
    res.json({ success: true, data: await listAudit(res.locals.query as AuditListQuery) });
  });

  router.get('/stats', async (_req, res) => {
    res.json({ success: true, data: await getStats() });
  });

  // A POST so a phone travels in the body, never in the URL (as POST /users/search).
  router.post('/transactions/search', validateBody(transactionsSearchBody), async (req, res) => {
    res.json({ success: true, data: await searchTransactions(req.body as TransactionsSearchBody) });
  });

  router.get('/transactions/:trxId', validateParams(trxIdParams), async (_req, res) => {
    const { trxId } = res.locals.params as { trxId: string };
    res.json({ success: true, data: await getTransaction(trxId) });
  });

  // A POST: it runs a check (and audits it), so it must never be a cached or prefetched GET.
  router.post('/reconcile', reconcileLimiter, async (req, res) => {
    res.json({ success: true, data: await runReconcile(actor(req)) });
  });

  router.get('/rules', async (_req, res) => {
    res.json({ success: true, data: await getRules() });
  });

  // Each edit sends the row as it was loaded (`before`): a different row now → 409 RULE_CHANGED.
  router.put('/rules/fees/:type', validateParams(ruleTypeParams), validateBody(feeRuleEdit), async (req, res) => {
    res.json({ success: true, data: await updateFeeRule(typeOf(res), req.body, actor(req)) });
  });

  router.put('/rules/limits/:type', validateParams(ruleTypeParams), validateBody(limitRuleEdit), async (req, res) => {
    res.json({ success: true, data: await updateLimitRule(typeOf(res), req.body, actor(req)) });
  });

  router.put('/rules/settings/customer-max-balance', validateBody(capEdit), async (req, res) => {
    res.json({ success: true, data: await updateSetting('customerMaxBalance', req.body, actor(req)) });
  });

  router.put('/rules/settings/float-topup-max', validateBody(floatMaxEdit), async (req, res) => {
    res.json({ success: true, data: await updateSetting('floatTopupMax', req.body, actor(req)) });
  });

  // The admin's own PIN, as on a money POST: 201 for a new top-up, 200 for a replay.
  router.post(
    '/agents/:id/float',
    validateParams(idParams),
    requireIdempotencyKey,
    validateBody(floatTopupBody),
    async (req, res) => {
      const { amount, pin, note } = req.body;
      const idempotencyKey = res.locals.idempotencyKey as string;
      const result = await topUpFloat(idOf(res), { amount, pin, note, idempotencyKey }, actor(req));
      res.status(result.replayed ? 200 : 201).json({ success: true, data: result });
    },
  );

  return router;
}
