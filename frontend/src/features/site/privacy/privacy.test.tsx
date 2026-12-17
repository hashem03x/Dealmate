import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../../i18n';
import { LocaleProvider, useLocale } from '../../../i18n/LocaleProvider';
import { PublicLayout } from '../PublicLayout';
import ar from './policy.ar';
import en from './policy.en';
import { PrivacyPage } from './PrivacyPage';
import { pendingItems, type Block } from './types';

const auth = { user: null, changeLanguage: vi.fn() };
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => auth }));

let switchTo: (l: 'en' | 'ar') => void = () => {};
function Capture() {
  switchTo = useLocale().setLang;
  return null;
}

function renderPrivacy() {
  const router = createMemoryRouter([{ element: <PublicLayout />, children: [{ path: '/privacy', element: <PrivacyPage /> }] }], { initialEntries: ['/privacy'] });
  render(
    <LocaleProvider>
      <Capture />
      <RouterProvider router={router} />
    </LocaleProvider>,
  );
}

const shape = (b: Block) => Object.keys(b)[0] + ('list' in b ? `:${b.list.length}` : '');

describe('privacy policy content', () => {
  it('has the same sections and the same structure in Arabic and English', () => {
    expect(ar.sections.map((s) => s.id)).toEqual(en.sections.map((s) => s.id));
    for (const [i, s] of en.sections.entries()) expect(ar.sections[i].blocks.map(shape), s.id).toEqual(s.blocks.map(shape));
    expect(ar.effectiveDate).toBe(en.effectiveDate);
  });

  it('covers the 14 required sections', () => {
    expect(en.sections.map((s) => s.id)).toEqual(['who', 'collect', 'sources', 'use', 'share', 'transfers', 'retention', 'security', 'rights', 'cookies', 'children', 'marketing', 'changes', 'languages']);
  });
});

describe('privacy policy page', () => {
  beforeEach(async () => {
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    await i18n.changeLanguage('en');
  });
  afterEach(async () => {
    await act(async () => switchTo('en'));
    cleanup();
  });

  it('renders every section, and marks every undecided item while it is a draft', () => {
    renderPrivacy();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Privacy Policy');
    const article = screen.getByRole('article');
    expect(within(article).getAllByRole('heading', { level: 2 })).toHaveLength(14);
    const pending = pendingItems(en);
    expect(pending.length).toBeGreaterThan(0);
    expect(screen.getByRole('note')).toHaveTextContent('Draft under review');
    // One marker per undecided item, plus the effective date shown as "To be confirmed".
    expect(within(article).getAllByText('To be confirmed')).toHaveLength(pending.length - (en.effectiveDate ? 0 : 1));
    expect(screen.getByRole('link', { name: /Who we are/ })).toHaveAttribute('href', '/privacy#who');
    expect(within(article).getAllByRole('link', { name: 'dealmateeg@gmail.com' })[0]).toHaveAttribute('href', 'mailto:dealmateeg@gmail.com');
    expect(document.title).toBe('Privacy Policy | DealMate');
  });

  it('switches to the Arabic policy, right to left', async () => {
    renderPrivacy();
    await act(async () => switchTo('ar'));
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('سياسة الخصوصية');
    expect(within(screen.getByRole('article')).getAllByRole('heading', { level: 2 })).toHaveLength(14);
  });

  it('is linked from the website footer, with the contact email', () => {
    renderPrivacy();
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
    expect(footer.getByRole('link', { name: 'dealmateeg@gmail.com' })).toHaveAttribute('href', 'mailto:dealmateeg@gmail.com');
  });
});
