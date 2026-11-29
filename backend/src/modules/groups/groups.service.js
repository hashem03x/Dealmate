import { config } from '../../config/env.js';
import { withTransaction } from '../../config/db.js';
import { logger } from '../../config/logger.js';
import { AppError, badRequest, conflict, notFound, unprocessable } from '../../utils/errors.js';
import { canonicalizeDealUrl } from '../../utils/url.js';
import { audit } from '../audit/audit.js';
import { fetchAuthoritativeDeal, integrationErrorToAppError, loadEligibleStore } from '../deals/deals.service.js';
import { allocateMemberShare, AllocationError, quantitiesByComponent } from '../deals/pricing.js';
import { StoreDeal } from '../deals/storeDeal.model.js';
import { notify, notifyMany } from '../notifications/notifications.service.js';
import { emitToGroup } from '../notifications/realtime.js';
import { GroupReservation } from '../reservations/reservation.model.js';
import { Store } from '../stores/store.model.js';
import { UserAddress } from '../users/address.model.js';
import { User, publicUser } from '../users/user.model.js';
import { GroupActivity } from './groupActivity.model.js';
import { moveUnits } from './groupCounters.js';
import { GroupMember } from './groupMember.model.js';
import { GroupPost } from './groupPost.model.js';
import { hydrateGroups, memberSummary, publicGroup, reservationSummary, STATUS_GROUPS } from './groups.view.js';
import { transitionGroup } from './stateMachine.js';

const HOUR = 3600_000;

function variantInfoMap(variants) {
  return new Map(variants.map((v) => [v.id, { title: v.title, options: v.options }]));
}

function allocationOrThrow(offer, selection, variants) {
  try {
    return allocateMemberShare(offer, selection, variantInfoMap(variants));
  } catch (err) {
    if (err instanceof AllocationError) throw unprocessable(err.code, err.message, err.params);
    throw err;
  }
}

async function ownedAddress(userId, addressId) {
  const address = await UserAddress.findOne({ _id: addressId, user: userId, deletedAt: null });
  if (!address) throw badRequest('ADDRESS_REQUIRED', 'Choose one of your saved shipping addresses.');
  return address;
}

/** Units of each variant already committed in this group (confirmed members + live holds). */
async function committedByVariant(groupId, session) {
  const [members, holds] = await Promise.all([
    GroupMember.find({ group: groupId, status: 'ACTIVE' }).select('lines').session(session ?? null),
    GroupReservation.find({ group: groupId, status: 'HELD' }).select('lines').session(session ?? null),
  ]);
  const out = new Map();
  for (const doc of [...members, ...holds]) for (const l of doc.lines) out.set(l.variantId, (out.get(l.variantId) ?? 0) + l.quantity);
  return out;
}

function assertStock(product, lines, alreadyCommitted = new Map()) {
  const byId = new Map(product.variants.map((v) => [v.id, v]));
  for (const l of lines) {
    const v = byId.get(l.variantId);
    if (!v || !v.available) throw unprocessable('VARIANT_UNAVAILABLE', `${l.variantTitle ?? 'That option'} is sold out at the store.`, { variant: l.variantTitle ?? null });
    if (v.inventory !== null && v.inventory !== undefined) {
      const need = l.quantity + (alreadyCommitted.get(l.variantId) ?? 0);
      if (need > v.inventory) {
        throw unprocessable('INSUFFICIENT_STOCK', `Only ${Math.max(0, v.inventory - (alreadyCommitted.get(l.variantId) ?? 0))} left of ${v.title} at the store.`, { variant: v.title, count: Math.max(0, v.inventory - (alreadyCommitted.get(l.variantId) ?? 0)) });
      }
    }
  }
}

/**
 * The group currently holding the deal lock, if any. A group keeps the lock from OPEN until its
 * purchase is resolved (see stateMachine.js), so it may be recruiting (joinable) or completing.
 */
