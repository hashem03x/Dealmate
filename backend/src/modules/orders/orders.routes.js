import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { idParams, validate } from '../../middleware/validate.js';
import { asyncHandler, notFound } from '../../utils/errors.js';
import { readIdempotencyKey, runIdempotent } from '../../utils/idempotency.js';
import { GroupPost } from '../groups/groupPost.model.js';
import { Payment } from '../payments/payment.models.js';
import { publicPayment, startPayment } from '../payments/payments.service.js';
import { paymentsAvailable } from '../payments/providers/index.js';
import { Shipment } from '../shipments/shipment.model.js';
import { publicStore, Store } from '../stores/store.model.js';
import { CustomerOrder } from './order.models.js';

const router = Router();
router.use(requireAuth);

const ORDER_STATES = {
  active: ['AWAITING_PAYMENT', 'PENDING_SUBMISSION', 'SUBMITTED', 'MERCHANT_ACCEPTED', 'PAID', 'PROCESSING', 'PARTIALLY_SHIPPED', 'SHIPPED', 'REFUND_PENDING'],
  completed: ['DELIVERED'],
  cancelled: ['MERCHANT_REJECTED', 'CANCELLED', 'REFUNDED'],
};

function orderView(o, { store, group, shipments = [], payment } = {}) {
  return {
    id: String(o._id),
    groupId: String(o.group),
    status: o.status,
    statusHistory: o.statusHistory.map((h) => ({ status: h.status, at: h.at, note: h.note ?? null })),
    store: publicStore(store),
    group: group ? { id: String(group._id), status: group.status, paymentDeadline: group.paymentDeadline ?? null } : null,
    product: o.product,
    offer: o.offer,
    lines: o.lines.map((l) => ({ componentTitle: l.componentTitle, variantTitle: l.variantTitle, quantity: l.quantity, unitAmount: l.unitAmount, lineAmount: l.lineAmount })),
    currency: o.currency,
    itemsAmount: o.itemsAmount,
    fees: o.fees,
    feesAmount: o.feesAmount,
    totalAmount: o.totalAmount,
    // The owner sees their own address snapshot — this view is only ever returned to o.user.
    shippingAddress: o.shippingAddress,
    externalOrderName: o.externalOrderName ?? null,
    merchantDecision: o.merchantDecision?.result ? { result: o.merchantDecision.result, at: o.merchantDecision.at } : null,
    shipments: shipments.map((s) => s.toOwner()),
    payment: publicPayment(payment) ?? null,
    createdAt: o.createdAt,
  };
}

router.get(
  '/me/orders',
  validate({ query: z.object({ state: z.enum(['active', 'completed', 'cancelled']).default('active') }) }),
  asyncHandler(async (req, res) => {
    const orders = await CustomerOrder.find({ user: req.user._id, status: { $in: ORDER_STATES[req.validQuery.state] } }).sort({ createdAt: -1 }).limit(100);
    const stores = await Store.find({ _id: { $in: [...new Set(orders.map((o) => String(o.store)))] } });
    const sMap = new Map(stores.map((s) => [String(s._id), s]));
    const shipments = await Shipment.find({ customerOrder: { $in: orders.map((o) => o._id) } });
    res.json({
      orders: orders.map((o) => orderView(o, { store: sMap.get(String(o.store)), shipments: shipments.filter((s) => String(s.customerOrder) === String(o._id)) })),
    });
  }),
);

router.get(
  '/orders/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    // Ownership in the filter: other users' orders are indistinguishable from missing ones.
    const o = await CustomerOrder.findOne({ _id: req.params.id, user: req.user._id });
    if (!o) throw notFound('Order');
    const [store, group, shipments, payment] = await Promise.all([
      Store.findById(o.store),
      GroupPost.findById(o.group).select('status paymentDeadline'),
      Shipment.find({ customerOrder: o._id }).sort({ createdAt: 1 }),
      Payment.findOne({ customerOrder: o._id }).sort({ createdAt: -1 }),
    ]);
    res.json({ order: orderView(o, { store, group, shipments, payment }), paymentsAvailable: paymentsAvailable() });
  }),
);

router.post(
  '/groups/:id/payments',
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const key = readIdempotencyKey(req);
    const result = await runIdempotent({ scope: 'payment.start', key, userId: req.user._id, payload: { group: req.params.id } }, async () => ({
      status: 201,
      body: { payment: await startPayment(req.user, req.params.id, key) },
    }));
    res.status(result.status).json(result.body);
  }),
);

export default router;
