/**
 * DEVELOPMENT ONLY. Registers the sandbox store so the create/join flows can be tried locally.
 * Requires ENABLE_SANDBOX_STORE=true and refuses to run in production.
 *   npm run seed:sandbox
 */
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { config } from '../src/config/env.js';
import { refreshIntegrationHealth } from '../src/modules/integrations/health.service.js';
import { registerIntegrations } from '../src/modules/integrations/index.js';
import { Store } from '../src/modules/stores/store.model.js';
import { StoreIntegration } from '../src/modules/stores/storeIntegration.model.js';

if (config.isProd || !config.ENABLE_SANDBOX_STORE) {
  console.error('Sandbox seeding requires ENABLE_SANDBOX_STORE=true outside production.');
  process.exit(1);
}
registerIntegrations();
await connectDatabase();

const store = await Store.findOneAndUpdate(
  { slug: 'dealmate-sandbox' },
  {
    $set: {
      name: 'Sandbox Store',
      platform: 'sandbox',
      domains: ['sandbox.dealmate.test'],
      currency: 'EGP',
      logoUrl: '/sandbox-assets/store-logo.svg',
      verificationStatus: 'VERIFIED',
      verifiedAt: new Date(),
      status: 'ACTIVE',
      groupBuyingEnabled: true,
    },
  },
  { upsert: true, returnDocument: 'after' },
);
await StoreIntegration.findOneAndUpdate(
  { store: store._id },
  { $set: { platform: 'sandbox', connectionStatus: 'CONNECTED', connectedAt: new Date(), externalShopId: 'sandbox' } },
  { upsert: true },
);
await refreshIntegrationHealth(store._id);

console.log('Sandbox store ready. Try pasting one of these links into "Start a group":');
for (const h of ['everyday-cotton-tee', 'home-brew-starter-set', 'bamboo-bath-towel', 'stoneware-mug']) {
  console.log(`  https://sandbox.dealmate.test/products/${h}`);
}
await disconnectDatabase();