export async function findActiveGroupSummary(dealKey) {
  const g = await GroupPost.findOne({ activeDealKey: dealKey }).select('_id status requiredQuantity confirmedQuantity reservedQuantity expiresAt');
  if (!g) return null;
  return {
    id: String(g._id),
    status: g.status,
    joinable: g.status === 'OPEN',
    requiredQuantity: g.requiredQuantity,
    confirmedQuantity: g.confirmedQuantity,
    remainingQuantity: g.requiredQuantity - g.confirmedQuantity - g.reservedQuantity,
    expiresAt: g.expiresAt,
  };
}

async function activeGroupConflict(dealKey) {
  const existing = await findActiveGroupSummary(dealKey);
  if (existing && !existing.joinable) {
    return conflict('DEAL_IN_PROGRESS', 'A group for this deal is completing its purchase. You can start a new one once it’s done.', { group: existing });
  }
  return conflict('ACTIVE_GROUP_EXISTS', 'A group for this deal is already open. Join it instead.', { group: existing });
}

// ---------------------------------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------------------------------

/**
 * @param {object} user
 * @param {{ url: string, externalOfferId: string, offerFingerprint: string, selection: any[], durationHours: number, shippingAddressId: string }} input
 */
export async function createGroup(user, input) {
  const parsed = canonicalizeDealUrl(input.url);
  const store = await Store.findOne({ domains: parsed.host });
  // Rejection happens before anything is written: no draft, no reservation, no payment.
  const eligible = await loadEligibleStore(store ?? null);
  const { adapter, ctx } = eligible;

  const match = adapter.matchProductUrl(parsed);
  if (!match) throw unprocessable('NOT_A_PRODUCT_LINK', 'That link doesn’t open a single product.');
  let productId;
  try {
    productId = await adapter.resolveProductUrl(ctx, match);
  } catch (err) {
    throw integrationErrorToAppError(err, eligible.store.name);
  }
  if (!productId) throw new AppError(404, 'PRODUCT_NOT_FOUND', `We couldn’t find that product at ${eligible.store.name}.`, { storeName: eligible.store.name });

  // Revalidate deal identity and pricing against the store right before creating.
  const { product, offers } = await fetchAuthoritativeDeal(eligible, productId);
  const found = offers.find((o) => o.offer.externalOfferId === input.externalOfferId);
  if (!found) throw unprocessable('OFFER_NOT_FOUND', 'This offer is no longer available at the store.');
  if (!found.validation.eligible) {
    throw unprocessable('OFFER_NOT_ELIGIBLE', 'This offer can’t be used for a group right now.', { problems: found.validation.problems });
  }
  if (found.fingerprint !== input.offerFingerprint) {
    throw conflict('OFFER_CHANGED', 'The store just updated this offer. Review the latest prices before publishing.');
  }
  const { offer, dealKey } = found;

  if (await GroupPost.exists({ activeDealKey: dealKey })) throw await activeGroupConflict(dealKey);

  const now = Date.now();
  const hours = input.durationHours;
  if (hours < config.GROUP_MIN_DURATION_HOURS || hours > config.GROUP_MAX_DURATION_HOURS) {
    throw badRequest('INVALID_DURATION', `Choose between ${config.GROUP_MIN_DURATION_HOURS} and ${config.GROUP_MAX_DURATION_HOURS} hours.`, { min: config.GROUP_MIN_DURATION_HOURS, max: config.GROUP_MAX_DURATION_HOURS });
  }
  let expiresAt = new Date(now + hours * HOUR);
  if (offer.endsAt && new Date(offer.endsAt) < expiresAt) {
    if (new Date(offer.endsAt).getTime() - now < config.GROUP_MIN_DURATION_HOURS * HOUR) {
      throw unprocessable('OFFER_ENDING', 'This offer ends too soon to start a group.');
    }
    expiresAt = new Date(offer.endsAt);
  }

  const address = await ownedAddress(user._id, input.shippingAddressId);
  const share = allocationOrThrow(offer, input.selection, product.variants);
  const perComponent = quantitiesByComponent(share.lines);
  for (const c of offer.components) {
    if ((perComponent[c.key] ?? 0) > c.quantity) {
      throw unprocessable('EXCEEDS_BUNDLE', `This bundle includes only ${c.quantity} × ${c.title}.`, { quantity: c.quantity, item: c.title });
    }
  }
  const requiredQuantity = offer.components.reduce((s, c) => s + c.quantity, 0);
  if (share.quantity >= requiredQuantity) {
    throw unprocessable('NOTHING_TO_SHARE', 'Leave at least one item for others to join — otherwise you can buy this bundle directly.');
  }
  assertStock(product, share.lines);

  const storeDeal = await StoreDeal.findOne({ dealKey }).select('_id');
  const category = product.category ?? null;

  let group;
  try {
    group = await withTransaction(async (session) => {
      const [g] = await GroupPost.create(
        [
          {
            store: eligible.store._id,
            storeDeal: storeDeal?._id,
            dealKey,
            activeDealKey: dealKey,
            creator: user._id,
            status: 'OPEN',
            product: {
              externalProductId: product.id,
              title: product.title,
              description: product.description?.slice(0, 2000),
              category,
              images: product.images.slice(0, 8),
              url: product.url,
              variants: product.variants
                .filter((v) => offer.components.some((c) => c.variantIds.includes(v.id)))
                .map((v) => ({ id: v.id, title: v.title, options: v.options, price: v.price, imageUrl: v.imageUrl })),
            },
            offer: {
              externalOfferId: offer.externalOfferId,
              title: offer.title,
              description: offer.description,
              conditions: offer.conditions ?? [],
              currency: offer.currency,
              bundlePrice: offer.bundlePrice,
              taxesIncluded: offer.taxesIncluded,
              memberFees: offer.memberFees ?? [],
              maxUnitsPerMember: offer.maxUnitsPerMember ?? undefined,
              endsAt: offer.endsAt ? new Date(offer.endsAt) : undefined,
            },
            offerFingerprint: found.fingerprint,
            components: offer.components.map((c) => ({
              key: c.key,
              title: c.title,
              requiredQuantity: c.quantity,
              unitAmount: c.unitAmount,
              variantIds: c.variantIds,
              openQuantity: c.quantity - (perComponent[c.key] ?? 0),
              reservedQuantity: 0,
              confirmedQuantity: perComponent[c.key] ?? 0,
            })),
            requiredQuantity,
            reservedQuantity: 0,
            confirmedQuantity: share.quantity,
            memberCount: 1,
            expiresAt,
            storeName: eligible.store.name,
            searchText: [product.title, eligible.store.name, category, offer.title].filter(Boolean).join(' ').toLowerCase(),
          },
        ],
        { session },
      );
      await GroupMember.create(
        [
          {
            group: g._id,
            user: user._id,
            role: 'CREATOR',
            status: 'ACTIVE',
            lines: share.lines,
            quantity: share.quantity,
            itemsAmount: share.itemsAmount,
            fees: share.fees,
            feesAmount: share.feesAmount,
            totalAmount: share.totalAmount,
            currency: share.currency,
            shippingAddressId: address._id,
            shippingAddress: address.snapshot(),
            confirmedAt: new Date(),
          },
        ],
        { session },
      );
      await GroupActivity.create([{ group: g._id, type: 'CREATED', actor: user._id, quantity: share.quantity }], { session });
      await audit({ actorType: 'user', actor: user._id, action: 'group.create', entityType: 'GroupPost', entityId: g._id, to: 'OPEN', metadata: { dealKey } }, session);
      return g;
    });
  } catch (err) {
    // Concurrent creation for the same deal: the unique partial index on activeDealKey wins.
    if (err?.code === 11000 && String(err.message).includes('activeDealKey')) throw await activeGroupConflict(dealKey);
    throw err;
  }

  await notify(user._id, {
    type: 'GROUP_CREATED',
    params: { productTitle: group.product.title, remaining: group.requiredQuantity - group.confirmedQuantity },
    title: 'Your group is live',
    body: `${group.product.title}: ${group.requiredQuantity - group.confirmedQuantity} more to go.`,
    link: `/groups/${group._id}`,
    dedupeKey: `group-created:${group._id}`,
  });
  return getGroupDetail(group._id, user);
}

