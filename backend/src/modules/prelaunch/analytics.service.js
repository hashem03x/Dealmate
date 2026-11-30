import { notFound } from '../../utils/errors.js';
import { Store } from '../stores/store.model.js';
import { ExternalStore, PrelaunchGroup, PrelaunchMember, PrelaunchProduct } from './prelaunch.models.js';
import { publicPrelaunchProduct } from './prelaunch.view.js';
import { PRELAUNCH_CONVERTING, PRELAUNCH_REACHED } from './stateMachine.js';

/**
 * Store demand insights for merchant acquisition. Every figure is a live aggregation of
 * PrelaunchGroup / PrelaunchMember records — nothing is stored or estimated — and none of it
 * identifies a customer (no names, emails, phones or addresses ever leave this module).
 *
 * Definitions (also shown in the admin UI):
 *  - counted groups: every Pre-Launch Group except CANCELLED ones
 *  - interested customers: distinct customers with an active membership in a counted group
 *    (one customer in three groups is one customer)
 *  - requested units: sum of the units those memberships asked for (members ≠ units)
 *  - groups reached target ("completed"): counted groups whose requested units reached the target —
 *    customer interest only, NOT orders, NOT sales, NOT revenue
 *  - accepted units: units whose members accepted a revalidated final offer (still not an order)
 */

const COUNTED = { status: { $ne: 'CANCELLED' } };

