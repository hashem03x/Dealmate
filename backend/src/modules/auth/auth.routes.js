import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config/env.js';
import { requireAuth } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler, forbidden } from '../../utils/errors.js';
import * as auth from './auth.service.js';

const router = Router();
const COOKIE = 'dm_rt';

// Cross-site deployments (web app and API on different sites) need SameSite=None, which browsers only
// accept with Secure; Partitioned (CHIPS) keeps the cookie usable where third-party cookies are blocked,
// keyed to the web app's site. The Origin check below remains the CSRF defence for these endpoints.
const crossSite = config.authCookieSameSite === 'none';
const cookieOptions = () => ({
  httpOnly: true,
  secure: config.isProd || crossSite,
  sameSite: config.authCookieSameSite,
  ...(crossSite ? { partitioned: true } : {}),
  path: '/api/auth',
  maxAge: config.REFRESH_TOKEN_TTL_DAYS * 86400_000,
});

/** Cookie-authenticated endpoints must come from an allowed origin (CSRF defence in depth). */
function assertTrustedOrigin(req) {
  const origin = req.get('origin');
  if (origin && !config.corsOrigins.includes(origin) && origin !== config.PUBLIC_APP_URL) throw forbidden();
}

export const password = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(128)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Use letters and at least one number.');

const registerSchema = z.object({
  email: z.email('Enter a valid email address.').max(254),
  password,
  displayName: z.string().trim().min(2, 'Enter your name.').max(60),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a valid phone number.')
    .optional(),
  locale: z.enum(['en', 'ar']).optional(),
});

export const sendSession = (res, user, session, status = 200) => {
  res.cookie(COOKIE, session.refreshToken, cookieOptions());
  res.status(status).json({ user: user.toSelf(), accessToken: session.accessToken, expiresIn: session.expiresIn });
};

router.post(
  '/register',
  authLimiter,
  validate({ body: registerSchema }),
  asyncHandler(async (req, res) => {
    const user = await auth.register(req.body);
    sendSession(res, user, await auth.issueSession(user, { userAgent: req.get('user-agent') }), 201);
  }),
);

router.post(
  '/login',
  authLimiter,
  validate({ body: z.object({ email: z.email('Enter a valid email address.'), password: z.string().min(1).max(128) }) }),
  asyncHandler(async (req, res) => {
    const user = await auth.login(req.body);
    sendSession(res, user, await auth.issueSession(user, { userAgent: req.get('user-agent') }));
  }),
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    assertTrustedOrigin(req);
    try {
      const { user, ...session } = await auth.rotateRefreshToken(req.cookies?.[COOKIE], { userAgent: req.get('user-agent') });
      sendSession(res, user, session);
    } catch (e) {
      res.clearCookie(COOKIE, { ...cookieOptions(), maxAge: undefined });
      throw e;
    }
  }),
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    assertTrustedOrigin(req);
    await auth.revokeRefreshToken(req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { ...cookieOptions(), maxAge: undefined });
    res.status(204).end();
  }),
);

router.post(
  '/password/forgot',
  authLimiter,
  validate({ body: z.object({ email: z.email('invalid_email').max(254) }) }),
  asyncHandler(async (req, res) => {
    await auth.requestPasswordReset(req.body.email);
    // Same response whether or not the account exists.
    res.status(202).json({ ok: true });
  }),
);

router.post(
  '/password/reset',
  authLimiter,
  validate({ body: z.object({ token: z.string().min(10).max(200), password }) }),
  asyncHandler(async (req, res) => {
    await auth.resetPassword(req.body.token, req.body.password);
    res.clearCookie(COOKIE, { ...cookieOptions(), maxAge: undefined });
    res.json({ ok: true });
  }),
);

router.post(
  '/verify-email',
  authLimiter,
  validate({ body: z.object({ token: z.string().min(10).max(200) }) }),
  asyncHandler(async (req, res) => {
    const user = await auth.verifyEmail(req.body.token);
    res.json({ user: user.toSelf() });
  }),
);

router.post(
  '/verify-email/resend',
  authLimiter,
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!req.user.emailVerifiedAt) await auth.issueEmailVerification(req.user);
    res.status(202).json({ ok: true });
  }),
);

export default router;
