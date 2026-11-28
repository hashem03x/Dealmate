/**
 * Generates a VAPID key pair for Web Push. No third-party account is needed: browsers' push services
 * (Google, Mozilla, Apple, Microsoft) accept any VAPID-signed request.
 *   npm run vapid
 * Put the output in the environment (secret manager in production). Rotating the keys invalidates
 * existing browser subscriptions (users re-enable notifications).
 */
import webpush from 'web-push';

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:ops@your-domain.example');