// ---------------------------------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------------------------------

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function listFeed({ search, category, store, status = 'open', cursor, limit = 12 }) {
  const filter = { status: { $in: STATUS_GROUPS[status] ?? STATUS_GROUPS.open } };
  if (search) filter.searchText = { $regex: escapeRegex(search.toLowerCase()) };
  if (category) filter['product.category'] = category;
  if (store) {
    // Public store page: groups of one verified store, by its public slug.
    const s = await Store.findOne({ slug: store, verificationStatus: 'VERIFIED' }).select('_id');
    if (!s) return { groups: [], nextCursor: null };
    filter.store = s._id;
  }
  if (cursor) {
    const [ts, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const at = new Date(Number(ts));
    if (!Number.isNaN(at.getTime()) && /^[a-f\d]{24}$/i.test(id ?? '')) {
      filter.$or = [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: id } }];
    }
  }
  const docs = await GroupPost.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1);
  const page = docs.slice(0, limit);
  const last = page[page.length - 1];
  return {
    groups: await hydrateGroups(page),
    nextCursor: docs.length > limit && last ? Buffer.from(`${last.createdAt.getTime()}|${last._id}`).toString('base64url') : null,
  };
}

export async function listCategories() {
  const cats = await GroupPost.distinct('product.category', { status: 'OPEN', 'product.category': { $type: 'string' } });
  return cats.sort((a, b) => a.localeCompare(b));
}

