import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { shopifyAdapter } from '../src/modules/integrations/shopify/adapter.js';
import { THEME_BLOCK_HANDLE, themeEditorUrl } from '../src/modules/integrations/shopify/oauth.js';

const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../shopify-app/extensions/dealmate-group-buy');
const read = (p) => fs.readFileSync(path.join(ext, p), 'utf8');
const json = (p) => JSON.parse(read(p));
const lookup = (obj, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

const blockFile = `blocks/${THEME_BLOCK_HANDLE}.liquid`;
const liquid = read(blockFile);
const schema = JSON.parse(liquid.split('{% schema %}')[1].split('{% endschema %}')[0]);

describe('Shopify theme app extension', () => {
  it('is a theme extension whose app block is limited to product templates', () => {
    expect(read('shopify.extension.toml')).toMatch(/^type = "theme"$/m);
    expect(schema.target).toBe('section');
    expect(schema.enabled_on.templates).toEqual(['product']);
    for (const asset of [schema.stylesheet, schema.javascript]) expect(fs.existsSync(path.join(ext, 'assets', asset))).toBe(true);
  });

  it('resolves every translation key in English and Arabic', () => {
    const schemaKeys = JSON.stringify(schema).match(/t:[\w.]+/g).map((k) => k.slice(2));
    const storefrontKeys = [...liquid.matchAll(/'([\w.]+)'\s*\|\s*t\b/g)].map((m) => m[1]);
    expect(schemaKeys.length).toBeGreaterThan(5);
    expect(storefrontKeys).toEqual(expect.arrayContaining(['group_buy.button', 'group_buy.note']));
    for (const locale of ['en.default', 'ar']) {
      const schemaLocale = json(`locales/${locale}.schema.json`);
      const storefront = json(`locales/${locale}.json`);
      for (const k of schemaKeys) expect(typeof lookup(schemaLocale, k), `${locale}.schema.json ${k}`).toBe('string');
      for (const k of storefrontKeys) expect(typeof lookup(storefront, k), `${locale}.json ${k}`).toBe('string');
    }
  });

  it('stays within Shopify extension limits and edits no theme files', () => {
    expect(schema.name.length).toBeLessThan(25);
    expect(Buffer.byteLength(read(`assets/${schema.javascript}`))).toBeLessThan(10 * 1024);
    expect(Buffer.byteLength(read(`assets/${schema.stylesheet}`))).toBeLessThan(100 * 1024);
    // The integration is self-contained: no Asset API / ScriptTag usage anywhere in the backend.
    const src = path.resolve(ext, '../../../backend/src');
    const files = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js'));
    for (const f of files) expect(fs.readFileSync(path.join(src, f), 'utf8')).not.toMatch(/scriptTagCreate|script_tags|themeFilesUpsert|\/assets\.json/);
  });

  it('links to a product URL that DealMate resolves, variant included', () => {
    // The block builds `${shop.url}${product.url}?variant=<id>` (product.url may carry a locale prefix).
    for (const p of ['/products/cotton-tee', '/ar/products/cotton-tee', '/collections/summer/products/cotton-tee']) {
      expect(shopifyAdapter.matchProductUrl({ path: p, params: { variant: '4455667788' } })).toEqual({
        handle: 'cotton-tee',
        variantId: 'gid://shopify/ProductVariant/4455667788',
      });
    }
    expect(liquid).toContain("assign dealmate_start = 'https://www.dealmate-eg.com/start'");
    expect(liquid).toMatch(/linked \| url_encode \| prepend: '\?url=' \| prepend: dealmate_start/);
  });

  it('builds the theme-editor deep link for the app block', () => {
    const url = new URL(themeEditorUrl('Demo-Store.myshopify.com'));
    expect(url.origin + url.pathname).toBe('https://demo-store.myshopify.com/admin/themes/current/editor');
    expect(url.searchParams.get('template')).toBe('product');
    expect(url.searchParams.get('addAppBlockId')).toBe(`test-shopify-key/${THEME_BLOCK_HANDLE}`);
    expect(url.searchParams.get('target')).toBe('mainSection');
    expect(() => themeEditorUrl('evil.example.com')).toThrow();
  });
});
