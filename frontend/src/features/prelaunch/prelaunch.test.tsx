import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { act, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { LocaleProvider } from '../../i18n/LocaleProvider';
import type { PrelaunchDetail, PrelaunchGroup } from './prelaunch';
import { PrelaunchGroupPage } from './PrelaunchGroupPage';
import { PrelaunchCard, PrelaunchNotice } from './PrelaunchUi';

vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u2', role: 'user' } }) }));

function groupFixture(over: Partial<PrelaunchGroup> = {}): PrelaunchGroup {
  return {
    id: 'g1',
    kind: 'PRE_LAUNCH',
    status: 'OPEN',
    statusReason: null,
    blockedReason: null,
    store: { domain: 'example-fashion.com', name: 'Example Fashion Store', logoUrl: null, partnershipStatus: 'NOT_CONTACTED', isPartner: false },
    product: { id: 'p1', url: 'https://example-fashion.com/products/dress', title: 'Linen Summer Dress', description: '', imageUrl: null, expectedPrice: { amount: 125000, currency: 'EGP' }, options: [{ name: 'Size', values: ['S', 'M'] }], notes: '', detailsSource: 'EXTRACTED', detailsReviewed: false },
    creator: { id: 'u1', name: 'Mona A.', avatarUrl: null },
    requiredQuantity: 10,
    requestedQuantity: 4,
    remainingQuantity: 6,
    confirmedQuantity: 0,
    memberCount: 2,
    expiresAt: new Date(Date.now() + 5 * 86400_000).toISOString(),
    completedAt: null,
    createdAt: new Date().toISOString(),
    finalOffer: null,
    purchasable: false,
    ...over,
  };
}

function wrap(ui: ReactNode, path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LocaleProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/prelaunch/:id" element={ui} />
            <Route path="*" element={ui} />
          </Routes>
        </MemoryRouter>
      </LocaleProvider>
    </QueryClientProvider>,
  );
}

describe('Pre-Launch UI', () => {
  beforeEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the non-partner warning (calm, explicit about no payment / no order) in English and Arabic', async () => {
    wrap(<PrelaunchNotice store={groupFixture().store} />);
    expect(screen.getByRole('note')).toBeInTheDocument();
    expect(screen.getByText('This store is not a DealMate partner yet.')).toBeInTheDocument();
    expect(screen.getByText('You can create or join this group to show the store how much customers want this product.')).toBeInTheDocument();
    expect(screen.getByText('Orders cannot be placed or processed until the store officially partners with DealMate.')).toBeInTheDocument();
    for (const text of ['Joining is free.', 'No payment is required.', 'No order has been placed.', 'The product price and availability are not guaranteed.']) expect(screen.getByText(text)).toBeInTheDocument();
    await act(async () => {
      await i18n.changeLanguage('ar');
    });
    expect(await screen.findByText('المتجر ده لسه مش شريك مع DealMate.')).toBeInTheDocument();
    expect(screen.getByText('تقدر تعمل جروب أو تنضم لجروب موجود وتساعدنا نثبت للمتجر إن فيه طلب حقيقي على المنتج ده.')).toBeInTheDocument();
    expect(screen.getByText('الطلبات مش هتتنفذ إلا لما المتجر ينضم لشركائنا ويتم اعتماد المنتج والعرض.')).toBeInTheDocument();
  });

  it('cards carry the PRE-LAUNCH GROUP badge and requested-units progress, never a price or checkout', () => {
    wrap(<PrelaunchCard group={groupFixture()} />);
    expect(screen.getByText('PRE-LAUNCH GROUP')).toBeInTheDocument();
    expect(screen.getByText('4 of 10 requested')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4');
    expect(screen.getByText('Free to join · no payment')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(pay|checkout)/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^(pay|checkout)/i })).not.toBeInTheDocument();
  });

  it('group page: warning, free join, unverified price — and no payment or order controls', async () => {
    const detail: PrelaunchDetail = { group: groupFixture(), members: [], variantDemand: [{ label: 'Size: M', quantity: 4 }], viewer: { isCreator: false, membership: null } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(detail), { status: 200 })));
    wrap(<PrelaunchGroupPage />, '/prelaunch/g1');
    expect(await screen.findByRole('heading', { name: 'Linen Summer Dress' })).toBeInTheDocument();
    expect(screen.getAllByText('This store is not a DealMate partner yet.').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Join for free' })).toBeInTheDocument();
    expect(screen.getAllByText(/not verified/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^(pay|checkout|place order)/i })).not.toBeInTheDocument();
  });
});