export async function getGroupDetail(groupId, viewer) {
  const group = await GroupPost.findById(groupId);
  if (!group) throw notFound('Group');
  const [store, creator, members, activity] = await Promise.all([
    Store.findById(group.store),
    User.findById(group.creator).select('displayName avatarPath'),
    GroupMember.find({ group: group._id, status: 'ACTIVE' }).sort({ createdAt: 1 }).populate('user', 'displayName avatarPath'),
    GroupActivity.find({ group: group._id }).sort({ createdAt: -1 }).limit(30).populate('actor', 'displayName avatarPath'),
  ]);

  let viewerState = null;
  if (viewer) {
    const own = members.find((m) => String(m.user._id) === String(viewer._id));
    const hold = await GroupReservation.findOne({ group: group._id, user: viewer._id, status: 'HELD', expiresAt: { $gt: new Date() } });
    viewerState = {
      isCreator: String(group.creator) === String(viewer._id),
      membership: own ? memberSummary(own) : null,
      reservation: hold ? reservationSummary(hold) : null,
    };
  }

  return {
    group: publicGroup(group, { store, creator }),
    // Privacy: members are shown by first name + initial with the items they picked. No addresses,
    // contact details or payment information of other members are ever included.
    members: members.map((m) => ({
      user: publicUser(m.user),
      role: m.role,
      quantity: m.quantity,
      items: m.lines.map((l) => ({ componentTitle: l.componentTitle ?? null, variantTitle: l.variantTitle ?? null, quantity: l.quantity })),
      joinedAt: m.confirmedAt ?? m.createdAt,
    })),
    activity: activity.map((a) => ({
      id: String(a._id),
      type: a.type,
      actor: publicUser(a.actor),
      quantity: a.quantity ?? null,
      status: a.status ?? null,
      message: a.message ?? null,
      createdAt: a.createdAt,
    })),
    viewer: viewerState,
  };
}

