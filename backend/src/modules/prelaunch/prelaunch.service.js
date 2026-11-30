import { config } from '../../config/env.js';
import { withTransaction } from '../../config/db.js';
import { logger } from '../../config/logger.js';
import { badRequest, conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { fetchProductPage } from '../../utils/pageFetch.js';
import { canonicalizeDealUrl, normalizeHostname } from '../../utils/url.js';
import { audit } from '../audit/audit.js';
import { notify, notifyMany } from '../notifications/notifications.service.js';
import { evaluateReadiness } from '../stores/readiness.service.js';
import { Store } from '../stores/store.model.js';
import { StoreIntegration } from '../stores/storeIntegration.model.js';
import { User, publicUser } from '../users/user.model.js';
import { canonicalProductKey, productKeyFromParsed } from './identity.js';
import { cleanImageUrl, cleanText, extractProductMetadata } from './metadata.js';
import { ExternalStore, PRELAUNCH_TERMINAL, PrelaunchGroup, PrelaunchMember, PrelaunchProduct, PrelaunchReport } from './prelaunch.models.js';
import { prelaunchMemberView, publicExternalStore, publicPrelaunchGroup, publicPrelaunchProduct } from './prelaunch.view.js';
import { PRELAUNCH_CONVERTING, transitionPrelaunch } from './stateMachine.js';

const DAY = 86400_000;

export const prelaunchLimits = () => ({
  minDurationDays: 1,
  maxDurationDays: config.PRELAUNCH_MAX_DURATION_DAYS,
  minTarget: 2,
  maxTarget: config.PRELAUNCH_MAX_TARGET_UNITS,
  maxUnitsPerMember: config.PRELAUNCH_MAX_UNITS_PER_MEMBER,
});

// ---------------------------------------------------------------------------------------------------
// Reading product pages (suggestions only)
// ---------------------------------------------------------------------------------------------------

/** Replaceable in tests (no network); production uses the SSRF-guarded page fetcher. */
export const pageFetcher = { fetch: fetchProductPage };

const pageCache = new Map();
const PAGE_CACHE_MS = 10 * 60_000;
export const clearPageCache = () => pageCache.clear();

async function readPage(canonicalUrl) {
  if (!config.PRELAUNCH_FETCH_PAGES) return { ok: false, reason: 'DISABLED' };
  const hit = pageCache.get(canonicalUrl);
  if (hit && Date.now() - hit.at < PAGE_CACHE_MS) return hit.value;
  let value;
  try {
    const res = await pageFetcher.fetch(canonicalUrl);
    value = res?.ok ? { ok: true, finalUrl: res.finalUrl, meta: extractProductMetadata(res.html, res.finalUrl) } : { ok: false, reason: res?.reason ?? 'UNREACHABLE' };
  } catch (err) {
    logger.debug({ err: err?.message }, 'Product page read failed');
    value = { ok: false, reason: 'UNREACHABLE' };
  }
  pageCache.set(canonicalUrl, { at: Date.now(), value });
  if (pageCache.size > 300) pageCache.delete(pageCache.keys().next().value);
  return value;
}

// ---------------------------------------------------------------------------------------------------
// Target resolution
// ---------------------------------------------------------------------------------------------------

function ownHosts() {
  const hosts = new Set(['dealmate-eg.com']);
  for (const u of [config.PUBLIC_APP_URL, config.PUBLIC_API_URL]) {
    try {
      hosts.add(normalizeHostname(new URL(u).hostname));
    } catch {
      // ignored
    }
  }
  return hosts;
}

const blockedError = () => unprocessable('PRELAUNCH_BLOCKED', 'Groups can’t be created for this link.');

/**
 * Validates a pasted link for a Pre-Launch Group. Partner stores keep using the integrated flow:
 * a domain that belongs to an eligible DealMate store is refused here.
 */
async function resolveTarget(rawUrl) {
  if (!config.PRELAUNCH_ENABLED) throw unprocessable('PRELAUNCH_DISABLED', 'Pre-Launch Groups aren’t available right now.');
  const parsed = canonicalizeDealUrl(rawUrl);
  if (parsed.path === '/' || ownHosts().has(parsed.host)) {
    throw unprocessable('NOT_A_PRODUCT_LINK', 'That link doesn’t open a single product. Open the product page and copy its link.');
  }
  const partner = await Store.findOne({ domains: parsed.host });
  if (partner) {
    const integration = await StoreIntegration.findOne({ store: partner._id });
    if (evaluateReadiness(partner, integration).eligible) {
      throw conflict('PARTNER_STORE', `${partner.name} is a DealMate partner. Start a regular group for this product.`, { storeName: partner.name });
    }
  }
  const store = await ExternalStore.findOne({ domain: parsed.host });
  if (store?.blocked) throw blockedError();
  return { parsed, store, keys: [productKeyFromParsed(parsed)] };
}

const findProduct = (keys) => PrelaunchProduct.findOne({ $or: [{ productKey: { $in: keys } }, { aliases: { $in: keys } }] });

/** Looks up the product by its URL key and, if unknown, by the page's own canonical link. */
async function locateProduct(parsed, keys) {
  let product = await findProduct(keys);
  let page = null;
  if (!product) {
    page = await readPage(parsed.canonical);
    const ck = page.ok ? canonicalProductKey(page.meta.canonicalUrl, parsed.host) : null;
    if (ck && !keys.includes(ck)) {
      keys.push(ck);
      product = await findProduct([ck]);
    }
  }
  if (product?.blocked) throw blockedError();
  return { product, page };
}

export async function activePrelaunchSummary(productKey) {
  const g = await PrelaunchGroup.findOne({ activeProductKey: productKey }).select('_id status requiredQuantity requestedQuantity expiresAt');
  if (!g) return null;
  return {
    id: String(g._id),
    status: g.status,
    joinable: g.status === 'OPEN' && g.expiresAt > new Date(),
    requiredQuantity: g.requiredQuantity,
    requestedQuantity: g.requestedQuantity,
    remainingQuantity: Math.max(0, g.requiredQuantity - g.requestedQuantity),
    expiresAt: g.expiresAt,
  };
}

async function activeGroupConflict(productKey) {
  return conflict('ACTIVE_GROUP_EXISTS', 'A Pre-Launch Group for this product is already open. Join it instead.', { group: await activePrelaunchSummary(productKey), kind: 'PRE_LAUNCH' });
}

/** Step 1 of creating a Pre-Launch Group: what DealMate knows (or could read) about the link. */
export async function previewPrelaunch(rawUrl) {
  const { parsed, store, keys } = await resolveTarget(rawUrl);
  const { product, page } = await locateProduct(parsed, keys);
  let suggestedUrl = null;
  if (page?.ok) {
    try {
      const final = canonicalizeDealUrl(page.finalUrl);
      // Short links and redirects to another site: suggest the real product link instead.
      if (final.host !== parsed.host) suggestedUrl = final.canonical;
    } catch {
      // ignored
    }
  }
  const meta = page?.ok ? page.meta : null;
  return {
    canonicalUrl: parsed.canonical,
    store: store ? publicExternalStore(store) : { domain: parsed.host, name: meta?.siteName ?? parsed.host, logoUrl: null, partnershipStatus: 'NOT_CONTACTED', isPartner: false },
    product: product ? publicPrelaunchProduct(product) : null,
    suggested: product || !meta ? null : { title: meta.title, description: meta.description, imageUrl: meta.imageUrl, expectedPrice: meta.expectedPrice },
    extraction: product ? 'EXISTING' : meta?.title ? 'EXTRACTED' : meta ? 'PARTIAL' : 'FAILED',
    suggestedUrl,
    existingGroup: product ? await activePrelaunchSummary(product.productKey) : null,
    limits: prelaunchLimits(),
  };
}

// ---------------------------------------------------------------------------------------------------
// Product details and member selections
// ---------------------------------------------------------------------------------------------------

const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeProductInput(input, page) {
  const title = cleanText(input.title, 200);
  if (!title || title.length < 2) throw badRequest('PRODUCT_DETAILS_REQUIRED', 'Add the product name so others know what this group is for.');
  const description = cleanText(input.description, 1000);
  let imageUrl = null;
  if (input.imageUrl) {
    imageUrl = cleanImageUrl(input.imageUrl);
    if (!imageUrl) throw badRequest('INVALID_IMAGE_URL', 'Use a public https image link, or leave the image empty.');
  }
  const expectedPrice = input.expectedPrice ? { amount: input.expectedPrice.amount, currency: input.expectedPrice.currency.toUpperCase() } : null;
  const options = [];
  for (const o of input.options ?? []) {
    const name = cleanText(o.name, 30);
    if (!name || RESERVED_NAMES.has(name) || options.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      throw badRequest('INVALID_OPTIONS', 'Each option needs a different name, e.g. Size or Color.');
    }
    const values = [...new Set(o.values.map((v) => cleanText(v, 40)).filter(Boolean))];
    if (!values.length) throw badRequest('INVALID_OPTIONS', `Add at least one value for ${name}.`, { option: name });
    options.push({ name, values: values.slice(0, 30) });
  }
  const notes = cleanText(input.notes, 500);

  const meta = page?.ok ? page.meta : null;
  let detailsSource = 'MANUAL';
  if (meta?.title) {
    const same =
      title === meta.title &&
      (imageUrl ?? null) === (meta.imageUrl ?? null) &&
      (description ?? null) === (meta.description ?? null) &&
      (expectedPrice?.amount ?? null) === (meta.expectedPrice?.amount ?? null);
    detailsSource = same ? 'EXTRACTED' : 'MIXED';
  }
  return { title, description, imageUrl, expectedPrice, options, notes, detailsSource };
}

/** Validates a member's requested variants against the product's options. */
function normalizeLines(options, lines) {
  const merged = new Map();
  for (const l of lines) {
    const given = l.options ?? {};
    for (const k of Object.keys(given)) {
      if (!options.some((o) => o.name === k)) throw unprocessable('INVALID_OPTION', `“${k}” isn’t an option of this product.`, { option: k });
    }
    const chosen = options.map((o) => {
      const v = Object.hasOwn(given, o.name) ? given[o.name] : undefined;
      if (!o.values.includes(v)) throw unprocessable('INVALID_OPTION', `Choose a ${o.name}.`, { option: o.name });
      return { name: o.name, value: v };
    });
    const label = chosen.map((c) => `${c.name}: ${c.value}`).join(' · ');
    const prev = merged.get(label);
    merged.set(label, { options: chosen, label, quantity: (prev?.quantity ?? 0) + l.quantity });
  }
  const out = [...merged.values()];
  const quantity = out.reduce((s, l) => s + l.quantity, 0);
  if (quantity < 1) throw unprocessable('NOTHING_SELECTED', 'Choose how many you want.');
  if (quantity > config.PRELAUNCH_MAX_UNITS_PER_MEMBER) {
    throw unprocessable('TOO_MANY_UNITS', `You can request up to ${config.PRELAUNCH_MAX_UNITS_PER_MEMBER} items per person.`, { max: config.PRELAUNCH_MAX_UNITS_PER_MEMBER });
  }
  return { lines: out, quantity };
}

async function upsertExternalStore(domain, page) {
  const name = (page?.ok && page.meta.siteName) || domain;
  try {
    return await ExternalStore.findOneAndUpdate({ domain }, { $setOnInsert: { domain, name, partnershipStatus: 'NOT_CONTACTED' } }, { upsert: true, returnDocument: 'after' });
  } catch (err) {
    if (err?.code === 11000) return ExternalStore.findOne({ domain });
    throw err;
  }
}

async function createProduct(store, parsed, keys, details, rawUrl) {
  try {
    return await PrelaunchProduct.create({
      externalStore: store._id,
      productKey: keys.at(-1),
      aliases: [...new Set(keys)],
      originalUrl: String(rawUrl).trim().slice(0, 2048),
      canonicalUrl: parsed.canonical,
      ...details,
      expectedPrice: details.expectedPrice ?? undefined,
    });
  } catch (err) {
    // Someone submitted the same product at the same moment: use theirs.
    if (err?.code === 11000) return findProduct(keys);
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------------------------------

export async function createPrelaunchGroup(user, input) {
  const { parsed, keys } = await resolveTarget(input.url);
  const located = await locateProduct(parsed, keys);
  let product = located.product;

  const limits = prelaunchLimits();
  if (input.durationDays < limits.minDurationDays || input.durationDays > limits.maxDurationDays) {
    throw badRequest('INVALID_DURATION_DAYS', `Choose between ${limits.minDurationDays} and ${limits.maxDurationDays} days.`, { min: limits.minDurationDays, max: limits.maxDurationDays });
  }
  if (input.targetQuantity < limits.minTarget || input.targetQuantity > limits.maxTarget) {
    throw badRequest('INVALID_TARGET', `Choose a target between ${limits.minTarget} and ${limits.maxTarget} items.`, { min: limits.minTarget, max: limits.maxTarget });
  }

  // Details typed (or corrected) by the customer apply only to a product nobody submitted before.
  const details = product ? null : sanitizeProductInput(input.product ?? {}, located.page);
  const { lines, quantity } = normalizeLines(product ? product.options : details.options, input.lines);
  if (quantity >= input.targetQuantity) throw unprocessable('TARGET_TOO_LOW', 'Set a target above your own quantity so others can join.');

  if (product && (await PrelaunchGroup.exists({ activeProductKey: product.productKey }))) throw await activeGroupConflict(product.productKey);

  const store = await upsertExternalStore(parsed.host, located.page);
  if (store.blocked) throw blockedError();
  if (!product) {
    product = await createProduct(store, parsed, keys, details, input.url);
    if (product.blocked) throw blockedError();
  } else if (!product.aliases.includes(keys[0])) {
    await PrelaunchProduct.updateOne({ _id: product._id }, { $addToSet: { aliases: keys[0] } });
  }

  const now = new Date();
  let group;
  try {
    group = await withTransaction(async (session) => {
      const [g] = await PrelaunchGroup.create(
        [
          {
            externalStore: store._id,
            product: product._id,
            productKey: product.productKey,
            activeProductKey: product.productKey,
            creator: user._id,
            status: 'OPEN',
            requiredQuantity: input.targetQuantity,
            requestedQuantity: quantity,
            confirmedQuantity: 0,
            memberCount: 1,
            expiresAt: new Date(now.getTime() + input.durationDays * DAY),
            snapshot: { title: product.title, imageUrl: product.imageUrl, storeName: store.name, storeDomain: store.domain },
            searchText: [product.title, store.name, store.domain].filter(Boolean).join(' ').toLowerCase(),
            statusHistory: [{ status: 'OPEN', at: now, actorType: 'user' }],
          },
        ],
        { session },
      );
      await PrelaunchMember.create(
        [{ group: g._id, externalStore: store._id, product: product._id, user: user._id, role: 'CREATOR', status: 'ACTIVE', lines, quantity, note: cleanText(input.note, 300) ?? undefined }],
        { session },
      );
      await audit({ actorType: 'user', actor: user._id, action: 'prelaunch.create', entityType: 'PrelaunchGroup', entityId: g._id, to: 'OPEN', metadata: { store: store.domain, target: input.targetQuantity } }, session);
      return g;
    });
  } catch (err) {
    if (err?.code === 11000 && String(err.message).includes('activeProductKey')) throw await activeGroupConflict(product.productKey);
    throw err;
  }

  await notify(user._id, {
    type: 'PRELAUNCH_CREATED',
    params: { productTitle: product.title, remaining: group.requiredQuantity - group.requestedQuantity },
    title: 'Your Pre-Launch Group is live',
    body: `${product.title}: share it so the store sees real demand. No payment is needed.`,
    link: `/prelaunch/${group._id}`,
    dedupeKey: `prelaunch-created:${group._id}`,
  });
  return getPrelaunchDetail(group._id, user);
}

// ---------------------------------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------------------------------

async function hydrate(groups) {
  const [stores, products, users] = await Promise.all([
    ExternalStore.find({ _id: { $in: [...new Set(groups.map((g) => String(g.externalStore)))] } }),
    PrelaunchProduct.find({ _id: { $in: [...new Set(groups.map((g) => String(g.product)))] } }),
    User.find({ _id: { $in: [...new Set(groups.map((g) => String(g.creator)))] } }).select('displayName avatarPath'),
  ]);
  const by = (list) => new Map(list.map((d) => [String(d._id), d]));
  const s = by(stores);
  const p = by(products);
  const u = by(users);
  return groups.map((g) => publicPrelaunchGroup(g, { store: s.get(String(g.externalStore)), product: p.get(String(g.product)), creator: u.get(String(g.creator)) }));
}

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function listPrelaunchFeed({ search, store, cursor, limit = 12 }) {
  const filter = { status: 'OPEN', expiresAt: { $gt: new Date() } };
  if (search) filter.searchText = { $regex: escapeRegex(search.toLowerCase()) };
  if (store) {
    const s = await ExternalStore.findOne({ domain: store }).select('_id');
    if (!s) return { groups: [], nextCursor: null };
    filter.externalStore = s._id;
  }
  if (cursor) {
    const [ts, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const at = new Date(Number(ts));
    if (!Number.isNaN(at.getTime()) && /^[a-f\d]{24}$/i.test(id ?? '')) filter.$or = [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: id } }];
  }
  const docs = await PrelaunchGroup.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1);
  const page = docs.slice(0, limit);
  const last = page.at(-1);
  return {
    groups: await hydrate(page),
    nextCursor: docs.length > limit && last ? Buffer.from(`${last.createdAt.getTime()}|${last._id}`).toString('base64url') : null,
  };
}

/** Units requested per variant label (aggregate, no identities). */
async function variantDemand(groupId) {
  const rows = await PrelaunchMember.aggregate([
    { $match: { group: groupId, status: 'ACTIVE' } },
    { $unwind: '$lines' },
    { $group: { _id: '$lines.label', quantity: { $sum: '$lines.quantity' } } },
    { $sort: { quantity: -1, _id: 1 } },
    { $limit: 50 },
  ]);
  return rows.map((r) => ({ label: r._id ?? '', quantity: r.quantity }));
}

export async function getPrelaunchDetail(groupId, viewer) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  const [store, product, creator, members, variants] = await Promise.all([
    ExternalStore.findById(group.externalStore),
    PrelaunchProduct.findById(group.product),
    User.findById(group.creator).select('displayName avatarPath'),
    PrelaunchMember.find({ group: group._id, status: 'ACTIVE' }).sort({ createdAt: 1 }).populate('user', 'displayName avatarPath'),
    variantDemand(group._id),
  ]);
  let viewerState = null;
  if (viewer) {
    const own = members.find((m) => String(m.user?._id) === String(viewer._id));
    viewerState = { isCreator: String(group.creator) === String(viewer._id), membership: own ? prelaunchMemberView(own) : null };
  }
  return {
    group: publicPrelaunchGroup(group, { store, product, creator }),
    // Same privacy rule as partner groups: first name + initial and the items picked. Nothing else.
    members: members.map((m) => ({ user: publicUser(m.user), role: m.role, quantity: m.quantity, items: m.lines.map((l) => ({ label: l.label ?? '', quantity: l.quantity })), joinedAt: m.createdAt })),
    variantDemand: variants,
    viewer: viewerState,
  };
}

