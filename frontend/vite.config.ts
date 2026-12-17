import react from '@vitejs/plugin-react';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { DEFAULT_SITE_URL, localizedUrl, SITE_META, SITEMAP_PATHS, type PageMeta } from './src/features/site/meta.ts';

const API = process.env.VITE_DEV_API_ORIGIN ?? 'http://localhost:4000';

/**
 * Stamps a unique build id into dist/sw.js so every deploy produces a byte-different service worker
 * (the browser installs it, the page offers an update, and old caches are deleted on activation).
 */
function serviceWorkerVersion(): Plugin {
  let outDir = 'dist';
  return {
    name: 'dealmate-sw-version',
    apply: 'build',
    configResolved(cfg) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    closeBundle() {
      const file = resolve(outDir, 'sw.js');
      const id = process.env.DM_BUILD_ID ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const src = readFileSync(file, 'utf8');
      if (!src.includes('__BUILD_ID__')) throw new Error('sw.js is missing the __BUILD_ID__ placeholder');
      writeFileSync(file, src.replace('__BUILD_ID__', id));
    },
  };
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const SEO_BLOCK = /<!-- seo:start[\s\S]*?<!-- seo:end -->/;

/** Head tags for a public page. Arabic is the default at the clean URL; English lives at `?lang=en`. */
function seoHead(site: string, page: PageMeta, full: boolean) {
  const url = localizedUrl(site, page.path, 'ar');
  const image = `${site}${page.image}`;
  const tags = [
    `<title>${esc(page.title.ar)}</title>`,
    `<meta name="description" content="${esc(page.description.ar)}" />`,
    // Canonical and alternates only in a page's own file: index.html is also the fallback for app URLs
    // (/groups/…, /discover…), which must not declare the home page as their canonical.
    ...(full
      ? [
          `<link rel="canonical" href="${url}" />`,
          `<link rel="alternate" hreflang="ar" href="${url}" />`,
          `<link rel="alternate" hreflang="en" href="${esc(localizedUrl(site, page.path, 'en'))}" />`,
          `<link rel="alternate" hreflang="x-default" href="${url}" />`,
          `<meta property="og:url" content="${url}" />`,
        ]
      : []),
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="DealMate" />',
    `<meta property="og:title" content="${esc(page.title.ar)}" />`,
    `<meta property="og:description" content="${esc(page.description.ar)}" />`,
    `<meta property="og:image" content="${image}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:locale" content="ar_EG" />',
    '<meta property="og:locale:alternate" content="en_US" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${esc(page.title.ar)}" />`,
    `<meta name="twitter:description" content="${esc(page.description.ar)}" />`,
    `<meta name="twitter:image" content="${image}" />`,
  ];
  return tags.join('\n    ');
}

const ROBOTS_DISALLOW = ['/merchant$', '/merchant/', '/admin', '/api/', '/me/', '/orders', '/notifications', '/profile', '/start', '/prelaunch/start', '/reset-password', '/verify-email'];

/**
 * Public-website SEO without server rendering: index.html carries the home page's tags, and the build
 * writes a copy per public page (dist/merchants/index.html, dist/how-it-works/index.html, dist/privacy/index.html) with that
 * page's own tags, plus sitemap.xml and robots.txt for the configured site URL (VITE_SITE_URL).
 * Social crawlers don't run JavaScript, so link previews depend on these static tags.
 */
function sitePages(site: string): Plugin {
  let outDir = 'dist';
  return {
    name: 'dealmate-site-pages',
    configResolved(cfg) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    transformIndexHtml(html) {
      if (!SEO_BLOCK.test(html)) throw new Error('index.html is missing the <!-- seo:start --> block');
      return html.replace(SEO_BLOCK, seoHead(site, SITE_META.home, false));
    },
    closeBundle() {
      let html: string;
      try {
        html = readFileSync(resolve(outDir, 'index.html'), 'utf8');
      } catch {
        return; // not a client build
      }
      const home = seoHead(site, SITE_META.home, false);
      if (!html.includes(home)) throw new Error('dist/index.html is missing the generated SEO tags');
      for (const page of [SITE_META.merchants, SITE_META.how, SITE_META.privacy]) {
        const dir = resolve(outDir, page.path.slice(1));
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, 'index.html'), html.replace(home, seoHead(site, page, true)));
      }

      const alternates = (path: string) =>
        (['ar', 'en'] as const).map((l) => `    <xhtml:link rel="alternate" hreflang="${l}" href="${esc(localizedUrl(site, path, l))}" />`).join('\n');
      const urls = SITEMAP_PATHS.map((p) => `  <url>\n    <loc>${site}${p}</loc>\n${alternates(p)}\n  </url>`).join('\n');
      writeFileSync(
        resolve(outDir, 'sitemap.xml'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`,
      );
      writeFileSync(
        resolve(outDir, 'robots.txt'),
        ['User-agent: *', 'Allow: /', 'Allow: /merchant/register', ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`), '', `Sitemap: ${site}/sitemap.xml`, ''].join('\n'),
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const site = (env.VITE_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, '');
  return {
    plugins: [react(), serviceWorkerVersion(), sitePages(site)],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: API, changeOrigin: false },
        '/uploads': { target: API },
        '/sandbox-assets': { target: API },
        '/socket.io': { target: API, ws: true },
      },
    },
    preview: {
      port: 4173,
      proxy: {
        '/api': { target: API, changeOrigin: false },
        '/uploads': { target: API },
        '/sandbox-assets': { target: API },
        '/socket.io': { target: API, ws: true },
      },
    },
    build: {
      sourcemap: true,
      rollupOptions: {
        output: {
          manualChunks: (id: string) => {
            if (id.includes('@mui') || id.includes('@emotion')) return 'mui';
            if (id.includes('@fortawesome')) return 'icons';
            if (id.includes('node_modules')) return 'vendor';
          },
        },
      },
    },
  };
});
