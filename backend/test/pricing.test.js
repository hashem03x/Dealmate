import { describe, expect, it } from 'vitest';
import { calculateCommission } from '../src/modules/commissions/commission.model.js';
import { allocateMemberShare, offerFingerprint, reconcileGroup, validateOffer } from '../src/modules/deals/pricing.js';
import { toMinor } from '../src/utils/money.js';

const product = {
  id: 'p1',
  active: true,
  currency: 'EGP',
  variants: [
    { id: 'a', title: 'Item A', price: 100000, available: true, inventory: 10 },
    { id: 'b', title: 'Item B', price: 60000, available: true, inventory: 10 },
    { id: 'c', title: 'Item C', price: 20000, available: true, inventory: null },
  ],
};

const unequalOffer = {
  externalOfferId: 'o1',
  active: true,
  currency: 'EGP',
  bundlePrice: 130000,
  taxesIncluded: true,
  memberFees: [],
  components: [
    { key: 'a', title: 'A', quantity: 1, unitAmount: 80000, variantIds: ['a'] },
    { key: 'b', title: 'B', quantity: 1, unitAmount: 50000, variantIds: ['b'] },
    { key: 'c', title: 'C', quantity: 1, unitAmount: 0, variantIds: ['c'] },
  ],
};

describe('offer validation (authoritative pricing)', () => {
  it('accepts an offer whose per-item prices reconcile exactly with the bundle price', () => {
    expect(validateOffer(unequalOffer, product)).toEqual({ eligible: true, problems: [] });
  });

  it('rejects an offer whose allocations do not add up to the bundle price', () => {
    const bad = { ...unequalOffer, bundlePrice: 150000 };
    const r = validateOffer(bad, product);
    expect(r.eligible).toBe(false);
    expect(r.problems.map((p) => p.code)).toContain('ALLOCATION_MISMATCH');
  });

  it('refuses to round an indivisible equal split (EGP 1,000 / 3)', () => {
    const offer = { ...unequalOffer, bundlePrice: 100000, components: [{ key: 'x', quantity: 3, unitAmount: 33333, variantIds: ['a'] }] };
    expect(validateOffer(offer, product).problems.map((p) => p.code)).toContain('ALLOCATION_MISMATCH');
  });

  it('rejects missing/invalid unit amounts, unknown variants and prices above list', () => {
    const offer = {
      ...unequalOffer,
      components: [
        { key: 'a', quantity: 1, unitAmount: NaN, variantIds: ['a'] },
        { key: 'b', quantity: 1, unitAmount: 70000, variantIds: ['b'] },
        { key: 'z', quantity: 1, unitAmount: 0, variantIds: ['nope'] },
      ],
    };
    const codes = validateOffer(offer, product).problems.map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(['INVALID_AMOUNT', 'PRICE_ABOVE_LIST', 'UNKNOWN_VARIANT']));
  });

  it('rejects offers where taxes are not determinable, currency differs, or the bundle is one unit', () => {
    expect(validateOffer({ ...unequalOffer, taxesIncluded: false }, product).problems.map((p) => p.code)).toContain('TAXES_NOT_DETERMINABLE');
    expect(validateOffer({ ...unequalOffer, currency: 'USD' }, product).problems.map((p) => p.code)).toContain('CURRENCY_MISMATCH');
    const single = { ...unequalOffer, bundlePrice: 80000, components: [unequalOffer.components[0]] };
    expect(validateOffer(single, product).problems.map((p) => p.code)).toContain('BUNDLE_TOO_SMALL');
  });

  it('rejects ended offers and out-of-stock bundles', () => {
    expect(validateOffer({ ...unequalOffer, endsAt: '2000-01-01T00:00:00Z' }, product).problems.map((p) => p.code)).toContain('OFFER_ENDED');
    const lowStock = { ...product, variants: product.variants.map((v) => (v.id === 'a' ? { ...v, inventory: 0 } : v)) };
    expect(validateOffer(unequalOffer, lowStock).problems.map((p) => p.code)).toContain('OUT_OF_STOCK');
  });
});

describe('member allocation', () => {
  it('prices a member by the merchant-defined unit amounts, not an equal split', () => {
    const a = allocateMemberShare(unequalOffer, [{ componentKey: 'a', variantId: 'a', quantity: 1 }]);
    const c = allocateMemberShare(unequalOffer, [{ componentKey: 'c', variantId: 'c', quantity: 1 }]);
    expect(a.totalAmount).toBe(80000);
    expect(c.totalAmount).toBe(0);
  });

  it('lets one member take multiple units and merges duplicate lines', () => {
    const offer = { currency: 'EGP', memberFees: [], components: [{ key: 't', unitAmount: 50000, variantIds: ['a', 'b'] }] };
    const r = allocateMemberShare(offer, [
      { componentKey: 't', variantId: 'a', quantity: 1 },
      { componentKey: 't', variantId: 'a', quantity: 1 },
      { componentKey: 't', variantId: 'b', quantity: 1 },
    ]);
    expect(r.quantity).toBe(3);
    expect(r.lines).toHaveLength(2);
    expect(r.itemsAmount).toBe(150000);
  });

  it('adds explicitly disclosed per-member fees', () => {
    const r = allocateMemberShare({ ...unequalOffer, memberFees: [{ code: 'SHIPPING', label: 'Shipping', amount: 4000 }] }, [{ componentKey: 'b', variantId: 'b', quantity: 1 }]);
    expect(r).toMatchObject({ itemsAmount: 50000, feesAmount: 4000, totalAmount: 54000 });
  });

  it('rejects variants outside the component and per-member limits', () => {
    expect(() => allocateMemberShare(unequalOffer, [{ componentKey: 'a', variantId: 'b', quantity: 1 }])).toThrow(/not part of this bundle/);
    const limited = { ...unequalOffer, maxUnitsPerMember: 1 };
    expect(() =>
      allocateMemberShare(limited, [
        { componentKey: 'a', variantId: 'a', quantity: 1 },
        { componentKey: 'b', variantId: 'b', quantity: 1 },
      ]),
    ).toThrow(/up to 1/);
  });

  it('reconciles a full group exactly with the bundle total plus disclosed fees', () => {
    const offer = { ...unequalOffer, memberFees: [{ code: 'SHIPPING', label: 'Shipping', amount: 4000 }] };
    const members = ['a', 'b', 'c'].map((k) => allocateMemberShare(offer, [{ componentKey: k, variantId: k, quantity: 1 }]));
    expect(reconcileGroup(offer, members)).toMatchObject({ ok: true, items: 130000, fees: 12000 });
    expect(reconcileGroup(offer, members.slice(1)).ok).toBe(false); // B + C = 500 ≠ 1,300
  });

  it('fingerprint changes when a price changes, not when order of components changes', () => {
    const reordered = { ...unequalOffer, components: [...unequalOffer.components].reverse() };
    expect(offerFingerprint(reordered)).toBe(offerFingerprint(unequalOffer));
    const changed = { ...unequalOffer, components: unequalOffer.components.map((c) => (c.key === 'a' ? { ...c, unitAmount: 79000 } : c)) };
    expect(offerFingerprint(changed)).not.toBe(offerFingerprint(unequalOffer));
  });
});

describe('money', () => {
  it('converts decimals to minor units without float drift and refuses excess precision', () => {
    expect(toMinor('1500.00', 'EGP')).toBe(150000);
    expect(toMinor('0.1', 'EGP')).toBe(10);
    expect(() => toMinor('1.005', 'EGP')).toThrow();
    expect(calculateCommission(150000, 500)).toBe(7500);
  });
});