export async function listMyPrelaunchGroups(user, { state = 'active' } = {}) {
  const memberships = await PrelaunchMember.find({ user: user._id, status: 'ACTIVE' }).sort({ createdAt: -1 }).limit(200);
  const groups = await PrelaunchGroup.find({
    _id: { $in: memberships.map((m) => m.group) },
    status: state === 'ended' ? { $in: PRELAUNCH_TERMINAL } : { $nin: PRELAUNCH_TERMINAL },
  }).sort({ updatedAt: -1 });
  const hydrated = await hydrate(groups);
  const byGroup = new Map(memberships.map((m) => [String(m.group), m]));
  return hydrated.map((g) => ({ ...g, membership: prelaunchMemberView(byGroup.get(g.id)) }));
}

// ---------------------------------------------------------------------------------------------------
// Join / leave / cancel
// ---------------------------------------------------------------------------------------------------

const notOpen = () => conflict('GROUP_NOT_OPEN', 'This group isn’t taking new members anymore.');

export async function joinPrelaunchGroup(user, groupId, { lines: rawLines, note }) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  if (group.status !== 'OPEN' || group.expiresAt <= new Date()) throw notOpen();
  const [product, store] = await Promise.all([PrelaunchProduct.findById(group.product), ExternalStore.findById(group.externalStore)]);
  if (product?.blocked || store?.blocked) throw blockedError();
  if (await PrelaunchMember.exists({ group: group._id, user: user._id, status: 'ACTIVE' })) throw conflict('ALREADY_MEMBER', 'You’re already in this group.');
  const { lines, quantity } = normalizeLines(product.options, rawLines);

  let completed = false;
  let updated;
  try {
    updated = await withTransaction(async (session) => {
      // Guarded, single-document increment: never more units than the target (no overfilling).
      let g = await PrelaunchGroup.findOneAndUpdate(
        { _id: group._id, status: 'OPEN', expiresAt: { $gt: new Date() }, $expr: { $lte: [{ $add: ['$requestedQuantity', quantity] }, '$requiredQuantity'] } },
        { $inc: { requestedQuantity: quantity, memberCount: 1 } },
        { returnDocument: 'after', session },
      );
      if (!g) {
        const fresh = await PrelaunchGroup.findById(group._id).session(session);
        if (fresh.status !== 'OPEN' || fresh.expiresAt <= new Date()) throw notOpen();
        const left = fresh.requiredQuantity - fresh.requestedQuantity;
        throw conflict('NOT_ENOUGH_SPOTS', `Only ${left} left in this group.`, { count: left });
      }
      await PrelaunchMember.create(
        [{ group: g._id, externalStore: g.externalStore, product: g.product, user: user._id, role: 'MEMBER', status: 'ACTIVE', lines, quantity, note: cleanText(note, 300) ?? undefined }],
        { session },
      );
      await audit({ actorType: 'user', actor: user._id, action: 'prelaunch.join', entityType: 'PrelaunchGroup', entityId: g._id, metadata: { quantity } }, session);
      if (g.requestedQuantity === g.requiredQuantity) {
        g = await transitionPrelaunch(g._id, 'OPEN', 'COMPLETED', { reason: 'The requested-units target was reached.', session });
        completed = true;
      }
      return g;
    });
  } catch (err) {
    if (err?.code === 11000) throw conflict('ALREADY_MEMBER', 'You’re already in this group.');
    throw err;
  }

  if (String(updated.creator) !== String(user._id)) {
    await notify(updated.creator, {
      type: 'PRELAUNCH_JOINED',
      params: { productTitle: updated.snapshot?.title, name: publicUser(user).name, quantity },
      title: 'Someone joined your Pre-Launch Group',
      body: `${publicUser(user).name} asked for ${quantity} in ${updated.snapshot?.title}.`,
      link: `/prelaunch/${updated._id}`,
      dedupeKey: `prelaunch-joined:${updated._id}:${user._id}:${updated.requestedQuantity}`,
    });
  }
  if (completed) await onCompleted(updated);
  return getPrelaunchDetail(updated._id, user);
}