export async function listMyGroups(user, { role = 'all', state = 'active' }) {
  const memberships = await GroupMember.find({
    user: user._id,
    ...(role === 'created' ? { role: 'CREATOR' } : role === 'joined' ? { role: 'MEMBER' } : {}),
    status: { $in: ['ACTIVE', 'CANCELLED'] },
  }).sort({ createdAt: -1 });
  const ids = memberships.map((m) => m.group);
  const terminal = ['COMPLETED', 'EXPIRED', 'CANCELLED', 'REJECTED', 'REFUNDED'];
  const groups = await GroupPost.find({
    _id: { $in: ids },
    status: state === 'ended' ? { $in: terminal } : { $nin: terminal },
  }).sort({ updatedAt: -1 });
  const hydrated = await hydrateGroups(groups);
  const byGroup = new Map(memberships.map((m) => [String(m.group), m]));
  return hydrated.map((g) => ({ ...g, membership: memberSummary(byGroup.get(g.id)) }));
}

// ---------------------------------------------------------------------------------------------------
// Join: hold → confirm
// ---------------------------------------------------------------------------------------------------

async function loadOpenGroup(groupId) {
  const group = await GroupPost.findById(groupId);
  if (!group) throw notFound('Group');
  if (group.status !== 'OPEN' || group.expiresAt <= new Date()) {
    throw conflict('GROUP_NOT_OPEN', 'This group isn’t taking new members anymore.');
  }
  return group;
}

/** Problems that are temporary (stock moves) and must not close a group by themselves. */
const TRANSIENT_OFFER_PROBLEMS = new Set(['OUT_OF_STOCK']);

/**
 * Classifies the live offer against the group's snapshot:
 *   'ok'        – same offer, same prices, eligible
 *   'changed'   – offer removed, disabled, ended, or its prices/structure changed (fingerprint differs)
 *   'low_stock' – same offer and prices, but the store is temporarily short on stock
 */
export function classifyOffer(group, found) {
  if (!found || found.fingerprint !== group.offerFingerprint) return 'changed';
  if (found.validation.eligible) return 'ok';
  const structural = found.validation.problems.filter((p) => !TRANSIENT_OFFER_PROBLEMS.has(p.code));
  return structural.length ? 'changed' : 'low_stock';
}

/** Closes an OPEN group whose offer changed. The group keeps its own offer snapshot for audit. */
export async function rejectChangedOffer(group, found) {
  await audit({
    actorType: 'system',
    action: 'group.offer_changed',
    entityType: 'GroupPost',
    entityId: group._id,
    metadata: {
      snapshotFingerprint: group.offerFingerprint,
      liveFingerprint: found?.fingerprint ?? null,
      problems: found?.validation.problems.map((p) => p.code) ?? ['OFFER_NOT_FOUND'],
    },
  });
  return closeGroup(group, 'REJECTED', {
    reason: 'The store changed or ended this offer.',
    notifyType: 'GROUP_REJECTED',
    params: { productTitle: group.product.title, reason: 'OFFER_CHANGED' },
    title: 'Group closed: the store changed the offer',
    body: `${group.product.title}: the store changed or ended this offer, so the group was closed. You weren’t charged.`,
  });
}

/**
 * Re-checks the store and offer with the integration before anyone commits to it.
 * - Offer changed → the group's price promise no longer holds: it is closed and members are notified.
 * - Stock dip     → only this join is refused (by the stock check); the group stays open.
 * - Store/network → only this join is refused; the group is untouched.
 */
export async function revalidateOpenGroup(group) {
  const eligible = await loadEligibleStore(group.store);
  const { product, offers } = await fetchAuthoritativeDeal(eligible, group.product.externalProductId);
  const found = offers.find((o) => o.offer.externalOfferId === group.offer.externalOfferId);
  if (classifyOffer(group, found) === 'changed') {
    await rejectChangedOffer(group, found);
    throw conflict('OFFER_CHANGED', 'The store changed this offer, so this group was closed. You weren’t charged.');
  }
  await GroupPost.updateOne({ _id: group._id }, { $set: { 'lifecycle.lastRevalidatedAt': new Date() } });
  return { product, eligible };
}

