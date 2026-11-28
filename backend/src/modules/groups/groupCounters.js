import { GroupPost } from './groupPost.model.js';

/**
 * Builds an atomic, single-document update that moves units between the open / reserved / confirmed
 * buckets of specific components. `moves` is { componentKey: quantity }.
 *
 * kind:
 *   'reserve'  open      → reserved   (guarded: every component must have enough open units)
 *   'confirm'  reserved  → confirmed
 *   'release'  reserved  → open
 *   'leave'    confirmed → open
 *   'confirmDirect' open → confirmed  (guarded; used for the creator's own units)
 */
const BUCKETS = {
  reserve: ['openQuantity', 'reservedQuantity'],
  confirm: ['reservedQuantity', 'confirmedQuantity'],
  release: ['reservedQuantity', 'openQuantity'],
  leave: ['confirmedQuantity', 'openQuantity'],
  confirmDirect: ['openQuantity', 'confirmedQuantity'],
};

const TOTALS = {
  reserve: { reservedQuantity: 1 },
  confirm: { reservedQuantity: -1, confirmedQuantity: 1 },
  release: { reservedQuantity: -1 },
  leave: { confirmedQuantity: -1 },
  confirmDirect: { confirmedQuantity: 1 },
};

export async function moveUnits(groupId, kind, moves, { filter = {}, inc = {}, set, session } = {}) {
  const [fromBucket, toBucket] = BUCKETS[kind];
  const entries = Object.entries(moves).filter(([, q]) => q > 0);
  if (!entries.length) throw new Error('No units to move');

  const $inc = { ...inc };
  const arrayFilters = [];
  const guards = [];
  let total = 0;
  entries.forEach(([key, qty], i) => {
    const id = `c${i}`;
    arrayFilters.push({ [`${id}.key`]: key });
    $inc[`components.$[${id}].${fromBucket}`] = -qty;
    $inc[`components.$[${id}].${toBucket}`] = qty;
    // Every move is guarded so a bucket can never go negative (prevents overfilling and double release).
    guards.push({ components: { $elemMatch: { key, [fromBucket]: { $gte: qty } } } });
    total += qty;
  });
  for (const [field, sign] of Object.entries(TOTALS[kind])) $inc[field] = ($inc[field] ?? 0) + sign * total;

  const update = { $inc };
  if (set) update.$set = set;
  return GroupPost.findOneAndUpdate({ _id: groupId, ...filter, $and: guards }, update, {
    arrayFilters,
    returnDocument: 'after',
    session,
  });
}