async function memberIds(groupId) {
  return (await PrelaunchMember.find({ group: groupId, status: 'ACTIVE' }).select('user')).map((m) => m.user);
}

async function onCompleted(group) {
  await notifyMany(await memberIds(group._id), {
    type: 'PRELAUNCH_COMPLETED',
    params: { productTitle: group.snapshot?.title, quantity: group.requiredQuantity, storeName: group.snapshot?.storeName },
    title: 'Your Pre-Launch Group reached its target',
    body: `${group.snapshot?.title}: ${group.requiredQuantity} items requested. This is interest, not an order — nothing was charged. DealMate will use it to invite ${group.snapshot?.storeName} to partner.`,
    link: `/prelaunch/${group._id}`,
    dedupeKey: `prelaunch-completed:${group._id}`,
  });
  // If the store's partnership already moved on, the group follows right away.
  const store = await ExternalStore.findById(group.externalStore);
  if (store) await syncGroupWithStore(group, store);
}

export async function leavePrelaunchGroup(user, groupId) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  if (group.status !== 'OPEN') throw conflict('GROUP_LOCKED', 'You can only leave while the group is still open.');
  if (String(group.creator) === String(user._id)) throw conflict('CREATOR_CANNOT_LEAVE', 'You started this group. Cancel the group instead.');
  await withTransaction(async (session) => {
    const m = await PrelaunchMember.findOneAndUpdate({ group: group._id, user: user._id, status: 'ACTIVE' }, { $set: { status: 'LEFT', leftAt: new Date() } }, { returnDocument: 'after', session });
    if (!m) throw notFound('Membership');
    const g = await PrelaunchGroup.findOneAndUpdate(
      { _id: group._id, status: 'OPEN', requestedQuantity: { $gte: m.quantity }, memberCount: { $gte: 1 } },
      { $inc: { requestedQuantity: -m.quantity, memberCount: -1 } },
      { session },
    );
    if (!g) throw conflict('GROUP_LOCKED', 'You can only leave while the group is still open.');
    await audit({ actorType: 'user', actor: user._id, action: 'prelaunch.leave', entityType: 'PrelaunchGroup', entityId: group._id }, session);
  });
  return getPrelaunchDetail(group._id, user);
}

