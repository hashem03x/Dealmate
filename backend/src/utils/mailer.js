import { config } from '../config/env.js';
import { logger } from '../config/logger.js';

/**
 * Email delivery boundary. No SMTP/transactional provider has been chosen yet, so in development
 * messages are written to the log. In production, sending fails loudly until a provider is wired in
 * here (see docs/DEPLOYMENT.md → "Email").
 */
export async function sendMail({ to, subject, text }) {
  if (!config.isProd) {
    logger.info({ to, subject, text }, '[dev mailer] email not sent – logged instead');
    return { delivered: false, logged: true };
  }
  if (!config.SMTP_URL) {
    logger.error({ subject }, 'Email provider not configured; message not delivered');
    return { delivered: false, logged: false };
  }
  // Integration point: implement provider delivery here.
  logger.error({ subject }, 'SMTP_URL set but no email transport is implemented yet');
  return { delivered: false, logged: false };
}
