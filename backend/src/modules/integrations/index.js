import { config } from '../../config/env.js';
import { registerAdapter } from './registry.js';
import { sandboxAdapter } from './sandbox/adapter.js';
import { shopifyAdapter } from './shopify/adapter.js';
import { woocommerceAdapter } from './woocommerce/adapter.js';

export function registerIntegrations() {
  registerAdapter(shopifyAdapter);
  registerAdapter(woocommerceAdapter);
  // Development/test only. config/env.js refuses ENABLE_SANDBOX_STORE in production.
  if (!config.isProd && (config.ENABLE_SANDBOX_STORE || config.isTest)) registerAdapter(sandboxAdapter);
}
