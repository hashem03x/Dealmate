import { toMinor } from '../../../utils/money.js';

/**
 * Shopify Bundles → DealMate group offers, with no extra setup by the merchant.
 *
 * A bundle made with the Shopify Bundles app is a parent product whose variants list their component
 * variants (`productVariantComponents`: variant + quantity), usually from other products. DealMate
 * turns it into a group offer:
 *   - bundle price  = the parent variant's price;
 *   - components    = the component products, each with its quantity in the bundle;
 *   - member choice = each member picks the component variants (size, colour…) they want;
 *   - allocation    = the bundle price is split over the components in proportion to their regular
 *                     prices (cheapest eligible variant), rounded so the parts add up exactly.
 * Orders are placed for the component variants (never the parent, which can't be split between people).
 *
 * Multi-option bundles have one parent variant per option combination. When every parent variant has
 * the same price and the same component products/quantities, they collapse into one offer whose
 * components accept any of the products' variants used by the bundle. Otherwise each parent variant
 * becomes its own offer with fixed component variants.
 */

const numericId = (gid) => String(gid).split('/').pop();
const isDefaultOption = (o) => o.name === 'Title' && o.value === 'Default Title';

/** Fields read for the component variants of a bundle (one level deep). */
export const BUNDLE_COMPONENT_FIELDS = `
  quantity
  productVariant {
    id title price availableForSale inventoryQuantity inventoryPolicy taxable requiresComponents
    selectedOptions { name value }
    inventoryItem { tracked }
    image { url }
    product { id title status }
  }
`;

/** A component variant as a NormalizedVariant, labelled with its product so members know what they pick. */
export function normalizeComponentVariant(v, currency) {
  const options = v.selectedOptions.filter((o) => !isDefaultOption(o));
  return {
    id: v.id,
    title: options.length ? `${v.product.title} — ${v.title}` : v.product.title,
    options: Object.fromEntries(options.map((o) => [o.name, o.value])),
    price: toMinor(v.price, currency),
    available: Boolean(v.availableForSale) && v.product.status === 'ACTIVE',
    inventory: v.inventoryItem?.tracked && v.inventoryPolicy === 'DENY' ? v.inventoryQuantity : null,
    imageUrl: v.image?.url ?? null,
    // A bundle inside a bundle can't be split further.
    unsupportedType: v.requiresComponents ? 'BUNDLE_PARENT' : null,
  };
}

/**
 * @param {Array<{ id, title, price, productVariantComponents: { nodes: Array<{ quantity, productVariant }> } }>} parentVariants
 * @returns {{ variants: object[], parents: Array<{ id, title, price, components: Array<{ variantId, productId, productTitle, quantity }> }>, taxable: Record<string, boolean> }}
 */
export function readBundle(parentVariants, currency) {
  const variants = new Map();
  const taxable = {};
  const parents = [];
  for (const pv of parentVariants) {
    const nodes = pv.productVariantComponents?.nodes ?? [];
    if (!nodes.length) continue;
    const components = nodes.map((c) => {
      const v = c.productVariant;
      if (!variants.has(v.id)) variants.set(v.id, normalizeComponentVariant(v, currency));
      taxable[v.id] = v.taxable !== false;
      return { variantId: v.id, productId: v.product.id, productTitle: v.product.title, quantity: c.quantity };
    });
    parents.push({ id: pv.id, title: pv.title, price: toMinor(pv.price, currency), components });
  }
  return { variants: [...variants.values()], parents, taxable };
}

/**
 * Splits `bundlePrice` over components in proportion to `refPrice × quantity`, in whole minor units,
 * so that Σ quantity × unitAmount === bundlePrice exactly. When a remainder can't be spread over all
 * units of a component, that component is split in two (same variants, unit amounts 1 minor unit apart).
 * @param {number} bundlePrice minor units
 * @param {Array<{ key: string, title: string, quantity: number, refPrice: number, variantIds: string[] }>} comps
 */
