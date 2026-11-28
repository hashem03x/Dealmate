import { unavailable } from '../../../utils/errors.js';

const notAvailable = () => {
  throw unavailable('PAYMENTS_UNAVAILABLE', 'Payments aren’t available yet. We’ll notify you as soon as checkout opens.');
};

/** Default provider: payments are intentionally unavailable until a payment model is approved. */
export const noneProvider = {
  name: 'none',
  capabilities: { authorizeThenCapture: false },
  isConfigured: () => false,
  createPayment: notAvailable,
  capture: notAvailable,
  verifyWebhook: () => false,
  parseWebhook: () => [],
  refund: notAvailable,
  cancel: notAvailable,
};
