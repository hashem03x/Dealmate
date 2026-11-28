import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { User } from '../modules/users/user.model.js';
import { forbidden, unauthorized, AppError } from '../utils/errors.js';

export function signAccessToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role, tv: user.tokenVersion }, config.JWT_ACCESS_SECRET, {
    expiresIn: config.JWT_ACCESS_TTL_SECONDS,
    issuer: 'dealmate',
    audience: 'dealmate-app',
  });
}

export async function userFromAccessToken(token) {
  let payload;
  try {
    payload = jwt.verify(token, config.JWT_ACCESS_SECRET, { issuer: 'dealmate', audience: 'dealmate-app' });
  } catch {
    return null;
  }
  const user = await User.findById(payload.sub);
  if (!user || user.status !== 'ACTIVE' || user.tokenVersion !== payload.tv) return null;
  return user;
}

function bearer(req) {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7) : null;
}

export async function requireAuth(req, _res, next) {
  try {
    const token = bearer(req);
    if (!token) throw unauthorized();
    const user = await userFromAccessToken(token);
    if (!user) throw unauthorized('Your session has expired. Please sign in again.');
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}

export async function optionalAuth(req, _res, next) {
  try {
    const token = bearer(req);
    if (token) req.user = (await userFromAccessToken(token)) ?? undefined;
    next();
  } catch (e) {
    next(e);
  }
}

export const requireRole = (role) => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== role) return next(forbidden());
  next();
};

export function requireVerifiedEmail(req, _res, next) {
  if (config.REQUIRE_VERIFIED_EMAIL && !req.user?.emailVerifiedAt) {
    return next(new AppError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email address to create or join groups.'));
  }
  next();
}