/** Closes a group (creator or operations). Nothing to refund: nobody was charged. */
export async function closePrelaunchGroup(group, to, { actorType = 'system', actor, reason, reasonCode }) {
  let closed;
  try {
    closed = await transitionPrelaunch(group._id, group.status, to, { actorType, actor, reason });
  } catch (err) {
    if (err?.code === 'STALE_GROUP_STATE') return null;
    throw err;
  }
  await notifyMany(
    (await memberIds(group._id)).filter((u) => !actor || String(u) !== String(actor)),
    {
      type: 'PRELAUNCH_CLOSED',
      params: { productTitle: group.snapshot?.title, status: to, reason: reasonCode ?? null },
      title: to === 'EXPIRED' ? 'Pre-Launch Group ended' : 'Pre-Launch Group cancelled',
      body: `${group.snapshot?.title}: ${to === 'EXPIRED' ? 'the group ended before reaching its target' : 'the group was cancelled'}. Nothing was charged.`,
      link: `/prelaunch/${group._id}`,
      dedupeKey: `prelaunch-${to.toLowerCase()}:${group._id}`,
    },
  );
  return closed;
}

export async function cancelPrelaunchByCreator(user, groupId) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  if (String(group.creator) !== String(user._id)) throw forbidden('Only the person who started this group can cancel it.');
  if (group.status !== 'OPEN') throw conflict('GROUP_LOCKED', 'This group can no longer be cancelled.');
  await closePrelaunchGroup(group, 'CANCELLED', { actorType: 'user', actor: user._id, reason: 'Cancelled by the group creator.', reasonCode: 'CREATOR_CANCELLED' });
  return getPrelaunchDetail(group._id, user);
}

