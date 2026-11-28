/**
 * Generates the PWA icons from the DealMate mark (three spots, the last still open).
 * Requires `sharp` (installed in backend/). Usage from the repo root:
 *   node frontend/scripts/generate-icons.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../../backend/package.json'));
const sharp = require('sharp');
const out = path.resolve(here, '../public/icons');
fs.mkdirSync(out, { recursive: true });

/** `pad` = share of the canvas kept empty around the mark (maskable icons need a safe zone). */
const svg = ({ pad = 0, radius = 0.25, bg = '#0B6E63' } = {}) => {
  const s = 512;
  const inner = s * (1 - pad * 2);
  const o = s * pad;
  const u = inner / 64; // design grid of 64
  const r = (x, y, w, h, rx, extra) => `<rect x="${o + x * u}" y="${o + y * u}" width="${w * u}" height="${h * u}" rx="${rx * u}" ${extra}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}">
  <rect width="${s}" height="${s}" rx="${s * radius}" fill="${bg}"/>
  ${r(13, 22, 10, 20, 3, 'fill="#fff"')}
  ${r(27, 22, 10, 20, 3, 'fill="#fff"')}
  ${r(41.75, 22.75, 8.5, 18.5, 2.5, `fill="none" stroke="#E9A23B" stroke-width="${2.5 * u}" stroke-dasharray="${4 * u} ${3 * u}"`)}
</svg>`;
};

const jobs = [
  ['icon-192.png', 192, svg()],
  ['icon-512.png', 512, svg()],
  // Maskable: full-bleed background, mark inside the 80% safe zone.
  ['icon-maskable-512.png', 512, svg({ pad: 0.12, radius: 0 })],
  ['icon-maskable-192.png', 192, svg({ pad: 0.12, radius: 0 })],
  // iOS applies its own corner mask; no transparency allowed.
  ['apple-touch-icon.png', 180, svg({ pad: 0.06, radius: 0 })],
];
for (const [name, size, src] of jobs) {
  await sharp(Buffer.from(src)).resize(size, size).png({ compressionLevel: 9 }).toFile(path.join(out, name));
  console.log('wrote', name);
}