export async function holdUnits(user, groupId, selection) {
  const group = await loadOpenGroup(groupId);
  if (await GroupMember.exists({ group: group._id, user: user._id, status: 'ACTIVE' })) {
    throw conflict('ALREADY_MEMBER', 'You’re already in this group.');
  }
  const { product } = await revalidateOpenGroup(group);

  const snapshotOffer = {
    currency: group.offer.currency,
    memberFees: group.offer.memberFees,
    maxUnitsPerMember: group.offer.maxUnitsPerMember,
    components: group.components.map((c) => ({ key: c.key, title: c.title, unitAmount: c.unitAmount, variantIds: c.variantIds })),
  };
  const share = allocationOrThrow(snapshotOffer, selection, product.variants);
  const moves = quantitiesByComponent(share.lines);

  const reservation = await withTransaction(async (session) => {
    // Replace any previous live hold by this user on this group.
    const previous = await GroupReservation.findOneAndUpdate(
      { group: group._id, user: user._id, status: 'HELD' },
      { $set: { status: 'RELEASED', settledAt: new Date(), purgeAt: new Date(Date.now() + 7 * 86400_000) } },
      { session },
    );
    if (previous) await moveUnits(group._id, 'release', quantitiesByComponent(previous.lines), { session });

    assertStock(product, share.lines, await committedByVariant(group._id, session));

    const updated = await moveUnits(group._id, 'reserve', moves, {
      filter: { status: 'OPEN', expiresAt: { $gt: new Date() } },
      session,
    });
    if (!updated) {
      const fresh = await GroupPost.findById(group._id).session(session);
      const left = fresh.components.map((c) => `${c.openQuantity} × ${c.title}`).join(', ');
      throw conflict('NOT_ENOUGH_SPOTS', `Not enough spots left for that selection. Available now: ${left}.`, { available: fresh.components.map((c) => ({ item: c.title, open: c.openQuantity })) });
    }
    const [r] = await GroupReservation.create(
      [
        {
          group: group._id,
          user: user._id,
          status: 'HELD',
          lines: share.lines,
          quantity: share.quantity,
          quote: { itemsAmount: share.itemsAmount, fees: share.fees, feesAmount: share.feesAmount, totalAmount: share.totalAmount, currency: share.currency },
          offerFingerprint: group.offerFingerprint,
          expiresAt: new Date(Date.now() + config.RESERVATION_HOLD_MINUTES * 60_000),
        },
      ],
      { session },
    );
    return r;
  });

  await broadcastProgress(group._id);
  return reservationSummary(reservation);
}