export async function expirePrelaunchGroups({ now = new Date() } = {}) {
  const due = await PrelaunchGroup.find({ status: 'OPEN', expiresAt: { $lte: now } }).limit(100);
  for (const g of due) await closePrelaunchGroup(g, 'EXPIRED', { reason: 'The group didn’t reach its target before its deadline.', reasonCode: 'EXPIRED' });
  return due.length;
}

// ---------------------------------------------------------------------------------------------------
// Partnership-driven status (no purchase is ever started here)
// ---------------------------------------------------------------------------------------------------

/** Where a reached-target group should be, given its store's partnership status. */
function targetStatusFor(store) {
  switch (store.partnershipStatus) {
    case 'CONTACTED':
      return 'STORE_OUTREACH';
    case 'IN_NEGOTIATION':
    case 'APPROVED':
    case 'INTEGRATION_PENDING':
      return 'PARTNERSHIP_PENDING';
    case 'ACTIVE_PARTNER':
      return 'PARTNER_APPROVED';
    default:
      return null;
  }
}

const STATUS_COPY = {
  STORE_OUTREACH: { title: 'DealMate contacted the store', body: (g) => `${g.snapshot?.title}: we shared your group’s demand with ${g.snapshot?.storeName}.` },
  PARTNERSHIP_PENDING: { title: 'Partnership in progress', body: (g) => `${g.snapshot?.title}: DealMate is working with ${g.snapshot?.storeName} on a partnership. No order has been placed.` },
  PARTNER_APPROVED: { title: 'The store partnered with DealMate', body: (g) => `${g.snapshot?.title}: ${g.snapshot?.storeName} is now a DealMate partner. We’ll re-check the product and price before anything else happens.` },
};

