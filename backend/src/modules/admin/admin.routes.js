import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { idParams, validate } from '../../middleware/validate.js';
import { asyncHandler, conflict, notFound, unprocessable } from '../../utils/errors.js';
import { normalizeHostname } from '../../utils/url.js';
import { audit, AuditLog } from '../audit/audit.js';
import { GroupMember } from '../groups/groupMember.model.js';
import { GroupPost, TERMINAL_STATUSES } from '../groups/groupPost.model.js';
import { closeGroup } from '../groups/groups.service.js';
import { publicGroup } from '../groups/groups.view.js';
import { refreshIntegrationHealth } from '../integrations/health.service.js';
import { issueWooConnectionCode } from '../integrations/integrations.routes.js';
import { ComplianceRequest } from '../integrations/complianceRequest.model.js';
import { WebhookEvent } from '../integrations/webhookEvent.model.js';
import { CustomerOrder, GroupOrder } from '../orders/order.models.js';
import { evaluateReadiness } from '../stores/readiness.service.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { User } from '../users/user.model.js';
import { onboardingChecklist } from '../merchant/onboarding.service.js';

/** Platform operations only. Not a merchant dashboard. */
const router = Router();
router.use(requireAuth, requireRole('admin'));

async function storeView(store) {
  const integration = await StoreIntegration.findOne({ store: store._id }).select('+connectionCodeExpiresAt');
  const readiness = evaluateReadiness(store, integration);
  const [owner, activeGroups] = await Promise.all([
    store.owner ? User.findById(store.owner).select('displayName email phone status') : null,
    GroupPost.countDocuments({ store: store._id, status: { $nin: TERMINAL_STATUSES } }),
  ]);
  return {
    id: String(store._id),
    name: store.name,
    slug: store.slug,
    logoUrl: store.logoUrl ?? null,
    platform: store.platform,
    domains: store.domains,
    currency: store.currency ?? null,
    verificationStatus: store.verificationStatus,
    verificationNote: store.verificationNote ?? null,
    status: store.status,
    suspendedReason: store.suspendedReason ?? null,
    groupBuyingEnabled: store.groupBuyingEnabled,
    commissionRateBps: store.commissionRateBps,
    integration: integration ? integration.toOps() : null,
    readiness,
    // Merchant portal: who manages the store, what they declared, and the onboarding state they see.
    owner: owner ? { id: String(owner._id), displayName: owner.displayName, email: owner.email, phone: owner.phone ?? null, status: owner.status } : null,
    websiteUrl: store.websiteUrl ?? null,
    country: store.country ?? null,
    onboarding: onboardingChecklist(store, integration),
    activeGroups,
    createdAt: store.createdAt,
  };
}

const loadStore = async (id) => {
  const s = await Store.findById(id);
  if (!s) throw notFound('Store');
  return s;
};

router.get(
  '/stores',
  asyncHandler(async (_req, res) => {
    const stores = await Store.find().sort({ createdAt: -1 }).limit(200);
    res.json({ stores: await Promise.all(stores.map(storeView)) });
  }),
);

router.get(
  '/stores/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const store = await loadStore(req.params.id);
    const [audits, groups] = await Promise.all([
      AuditLog.find({ entityType: { $in: ['Store', 'StoreIntegration'] }, entityId: store._id }).sort({ createdAt: -1 }).limit(50),
      GroupPost.find({ store: store._id }).sort({ createdAt: -1 }).limit(20),
    ]);
    res.json({
      store: await storeView(store),
      audit: audits.map((a) => ({ action: a.action, from: a.from ?? null, to: a.to ?? null, actorType: a.actorType, createdAt: a.createdAt })),
      groups: groups.map((g) => ({ id: String(g._id), title: g.product.title, status: g.status, createdAt: g.createdAt })),
    });
  }),
);

