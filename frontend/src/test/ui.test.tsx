import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SpotRail } from '../components/SpotRail';
import { notificationText } from '../features/notifications/notificationText';
import i18n from '../i18n';
import { LocaleProvider, useLocale } from '../i18n/LocaleProvider';
import type { AppNotification } from '../types';

let switchTo: (l: 'en' | 'ar') => void = () => {};
function Capture() {
  switchTo = useLocale().setLang;
  return null;
}

describe('RTL and translation in the UI', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('switching to Arabic sets dir="rtl", lang and translated accessible labels', async () => {
    render(
      <LocaleProvider>
        <Capture />
        <SpotRail required={3} confirmed={2} reserved={0} showLegend />
      </LocaleProvider>,
    );
    expect(document.documentElement.dir).toBe('ltr');
    expect(screen.getByRole('img')).toHaveAccessibleName('2 of 3 claimed, 0 on hold, 1 open');

    await act(async () => switchTo('ar'));
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar-EG');
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('اتحجز 2 من 3');
    expect(screen.getByText('باقي قطعة واحدة')).toBeInTheDocument(); // Arabic singular form
    await act(async () => switchTo('en'));
  });

  it('notifications render in the reader’s language from structured params; merchant text is kept as-is', async () => {
    const n: AppNotification = {
      id: '1',
      type: 'GROUP_FULL',
      title: 'Your group is full',
      body: 'English fallback',
      link: '/groups/1',
      params: { productTitle: 'Everyday Heavyweight Cotton Tee', quantity: 3, storeName: 'Sandbox Store' },
      read: false,
      createdAt: new Date().toISOString(),
    };
    await i18n.changeLanguage('ar');
    const text = notificationText(i18n.t, 'ar', n);
    expect(text.title).toBe('الجروب اكتمل');
    expect(text.body).toContain('Everyday Heavyweight Cotton Tee');
    expect(text.body).toContain('3 قطع');
    // Old notifications without params fall back to the stored text.
    expect(notificationText(i18n.t, 'ar', { ...n, params: {} }).body).toBe('English fallback');
  });
});

describe('session refresh concurrency', () => {
  it('concurrent 401s share a single refresh request (no refresh-token reuse)', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_DEV_API_ORIGIN', ''); // same-origin setup, independent of a local .env
    const api = await import('../services/api');
    api.setAccessToken('expired-token');
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/auth/refresh') {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return new Response(JSON.stringify({ accessToken: 'fresh', user: { id: 'u' } }), { status: 200 });
      }
      const ok = (fetchMock.mock.calls.filter((c) => c[0] === url).length ?? 0) > 1;
      return ok ? new Response(JSON.stringify({ ok: true }), { status: 200 }) : new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), { status: 401 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const results = await Promise.all([api.api('/a'), api.api('/b'), api.api('/c')]);
    expect(results).toHaveLength(3);
    expect(refreshCalls).toBe(1);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('on a separate API origin, refreshes there and sends cookies (session survives reloads)', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_DEV_API_ORIGIN', 'https://dealmatebackend-one.vercel.app');
    const api = await import('../services/api');
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ accessToken: 'fresh', user: { id: 'u' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    // A reload starts with no access token: the session is restored from the refresh cookie alone.
    await expect(api.refreshSession()).resolves.toMatchObject({ ok: true });
    await api.api('/me');
    const [refreshUrl, refreshInit] = fetchMock.mock.calls[0];
    expect(refreshUrl).toBe('https://dealmatebackend-one.vercel.app/api/auth/refresh');
    expect(refreshInit).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(fetchMock.mock.calls[1][0]).toBe('https://dealmatebackend-one.vercel.app/api/me');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ credentials: 'include' });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('a failed refresh ends the session and notifies listeners', async () => {
    vi.resetModules();
    const api = await import('../services/api');
    api.setAccessToken('expired-token');
    const events: string[] = [];
    api.onSessionEvent((e) => events.push(e));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED' } }), { status: 401 })));
    await expect(api.api('/a')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(events).toEqual(['expired']);
    expect(api.getAccessToken()).toBeNull();
    vi.unstubAllGlobals();
  });
});
