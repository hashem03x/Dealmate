import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { langFromUrl, type Lang } from '../../i18n';
import { useLocale } from '../../i18n/LocaleProvider';
import { api, hasSessionHint, onSessionEvent, refreshSession, setAccessToken } from '../../services/api';
import { connectSocket, disconnectSocket } from '../../services/socket';
import type { Me } from '../../types';

export interface MerchantSignup {
  displayName: string;
  email: string;
  phone: string;
  password: string;
  storeName: string;
  platform: 'shopify' | 'woocommerce';
  websiteUrl: string;
  country: string;
  acceptTerms: boolean;
}

interface AuthState {
  user: Me | null;
  ready: boolean;
  /** Set when the session ended on its own (expired/revoked) so the UI can explain why. */
  expired: boolean;
  signIn: (email: string, password: string) => Promise<Me>;
  register: (input: { email: string; password: string; displayName: string; phone?: string }) => Promise<Me>;
  /** Merchant signup: a merchant account plus its first (unconnected) store, in one step. */
  registerMerchant: (input: MerchantSignup) => Promise<Me>;
  signOut: () => Promise<void>;
  setUser: (u: Me) => void;
  /** Changes the interface language and saves it to the account when signed in. */
  changeLanguage: (lang: Lang) => void;
}

const AuthContext = createContext<AuthState | null>(null);

interface SessionResponse {
  user: Me;
  accessToken: string;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  // Visitors who never signed in on this browser are ready immediately (no refresh request).
  const [ready, setReady] = useState(() => !hasSessionHint());
  const [expired, setExpired] = useState(false);
  const qc = useQueryClient();
  const { lang, setLang } = useLocale();

  const adopt = useCallback(
    (u: Me) => {
      setUser(u);
      setExpired(false);
      // The account's language applies unless the address asks for one explicitly (?lang=…).
      if (u.locale && u.locale !== lang && !langFromUrl()) setLang(u.locale);
    },
    [lang, setLang],
  );

  useEffect(() => {
    if (ready) return;
    refreshSession()
      .then((r) => {
        if (r.ok) adopt(r.user as Me);
      })
      .finally(() => setReady(true));
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () =>
      onSessionEvent(() => {
        setUser(null);
        setExpired(true);
        qc.clear();
      }),
    [qc],
  );

  useEffect(() => {
    if (user) connectSocket();
    else disconnectSocket();
  }, [user]);

  const accept = useCallback(
    (s: SessionResponse) => {
      setAccessToken(s.accessToken);
      adopt(s.user);
      // Views fetched anonymously (e.g. a group page) now have a viewer.
      qc.invalidateQueries();
      return s.user;
    },
    [qc, adopt],
  );

  const changeLanguage = useCallback(
    (next: Lang) => {
      setLang(next);
      if (user) {
        void api<{ user: Me }>('/me', { method: 'PATCH', body: { locale: next } })
          .then((r) => setUser(r.user))
          .catch(() => undefined);
      }
    },
    [setLang, user],
  );

  const value = useMemo<AuthState>(
    () => ({
      user,
      ready,
      expired,
      setUser,
      changeLanguage,
      signIn: async (email, password) => accept(await api<SessionResponse>('/auth/login', { body: { email, password } })),
      register: async (input) => accept(await api<SessionResponse>('/auth/register', { body: { ...input, locale: lang } })),
      registerMerchant: async (input) => accept(await api<SessionResponse>('/merchant/register', { body: { ...input, locale: lang } })),
      signOut: async () => {
        await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        setAccessToken(null);
        setUser(null);
        qc.clear();
      },
    }),
    [user, ready, expired, accept, qc, changeLanguage, lang],
  );

  // Hold rendering until the session check finishes so the first queries carry the right identity.
  return <AuthContext.Provider value={value}>{ready ? children : null}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}
