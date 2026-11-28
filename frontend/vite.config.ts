import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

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

export default defineConfig({
  plugins: [react(), serviceWorkerVersion()],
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
        manualChunks: (id) => {
          if (id.includes('@mui') || id.includes('@emotion')) return 'mui';
          if (id.includes('@fortawesome')) return 'icons';
          if (id.includes('node_modules')) return 'vendor';
        },
      },
    },
  },
});
