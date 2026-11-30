import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { idParams, objectId, validate } from '../../middleware/validate.js';
import { asyncHandler, notFound } from '../../utils/errors.js';
import { AuditLog } from '../audit/audit.js';
import { listStoreDemand, outreachSummary, storeDemandDetail, storeProductsCsv, storesCsv } from './analytics.service.js';
import { adminSetGroupStatus, markForRevalidation, markStoreForRevalidation, revalidateGroup, updateExternalStore, updatePrelaunchProduct } from './conversion.service.js';
import { PARTNERSHIP_STATUSES, PrelaunchGroup, PrelaunchMember, PrelaunchProduct, PrelaunchReport } from './prelaunch.models.js';
import { getPrelaunchDetail } from './prelaunch.service.js';
import { publicPrelaunchProduct } from './prelaunch.view.js';

/**
 * Operations: store demand insights, partnership status, product review and Pre-Launch Group
 * conversion. Admin only; every change is audited. Demand data is aggregated — customer identities
 * are never included.
 */
const router = Router();
router.use(requireAuth, requireRole('admin'));

const httpsUrl = z.string().trim().max(1000).regex(/^https:\/\/[^\s]+$/i, 'Use an https link.');
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(PARTNERSHIP_STATUSES).optional(),
  sort: z.enum(['units', 'customers', 'recent', 'name']).default('units'),
});

router.get(
  '/stores',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ stores: await listStoreDemand(req.validQuery) });
  }),
);

router.get(
  '/stores.csv',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.attachment('dealmate-store-demand.csv').type('text/csv; charset=utf-8').send(await storesCsv(req.validQuery));
  }),
);

router.get(
  '/stores/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const detail = await storeDemandDetail(req.params.id);
    const audits = await AuditLog.find({ entityType: 'ExternalStore', entityId: req.params.id }).sort({ createdAt: -1 }).limit(50);
    res.set('Cache-Control', 'no-store');
    res.json({ ...detail, audit: audits.map((a) => ({ action: a.action, from: a.from ?? null, to: a.to ?? null, actorType: a.actorType, createdAt: a.createdAt })) });
  }),
);

router.get(
  '/stores/:id/export.csv',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { filename, csv } = await storeProductsCsv(req.params.id);
    res.set('Cache-Control', 'no-store');
    res.attachment(filename).type('text/csv; charset=utf-8').send(csv);
  }),
);

router.get(
  '/stores/:id/outreach',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await outreachSummary(req.params.id));
  }),
);

router.patch(
  '/stores/:id',
  validate({
    params: idParams,
    body: z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        logoUrl: httpsUrl.nullable().optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
        partnershipStatus: z.enum(PARTNERSHIP_STATUSES).optional(),
        partnerStoreId: objectId.nullable().optional(),
        blocked: z.boolean().optional(),
        blockedReason: z.string().trim().max(300).optional(),
      })
      .strict(),
  }),
  asyncHandler(async (req, res) => {
    await updateExternalStore(req.user, req.params.id, req.body);
    res.json(await storeDemandDetail(req.params.id));
  }),
);

router.post(
  '/stores/:id/revalidation',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const marked = await markStoreForRevalidation(req.user, req.params.id);
    res.json({ marked });
  }),
);

// ---- Products (submitted links) ----
router.get(
  '/products',
  validate({ query: z.object({ reported: z.enum(['true', 'false']).optional(), unreviewed: z.enum(['true', 'false']).optional() }) }),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.validQuery.reported === 'true') filter.reportCount = { $gt: 0 };
    if (req.validQuery.unreviewed === 'true') filter.detailsStatus = 'UNVERIFIED';
    const products = await PrelaunchProduct.find(filter).sort(req.validQuery.reported === 'true' ? { reportCount: -1, updatedAt: -1 } : { createdAt: -1 }).limit(200).populate('externalStore', 'domain name');
    const reports = await PrelaunchReport.aggregate([
      { $match: { product: { $in: products.map((p) => p._id) }, status: 'OPEN' } },
      { $group: { _id: { p: '$product', r: '$reason' }, n: { $sum: 1 } } },
    ]);
    const byProduct = new Map();
    for (const r of reports) {
      const k = String(r._id.p);
      byProduct.set(k, { ...(byProduct.get(k) ?? {}), [r._id.r]: r.n });
    }
    res.set('Cache-Control', 'no-store');
    res.json({
      products: products.map((p) => ({
        ...publicPrelaunchProduct(p),
        store: p.externalStore ? { id: String(p.externalStore._id), domain: p.externalStore.domain, name: p.externalStore.name } : null,
        originalUrl: p.originalUrl,
        detailsStatus: p.detailsStatus,
        blocked: Boolean(p.blocked),
        blockedReason: p.blockedReason ?? null,
        reportCount: p.reportCount ?? 0,
        openReports: byProduct.get(String(p._id)) ?? {},
        createdAt: p.createdAt,
      })),
    });
  }),
);

