import type { PublicUser } from '../../types';

/** Pre-Launch Groups: interest collection for stores that aren't DealMate partners (never payable). */

export type PrelaunchStatus =
  | 'OPEN'
  | 'COMPLETED'
  | 'STORE_OUTREACH'
  | 'PARTNERSHIP_PENDING'
  | 'PARTNER_APPROVED'
  | 'REVALIDATION_REQUIRED'
  | 'READY_FOR_CONFIRMATION'
  | 'CANCELLED'
  | 'EXPIRED';

export const PRELAUNCH_ENDED: PrelaunchStatus[] = ['CANCELLED', 'EXPIRED'];

export type PartnershipStatus = 'NOT_CONTACTED' | 'CONTACTED' | 'IN_NEGOTIATION' | 'APPROVED' | 'INTEGRATION_PENDING' | 'ACTIVE_PARTNER' | 'REJECTED';
export const PARTNERSHIP_STATUSES: PartnershipStatus[] = ['NOT_CONTACTED', 'CONTACTED', 'IN_NEGOTIATION', 'APPROVED', 'INTEGRATION_PENDING', 'ACTIVE_PARTNER', 'REJECTED'];

export interface ExternalStore {
  domain: string;
  name: string;
  logoUrl: string | null;
  partnershipStatus: PartnershipStatus;
  isPartner: boolean;
}

export interface ProductOption {
  name: string;
  values: string[];
}

export interface PrelaunchProduct {
  id: string;
  url: string | null;
  title: string;
  description: string;
  imageUrl: string | null;
  expectedPrice: { amount: number; currency: string } | null;
  options: ProductOption[];
  notes: string;
  detailsSource: 'EXTRACTED' | 'MANUAL' | 'MIXED';
  detailsReviewed: boolean;
}

export interface FinalOffer {
  partnerProductUrl: string;
  title: string | null;
  currency: string;
  bundlePrice: number;
  bundleQuantity: number;
  unitPriceFrom: number;
  unitPriceTo: number;
  memberFees: Array<{ code: string; label: string; amount: number }>;
  priceChanged: boolean;
  shippingNote: string;
  terms: string;
  revalidatedAt: string;
}

export interface PrelaunchGroup {
  id: string;
  kind: 'PRE_LAUNCH';
  status: PrelaunchStatus;
  statusReason: string | null;
  blockedReason: string | null;
  store: ExternalStore;
  product: PrelaunchProduct;
  creator: PublicUser | null;
  requiredQuantity: number;
  requestedQuantity: number;
  remainingQuantity: number;
  confirmedQuantity: number;
  memberCount: number;
  expiresAt: string;
  completedAt: string | null;
  createdAt: string;
  finalOffer: FinalOffer | null;
  purchasable: false;
}

export interface PrelaunchLine {
  options: Array<{ name: string; value: string }>;
  label: string;
  quantity: number;
}

export interface PrelaunchMembership {
  id: string;
  role: 'CREATOR' | 'MEMBER';
  status: string;
  lines: PrelaunchLine[];
  quantity: number;
  note: string;
  decision: 'PENDING' | 'ACCEPTED' | 'DECLINED';
  joinedAt: string;
}

export interface PrelaunchDetail {
  group: PrelaunchGroup;
  members: Array<{ user: PublicUser | null; role: 'CREATOR' | 'MEMBER'; quantity: number; items: Array<{ label: string; quantity: number }>; joinedAt: string }>;
  variantDemand: Array<{ label: string; quantity: number }>;
  viewer: { isCreator: boolean; membership: PrelaunchMembership | null } | null;
  next?: { partnerProductUrl: string } | null;
}

export interface PrelaunchLimits {
  minDurationDays: number;
  maxDurationDays: number;
  minTarget: number;
  maxTarget: number;
  maxUnitsPerMember: number;
}

export interface PrelaunchPreview {
  canonicalUrl: string;
  store: ExternalStore;
  product: PrelaunchProduct | null;
  suggested: { title: string | null; description: string | null; imageUrl: string | null; expectedPrice: { amount: number; currency: string } | null } | null;
  extraction: 'EXISTING' | 'EXTRACTED' | 'PARTIAL' | 'FAILED';
  suggestedUrl: string | null;
  existingGroup: { id: string; status: PrelaunchStatus; joinable: boolean; requiredQuantity: number; requestedQuantity: number; remainingQuantity: number; expiresAt: string } | null;
  limits: PrelaunchLimits;
}

export type MyPrelaunchGroup = PrelaunchGroup & { membership: PrelaunchMembership };

/** A member's choice per line: option name → value, plus quantity. */
export interface DraftLine {
  options: Record<string, string>;
  quantity: number;
}
