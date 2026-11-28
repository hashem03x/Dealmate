import type { GroupStatus } from '../types';

export type Tone = 'open' | 'progress' | 'success' | 'warning' | 'ended' | 'danger';

/** Visual tone per group status. Wording lives in the translation catalogues (groupStatus.*). */
export const GROUP_TONE: Record<GroupStatus, Tone> = {
  OPEN: 'open',
  FULL: 'progress',
  REVALIDATING: 'progress',
  AWAITING_PAYMENT: 'warning',
  AWAITING_MERCHANT_CONFIRMATION: 'progress',
  PAID: 'success',
  PROCESSING: 'success',
  PARTIALLY_SHIPPED: 'success',
  SHIPPED: 'success',
  PARTIALLY_DELIVERED: 'success',
  COMPLETED: 'success',
  EXPIRED: 'ended',
  CANCELLED: 'ended',
  REJECTED: 'danger',
  REFUND_PENDING: 'warning',
  REFUNDED: 'ended',
};

export const ORDER_TONE: Record<string, Tone> = {
  AWAITING_PAYMENT: 'warning',
  PENDING_SUBMISSION: 'progress',
  SUBMITTED: 'progress',
  MERCHANT_ACCEPTED: 'progress',
  MERCHANT_REJECTED: 'danger',
  PAID: 'success',
  PROCESSING: 'success',
  PARTIALLY_SHIPPED: 'success',
  SHIPPED: 'success',
  DELIVERED: 'success',
  CANCELLED: 'ended',
  REFUND_PENDING: 'warning',
  REFUNDED: 'ended',
};

/** Groups that have a customer order to track. */
export const HAS_ORDERS: GroupStatus[] = ['AWAITING_PAYMENT', 'AWAITING_MERCHANT_CONFIRMATION', 'PAID', 'PROCESSING', 'PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'COMPLETED', 'REFUND_PENDING'];
