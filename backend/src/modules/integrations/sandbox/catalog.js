/**
 * DEVELOPMENT/TEST FIXTURE — not real merchant data.
 * Catalog for the sandbox store adapter. Prices are minor units (EGP piastres).
 */
const asset = (name) => `/sandbox-assets/${name}.svg`;

const tees = [];
for (const [color, hex] of [['Black', 'black'], ['White', 'white'], ['Navy', 'navy']]) {
  for (const size of ['S', 'M', 'L', 'XL']) {
    tees.push({
      id: `tee-${hex}-${size.toLowerCase()}`,
      title: `${color} / ${size}`,
      options: { Color: color, Size: size },
      price: 65000,
      available: true,
      inventory: size === 'XL' && color === 'White' ? 0 : 25,
      imageUrl: asset(`tee-${hex}`),
    });
  }
}

export const SANDBOX_PRODUCTS = [
  {
    id: 'p-tee',
    handle: 'everyday-cotton-tee',
    title: 'Everyday Heavyweight Cotton Tee',
    description: '240 gsm combed Egyptian cotton, boxy fit, pre-shrunk. Each tee ships separately to its buyer.',
    category: 'Apparel',
    images: [asset('tee-black'), asset('tee-white'), asset('tee-navy')],
    currency: 'EGP',
    active: true,
    variants: tees,
    offers: [
      {
        externalOfferId: 'o-tee-3for1500',
        title: 'Any 3 tees for EGP 1,500',
        description: 'Mix colours and sizes. Regular price EGP 650 each.',
        currency: 'EGP',
        bundlePrice: 150000,
        components: [{ key: 'tee', title: 'Cotton tee', quantity: 3, unitAmount: 50000, variantIds: tees.map((t) => t.id) }],
        maxUnitsPerMember: 2,
        taxesIncluded: true,
        memberFees: [],
        conditions: ['Prices include VAT', 'Shipping is free within Egypt'],
        active: true,
      },
    ],
  },
  {
    id: 'p-brew',
    handle: 'home-brew-starter-set',
    title: 'Home Brew Starter Set',
    description: 'Ceramic-burr hand grinder, single-origin Ethiopian beans and 100 paper filters, sold as one set.',
    category: 'Kitchen',
    images: [asset('brew-set')],
    currency: 'EGP',
    active: true,
    variants: [
      { id: 'brew-grinder', title: 'Hand grinder', options: { Item: 'Hand grinder' }, price: 120000, available: true, inventory: 10, imageUrl: asset('brew-set') },
      { id: 'brew-beans', title: 'Beans, 250 g', options: { Item: 'Beans, 250 g' }, price: 60000, available: true, inventory: 40, imageUrl: asset('brew-set') },
      { id: 'brew-filters', title: 'Paper filters ×100', options: { Item: 'Paper filters ×100' }, price: 15000, available: true, inventory: null, imageUrl: asset('brew-set') },
    ],
    offers: [
      {
        externalOfferId: 'o-brew-set',
        title: 'Full set for EGP 1,300',
        description: 'Split the set: one person takes the grinder, one the beans, one the filters.',
        currency: 'EGP',
        bundlePrice: 130000,
        components: [
          { key: 'grinder', title: 'Hand grinder', quantity: 1, unitAmount: 80000, variantIds: ['brew-grinder'] },
          { key: 'beans', title: 'Beans, 250 g', quantity: 1, unitAmount: 50000, variantIds: ['brew-beans'] },
          { key: 'filters', title: 'Paper filters ×100', quantity: 1, unitAmount: 0, variantIds: ['brew-filters'] },
        ],
        maxUnitsPerMember: null,
        taxesIncluded: true,
        memberFees: [{ code: 'SHIPPING', label: 'Shipping', amount: 4000 }],
        conditions: ['Filters are free with the set', 'EGP 40 shipping per order'],
        active: true,
      },
    ],
  },
  {
    id: 'p-towel',
    handle: 'bamboo-bath-towel',
    title: 'Bamboo Bath Towel',
    description: 'Soft, quick-drying bamboo-cotton blend, 70 × 140 cm.',
    category: 'Home',
    images: [asset('towel')],
    currency: 'EGP',
    active: true,
    variants: ['Sand', 'Sage', 'Slate'].map((c) => ({
      id: `towel-${c.toLowerCase()}`,
      title: c,
      options: { Color: c },
      price: 55000,
      available: true,
      inventory: 30,
      imageUrl: asset('towel'),
    })),
    offers: [
      {
        externalOfferId: 'o-towel-4',
        title: '4 towels for EGP 1,800',
        description: 'Regular price EGP 550 each.',
        currency: 'EGP',
        bundlePrice: 180000,
        components: [{ key: 'towel', title: 'Bath towel', quantity: 4, unitAmount: 45000, variantIds: ['towel-sand', 'towel-sage', 'towel-slate'] }],
        maxUnitsPerMember: null,
        taxesIncluded: true,
        memberFees: [],
        conditions: ['Prices include VAT'],
        active: true,
      },
    ],
  },
  {
    id: 'p-mug',
    handle: 'stoneware-mug',
    title: 'Stoneware Mug',
    description: 'Hand-glazed 350 ml mug.',
    category: 'Kitchen',
    images: [asset('mug')],
    currency: 'EGP',
    active: true,
    variants: [{ id: 'mug-ivory', title: 'Ivory', options: { Color: 'Ivory' }, price: 40000, available: true, inventory: 50, imageUrl: asset('mug') }],
    offers: [
      {
        // Intentionally ineligible: EGP 1,000 can't be split into 3 exact per-unit amounts and the
        // store didn't define one. DealMate refuses it instead of rounding.
        externalOfferId: 'o-mug-3for1000',
        title: '3 mugs for EGP 1,000',
        description: '',
        currency: 'EGP',
        bundlePrice: 100000,
        components: [{ key: 'mug', title: 'Mug', quantity: 3, unitAmount: 33333, variantIds: ['mug-ivory'] }],
        maxUnitsPerMember: null,
        taxesIncluded: true,
        memberFees: [],
        conditions: [],
        active: true,
      },
    ],
  },
];