export async function confirmReservation(user, reservationId, { shippingAddressId }) {
  const reservation = await GroupReservation.findOne({ _id: reservationId, user: user._id });
  if (!reservation) throw notFound('Reservation');
  if (reservation.status === 'CONFIRMED') throw conflict('ALREADY_CONFIRMED', 'You’ve already joined this group.');
  if (reservation.status !== 'HELD' || reservation.expiresAt <= new Date()) {
    throw new AppError(410, 'RESERVATION_EXPIRED', 'Your hold on these items expired. Pick your items again to join.');
  }
  const group = await loadOpenGroup(reservation.group);
  if (group.offerFingerprint !== reservation.offerFingerprint) throw conflict('OFFER_CHANGED', 'This offer changed. Pick your items again.');
  // Integration must still be eligible at the moment of commitment.
  await loadEligibleStore(group.store);
  const address = await ownedAddress(user._id, shippingAddressId);

  let becameFull = false;
  let updatedGroup;
  try {
    updatedGroup = await withTransaction(async (session) => {
      const r = await GroupReservation.findOneAndUpdate(
        { _id: reservation._id, status: 'HELD', expiresAt: { $gt: new Date() } },
        { $set: { status: 'CONFIRMED', settledAt: new Date(), purgeAt: new Date(Date.now() + 30 * 86400_000) } },
        { returnDocument: 'after', session },
      );
      if (!r) throw new AppError(410, 'RESERVATION_EXPIRED', 'Your hold on these items expired. Pick your items again to join.');

      let g = await moveUnits(group._id, 'confirm', quantitiesByComponent(r.lines), {
        filter: { status: 'OPEN' },
        inc: { memberCount: 1 },
        session,
      });
      if (!g) throw conflict('GROUP_NOT_OPEN', 'This group isn’t taking new members anymore.');

      await GroupMember.create(
        [
          {
            group: g._id,
            user: user._id,
            role: 'MEMBER',
            status: 'ACTIVE',
            reservation: r._id,
            lines: r.lines,
            quantity: r.quantity,
            itemsAmount: r.quote.itemsAmount,
            fees: r.quote.fees,
            feesAmount: r.quote.feesAmount,
            totalAmount: r.quote.totalAmount,
            currency: r.quote.currency,
            shippingAddressId: address._id,
            shippingAddress: address.snapshot(),
            confirmedAt: new Date(),
          },
        ],
        { session },
      );
      await GroupActivity.create([{ group: g._id, type: 'MEMBER_JOINED', actor: user._id, quantity: r.quantity }], { session });
      await audit({ actorType: 'user', actor: user._id, action: 'group.join', entityType: 'GroupPost', entityId: g._id, metadata: { quantity: r.quantity } }, session);

      // Completion is quantity based: every component's confirmed units reach the bundle requirement.
      if (g.components.every((c) => c.confirmedQuantity === c.requiredQuantity)) {
        g = await transitionGroup(g._id, 'OPEN', 'FULL', { reason: 'All items in the bundle are claimed.', session });
        becameFull = true;
      }
      return g;
    });
  } catch (err) {
    if (err?.code === 11000) throw conflict('ALREADY_MEMBER', 'You’re already in this group.');
    throw err;
  }

  if (String(updatedGroup.creator) !== String(user._id)) {
    await notify(updatedGroup.creator, {
      type: 'MEMBER_JOINED',
      params: { productTitle: updatedGroup.product.title, name: publicUser(user).name, quantity: reservation.quantity },
      title: 'Someone joined your group',
      body: `${publicUser(user).name} took ${reservation.quantity} item${reservation.quantity > 1 ? 's' : ''} in ${updatedGroup.product.title}.`,
      link: `/groups/${updatedGroup._id}`,
      dedupeKey: `joined:${reservation._id}`,
    });
  }
  if (becameFull) await announceFull(updatedGroup);
  await broadcastProgress(updatedGroup._id);
  return getGroupDetail(updatedGroup._id, user);
}

async function announceFull(group) {
  const members = await GroupMember.find({ group: group._id, status: 'ACTIVE' }).select('user');
  await notifyMany(
    members.map((m) => m.user),
    {
      type: 'GROUP_FULL',
      params: { productTitle: group.product.title, quantity: group.requiredQuantity, storeName: group.storeName },
      title: 'Your group is full',
      body: `${group.product.title} has all ${group.requiredQuantity} items claimed. We’re confirming the order with ${group.storeName}.`,
      link: `/groups/${group._id}`,
      dedupeKey: `group-full:${group._id}`,
    },
  );
}

export async function releaseReservation(user, reservationId) {
  const released = await withTransaction(async (session) => {
    const r = await GroupReservation.findOneAndUpdate(
      { _id: reservationId, user: user._id, status: 'HELD' },
      { $set: { status: 'RELEASED', settledAt: new Date(), purgeAt: new Date(Date.now() + 7 * 86400_000) } },
      { returnDocument: 'after', session },
    );
    if (!r) return null;
    await moveUnits(r.group, 'release', quantitiesByComponent(r.lines), { session });
    return r;
  });
  if (!released) throw notFound('Reservation');
  await broadcastProgress(released.group);
}

