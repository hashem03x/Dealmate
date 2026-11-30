import mongoose from 'mongoose';
import { conflict } from '../../utils/errors.js';

/**
 * Server-side protection: a Pre-Launch Group can never be paid for, ordered, shipped or invoiced.
 *
 * Pre-Launch Groups live in their own collection, and every money / order record references a
 * GroupPost. These guards make the rule explicit and independent of that structure:
 *  - services call `assertNotPrelaunchGroup(id)` before starting money or order flows;
 *  - `refusePrelaunchReference` is installed as a pre-validate hook on Payment, CustomerOrder,
 *    GroupOrder, Commission and Shipment, so even code that bypasses the services can't create one.
 */

export const PRE_LAUNCH_BLOCKED_CODE = 'PRE_LAUNCH_NOT_PURCHASABLE';
export const PRE_LAUNCH_BLOCKED_MESSAGE =
  'This is a Pre-Launch Group: the store isn’t a DealMate partner yet, so no payment, order or shipment can be made for it.';

const prelaunchGroups = () => mongoose.connection.collection('prelaunchgroups');

/** True when `id` is the id of a Pre-Launch Group. */
export async function isPrelaunchGroupId(id, session) {
  if (!id || !mongoose.isValidObjectId(id)) return false;
  const found = await prelaunchGroups().findOne({ _id: new mongoose.Types.ObjectId(String(id)) }, { projection: { _id: 1 }, session: session ?? undefined });
  return Boolean(found);
}

export async function assertNotPrelaunchGroup(id, session) {
  if (await isPrelaunchGroupId(id, session)) throw conflict(PRE_LAUNCH_BLOCKED_CODE, PRE_LAUNCH_BLOCKED_MESSAGE);
}

/**
 * Mongoose pre('validate') hook for new money/order documents. `groupPath` is the field holding the
 * group id; for documents that only reference a customer order, `viaCustomerOrder` resolves it.
 */
export function refusePrelaunchReference({ groupPath = 'group', viaCustomerOrder = false } = {}) {
  return async function guard() {
    if (!this.isNew) return;
    const session = this.$session?.() ?? undefined;
    let groupId = viaCustomerOrder ? null : this.get(groupPath);
    if (viaCustomerOrder && this.customerOrder) {
      const co = await mongoose.connection.collection('customerorders').findOne({ _id: this.customerOrder }, { projection: { group: 1 }, session });
      groupId = co?.group ?? null;
    }
    if (groupId && (await isPrelaunchGroupId(groupId, session))) {
      const err = conflict(PRE_LAUNCH_BLOCKED_CODE, PRE_LAUNCH_BLOCKED_MESSAGE);
      throw err;
    }
  };
}
