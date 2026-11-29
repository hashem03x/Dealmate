export type GroupStatus =
  | 'OPEN'
  | 'FULL'
  | 'REVALIDATING'
  | 'AWAITING_MERCHANT_CONFIRMATION'
  | 'AWAITING_PAYMENT'
  | 'PAID'
  | 'PROCESSING'
  | 'PARTIALLY_SHIPPED'
  | 'SHIPPED'
  | 'PARTIALLY_DELIVERED'
  | 'COMPLETED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export interface Me {
  id: string;
  email: string;
  displayName: string;
  phone: string | null;
  avatarUrl: string | null;
  role: 'user' | 'merchant' | 'admin';
  locale: 'en' | 'ar';
  emailVerified: boolean;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  avatarUrl: string | null;
}

export interface PublicStore {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  platform: 'shopify' | 'woocommerce' | 'sandbox';
  domain: string | null;
  /** Set only when DealMate's team verified the store's integration. */
  verified?: boolean;
}

export interface Variant {
  id: string;
  title: string;
  options: Record<string, string>;
  price: number;
  available?: boolean;
  inventory?: number | null;
  imageUrl: string | null;
}

export interface Fee {
  code: string;
  label: string;
  amount: number;
}

export interface OfferComponent {
  key: string;
  title: string;
  quantity: number;
  unitAmount: number;
  variantIds: string[];
}

export interface Offer {
  externalOfferId: string;
  title: string;
  description: string;
  currency: string;
  bundlePrice: number;
  components: OfferComponent[];
  maxUnitsPerMember: number | null;
  endsAt: string | null;
  taxesIncluded: boolean;
  memberFees: Fee[];
  conditions: string[];
}

export interface ExistingGroupRef {
  id: string;
  status: GroupStatus;
  joinable: boolean;
  requiredQuantity: number;
  confirmedQuantity: number;
  remainingQuantity: number;
  expiresAt: string;
}

export interface ResolvedDeal {
  canonicalUrl: string;
  store: PublicStore;
  product: {
    id: string;
    title: string;
    description: string;
    category: string | null;
    images: string[];
    url: string | null;
    currency: string;
    variants: Variant[];
  };
  preselectedVariantId: string | null;
  offers: Array<{
    dealKey: string;
    offer: Offer;
    fingerprint: string;
    eligible: boolean;
    problems: Array<{ code: string; message: string }>;
    existingGroup: ExistingGroupRef | null;
  }>;
  limits: { minDurationHours: number; maxDurationHours: number };
}

export interface GroupComponent {
  key: string;
  title: string;
  requiredQuantity: number;
  unitAmount: number;
  variantIds: string[];
  openQuantity: number;
  reservedQuantity: number;
  confirmedQuantity: number;
}

export interface Group {
  id: string;
  status: GroupStatus;
  statusReason: string | null;
  blockedReason: string | null;
  store: PublicStore | null;
  creator: PublicUser | null;
  product: {
    externalProductId: string;
    title: string;
    description: string;
    category: string | null;
    images: string[];
    url: string | null;
    variants: Variant[];
  };
  offer: {
    externalOfferId: string;
    title: string;
    description: string;
    conditions: string[];
    currency: string;
    bundlePrice: number;
    taxesIncluded: boolean;
    memberFees: Fee[];
    maxUnitsPerMember: number | null;
    endsAt: string | null;
  };
  components: GroupComponent[];
  requiredQuantity: number;
  reservedQuantity: number;
  confirmedQuantity: number;
  remainingQuantity: number;
  memberCount: number;
  unitPriceFrom: number;
  unitPriceTo: number;
  expiresAt: string;
  fullAt: string | null;
  fulfillment: { total: number; shipped: number; delivered: number; cancelled: number } | null;
  createdAt: string;
}

export interface Line {
  componentKey: string;
  componentTitle: string | null;
  variantId: string;
  variantTitle: string | null;
  options?: Record<string, string>;
  quantity: number;
  unitAmount: number;
  lineAmount: number;
}

export interface Membership {
  id: string;
  role: 'CREATOR' | 'MEMBER';
  status: string;
  lines: Line[];
  quantity: number;
  itemsAmount: number;
  fees: Fee[];
  feesAmount: number;
  totalAmount: number;
  currency: string;
  paymentStatus: string;
  confirmedAt: string | null;
}

export interface Reservation {
  id: string;
  groupId: string;
  status: string;
  lines: Line[];
  quantity: number;
  quote: { itemsAmount: number; fees: Fee[]; feesAmount: number; totalAmount: number; currency: string };
  expiresAt: string;
}

export interface GroupDetail {
  group: Group;
  members: Array<{
    user: PublicUser;
    role: 'CREATOR' | 'MEMBER';
    quantity: number;
    items: Array<{ componentTitle: string | null; variantTitle: string | null; quantity: number }>;
    joinedAt: string;
  }>;
  activity: Array<{
    id: string;
    type: 'CREATED' | 'MEMBER_JOINED' | 'MEMBER_LEFT' | 'STATUS_CHANGED';
    actor: PublicUser | null;
    quantity: number | null;
    status: GroupStatus | null;
    message: string | null;
    createdAt: string;
  }>;
  viewer: { isCreator: boolean; membership: Membership | null; reservation: Reservation | null } | null;
}

export interface Address {
  id: string;
  label: string | null;
  recipientName: string;
  phone: string;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  regionCode: string | null;
  postalCode: string | null;
  countryCode: string;
  building?: string | null;
  floor?: string | null;
  apartment?: string | null;
  landmark?: string | null;
  deliveryNotes?: string | null;
  isDefault: boolean;
}

export interface Shipment {
  id: string;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  status: 'PENDING' | 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'FAILED' | 'CANCELLED';
  estimatedDeliveryAt: string | null;
  deliveredAt: string | null;
  events: Array<{ status: string; at: string }>;
  updatedAt: string;
}

export interface Payment {
  id: string;
  status: string;
  amount: number;
  currency: string;
  provider: string;
  nextAction: { type: string; url: string } | null;
  refundedAmount: number;
  createdAt: string;
}

export interface CustomerOrder {
  id: string;
  groupId: string;
  status: string;
  statusHistory: Array<{ status: string; at: string; note: string | null }>;
  store: PublicStore | null;
  group: { id: string; status: GroupStatus; paymentDeadline: string | null } | null;
  product: { externalProductId: string; title: string; imageUrl?: string };
  offer: { externalOfferId: string; title: string };
  lines: Array<{ componentTitle: string | null; variantTitle: string | null; quantity: number; unitAmount: number; lineAmount: number }>;
  currency: string;
  itemsAmount: number;
  fees: Fee[];
  feesAmount: number;
  totalAmount: number;
  shippingAddress: Omit<Address, 'id' | 'label' | 'isDefault'>;
  externalOrderName: string | null;
  merchantDecision: { result: string; at: string } | null;
  shipments: Shipment[];
  payment: Payment | null;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  params: Record<string, unknown>;
  read: boolean;
  createdAt: string;
}

export interface Selection {
  componentKey: string;
  variantId: string;
  quantity: number;
}
