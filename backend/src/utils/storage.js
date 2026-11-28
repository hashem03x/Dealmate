import fs from 'node:fs';
import path from 'node:path';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config/env.js';

/**
 * Object storage for user uploads.
 *   local – files under UPLOAD_DIR served at /uploads. Intended for development; allowed in production
 *           only when STORAGE_DRIVER=local is set explicitly, as a temporary, NON-persistent setup
 *           (on Vercel UPLOAD_DIR defaults to the OS temp dir, which is wiped when instances recycle).
 *   s3    – any S3-compatible service (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces, …).
 *           Objects are public-read through STORAGE_PUBLIC_BASE_URL (bucket policy/CDN), credentials
 *           stay on the server.
 */

const localDriver = {
  name: 'local',
  async put(key, body) {
    const file = path.resolve(config.UPLOAD_DIR, key);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, body);
  },
  async remove(key) {
    await fs.promises.unlink(path.resolve(config.UPLOAD_DIR, key)).catch(() => {});
  },
  publicUrl: (key) => `/uploads/${key}`,
};

let s3;
const s3Driver = {
  name: 's3',
  client() {
    s3 ??= new S3Client({
      region: config.S3_REGION,
      endpoint: config.S3_ENDPOINT || undefined,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY },
    });
    return s3;
  },
  async put(key, body, contentType) {
    await this.client().send(
      new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: body, ContentType: contentType, CacheControl: 'public, max-age=31536000, immutable' }),
    );
  },
  async remove(key) {
    await this.client().send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET, Key: key })).catch(() => {});
  },
  publicUrl: (key) => `${config.STORAGE_PUBLIC_BASE_URL.replace(/\/+$/, '')}/${key}`,
};

export const storage = config.STORAGE_DRIVER === 's3' ? s3Driver : localDriver;

/** Keys are generated server-side only; anything else (e.g. legacy values) is rejected. */
const SAFE_KEY = /^[a-z0-9]+(\/[a-zA-Z0-9_-]+)*\/[a-zA-Z0-9_-]+\.(webp|png|jpg)$/;
export const assetUrl = (key) => (key && SAFE_KEY.test(key) ? storage.publicUrl(key) : null);
