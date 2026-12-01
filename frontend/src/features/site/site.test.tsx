import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { LocaleProvider, useLocale } from '../../i18n/LocaleProvider';
import type { Me } from '../../types';
import { LandingPage } from './LandingPage';
import { MerchantsPage } from './MerchantsPage';
import { PublicLayout } from './PublicLayout';

// The real AuthProvider talks to the API; the website only needs who is signed in.
const auth = { user: null as Pick<Me, 'role' | 'displayName'> | null, changeLanguage: vi.fn() };
vi.mock('../auth/AuthContext', () => ({ useAuth: () => auth }));

let switchTo: (l: 'en' | 'ar') => void = () => {};
function Capture() {
  switchTo = useLocale().setLang;
  return null;
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        element: <PublicLayout />,
        children: [
          { path: '/', element: <LandingPage /> },
          { path: '/merchants', element: <MerchantsPage /> },
        ],
      },
      { path: '/discover', element: <p>app: discover</p> },
      { path: '/merchant', element: <p>app: merchant dashboard</p> },
    ],
    { initialEntries: [path] },
  );
  render(
    <LocaleProvider>
      <Capture />
      <RouterProvider router={router} />
    </LocaleProvider>,
  );
  return router;
}

describe('public website', () => {
  beforeEach(async () => {
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    auth.user = null;
    auth.changeLanguage.mockReset();
    await i18n.changeLanguage('en');
  });
  afterEach(async () => {
    await act(async () => switchTo('en'));
    cleanup();
  });

  it('shows the landing page to visitors who are not signed in', () => {
    const router = renderAt('/');
    expect(router.state.location.pathname).toBe('/');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Better Deals. Shared Together.');
    expect(screen.getAllByRole('link', { name: 'Get started' })[0]).toHaveAttribute('href', '/register');
    expect(screen.getAllByRole('link', { name: /For merchants/ })[0]).toHaveAttribute('href', '/merchants');
  });

  it('sends signed-in customers from / straight into the app', () => {
    auth.user = { role: 'user', displayName: 'Salma' };
    const router = renderAt('/');
    expect(router.state.location.pathname).toBe('/discover');
    expect(screen.getByText('app: discover')).toBeInTheDocument();
  });

  it('sends signed-in merchants from / to their dashboard', () => {
    auth.user = { role: 'merchant', displayName: 'Mona' };
    const router = renderAt('/');
    expect(router.state.location.pathname).toBe('/merchant');
  });

  it('opens the installed app (PWA start URL) in DealMate rather than the landing page', () => {
    const router = renderAt('/?source=pwa');
    expect(router.state.location.pathname).toBe('/discover');
  });

  it('keeps explicit public pages open to signed-in people, with a way back into the app', () => {
    auth.user = { role: 'user', displayName: 'Salma' };
    const router = renderAt('/merchants');
    expect(router.state.location.pathname).toBe('/merchants');
    expect(screen.getAllByRole('link', { name: 'Open DealMate' })[0]).toHaveAttribute('href', '/discover');
    expect(within(screen.getByRole('banner')).queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('contentinfo')).queryByRole('link', { name: 'Create an account' })).not.toBeInTheDocument();
  });

  it('presents the free first month with a partner signup link, without a checkout', () => {
    renderAt('/merchants');
    expect(screen.getAllByRole('heading', { name: 'Your First Month Is Free' }).length).toBeGreaterThan(0);
    for (const cta of screen.getAllByRole('link', { name: 'Become a DealMate Partner' })) expect(cta).toHaveAttribute('href', '/merchant/register');
    expect(screen.getAllByText(/No payment details are needed to register/).length).toBeGreaterThan(0);
  });

  it('switches language in place: RTL, Arabic copy, and the account preference is saved', async () => {
    const router = renderAt('/merchants');
    fireEvent.click(screen.getAllByRole('button', { name: 'Switch to Arabic' })[0]);
    expect(auth.changeLanguage).toHaveBeenCalledWith('ar');
    await act(async () => switchTo('ar'));
    expect(router.state.location.pathname).toBe('/merchants');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('خلّي عروض متجرك توصل لعملاء أكتر');
    expect(screen.getAllByRole('heading', { name: 'أول شهر مجاناً' }).length).toBeGreaterThan(0);
  });

  it('sets the page title, description, canonical and Open Graph tags per page and language', async () => {
    renderAt('/merchants');
    expect(document.title).toBe('DealMate for merchants | More opportunities for your store offers');
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.dealmate-eg.com/merchants?lang=en');
    expect(document.head.querySelector('meta[property="og:image"]')).toHaveAttribute('content', 'https://www.dealmate-eg.com/site/og-merchants.png');
    await act(async () => switchTo('ar'));
    expect(document.title).toBe('DealMate للتجار | خلّي عروض متجرك توصل لعملاء أكتر');
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute('href', 'https://www.dealmate-eg.com/merchants');
    expect(document.head.querySelector('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', 'https://www.dealmate-eg.com/merchants?lang=en');
  });
});
