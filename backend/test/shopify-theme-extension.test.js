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

describe('"Available on DealMate" badge (Shopify app block)', () => {
  const badgeLiquid = read('blocks/dealmate-badge.liquid');
  const badgeSchema = JSON.parse(badgeLiquid.split('{% schema %}')[1].split('{% endschema %}')[0]);

  /** Runs assets/badge.js against a stub page; returns the badge element after the script settled. */
  async function runBadge(response) {
    const vm = await import('node:vm');
    const link = { href: 'https://www.dealmate-eg.com/' };
    const badge = { hidden: true, dataset: { dealmateApi: 'https://api.example', dealmateShop: 'hala.myshopify.com' }, querySelector: () => link, parentElement: { querySelector: () => null } };
    const calls = [];
    const context = {
      document: { readyState: 'complete', querySelectorAll: () => [badge], addEventListener: () => {} },
      sessionStorage: { getItem: () => null, setItem: () => {} },
      fetch: async (url, opts) => {
        calls.push([url, opts]);
        if (response instanceof Error) throw response;
        return { ok: true, json: async () => response };
      },
      encodeURIComponent,
      JSON,
      Date,
    };
    vm.runInNewContext(read('assets/badge.js'), context);
    await new Promise((r) => setTimeout(r, 10));
    return { badge, link, calls };
  }

  it('is a section app block with resolved EN/AR translations', () => {
    expect(badgeSchema.target).toBe('section');
    expect(badgeSchema.enabled_on).toBeUndefined(); // any template
    for (const locale of ['en.default', 'ar']) {
      const schemaLocale = json(`locales/${locale}.schema.json`);
      for (const k of JSON.stringify(badgeSchema).match(/t:[\w.]+/g).map((x) => x.slice(2))) expect(typeof lookup(schemaLocale, k), k).toBe('string');
      for (const k of ['badge.title', 'badge.text', 'badge.cta', 'badge.editor_note']) expect(typeof lookup(json(`locales/${locale}.json`), k), k).toBe('string');
    }
    expect(lookup(json('locales/en.default.json'), 'badge.title')).toBe('Available on DealMate');
  });

  it('starts hidden and sends only the public shop domain', () => {
    expect(badgeLiquid).toMatch(/data-dealmate-badge[\s\S]*?\bhidden\b/);
    expect(badgeLiquid).toContain('data-dealmate-shop="{{ shop.permanent_domain | escape }}"');
    const markup = badgeLiquid.replace(/\{%-? comment -?%\}[\s\S]*?\{%-? endcomment -?%\}/, '');
    expect(markup).not.toMatch(/token|secret|api_key|customer\./i);
  });

  it('shows the badge only when DealMate says the store is active', async () => {
    const on = await runBadge({ active: true, name: 'Hala', url: 'https://www.dealmate-eg.com/stores/hala-1a2b3c' });
    expect(on.badge.hidden).toBe(false);
    expect(on.link.href).toBe('https://www.dealmate-eg.com/stores/hala-1a2b3c');
    expect(on.calls[0][0]).toBe('https://api.example/api/public/badge?shop=hala.myshopify.com');
    expect(on.calls[0][1]).toEqual({ credentials: 'omit' });

    for (const response of [{ active: false }, { active: 'yes', url: 'https://x' }, { active: true, url: 'javascript:alert(1)' }, { active: true }, new Error('offline')]) {
      expect((await runBadge(response)).badge.hidden, JSON.stringify(response)).toBe(true);
    }
  });
});

describe('WooCommerce plugin badge (block + shortcode)', () => {
  const plugin = path.resolve(ext, '../../../woocommerce-plugin/dealmate-for-woocommerce');
  const php = (p) => fs.readFileSync(path.join(plugin, p), 'utf8');
  const badge = php('includes/class-dealmate-badge.php');

  it('registers the shortcode and a server-rendered block', () => {
    expect(php('dealmate-for-woocommerce.php')).toMatch(/require_once DEALMATE_DIR \. '\/includes\/class-dealmate-badge\.php';[\s\S]*DealMate_Badge::init\(\);/);
    expect(badge).toContain("add_shortcode( 'dealmate_store_badge'");
    expect(badge).toContain("'render_callback' => array( __CLASS__, 'render_block' )");
    const block = JSON.parse(php('blocks/store-badge/block.json'));
    expect(block).toMatchObject({ name: 'dealmate/store-badge', apiVersion: 3 });
    expect(php('blocks/store-badge/editor.js')).toContain("registerBlockType('dealmate/store-badge'");
    expect(php('blocks/store-badge/editor.js')).toMatch(/save: function \(\) \{ return null; \}/);
  });

  it('never claims availability unless DealMate confirms it, and prints nothing secret', () => {
    // Not connected → no request, inactive; anything but active === true with an https URL → inactive.
    expect(badge).toMatch(/if \( ! DealMate_Settings::is_connected\(\) \) \{\s*return array\( 'active' => false/);
    expect(badge).toContain("true === ( $body['active'] ?? false ) && isset( $body['url'] ) && 0 === strpos( (string) $body['url'], 'https://' )");
    expect(badge).toMatch(/if \( ! \$status\['active'\] \) \{\s*return '';/);
    expect(badge).toContain("/api/public/badge?shop=");
    // Output is escaped and never includes integration credentials.
    expect(badge).not.toMatch(/api_secret|webhook_secret|integration_id/);
    for (const call of badge.match(/\$html \.= .*$/gm)) expect(call).toMatch(/esc_(html|attr|url)|^\$html \.= '<\/?div|\$mark|'<\/div>'/);
  });
});
