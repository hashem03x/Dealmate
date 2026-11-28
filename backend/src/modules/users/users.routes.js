import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { idParams, validate } from '../../middleware/validate.js';
import { randomToken } from '../../utils/crypto.js';
import { asyncHandler, badRequest, notFound } from '../../utils/errors.js';
import { normalizeEgyptianMobile } from '../../utils/address.js';
import { EG_GOVERNORATES, validRegionCode } from '../../utils/regions.js';
import { storage } from '../../utils/storage.js';
import { User } from './user.model.js';
import { UserAddress } from './address.model.js';

const router = Router();
router.use(requireAuth);

// Accepts Arabic-Indic digits too (normalised for Egyptian numbers below).
const phone = z.string().trim().regex(/^\+?[0-9٠-٩ ()-]{7,20}$/, 'Enter a valid phone number.');

router.get('/', (req, res) => res.json({ user: req.user.toSelf() }));

router.patch(
  '/',
  validate({
    body: z
      .object({ displayName: z.string().trim().min(2).max(60).optional(), phone: phone.nullable().optional(), locale: z.enum(['en', 'ar']).optional() })
      .strict(),
  }),
  asyncHandler(async (req, res) => {
    const update = {};
    if (req.body.displayName) update.displayName = req.body.displayName;
    if (req.body.phone !== undefined) update.phone = req.body.phone ?? undefined;
    if (req.body.locale) update.locale = req.body.locale;
    const user = await User.findByIdAndUpdate(req.user._id, { $set: update }, { returnDocument: 'after', runValidators: true });
    res.json({ user: user.toSelf() });
  }),
);

// ---- Avatar ----
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 } });

/** Detects image type from magic bytes. SVG and other active content are never accepted. */
function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

router.put(
  '/avatar',
  writeLimiter,
  upload.single('avatar'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('UPLOAD_REQUIRED', 'Choose an image to upload.');
    if (!sniffImage(req.file.buffer)) throw badRequest('UPLOAD_REJECTED', 'Use a JPG, PNG or WebP image.');
    // Re-encode: strips metadata (e.g. GPS EXIF), normalises size, and neutralises polyglot files.
    let image;
    try {
      image = await sharp(req.file.buffer, { limitInputPixels: 24_000_000 })
        .rotate()
        .resize(512, 512, { fit: 'cover' })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw badRequest('UPLOAD_REJECTED', 'Use a JPG, PNG or WebP image.');
    }
    const key = `avatars/${req.user._id}/${randomToken(12)}.webp`;
    await storage.put(key, image, 'image/webp');
    const previous = req.user.avatarPath;
    const user = await User.findByIdAndUpdate(req.user._id, { $set: { avatarPath: key } }, { returnDocument: 'after' });
    if (previous && previous !== key) await storage.remove(previous);
    res.json({ user: user.toSelf() });
  }),
);

// ---- Addresses ----
const addressBody = z
  .object({
    label: z.string().trim().max(40).optional(),
    recipientName: z.string().trim().min(2, 'Enter the recipient name.').max(80),
    phone,
    line1: z.string().trim().min(3, 'Enter the street address.').max(120),
    line2: z.string().trim().max(120).optional(),
    building: z.string().trim().max(40).optional(),
    floor: z.string().trim().max(20).optional(),
    apartment: z.string().trim().max(20).optional(),
    landmark: z.string().trim().max(120).optional(),
    deliveryNotes: z.string().trim().max(300).optional(),
    city: z.string().trim().min(2, 'Enter the city.').max(60),
    region: z.string().trim().max(60).optional(),
    regionCode: z.string().trim().max(10).optional(),
    postalCode: z.string().trim().max(12).optional(),
    countryCode: z.string().trim().length(2, 'Choose a country.').toUpperCase(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine((a) => validRegionCode(a.countryCode, a.regionCode), { message: 'Choose a governorate.', path: ['regionCode'] })
  // Egyptian mobiles are stored in E.164 (+201XXXXXXXXX) so couriers and store platforms get one format.
  .refine((a) => a.countryCode !== 'EG' || normalizeEgyptianMobile(a.phone), { message: 'Enter an Egyptian mobile number (01X XXXX XXXX).', path: ['phone'] })
  .transform((a) => (a.countryCode === 'EG' ? { ...a, region: EG_GOVERNORATES[a.regionCode], phone: normalizeEgyptianMobile(a.phone) } : a));

const MAX_ADDRESSES = 10;

async function setDefault(userId, addressId) {
  await UserAddress.updateMany({ user: userId, _id: { $ne: addressId } }, { $set: { isDefault: false } });
  await UserAddress.updateOne({ _id: addressId }, { $set: { isDefault: true } });
}

router.get(
  '/addresses',
  asyncHandler(async (req, res) => {
    const list = await UserAddress.find({ user: req.user._id, deletedAt: null }).sort({ isDefault: -1, createdAt: 1 });
    res.json({ addresses: list.map((a) => a.toOwner()) });
  }),
);

router.post(
  '/addresses',
  writeLimiter,
  validate({ body: addressBody }),
  asyncHandler(async (req, res) => {
    const count = await UserAddress.countDocuments({ user: req.user._id, deletedAt: null });
    if (count >= MAX_ADDRESSES) throw badRequest('ADDRESS_LIMIT', `You can save up to ${MAX_ADDRESSES} addresses.`, { max: MAX_ADDRESSES });
    const address = await UserAddress.create({ ...req.body, user: req.user._id, isDefault: false });
    if (req.body.isDefault || count === 0) await setDefault(req.user._id, address._id);
    res.status(201).json({ address: (await UserAddress.findById(address._id)).toOwner() });
  }),
);

router.put(
  '/addresses/:id',
  writeLimiter,
  validate({ params: idParams, body: addressBody }),
  asyncHandler(async (req, res) => {
    const { isDefault, ...rest } = req.body;
    // Ownership is part of the filter: another user's address is indistinguishable from a missing one.
    const address = await UserAddress.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id, deletedAt: null },
      { $set: rest },
      { returnDocument: 'after', runValidators: true },
    );
    if (!address) throw notFound('Address');
    if (isDefault) await setDefault(req.user._id, address._id);
    res.json({ address: (await UserAddress.findById(address._id)).toOwner() });
  }),
);

router.delete(
  '/addresses/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    // Soft delete: existing orders keep their own snapshot, but the address can no longer be chosen.
    const address = await UserAddress.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id, deletedAt: null },
      { $set: { deletedAt: new Date(), isDefault: false } },
    );
    if (!address) throw notFound('Address');
    if (address.isDefault) {
      const next = await UserAddress.findOne({ user: req.user._id, deletedAt: null }).sort({ createdAt: 1 });
      if (next) await setDefault(req.user._id, next._id);
    }
    res.status(204).end();
  }),
);

export default router;
