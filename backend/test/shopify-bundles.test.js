import { beforeEach, describe, expect, it, vi } from 'vitest';
import { offerFingerprint, validateOffer } from '../src/modules/deals/pricing.js';
import { allocateBundlePrice, buildBundleOffers, readBundle } from '../src/modules/integrations/shopify/bundles.js';

// Shopify GraphQL is mocked: these tests cover how Shopify Bundles data becomes DealMate offers.
const graphql = vi.fn();
vi.mock('../src/modules/integrations/shopify/client.js', () => ({
  shopifyGraphql: (...args) => graphql(...args),
  assertNoUserErrors: () => {},
  SHOP_DOMAIN_RE: /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/,
}));
const { shopifyAdapter } = await import('../src/modules/integrations/shopify/adapter.js');

const P = (n) => `gid://shopify/Product/${n}`;
const V = (n) => `gid://shopify/ProductVariant/${n}`;
const variant = (id, product, { title = 'Default Title', price, options, qty = 10, taxable = true, status = 'ACTIVE' } = {}) => ({
  id: V(id),
  title,
  price,
  availableForSale: true,
  inventoryQuantity: qty,
  inventoryPolicy: 'DENY',
  taxable,
  requiresComponents: false,
  selectedOptions: options ?? [{ name: 'Title', value: 'Default Title' }],
  inventoryItem: { tracked: true },
  image: null,
  product: { id: P(product.id), title: product.title, status },
});
const TEE = { id: 1, title: 'Cotton Tee' };
const MUG = { id: 2, title: 'Mug' };
const CAP = { id: 3, title: 'Cap' };
const teeS = variant(11, TEE, { title: 'S', price: '650.00', options: [{ name: 'Size', value: 'S' }] });
const teeM = variant(12, TEE, { title: 'M', price: '650.00', options: [{ name: 'Size', value: 'M' }] });
const mug = variant(21, MUG, { price: '400.00' });
const cap = variant(31, CAP, { price: '500.00' });
const parent = (id, title, price, comps) => ({ id: V(id), title, price, productVariantComponents: { nodes: comps.map(([v, quantity]) => ({ quantity, productVariant: v })) } });

const bundleProduct = (parents, { shopTaxesIncluded = true } = {}) => {
  const bundle = { ...readBundle(parents, 'EGP'), shopTaxesIncluded };
  return { product: { id: P(99), title: 'Starter bundle', description: '', currency: 'EGP', active: true, variants: bundle.variants }, bundle };
};
const sum = (offer) => offer.components.reduce((s, c) => s + c.quantity * c.unitAmount, 0);