async function groupStats(match, by) {
  const rows = await PrelaunchGroup.aggregate([
    { $match: { ...match, ...COUNTED } },
    {
      $group: {
        _id: `$${by}`,
        groups: { $sum: 1 },
        active: { $sum: { $cond: [{ $eq: ['$status', 'OPEN'] }, 1, 0] } },
        reached: { $sum: { $cond: [{ $in: ['$status', PRELAUNCH_REACHED] }, 1, 0] } },
        expired: { $sum: { $cond: [{ $eq: ['$status', 'EXPIRED'] }, 1, 0] } },
        converting: { $sum: { $cond: [{ $in: ['$status', PRELAUNCH_CONVERTING] }, 1, 0] } },
        acceptedUnits: { $sum: { $cond: [{ $eq: ['$status', 'READY_FOR_CONFIRMATION'] }, '$confirmedQuantity', 0] } },
        products: { $addToSet: '$product' },
      },
    },
    { $project: { groups: 1, active: 1, reached: 1, expired: 1, converting: 1, acceptedUnits: 1, products: { $size: '$products' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

/** Distinct customers and units, deduplicated per (key, customer) before counting. */
async function memberStats(match, by) {
  const rows = await PrelaunchMember.aggregate([
    { $match: { ...match, status: 'ACTIVE' } },
    { $lookup: { from: PrelaunchGroup.collection.name, localField: 'group', foreignField: '_id', as: 'g', pipeline: [{ $project: { status: 1 } }] } },
    { $match: { 'g.0.status': { $ne: 'CANCELLED' } } },
    { $group: { _id: { k: `$${by}`, u: '$user' }, units: { $sum: '$quantity' }, first: { $min: '$createdAt' }, last: { $max: '$createdAt' } } },
    { $group: { _id: '$_id.k', customers: { $sum: 1 }, units: { $sum: '$units' }, first: { $min: '$first' }, last: { $max: '$last' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

function demandRow(g, m) {
  return {
    interestedCustomers: m?.customers ?? 0,
    requestedUnits: m?.units ?? 0,
    groupsCreated: g?.groups ?? 0,
    productsRequested: g?.products ?? 0,
    activeGroups: g?.active ?? 0,
    completedGroups: g?.reached ?? 0,
    expiredGroups: g?.expired ?? 0,
    convertingGroups: g?.converting ?? 0,
    acceptedUnits: g?.acceptedUnits ?? 0,
    firstInterestAt: m?.first ?? null,
    lastInterestAt: m?.last ?? null,
  };
}

function storeSummary(s) {
  return {
    id: String(s._id),
    domain: s.domain,
    name: s.name,
    logoUrl: s.logoUrl ?? null,
    partnershipStatus: s.partnershipStatus,
    partnershipChangedAt: s.partnershipChangedAt ?? null,
    partnerStoreId: s.partnerStore ? String(s.partnerStore) : null,
    blocked: Boolean(s.blocked),
    blockedReason: s.blockedReason ?? null,
    createdAt: s.createdAt,
  };
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SORTS = {
  units: (a, b) => b.demand.requestedUnits - a.demand.requestedUnits,
  customers: (a, b) => b.demand.interestedCustomers - a.demand.interestedCustomers,
  recent: (a, b) => new Date(b.demand.lastInterestAt ?? 0) - new Date(a.demand.lastInterestAt ?? 0),
  name: (a, b) => a.name.localeCompare(b.name),
};

export async function listStoreDemand({ search, status, sort = 'units', limit = 500 } = {}) {
  const filter = {};
  if (status) filter.partnershipStatus = status;
  if (search) {
    const rx = new RegExp(escapeRegex(search.trim()), 'i');
    filter.$or = [{ domain: rx }, { name: rx }];
  }
  const stores = await ExternalStore.find(filter).sort({ updatedAt: -1 }).limit(limit);
  const ids = stores.map((s) => s._id);
  const [g, m] = await Promise.all([groupStats({ externalStore: { $in: ids } }, 'externalStore'), memberStats({ externalStore: { $in: ids } }, 'externalStore')]);
  const rows = stores.map((s) => ({ ...storeSummary(s), demand: demandRow(g.get(String(s._id)), m.get(String(s._id))) }));
  rows.sort(SORTS[sort] ?? SORTS.units);
  return rows;
}

async function variantBreakdown(storeId) {
  const rows = await PrelaunchMember.aggregate([
    { $match: { externalStore: storeId, status: 'ACTIVE' } },
    { $lookup: { from: PrelaunchGroup.collection.name, localField: 'group', foreignField: '_id', as: 'g', pipeline: [{ $project: { status: 1 } }] } },
    { $match: { 'g.0.status': { $ne: 'CANCELLED' } } },
    { $unwind: '$lines' },
    { $group: { _id: { p: '$product', l: '$lines.label' }, units: { $sum: '$lines.quantity' } } },
    { $sort: { units: -1 } },
  ]);
  const out = new Map();
  for (const r of rows) {
    const key = String(r._id.p);
    if (!out.has(key)) out.set(key, []);
    const list = out.get(key);
    if (list.length < 10) list.push({ label: r._id.l ?? '', units: r.units });
  }
  return out;
}

export async function storeDemandDetail(storeId) {
  const store = await ExternalStore.findById(storeId);
  if (!store) throw notFound('Store');
  const [gTotal, mTotal, gByProduct, mByProduct, variants, products, groups, partner] = await Promise.all([
    groupStats({ externalStore: store._id }, 'externalStore'),
    memberStats({ externalStore: store._id }, 'externalStore'),
    groupStats({ externalStore: store._id }, 'product'),
    memberStats({ externalStore: store._id }, 'product'),
    variantBreakdown(store._id),
    PrelaunchProduct.find({ externalStore: store._id }).sort({ createdAt: -1 }).limit(200),
    PrelaunchGroup.find({ externalStore: store._id }).sort({ createdAt: -1 }).limit(100),
    store.partnerStore ? Store.findById(store.partnerStore).select('name slug domains verificationStatus groupBuyingEnabled status') : null,
  ]);
  const productRows = products
    .map((p) => ({
      ...publicPrelaunchProduct(p),
      detailsStatus: p.detailsStatus,
      blocked: Boolean(p.blocked),
      reportCount: p.reportCount ?? 0,
      demand: demandRow(gByProduct.get(String(p._id)), mByProduct.get(String(p._id))),
      variants: variants.get(String(p._id)) ?? [],
    }))
    .sort((a, b) => b.demand.requestedUnits - a.demand.requestedUnits);
  return {
    store: { ...storeSummary(store), notes: store.notes ?? '' },
    partnerStore: partner ? { id: String(partner._id), name: partner.name, slug: partner.slug, domains: partner.domains, verificationStatus: partner.verificationStatus, groupBuyingEnabled: partner.groupBuyingEnabled, status: partner.status } : null,
    demand: demandRow(gTotal.get(String(store._id)), mTotal.get(String(store._id))),
    products: productRows,
    groups: groups.map((g) => ({
      id: String(g._id),
      productId: String(g.product),
      title: g.snapshot?.title ?? '',
      status: g.status,
      blockedReason: g.blockedReason ?? null,
      requiredQuantity: g.requiredQuantity,
      requestedQuantity: g.requestedQuantity,
      confirmedQuantity: g.confirmedQuantity,
      memberCount: g.memberCount,
      expiresAt: g.expiresAt,
      createdAt: g.createdAt,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------
// Outreach summary (copied by operations; never sent automatically)
// ---------------------------------------------------------------------------------------------------

export async function outreachSummary(storeId) {
  const d = await storeDemandDetail(storeId);
  const { store, demand } = d;
  const top = d.products.filter((p) => p.demand.requestedUnits > 0).slice(0, 3);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  const en = [
    `Subject: Your customers are asking for ${store.name} on DealMate`,
    '',
    `Hello ${store.name} team,`,
    '',
    "We've noticed growing customer interest in your products through DealMate. " +
      `Customers have already created ${plural(demand.groupsCreated, 'group-buying community', 'group-buying communities')} around your products and requested ${plural(demand.requestedUnits, 'unit', 'units')}.`,
    '',
    `Store: ${store.name} (${store.domain})`,
    `• Interested customers: ${demand.interestedCustomers}`,
    `• Groups created: ${demand.groupsCreated} (${demand.completedGroups} reached their target)`,
    `• Requested units: ${demand.requestedUnits}`,
    `• Products requested: ${demand.productsRequested}`,
    ...(top.length ? ['', 'Most requested products:', ...top.map((p, i) => `${i + 1}. ${p.title} — ${plural(p.demand.requestedUnits, 'unit', 'units')} from ${plural(p.demand.interestedCustomers, 'customer', 'customers')}`)] : []),
    '',
    'These figures are customer interest collected through DealMate Pre-Launch Groups. No orders have been placed and no payments have been collected.',
    '',
    "We'd love to explore a partnership with your store so we can turn this customer interest into real orders through DealMate.",
    '',
    'Best regards,',
    'The DealMate team',
  ].join('\n');

  const ar = [
    `الموضوع: عملاء DealMate بيطلبوا منتجات ${store.name}`,
    '',
    `أهلاً فريق ${store.name}،`,
    '',
    `لاحظنا اهتمام متزايد من العملاء بمنتجاتكم على DealMate. العملاء عملوا لحد دلوقتي ${demand.groupsCreated} جروب شراء جماعي على منتجاتكم وطلبوا ${demand.requestedUnits} قطعة.`,
    '',
    `المتجر: ${store.name} (${store.domain})`,
    `• عملاء مهتمين: ${demand.interestedCustomers}`,
    `• جروبات اتعملت: ${demand.groupsCreated} (${demand.completedGroups} منهم وصلوا للعدد المطلوب)`,
    `• القطع المطلوبة: ${demand.requestedUnits}`,
    `• منتجات مطلوبة: ${demand.productsRequested}`,
    ...(top.length ? ['', 'أكتر المنتجات طلباً:', ...top.map((p, i) => `${i + 1}. ${p.title} — ${p.demand.requestedUnits} قطعة من ${p.demand.interestedCustomers} عميل`)] : []),
    '',
    'الأرقام دي اهتمام عملاء متجمع من جروبات DealMate قبل الإطلاق. مفيش أي طلبات اتعملت ولا أي فلوس اتدفعت.',
    '',
    'يسعدنا نتكلم معاكم عن شراكة مع متجركم، علشان نحول اهتمام العملاء ده لطلبات حقيقية من خلال DealMate.',
    '',
    'مع خالص التحية،',
    'فريق DealMate',
  ].join('\n');

  return { store: d.store, demand, topProducts: top.map((p) => ({ title: p.title, requestedUnits: p.demand.requestedUnits, interestedCustomers: p.demand.interestedCustomers })), message: { en, ar } };
}

// ---------------------------------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------------------------------

/** RFC 4180 quoting, plus a guard so spreadsheet apps never evaluate a cell as a formula. */
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const toCsv = (header, rows) => `﻿${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

const DEMAND_HEADER = ['Interested customers', 'Groups created', 'Products requested', 'Active groups', 'Groups reached target', 'Expired groups', 'Requested units', 'Accepted units', 'First interest', 'Latest interest'];
const demandCells = (d) => [d.interestedCustomers, d.groupsCreated, d.productsRequested, d.activeGroups, d.completedGroups, d.expiredGroups, d.requestedUnits, d.acceptedUnits, d.firstInterestAt, d.lastInterestAt];

export async function storesCsv(filters) {
  const rows = await listStoreDemand(filters);
  return toCsv(['Store', 'Domain', 'Partnership status', ...DEMAND_HEADER], rows.map((r) => [r.name, r.domain, r.partnershipStatus, ...demandCells(r.demand)]));
}

export async function storeProductsCsv(storeId) {
  const d = await storeDemandDetail(storeId);
  return {
    filename: `dealmate-demand-${d.store.domain.replace(/[^a-z0-9.-]/gi, '_')}.csv`,
    csv: toCsv(
      ['Store', 'Domain', 'Product', 'Product link', 'Details', ...DEMAND_HEADER, 'Top requested variants'],
      d.products.map((p) => [d.store.name, d.store.domain, p.title, p.url, p.detailsReviewed ? 'Reviewed' : 'Unverified', ...demandCells(p.demand), p.variants.filter((v) => v.label).map((v) => `${v.label} (${v.units})`).join('; ')]),
    ),
  };
}
