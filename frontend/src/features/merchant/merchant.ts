import { useQuery } from '@tanstack/react-query';
import { api } from '../../services/api';

export type MerchantPlatform = 'shopify' | 'woocommerce' | 'sandbox';
export type StepStatus = 'COMPLETED' | 'PENDING' | 'FAILED' | 'ACTION_REQUIRED';
export type ConnectionState = 'NOT_CONNECTED' | 'CONNECTION_PENDING' | 'CONNECTED' | 'VERIFICATION_REQUIRED' | 'CONNECTION_ERROR' | 'DISCONNECTED';
export type StoreState = 'ACTIVE' | 'AWAITING_ACTIVATION' | 'NOT_READY' | 'SUSPENDED';
export type StepAction = 'CONNECT' | 'RECONNECT' | 'RUN_CHECK' | 'EDIT_STORE' | null;

export type StepKey =
  | 'account'
  | 'storeDetails'
  | 'platformConnected'
  | 'ownershipVerified'
  | 'credentialsValidated'
  | 'permissionsGranted'
  | 'webhooksConfigured'
  | 'healthCheck'
  | 'catalogAccess'
  | 'pricingInventorySync'
  | 'groupBuyingCapabilities'
  | 'dealmateApproval';
export type ApprovalDetail = 'IN_REVIEW' | 'AWAITING_ACTIVATION' | 'SUSPENDED' | 'REJECTED';

export interface OnboardingStep {
  key: StepKey;
  status: StepStatus;
  detail: string | null;
  action: StepAction;
  checkedAt: string | null;
}

export interface MerchantStore {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  description: string;
  websiteUrl: string | null;
  country: string | null;
  publicContact: { email: string | null; phone: string | null };
  platform: MerchantPlatform;
  domains: string[];
  currency: string | null;
  verificationStatus: 'UNVERIFIED' | 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED';
  status: 'ACTIVE' | 'SUSPENDED';
  groupBuyingEnabled: boolean;
  publicUrl: string;
  createdAt: string;
  integration: null | {
    connectionStatus: string;
    shopDomain: string | null;
    connectedAt: string | null;
    scopes: string[];
    pluginVersion: string | null;
    connectionCodeExpiresAt: string | null;
    health: { status: 'UNKNOWN' | 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY'; checkedAt: string | null; lastError: string | null };
    lastWebhookAt: string | null;
  };
  onboarding: { status: StoreState; eligible: boolean; ready: boolean; remaining: number; connection: ConnectionState; items: OnboardingStep[] };
  themeEditor: { groupBuyButton: string; badge: string } | null;
}

export interface MerchantStats {
  activeGroups: number;
  openGroups: number;
  fullGroups: number;
  completedGroups: number;
  activeParticipants: number;
}

export interface MerchantGroupRow {
  id: string;
  reference: string;
  productTitle: string;
  offerTitle: string | null;
  imageUrl: string | null;
  status: import('../../types').GroupStatus;
  createdAt: string;
  expiresAt: string;
  requiredQuantity: number;
  reservedQuantity: number;
  confirmedQuantity: number;
  memberCount: number;
  progress: number;
}

export interface MerchantGroupDetail extends MerchantGroupRow {
  currency: string;
  bundlePrice: number;
  components: Array<{
    key: string;
    title: string | null;
    requiredQuantity: number;
    openQuantity: number;
    reservedQuantity: number;
    confirmedQuantity: number;
    byVariant: Array<{ variantTitle: string | null; quantity: number }>;
  }>;
}

export const merchantKeys = {
  stores: ['merchant', 'stores'] as const,
  store: (id: string) => ['merchant', 'store', id] as const,
  stats: (id: string) => ['merchant', 'stats', id] as const,
  groups: (id: string, status: string, page: number) => ['merchant', 'groups', id, status, page] as const,
  group: (id: string, groupId: string) => ['merchant', 'group', id, groupId] as const,
};

export function useMerchantStores() {
  return useQuery({ queryKey: merchantKeys.stores, queryFn: () => api<{ stores: MerchantStore[] }>('/merchant/stores').then((r) => r.stores) });
}

/** Countries offered at signup (ISO 3166-1 alpha-2); names come from Intl in the interface language. */
export const COUNTRIES = ['EG', 'SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'JO', 'LB', 'IQ', 'MA', 'TN', 'DZ', 'LY', 'SD', 'TR', 'GB', 'US', 'DE', 'FR'];
export const countryName = (code: string, lang: string) => {
  try {
    return new Intl.DisplayNames([lang === 'ar' ? 'ar-EG' : 'en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};
