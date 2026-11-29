// Runs before any app module is imported in each test file.
process.env.NODE_ENV = 'test';
process.env.SHOPIFY_API_KEY = 'test-shopify-key';
process.env.SHOPIFY_API_SECRET = 'test-shopify-secret-value';
process.env.JOBS_ENABLED = 'false';
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? 'silent';
process.env.UPLOAD_DIR = 'test-uploads';
process.env.REALTIME_ADAPTER = 'memory';
// Real VAPID keys generated per run so the push code path is exercised (network send is stubbed in tests).
import webpush from 'web-push';
const vapid = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