router.patch(
  '/products/:id',
  validate({
    params: idParams,
    body: z
      .object({
        title: z.string().trim().min(2).max(200).optional(),
        description: z.string().trim().max(1000).nullable().optional(),
        imageUrl: httpsUrl.nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        expectedPrice: z.object({ amount: z.number().int().min(1).max(10_000_000_000), currency: z.string().regex(/^[A-Z]{3}$/) }).nullable().optional(),
        reviewed: z.boolean().optional(),
        blocked: z.boolean().optional(),
        blockedReason: z.string().trim().max(300).optional(),
        resolveReports: z.boolean().optional(),
      })
      .strict(),
  }),
  asyncHandler(async (req, res) => {
    const p = await updatePrelaunchProduct(req.user, req.params.id, req.body);
    res.json({ product: { ...publicPrelaunchProduct(p), detailsStatus: p.detailsStatus, blocked: Boolean(p.blocked), reportCount: p.reportCount } });
  }),
);

// ---- Groups ----
router.get(
  '/groups',
  validate({ query: z.object({ status: z.string().max(40).optional(), store: objectId.optional() }) }),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.validQuery.status) filter.status = req.validQuery.status;
    if (req.validQuery.store) filter.externalStore = req.validQuery.store;
    const groups = await PrelaunchGroup.find(filter).sort({ updatedAt: -1 }).limit(100);
    res.json({
      groups: groups.map((g) => ({
        id: String(g._id),
        title: g.snapshot?.title ?? '',
        storeName: g.snapshot?.storeName ?? '',
        storeDomain: g.snapshot?.storeDomain ?? '',
        status: g.status,
        blockedReason: g.blockedReason ?? null,
        requiredQuantity: g.requiredQuantity,
        requestedQuantity: g.requestedQuantity,
        confirmedQuantity: g.confirmedQuantity,
        memberCount: g.memberCount,
        expiresAt: g.expiresAt,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      })),
    });
  }),
);

router.get(
  '/groups/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const g = await PrelaunchGroup.findById(req.params.id);
    if (!g) throw notFound('Group');
    const [detail, decisions, audits] = await Promise.all([
      getPrelaunchDetail(g._id, null),
      PrelaunchMember.aggregate([{ $match: { group: g._id, status: 'ACTIVE' } }, { $group: { _id: '$decision.status', members: { $sum: 1 }, units: { $sum: '$quantity' } } }]),
      AuditLog.find({ entityType: 'PrelaunchGroup', entityId: g._id }).sort({ createdAt: -1 }).limit(100),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({
      group: detail.group,
      externalStoreId: String(g.externalStore),
      // Ops view: counts only — no member identities.
      variantDemand: detail.variantDemand,
      decisions: Object.fromEntries(decisions.map((d) => [d._id ?? 'PENDING', { members: d.members, units: d.units }])),
      finalOffer: g.finalOffer?.revalidatedAt
        ? { partnerStoreId: String(g.finalOffer.partnerStore), partnerProductUrl: g.finalOffer.partnerProductUrl, externalOfferId: g.finalOffer.externalOfferId, title: g.finalOffer.title ?? null, currency: g.finalOffer.currency, bundlePrice: g.finalOffer.bundlePrice, bundleQuantity: g.finalOffer.bundleQuantity, unitPriceFrom: g.finalOffer.unitPriceFrom, unitPriceTo: g.finalOffer.unitPriceTo, availableUnits: g.finalOffer.availableUnits ?? null, priceChanged: Boolean(g.finalOffer.priceChanged), shippingNote: g.finalOffer.shippingNote ?? '', terms: g.finalOffer.terms ?? '', revalidatedAt: g.finalOffer.revalidatedAt }
        : null,
      statusHistory: (g.statusHistory ?? []).map((h) => ({ status: h.status, at: h.at, actorType: h.actorType, reason: h.reason ?? null })),
      audit: audits.map((a) => ({ action: a.action, actorType: a.actorType, from: a.from ?? null, to: a.to ?? null, metadata: a.metadata ?? null, createdAt: a.createdAt })),
    });
  }),
);

router.post(
  '/groups/:id/status',
  validate({ params: idParams, body: z.object({ to: z.enum(['STORE_OUTREACH', 'PARTNERSHIP_PENDING', 'CANCELLED']), reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    await adminSetGroupStatus(req.user, req.params.id, req.body);
    res.json(await getPrelaunchDetail(req.params.id, null));
  }),
);

router.post(
  '/groups/:id/revalidation',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    await markForRevalidation(req.user, req.params.id);
    res.json(await getPrelaunchDetail(req.params.id, null));
  }),
);

router.post(
  '/groups/:id/revalidate',
  validate({
    params: idParams,
    body: z.object({
      partnerProductUrl: z.string().trim().min(4).max(2048),
      externalOfferId: z.string().min(1).max(200).optional(),
      shippingConfirmed: z.boolean(),
      shippingNote: z.string().trim().min(3).max(500),
      terms: z.string().trim().max(1000).optional(),
      acceptPriceChange: z.boolean().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const result = await revalidateGroup(req.user, req.params.id, req.body);
    const detail = await getPrelaunchDetail(req.params.id, null);
    // A blocked revalidation is a normal outcome (the group stays on hold), not a request error.
    res.json(result.ok ? { result: { ok: true }, ...detail } : { result: { ok: false, code: result.code, message: result.message, details: result.details }, ...detail });
  }),
);

export default router;