describe('Shopify Bundles → group offers', () => {
  it('turns a fixed bundle of three products into one eligible offer, price split by regular prices', () => {
    const { product, bundle } = bundleProduct([parent(901, 'Default Title', '1500.00', [[teeS, 1], [mug, 1], [cap, 1]])]);
    const [offer] = buildBundleOffers(product, bundle);
    expect(offer.externalOfferId).toBe(`bundle:${P(99)}`);
    expect(offer.bundlePrice).toBe(150000);
    expect(offer.components.map((c) => [c.key, c.title, c.quantity])).toEqual([
      ['p1', 'Cotton Tee', 1],
      ['p2', 'Mug', 1],
      ['p3', 'Cap', 1],
    ]);
    // 650 : 400 : 500 of 1550 → 629.03 / 387.10 / 483.87, rounded to add up to exactly 1500.
    expect(offer.components.map((c) => c.unitAmount)).toEqual([62903, 38710, 48387]);
    expect(sum(offer)).toBe(150000);
    expect(validateOffer(offer, product)).toMatchObject({ eligible: true, problems: [] });
    // Component variants are what members choose, labelled with their product.
    expect(product.variants.map((v) => v.title)).toEqual(['Cotton Tee — S', 'Mug', 'Cap']);
    expect(product.variants.find((v) => v.title === 'Mug').options).toEqual({});
  });

  it('merges a multi-option bundle so each member picks their own size', () => {
    const { product, bundle } = bundleProduct([
      parent(901, 'S', '1500.00', [[teeS, 1], [mug, 1], [cap, 1]]),
      parent(902, 'M', '1500.00', [[teeM, 1], [mug, 1], [cap, 1]]),
    ]);
    const offers = buildBundleOffers(product, bundle);
    expect(offers).toHaveLength(1);
    expect(offers[0].components[0]).toMatchObject({ key: 'p1', variantIds: [V(11), V(12)] });
    expect(validateOffer(offers[0], product).eligible).toBe(true);
  });

  it('keeps one offer per option when prices differ, or when a product appears twice', () => {
    const differentPrices = bundleProduct([
      parent(901, 'S', '900.00', [[teeS, 1], [mug, 1]]),
      parent(902, 'M', '950.00', [[teeM, 1], [mug, 1]]),
    ]);
    const offers = buildBundleOffers(differentPrices.product, differentPrices.bundle);
    expect(offers.map((o) => [o.externalOfferId, o.title, o.bundlePrice])).toEqual([
      [`bundle:${V(901)}`, 'Starter bundle — S', 90000],
      [`bundle:${V(902)}`, 'Starter bundle — M', 95000],
    ]);
    for (const o of offers) expect(validateOffer(o, differentPrices.product).eligible).toBe(true);

    const twoOfOneProduct = bundleProduct([parent(903, 'Default Title', '1200.00', [[teeS, 1], [teeM, 1]])]);
    const [o] = buildBundleOffers(twoOfOneProduct.product, twoOfOneProduct.bundle);
    expect(o.components.map((c) => c.variantIds)).toEqual([[V(11)], [V(12)]]);
    expect(sum(o)).toBe(120000);
  });

  it('multipacks: quantities are respected and remainders split exactly', () => {
    const { product, bundle } = bundleProduct([parent(904, 'Default Title', '1500.00', [[teeS, 3]])]);
    const [offer] = buildBundleOffers(product, bundle);
    expect(offer.components).toEqual([expect.objectContaining({ key: 'p1', quantity: 3, unitAmount: 50000 })]);
    expect(validateOffer(offer, product).eligible).toBe(true);
    // 1000 over 3+3 equal units can't be even: one unit carries the extra piastre.
    const parts = allocateBundlePrice(1000, [
      { key: 'a', title: 'A', quantity: 3, refPrice: 100, variantIds: ['x'] },
      { key: 'b', title: 'B', quantity: 3, refPrice: 100, variantIds: ['y'] },
    ]);
    expect(parts.reduce((s, c) => s + c.quantity * c.unitAmount, 0)).toBe(1000);
    expect(parts.every((c) => c.unitAmount <= 100 + 67)).toBe(true);
    expect(parts.map((c) => [c.key, c.quantity, c.unitAmount])).toEqual([
      ['a', 3, 167],
      ['b', 2, 166],
      ['b-2', 1, 167],
    ]);
  });

  it('reports the real problem instead of hiding the offer', () => {
    const noTax = bundleProduct([parent(901, 'Default Title', '1500.00', [[teeS, 1], [mug, 1]])], { shopTaxesIncluded: false });
    const [offer] = buildBundleOffers(noTax.product, noTax.bundle);
    expect(validateOffer(offer, noTax.product).problems.map((p) => p.code)).toContain('TAXES_NOT_DETERMINABLE');
    // Untaxed items are fine even when the shop adds tax on top.
    const untaxed = bundleProduct([parent(901, 'Default Title', '700.00', [[variant(41, CAP, { price: '400.00', taxable: false }), 2]])], { shopTaxesIncluded: false });
    expect(validateOffer(buildBundleOffers(untaxed.product, untaxed.bundle)[0], untaxed.product).eligible).toBe(true);
    // A bundle priced above its parts can't be split without overcharging someone.
    const pricey = bundleProduct([parent(901, 'Default Title', '2000.00', [[teeS, 1], [mug, 1]])]);
    expect(validateOffer(buildBundleOffers(pricey.product, pricey.bundle)[0], pricey.product).problems.map((p) => p.code)).toContain('PRICE_ABOVE_LIST');
    // A component product that's no longer active can't be chosen.
    const draft = bundleProduct([parent(901, 'Default Title', '900.00', [[variant(51, { id: 5, title: 'Old' }, { price: '500.00', status: 'DRAFT' }), 2]])]);
    expect(validateOffer(buildBundleOffers(draft.product, draft.bundle)[0], draft.product).problems.map((p) => p.code)).toContain('OUT_OF_STOCK');
  });

  it('is stable: the same bundle always gives the same fingerprint', () => {
    const a = bundleProduct([parent(901, 'S', '1500.00', [[teeS, 1], [mug, 1]]), parent(902, 'M', '1500.00', [[teeM, 1], [mug, 1]])]);
    const b = bundleProduct([parent(901, 'S', '1500.00', [[teeS, 1], [mug, 1]]), parent(902, 'M', '1500.00', [[teeM, 1], [mug, 1]])]);
    expect(offerFingerprint(buildBundleOffers(a.product, a.bundle)[0])).toBe(offerFingerprint(buildBundleOffers(b.product, b.bundle)[0]));
  });
});

describe('Shopify adapter with a Shopify Bundles product', () => {
  const integration = { _id: 'i1', externalShopId: 'dev-store.myshopify.com' };
  const parentNode = { id: V(901), title: 'Default Title', price: '1500.00', availableForSale: true, inventoryQuantity: 0, inventoryPolicy: 'DENY', selectedOptions: [{ name: 'Title', value: 'Default Title' }], requiresComponents: true, productVariantComponents: { nodes: [{ id: 'c1' }] }, inventoryItem: { tracked: false }, image: null };

  beforeEach(() => {
    graphql.mockReset();
    graphql.mockImplementation(async (_i, query) => {
      if (query.includes('hasVariantsThatRequiresComponents'))
        return { shop: { currencyCode: 'EGP' }, product: { id: P(99), title: 'Starter bundle', handle: 'bundle', status: 'ACTIVE', productType: '', onlineStoreUrl: null, description: '', isGiftCard: false, requiresSellingPlan: false, hasVariantsThatRequiresComponents: true, media: { nodes: [] }, variants: { nodes: [parentNode] } } };
      if (query.includes('taxesIncluded'))
        return { shop: { taxesIncluded: true }, product: { variants: { nodes: [parent(901, 'Default Title', '1500.00', [[teeS, 1], [mug, 1], [cap, 1]])], pageInfo: { hasNextPage: false, endCursor: null } } } };
      if (query.includes('metaobjects')) return { metaobjects: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } };
      throw new Error(`unexpected query: ${query.slice(0, 80)}`);
    });
  });

  it('exposes the component variants and a ready offer with no metaobject set up', async () => {
    const product = await shopifyAdapter.getProduct({ integration }, P(99));
    expect(product.variants.map((v) => v.id)).toEqual([V(11), V(21), V(31)]);
    expect(product.variants.some((v) => v.unsupportedType)).toBe(false);
    expect(JSON.stringify(product)).not.toContain('parents'); // bundle internals stay off the stored shape
    const offers = await shopifyAdapter.getActiveDeals({ integration }, P(99), product);
    expect(offers).toHaveLength(1);
    expect(validateOffer(offers[0], product)).toMatchObject({ eligible: true });
  });
});