/** Registers a WooCommerce store and returns a one-time connection code for its plugin. */
router.post(
  '/stores',
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(120),
      platform: z.enum(['woocommerce']),
      domains: z.array(z.string().trim().min(3).max(253)).min(1).max(5),
      logoUrl: z.url().startsWith('https://').optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const domains = [...new Set(req.body.domains.map((d) => normalizeHostname(d.replace(/^https?:\/\//, '').split('/')[0])))];
    if (await Store.exists({ domains: { $in: domains } })) throw conflict('DOMAIN_TAKEN', 'A store with one of these domains is already registered.');
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)}-${crypto.randomBytes(2).toString('hex')}`;
    const store = await Store.create({ name: req.body.name, slug, platform: req.body.platform, domains, logoUrl: req.body.logoUrl, verificationStatus: 'PENDING_REVIEW' });
    const integration = await StoreIntegration.create({ store: store._id, platform: req.body.platform });
    const connectionCode = await issueWooConnectionCode(integration);
    await audit({ actorType: 'admin', actor: req.user._id, action: 'store.register', entityType: 'Store', entityId: store._id });
    res.status(201).json({ store: await storeView(store), connectionCode, connectionCodeExpiresInHours: 24 });
  }),
);

router.post(
  '/stores/:id/connection-code',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const store = await loadStore(req.params.id);
    if (store.platform !== 'woocommerce') throw unprocessable('NOT_SUPPORTED', 'Shopify stores connect by installing the DealMate app.');
    const integration = await StoreIntegration.findOne({ store: store._id });
    const connectionCode = await issueWooConnectionCode(integration);
    await audit({ actorType: 'admin', actor: req.user._id, action: 'integration.connection_code_issued', entityType: 'Store', entityId: store._id });
    res.json({ connectionCode, connectionCodeExpiresInHours: 24 });
  }),
);

router.post(
  '/stores/:id/health-check',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const store = await loadStore(req.params.id);
    await refreshIntegrationHealth(store._id);
    res.json({ store: await storeView(await loadStore(store._id)) });
  }),
);

router.post(
  '/stores/:id/verification',
  validate({ params: idParams, body: z.object({ status: z.enum(['VERIFIED', 'REJECTED', 'PENDING_REVIEW']), note: z.string().max(500).optional() }) }),
  asyncHandler(async (req, res) => {
    const store = await loadStore(req.params.id);
    const from = store.verificationStatus;
    store.verificationStatus = req.body.status;
    store.verificationNote = req.body.note;
    if (req.body.status === 'VERIFIED') {
      store.verifiedAt = new Date();
      store.verifiedBy = req.user._id;
    } else {
      store.groupBuyingEnabled = false;
    }
    await store.save();
    await audit({ actorType: 'admin', actor: req.user._id, action: 'store.verification', entityType: 'Store', entityId: store._id, from, to: req.body.status });
    res.json({ store: await storeView(store) });
  }),
);

/** Group buying can only be switched on after a fresh live readiness check passes. */
router.post(
  '/stores/:id/group-buying',
  validate({ params: idParams, body: z.object({ enabled: z.boolean() }) }),
  asyncHandler(async (req, res) => {
    let store = await loadStore(req.params.id);
    if (req.body.enabled) {
      await refreshIntegrationHealth(store._id);
      store = await loadStore(store._id);
      const integration = await StoreIntegration.findOne({ store: store._id });
      const readiness = evaluateReadiness(store, integration);
      if (!readiness.ready) {
        throw unprocessable('READINESS_FAILED', 'This store doesn’t pass every readiness check yet.', {
          failed: readiness.checks.filter((c) => !c.ok),
        });
      }
    }
    const from = String(store.groupBuyingEnabled);
    store.groupBuyingEnabled = req.body.enabled;
    store.groupBuyingChangedAt = new Date();
    store.groupBuyingChangedBy = req.user._id;
    await store.save();
    await audit({ actorType: 'admin', actor: req.user._id, action: 'store.group_buying', entityType: 'Store', entityId: store._id, from, to: String(req.body.enabled) });
    res.json({ store: await storeView(store) });
  }),
);

router.post(
  '/stores/:id/suspend',
  validate({ params: idParams, body: z.object({ reason: z.string().trim().min(3).max(500) }) }),
  asyncHandler(async (req, res) => {
    const store = await loadStore(req.params.id);
    store.status = 'SUSPENDED';
    store.suspendedReason = req.body.reason;
    store.suspendedAt = new Date();
    store.groupBuyingEnabled = false;
    await store.save();
    await audit({ actorType: 'admin', actor: req.user._id, action: 'store.suspend', entityType: 'Store', entityId: store._id, to: 'SUSPENDED' });
    // Groups that are still recruiting can't complete with a suspended store; placed orders continue.
    const open = await GroupPost.find({ store: store._id, status: 'OPEN' });
    for (const g of open) {
      await closeGroup(g, 'CANCELLED', {
        actorType: 'admin',
        actor: req.user._id,
        reason: 'The store is no longer available on DealMate.',
        notifyType: 'GROUP_CANCELLED',
        title: 'Group cancelled',
        body: `${g.product.title}: the store is no longer available on DealMate. You weren’t charged.`,
      });
    }
    res.json({ store: await storeView(store), cancelledGroups: open.length });
  }),
);

router.post(
  '/stores/:id/reactivate',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const store = await loadStore(req.params.id);
    store.status = 'ACTIVE';
    store.suspendedReason = undefined;
    await store.save();
    await audit({ actorType: 'admin', actor: req.user._id, action: 'store.reactivate', entityType: 'Store', entityId: store._id, to: 'ACTIVE' });
    res.json({ store: await storeView(store) });
  }),
);

router.patch(
  '/stores/:id/commission',
  validate({ params: idParams, body: z.object({ commissionRateBps: z.number().int().min(0).max(5000).nullable() }) }),
  asyncHandler(async (req, res) => {
    const store = await loadStore(req.params.id);
    const from = String(store.commissionRateBps);
    store.commissionRateBps = req.body.commissionRateBps;
    await store.save();
    await audit({ actorType: 'admin', actor: req.user._id, action: 'store.commission', entityType: 'Store', entityId: store._id, from, to: String(req.body.commissionRateBps) });
    res.json({ store: await storeView(store) });
  }),
);

router.get(
  '/webhook-events',
  validate({ query: z.object({ status: z.enum(['FAILED', 'REJECTED', 'PROCESSED', 'IGNORED', 'RECEIVED']).optional() }) }),
  asyncHandler(async (req, res) => {
    const filter = req.validQuery.status ? { status: req.validQuery.status } : { status: { $in: ['FAILED', 'REJECTED'] } };
    const events = await WebhookEvent.find(filter).sort({ createdAt: -1 }).limit(100);
    res.json({
      events: events.map((e) => ({
        id: String(e._id),
        source: e.source,
        topic: e.topic ?? null,
        status: e.status,
        signatureValid: e.signatureValid,
        attempts: e.attempts,
        error: e.error ?? null,
        reference: e.reference ?? null,
        createdAt: e.createdAt,
      })),
    });
  }),
);

// ---- Store privacy requests (Shopify compliance webhooks) ----
router.get(
  '/compliance-requests',
  validate({ query: z.object({ store: z.string().regex(/^[a-f0-9]{24}$/).optional() }) }),
  asyncHandler(async (req, res) => {
    const filter = req.validQuery.store ? { store: req.validQuery.store } : {};
    const list = await ComplianceRequest.find(filter).sort({ createdAt: -1 }).limit(200);
    res.json({ requests: list.map((r) => r.toOps()) });
  }),
);

/** Decrypted customers/data_request report, for delivery to the merchant. Every read is audited. */
router.get(
  '/compliance-requests/:id/report',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const r = await ComplianceRequest.findById(req.params.id).select('+reportEnc');
    if (!r || r.topic !== 'customers/data_request') throw notFound('Report');
    if (!r.reportEnc) throw conflict('REPORT_PURGED', 'This report was removed after the store requested deletion of its data.');
    await audit({ actorType: 'admin', actor: req.user._id, action: 'privacy.report_viewed', entityType: 'ComplianceRequest', entityId: r._id });
    res.set('Cache-Control', 'no-store');
    res.json({ request: r.toOps(), report: r.getReport() });
  }),
);

router.get(
  '/groups',
  validate({ query: z.object({ status: z.string().max(40).optional() }) }),
  asyncHandler(async (req, res) => {
    // status=active: every group that hasn't reached a final state (open, filling, in fulfilment…).
    const { status } = req.validQuery;
    const filter = status === 'active' ? { status: { $nin: TERMINAL_STATUSES } } : status ? { status } : {};
    const groups = await GroupPost.find(filter).sort({ updatedAt: -1 }).limit(100).populate('creator', 'displayName');
    res.json({
      groups: groups.map((g) => ({
        id: String(g._id),
        title: g.product.title,
        storeName: g.storeName,
        status: g.status,
        creatorName: g.creator?.displayName ?? null,
        memberCount: g.memberCount,
        blockedReason: g.blockedReason ?? null,
        confirmedQuantity: g.confirmedQuantity,
        requiredQuantity: g.requiredQuantity,
        lastError: g.lifecycle?.lastError ?? null,
        expiresAt: g.expiresAt,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      })),
    });
  }),
);

// ---- Registered users (ops view; never exposes password/token fields) ----
const USERS_PAGE_SIZE = 50;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

router.get(
  '/users',
  validate({
    query: z.object({
      search: z.string().trim().max(100).optional(),
      role: z.enum(['user', 'merchant', 'admin']).optional(),
      page: z.coerce.number().int().min(1).max(10_000).default(1),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { search, role, page } = req.validQuery;
    const filter = {};
    if (role) filter.role = role;
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ email: rx }, { displayName: rx }, { phone: rx }];
    }
    const [total, users] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter)
        .select('email displayName phone role status emailVerifiedAt locale createdAt')
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * USERS_PAGE_SIZE)
        .limit(USERS_PAGE_SIZE),
    ]);
    const ids = users.map((u) => u._id);
    const [created, joined, stores] = await Promise.all([
      GroupPost.aggregate([{ $match: { creator: { $in: ids } } }, { $group: { _id: '$creator', n: { $sum: 1 } } }]),
      GroupMember.aggregate([{ $match: { user: { $in: ids }, status: 'ACTIVE' } }, { $group: { _id: '$user', n: { $sum: 1 } } }]),
      Store.aggregate([{ $match: { owner: { $in: ids } } }, { $group: { _id: '$owner', n: { $sum: 1 } } }]),
    ]);
    const count = (rows) => new Map(rows.map((r) => [String(r._id), r.n]));
    const createdBy = count(created);
    const memberOf = count(joined);
    const storesOf = count(stores);
    res.set('Cache-Control', 'no-store');
    res.json({
      total,
      page,
      pageSize: USERS_PAGE_SIZE,
      users: users.map((u) => ({
        id: String(u._id),
        displayName: u.displayName,
        email: u.email,
        phone: u.phone ?? null,
        role: u.role,
        status: u.status,
        emailVerified: Boolean(u.emailVerifiedAt),
        locale: u.locale,
        createdAt: u.createdAt,
        groupsCreated: createdBy.get(String(u._id)) ?? 0,
        activeMemberships: memberOf.get(String(u._id)) ?? 0,
        storesOwned: storesOf.get(String(u._id)) ?? 0,
      })),
    });
  }),
);

router.get(
  '/groups/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const g = await GroupPost.findById(req.params.id);
    if (!g) throw notFound('Group');
    const [store, audits, members, groupOrder, orders] = await Promise.all([
      Store.findById(g.store),
      AuditLog.find({ entityId: g._id }).sort({ createdAt: -1 }).limit(100),
      GroupMember.find({ group: g._id }).select('user role status quantity totalAmount paymentStatus createdAt'),
      GroupOrder.findOne({ group: g._id }),
      CustomerOrder.find({ group: g._id }).select('status externalOrderName merchantDecision submission user totalAmount'),
    ]);
    res.json({
      group: publicGroup(g, { store }),
      lifecycle: { attempts: g.lifecycle?.attempts ?? 0, lastError: g.lifecycle?.lastError ?? null, nextAttemptAt: g.lifecycle?.nextAttemptAt ?? null },
      // Ops view lists member ids and statuses only — no addresses or contact details.
      members: members.map((m) => ({ userId: String(m.user), role: m.role, status: m.status, quantity: m.quantity, totalAmount: m.totalAmount, paymentStatus: m.paymentStatus })),
      groupOrder: groupOrder ? { status: groupOrder.status, totalAmount: groupOrder.totalAmount, reconciled: groupOrder.reconciled, history: groupOrder.statusHistory } : null,
      orders: orders.map((o) => ({
        id: String(o._id),
        userId: String(o.user),
        status: o.status,
        externalOrderName: o.externalOrderName ?? null,
        merchantDecision: o.merchantDecision?.result ?? null,
        lastError: o.submission?.lastError ?? null,
        totalAmount: o.totalAmount,
      })),
      audit: audits.map((a) => ({ action: a.action, actorType: a.actorType, from: a.from ?? null, to: a.to ?? null, metadata: a.metadata ?? null, createdAt: a.createdAt })),
    });
  }),
);

router.post(
  '/groups/:id/cancel',
  validate({ params: idParams, body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    const g = await GroupPost.findById(req.params.id);
    if (!g) throw notFound('Group');
    if (g.status !== 'OPEN') throw conflict('GROUP_LOCKED', 'Only open groups can be cancelled from here. Later stages are handled by the lifecycle.');
    await closeGroup(g, 'CANCELLED', {
      actorType: 'admin',
      actor: req.user._id,
      reason: req.body.reason,
      notifyType: 'GROUP_CANCELLED',
      title: 'Group cancelled',
      body: `${g.product.title}: this group was cancelled by DealMate. You weren’t charged.`,
    });
    res.json({ ok: true });
  }),
);

export default router;
