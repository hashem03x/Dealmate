import crypto from 'node:crypto';
import { config } from '../../config/env.js';
import { signAccessToken } from '../../middleware/auth.js';
import { hashPassword, randomToken, sha256, verifyPassword } from '../../utils/crypto.js';
import { AppError, conflict, unauthorized } from '../../utils/errors.js';
import { sendMail } from '../../utils/mailer.js';
import { audit } from '../audit/audit.js';
import { User } from '../users/user.model.js';
import { RefreshToken } from './refreshToken.model.js';

// Constant-time-ish defence against user enumeration on login.
const DUMMY_HASH = await hashPassword(crypto.randomBytes(16).toString('hex'));
const RESET_TTL_MS = 60 * 60_000;

/** `role` is set by server code only (merchant signup); the public register route never passes it. */
export async function register({ email, password, displayName, phone, locale }, { role = 'user' } = {}) {
  if (!['user', 'merchant'].includes(role)) throw new Error(`register: role ${role} cannot be self-assigned`);
  const existing = await User.exists({ email: email.toLowerCase() });
  if (existing) throw conflict('EMAIL_TAKEN', 'An account with this email already exists. Try signing in.');
  const user = await User.create({ email, displayName, phone, locale, role, passwordHash: await hashPassword(password) });
  await issueEmailVerification(user);
  return user;
}

export async function login({ email, password }) {
  const user = await User.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  if (user.status !== 'ACTIVE') throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended. Contact support.');
  return user;
}

export async function issueSession(user, { userAgent, family } = {}) {
  const refreshToken = randomToken(48);
  await RefreshToken.create({
    user: user._id,
    tokenHash: sha256(refreshToken),
    family: family ?? randomToken(16),
    expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400_000),
    userAgent: userAgent?.slice(0, 300),
  });
  return { accessToken: signAccessToken(user), refreshToken, expiresIn: config.JWT_ACCESS_TTL_SECONDS };
}

export async function rotateRefreshToken(presented, { userAgent } = {}) {
  if (!presented) throw unauthorized();
  const record = await RefreshToken.findOneAndUpdate(
    { tokenHash: sha256(presented), rotatedAt: null, revokedAt: null, expiresAt: { $gt: new Date() } },
    { $set: { rotatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!record) {
    // Presenting an already-rotated token means two parties hold it: treat as theft and revoke the
    // whole family. Legitimate concurrency is prevented on the client instead: requests in a tab
    // share one refresh, and tabs serialise refreshes with the Web Locks API (frontend services/api.ts).
    const reused = await RefreshToken.findOne({ tokenHash: sha256(presented) });
    if (reused?.rotatedAt) {
      await RefreshToken.updateMany({ family: reused.family }, { $set: { revokedAt: new Date() } });
      await audit({ actorType: 'system', action: 'auth.refresh_token_reuse', entityType: 'User', entityId: reused.user });
    }
    throw unauthorized('Your session has expired. Please sign in again.');
  }
  const user = await User.findById(record.user);
  if (!user || user.status !== 'ACTIVE') throw unauthorized();
  const session = await issueSession(user, { userAgent, family: record.family });
  return { user, ...session };
}

/**
 * Starts a password reset. Always succeeds from the caller's point of view (no account enumeration).
 * The single-use token is stored hashed and expires after an hour.
 */
export async function requestPasswordReset(email) {
  const user = await User.findOne({ email: email.toLowerCase(), status: 'ACTIVE' });
  if (!user) return;
  const token = randomToken(32);
  await User.updateOne({ _id: user._id }, { $set: { passwordResetTokenHash: sha256(token), passwordResetExpiresAt: new Date(Date.now() + RESET_TTL_MS) } });
  const link = `${config.PUBLIC_APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  await sendMail({
    to: user.email,
    subject: user.locale === 'ar' ? 'إعادة تعيين كلمة المرور في DealMate' : 'Reset your DealMate password',
    text:
      user.locale === 'ar'
        ? `مرحبًا ${user.displayName}،\n\nلإعادة تعيين كلمة المرور افتح الرابط التالي:\n${link}\n\nينتهي الرابط خلال ساعة. إذا لم تطلب ذلك فتجاهل هذه الرسالة.`
        : `Hi ${user.displayName},\n\nReset your password with this link:\n${link}\n\nThe link expires in one hour. If you didn't ask for this, ignore this email.`,
  });
  await audit({ actorType: 'user', actor: user._id, action: 'auth.password_reset_requested', entityType: 'User', entityId: user._id });
}

/** Completes a reset: sets the password, invalidates every access token and refresh token. */
export async function resetPassword(token, password) {
  const user = await User.findOneAndUpdate(
    { passwordResetTokenHash: sha256(token), passwordResetExpiresAt: { $gt: new Date() } },
    {
      $set: { passwordHash: await hashPassword(password) },
      $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 },
      $inc: { tokenVersion: 1 },
    },
    { returnDocument: 'after' },
  );
  if (!user) throw new AppError(400, 'RESET_TOKEN_INVALID', 'This reset link is invalid or has expired. Request a new one.');
  await RefreshToken.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  await audit({ actorType: 'user', actor: user._id, action: 'auth.password_reset', entityType: 'User', entityId: user._id });
  return user;
}

export async function revokeRefreshToken(presented) {
  if (!presented) return;
  const record = await RefreshToken.findOne({ tokenHash: sha256(presented) });
  if (record) await RefreshToken.updateMany({ family: record.family }, { $set: { revokedAt: new Date() } });
}

export async function issueEmailVerification(user) {
  const token = randomToken(32);
  await User.updateOne(
    { _id: user._id },
    { $set: { emailVerificationTokenHash: sha256(token), emailVerificationExpiresAt: new Date(Date.now() + 48 * 3600_000) } },
  );
  const link = `${config.PUBLIC_APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  await sendMail({
    to: user.email,
    subject: 'Confirm your DealMate email',
    text: `Hi ${user.displayName},\n\nConfirm your email address to start joining group deals:\n${link}\n\nThis link expires in 48 hours.`,
  });
}

export async function verifyEmail(token) {
  const user = await User.findOneAndUpdate(
    { emailVerificationTokenHash: sha256(token), emailVerificationExpiresAt: { $gt: new Date() } },
    { $set: { emailVerifiedAt: new Date() }, $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1 } },
    { returnDocument: 'after' },
  );
  if (!user) throw new AppError(400, 'VERIFICATION_INVALID', 'This verification link is invalid or has expired.');
  return user;
}
