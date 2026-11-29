import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import { act, type ReactNode } from 'react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { LocaleProvider } from '../../i18n/LocaleProvider';
import type { MerchantStore } from './merchant';
import { MerchantBadge, MerchantOnboarding, MerchantOverview } from './MerchantPortal';

const step = (key: MerchantStore['onboarding']['items'][number]['key'], status: 'COMPLETED' | 'PENDING' | 'FAILED' | 'ACTION_REQUIRED', extra: Partial<MerchantStore['onboarding']['items'][number]> = {}) => ({
  key,
  status,
  detail: null,
  action: null,
  checkedAt: null,
  ...extra,
});

function storeFixture(over: Partial<MerchantStore> = {}): MerchantStore {
  return {
    id: 's1',
    name: 'Hala Store',
    slug: 'hala-store-1a2b3c',
    logoUrl: null,
    description: '',
    websiteUrl: 'https://hala.example',
    country: 'EG',
    publicContact: { email: null, phone: null },
    platform: 'woocommerce',
    domains: [],
    currency: null,
    verificationStatus: 'PENDING_REVIEW',
    status: 'ACTIVE',
    groupBuyingEnabled: false,
    publicUrl: 'https://www.dealmate-eg.com/stores/hala-store-1a2b3c',
    createdAt: '2026-11-01T00:00:00Z',
    integration: null,
    themeEditor: null,
    onboarding: {
      status: 'NOT_READY',
      eligible: false,
      ready: false,
      remaining: 3,
      connection: 'NOT_CONNECTED',
      items: [
        step('account', 'COMPLETED'),
        step('platformConnected', 'ACTION_REQUIRED', { action: 'CONNECT', detail: 'NOT_CONNECTED' }),
        step('healthCheck', 'FAILED', { action: 'RUN_CHECK', detail: 'Health: UNHEALTHY', checkedAt: new Date().toISOString() }),
        step('dealmateApproval', 'PENDING', { detail: 'IN_REVIEW' }),
      ],
    },
    ...over,
  };
}

function renderPortalPage(page: ReactNode, store: MerchantStore) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Ctx = () => <Outlet context={{ store, stores: [store] }} />;
  return render(
    <QueryClientProvider client={qc}>
      <LocaleProvider>
        <MemoryRouter initialEntries={['/merchant/x']}>
          <Routes>
            <Route element={<Ctx />}>
              <Route path="/merchant/x" element={page} />
            </Route>
          </Routes>
        </MemoryRouter>
      </LocaleProvider>
    </QueryClientProvider>,
  );
}

describe('merchant portal UI', () => {
  beforeEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('onboarding shows the backend-computed status, every step and the action it needs', () => {
    renderPortalPage(<MerchantOnboarding />, storeFixture());
    expect(screen.getByRole('heading', { name: 'Store status: Not ready' })).toBeInTheDocument();
    expect(screen.getByText('Complete 3 remaining requirements to make your offers available on DealMate.')).toBeInTheDocument();
    expect(screen.getByText('1 of 4 done')).toBeInTheDocument();
    const steps = screen.getAllByRole('listitem');
    expect(within(steps[0]).getByText('Completed')).toBeInTheDocument();
    expect(within(steps[1]).getByText('Action required')).toBeInTheDocument();
    expect(within(steps[1]).getByRole('button', { name: 'Connect' })).toBeInTheDocument();
    expect(within(steps[2]).getByText('Failed')).toBeInTheDocument();
    expect(within(steps[2]).getByRole('button', { name: 'Run check' })).toBeInTheDocument();
    expect(within(steps[3]).getByText('DealMate is reviewing your store.')).toBeInTheDocument();
  });

  it('an eligible store reads "Active on DealMate"; Arabic uses natural Egyptian wording', async () => {
    const active = storeFixture({ onboarding: { status: 'ACTIVE', eligible: true, ready: true, remaining: 0, connection: 'CONNECTED', items: [step('account', 'COMPLETED')] } });
    renderPortalPage(<MerchantOnboarding />, active);
    expect(screen.getByRole('heading', { name: 'Store status: Active on DealMate' })).toBeInTheDocument();
    expect(screen.getByText(/Customers can now discover eligible offers and create groups/)).toBeInTheDocument();
    await act(async () => {
      await i18n.changeLanguage('ar');
    });
    expect(await screen.findByRole('heading', { name: 'حالة المتجر: شغال على DealMate' })).toBeInTheDocument();
  });

  it('overview shows real counts from the API, and an error — not zeros — when they fail', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/dashboard')) return new Response(JSON.stringify({ stats: { activeGroups: 4, openGroups: 2, fullGroups: 1, completedGroups: 7, activeParticipants: 9 } }), { status: 200 });
      return new Response(JSON.stringify({ groups: [], total: 0, page: 1, pageSize: 20 }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = renderPortalPage(<MerchantOverview />, storeFixture());
    expect(await screen.findByText('4')).toBeInTheDocument();
    expect(screen.getByText('9')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/merchant/stores/s1/dashboard'))).toBe(true);
    unmount();

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Store not found.' } }), { status: 404 })));
    renderPortalPage(<MerchantOverview />, storeFixture());
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
    expect(screen.queryByText('4')).not.toBeInTheDocument();
  });

  it('badge page never presents the badge as live for a store that is not active', () => {
    renderPortalPage(<MerchantBadge />, storeFixture());
    expect(screen.getByText(/stays hidden until your store is active on DealMate/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('[dealmate_store_badge]')).toBeInTheDocument();
  });
});