export async function leaveGroup(user, groupId) {
  const group = await GroupPost.findById(groupId);
  if (!group) throw notFound('Group');
  if (group.status !== 'OPEN') throw conflict('GROUP_LOCKED', 'You can only leave while the group is still open.');
  if (String(group.creator) === String(user._id)) {
    throw conflict('CREATOR_CANNOT_LEAVE', 'You started this group. Cancel the group instead.');
  }
  await withTransaction(async (session) => {
    const m = await GroupMember.findOneAndUpdate(
      { group: group._id, user: user._id, status: 'ACTIVE' },
      { $set: { status: 'LEFT', leftAt: new Date() } },
      { returnDocument: 'after', session },
    );
    if (!m) throw notFound('Membership');
    const g = await moveUnits(group._id, 'leave', quantitiesByComponent(m.lines), { filter: { status: 'OPEN' }, inc: { memberCount: -1 }, session });
    if (!g) throw conflict('GROUP_LOCKED', 'You can only leave while the group is still open.');
    await GroupActivity.create([{ group: group._id, type: 'MEMBER_LEFT', actor: user._id, quantity: m.quantity }], { session });
    await audit({ actorType: 'user', actor: user._id, action: 'group.leave', entityType: 'GroupPost', entityId: group._id }, session);
  });
  await broadcastProgress(group._id);
}

/**
 * Closes a group before any money or merchant order exists (OPEN, or FULL while payments never
 * opened): cancelled by creator/ops, expired, or rejected after revalidation. Voids all live holds
 * and notifies members. `params` lets clients render the notification in the member's language.
 */
export async function closeGroup(group, to, { from = 'OPEN', actorType = 'system', actor, reason, notifyType, title, body, params }) {
  let closed;
  try {
    closed = await withTransaction(async (session) => {
      const g = await transitionGroup(group._id, from, to, { actorType, actor, reason, session });
      await GroupReservation.updateMany(
        { group: group._id, status: 'HELD' },
        { $set: { status: 'VOIDED', settledAt: new Date(), purgeAt: new Date(Date.now() + 7 * 86400_000) } },
        { session },
      );
      return g;
    });
  } catch (err) {
    if (err?.code === 'STALE_GROUP_STATE') return null;
    throw err;
  }
  const members = await GroupMember.find({ group: group._id, status: 'ACTIVE' }).select('user');
  await notifyMany(
    members.map((m) => m.user).filter((u) => !actor || String(u) !== String(actor)),
    { type: notifyType, title, body, params: { productTitle: group.product.title, ...params }, link: `/groups/${group._id}`, dedupeKey: `group-${to.toLowerCase()}:${group._id}` },
  );
  await broadcastProgress(group._id);
  return closed;
}

export async function cancelGroupByCreator(user, groupId) {
  const group = await GroupPost.findById(groupId);
  if (!group) throw notFound('Group');
  if (String(group.creator) !== String(user._id)) throw new AppError(403, 'FORBIDDEN', 'Only the person who started this group can cancel it.');
  if (group.status !== 'OPEN') throw conflict('GROUP_LOCKED', 'This group can no longer be cancelled.');
  await closeGroup(group, 'CANCELLED', {
    actorType: 'user',
    actor: user._id,
    reason: 'Cancelled by the group creator.',
    notifyType: 'GROUP_CANCELLED',
    params: { reason: 'CREATOR_CANCELLED' },
    title: 'Group cancelled',
    body: `${group.product.title}: the creator cancelled this group. You weren’t charged.`,
  });
  return getGroupDetail(group._id, user);
}

export async function broadcastProgress(groupId) {
  try {
    const g = await GroupPost.findById(groupId);
    if (!g) return;
    emitToGroup(String(g._id), 'group:progress', {
      id: String(g._id),
      status: g.status,
      requiredQuantity: g.requiredQuantity,
      reservedQuantity: g.reservedQuantity,
      confirmedQuantity: g.confirmedQuantity,
      memberCount: g.memberCount,
      components: g.components.map((c) => ({ key: c.key, openQuantity: c.openQuantity, reservedQuantity: c.reservedQuantity, confirmedQuantity: c.confirmedQuantity })),
    });
  } catch (err) {
    logger.warn({ err }, 'Failed to broadcast group progress');
  }
}