/**
 * Moves a reached-target group to match its store's partnership status. Groups being converted fall
 * back to PARTNERSHIP_PENDING (and lose any final offer) if the store stops being an active partner.
 */
export async function syncGroupWithStore(group, store, { actor } = {}) {
  const actorType = actor ? 'admin' : 'system';
  let to = null;
  if (PRELAUNCH_CONVERTING.includes(group.status)) {
    if (store.partnershipStatus !== 'ACTIVE_PARTNER') to = 'PARTNERSHIP_PENDING';
  } else if (['COMPLETED', 'STORE_OUTREACH', 'PARTNERSHIP_PENDING'].includes(group.status)) {
    const target = targetStatusFor(store);
    if (target && target !== group.status && !(group.status === 'PARTNERSHIP_PENDING' && target === 'STORE_OUTREACH')) to = target;
  }
  if (!to) return group;
  let moved;
  try {
    moved = await transitionPrelaunch(group._id, group.status, to, {
      actorType,
      actor,
      reason: `Store partnership: ${store.partnershipStatus}.`,
      set: to === 'PARTNERSHIP_PENDING' && PRELAUNCH_CONVERTING.includes(group.status) ? { confirmedQuantity: 0, blockedReason: null } : {},
      unset: to === 'PARTNERSHIP_PENDING' && PRELAUNCH_CONVERTING.includes(group.status) ? { finalOffer: 1 } : {},
    });
  } catch (err) {
    if (['STALE_GROUP_STATE', 'INVALID_TRANSITION'].includes(err?.code)) return group;
    throw err;
  }
  if (to === 'PARTNERSHIP_PENDING' && PRELAUNCH_CONVERTING.includes(group.status)) {
    await PrelaunchMember.updateMany({ group: group._id, status: 'ACTIVE' }, { $set: { 'decision.status': 'PENDING' }, $unset: { 'decision.at': 1 } });
  }
  const copy = STATUS_COPY[to];
  await notifyMany(await memberIds(group._id), {
    type: 'PRELAUNCH_STATUS',
    params: { productTitle: group.snapshot?.title, storeName: group.snapshot?.storeName, status: to },
    title: copy.title,
    body: copy.body(group),
    link: `/prelaunch/${group._id}`,
    dedupeKey: `prelaunch-status:${group._id}:${to}:${moved.statusHistory.length}`,
  });
  return moved;
}