export function allocateBundlePrice(bundlePrice, comps) {
  const weight = comps.reduce((s, c) => s + c.quantity * c.refPrice, 0);
  if (!(weight > 0) || !Number.isSafeInteger(bundlePrice) || bundlePrice < 0) return null;
  const rows = comps.map((c, i) => {
    const scaled = bundlePrice * c.refPrice; // < 2^53 for any realistic price
    return { c, i, base: Math.floor(scaled / weight), frac: scaled % weight };
  });
  let rest = bundlePrice - rows.reduce((s, r) => s + r.c.quantity * r.base, 0);
  const plus = new Map();
  for (const r of [...rows].sort((a, b) => b.frac - a.frac || a.i - b.i)) {
    if (rest <= 0) break;
    const k = Math.min(rest, r.c.quantity);
    plus.set(r.i, k);
    rest -= k;
  }
  const out = [];
  for (const r of rows) {
    const { refPrice, ...c } = r.c;
    const k = plus.get(r.i) ?? 0;
    if (k === 0) out.push({ ...c, unitAmount: r.base });
    else if (k === c.quantity) out.push({ ...c, unitAmount: r.base + 1 });
    else {
      out.push({ ...c, quantity: c.quantity - k, unitAmount: r.base });
      out.push({ ...c, key: `${c.key}-2`, quantity: k, unitAmount: r.base + 1 });
    }
  }
  return out;
}

const signature = (parent) =>
  parent.components
    .map((c) => `${c.productId}×${c.quantity}`)
    .sort()
    .join('|');

/**
 * Builds the NormalizedOffers for a bundle product.
 * @param {{ id, title, description, currency, active, variants: object[] }} product  normalized bundle product
 * @param {{ parents: ReturnType<typeof readBundle>['parents'], taxable: Record<string, boolean>, shopTaxesIncluded: boolean }} bundle
 */
export function buildBundleOffers(product, bundle) {
  const priceOf = new Map(product.variants.map((v) => [v.id, v.price]));
  const taxesKnown = (variantIds) => bundle.shopTaxesIncluded || variantIds.every((id) => bundle.taxable[id] === false);
  const offer = (externalOfferId, title, price, comps) => {
    const components = allocateBundlePrice(price, comps) ?? [];
    return {
      externalOfferId,
      productId: product.id,
      title,
      description: product.description ?? '',
      currency: product.currency,
      bundlePrice: price,
      components,
      maxUnitsPerMember: null,
      startsAt: null,
      endsAt: null,
      taxesIncluded: taxesKnown(comps.flatMap((c) => c.variantIds)),
      memberFees: [],
      conditions: [],
      active: product.active && components.length > 0,
    };
  };

  const parents = bundle.parents;
  if (!parents.length) return [];
  // Same product twice in one bundle (e.g. 1 black + 1 white tee) must keep its exact variants.
  const repeatsProduct = parents.some((p) => new Set(p.components.map((c) => c.productId)).size !== p.components.length);
  const mergeable = !repeatsProduct && parents.every((p) => p.price === parents[0].price && signature(p) === signature(parents[0]));

  if (mergeable) {
    const byProduct = new Map();
    for (const p of parents) {
      for (const c of p.components) {
        const entry = byProduct.get(c.productId) ?? { key: `p${numericId(c.productId)}`, title: c.productTitle, quantity: c.quantity, variantIds: [] };
        if (!entry.variantIds.includes(c.variantId)) entry.variantIds.push(c.variantId);
        byProduct.set(c.productId, entry);
      }
    }
    const comps = [...byProduct.values()].map((c) => ({ ...c, refPrice: Math.min(...c.variantIds.map((id) => priceOf.get(id))) }));
    return [offer(`bundle:${product.id}`, product.title, parents[0].price, comps)];
  }

  return parents.map((p) => {
    const comps = p.components.map((c) => ({
      key: `v${numericId(c.variantId)}`,
      title: product.variants.find((v) => v.id === c.variantId)?.title ?? c.productTitle,
      quantity: c.quantity,
      variantIds: [c.variantId],
      refPrice: priceOf.get(c.variantId),
    }));
    const title = p.title && p.title !== 'Default Title' ? `${product.title} — ${p.title}` : product.title;
    return offer(`bundle:${p.id}`, title, p.price, comps);
  });
}