// ---------------------------------------------------------------------------------------------------
// Member decision on the final offer, reports
// ---------------------------------------------------------------------------------------------------

/**
 * A member explicitly accepts or declines the final terms. Accepting does NOT buy anything: it
 * records consent and returns the partner product link, where the member joins through the normal
 * partner flow (variant, address, holds, and payment only once the partner group fills).
 */
export async function decideFinalOffer(user, groupId, { decision }) {
  const group = await PrelaunchGroup.findById(groupId);
  if (!group) throw notFound('Group');
  if (group.status !== 'READY_FOR_CONFIRMATION' || !group.finalOffer?.revalidatedAt) {
    throw conflict('FINAL_OFFER_NOT_OPEN', 'There’s no final offer to answer for this group yet.');
  }
  const next = decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED';
  await withTransaction(async (session) => {
    const before = await PrelaunchMember.findOneAndUpdate(
      { group: group._id, user: user._id, status: 'ACTIVE', 'decision.status': { $ne: next } },
      { $set: { 'decision.status': next, 'decision.at': new Date() } },
      { session },
    );
    if (!before) {
      if (!(await PrelaunchMember.exists({ group: group._id, user: user._id, status: 'ACTIVE' }).session(session))) throw notFound('Membership');
      return; // same answer again: nothing changes
    }
    const delta = (next === 'ACCEPTED' ? 1 : 0) * before.quantity - (before.decision?.status === 'ACCEPTED' ? before.quantity : 0);
    if (delta) {
      const g = await PrelaunchGroup.findOneAndUpdate({ _id: group._id, status: 'READY_FOR_CONFIRMATION' }, { $inc: { confirmedQuantity: delta } }, { session });
      if (!g) throw conflict('FINAL_OFFER_NOT_OPEN', 'There’s no final offer to answer for this group yet.');
    }
    await audit({ actorType: 'user', actor: user._id, action: 'prelaunch.final_offer_decision', entityType: 'PrelaunchGroup', entityId: group._id, to: next }, session);
  });
  const detail = await getPrelaunchDetail(group._id, user);
  return { ...detail, next: next === 'ACCEPTED' ? { partnerProductUrl: group.finalOffer.partnerProductUrl } : null };
}

export async function reportPrelaunch(user, groupId, { reason, details }) {
  const group = await PrelaunchGroup.findById(groupId).select('product');
  if (!group) throw notFound('Group');
  try {
    await PrelaunchReport.create({ product: group.product, group: group._id, user: user._id, reason, details: cleanText(details, 300) ?? undefined });
  } catch (err) {
    if (err?.code === 11000) return { reported: true, duplicate: true };
    throw err;
  }
  await PrelaunchProduct.updateOne({ _id: group.product }, { $inc: { reportCount: 1 } });
  return { reported: true };
}

