import { faBars, faGlobe, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Box, Button, Collapse, Container, IconButton, Stack, Typography } from '@mui/material';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, Outlet, Link as RouterLink, useLocation, useSearchParams } from 'react-router';
import { Logo } from '../../components/Logo';
import { useLocale } from '../../i18n/LocaleProvider';
import { isStandalone } from '../../pwa/pwa';
import { OfflineBanner, UpdateToast } from '../../pwa/PwaUi';
import { tokens } from '../../theme/theme';
import type { Me } from '../../types';
import { useAuth } from '../auth/AuthContext';
import { SITE_FONTS, SiteTheme } from './ui';

/** Where a signed-in person's DealMate starts: merchants manage their store, everyone else shops. */
export const appHomeFor = (user: Pick<Me, 'role'>) => (user.role === 'merchant' ? '/merchant' : '/discover');

const YEAR = new Date().getFullYear();
/** DealMate's contact address, also named in the privacy policy (policy.en.ts / policy.ar.ts). */
const CONTACT_EMAIL = 'dealmateeg@gmail.com';

const NAV = [
  { to: '/', key: 'site.nav.home' },
  { to: '/how-it-works', key: 'site.nav.how' },
  { to: '/merchants', key: 'site.nav.merchants' },
] as const;

/** Shows the other language in its own script; keeps the route (and a `?lang=` in the address in step). */
function SiteLanguageSwitch({ full = false }: { full?: boolean }) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { changeLanguage } = useAuth();
  const [params, setParams] = useSearchParams();
  const next = lang === 'ar' ? 'en' : 'ar';
  return (
    <Button
      color="secondary"
      lang={next}
      aria-label={t('nav.switchLanguageLabel')}
      startIcon={<FontAwesomeIcon icon={faGlobe} style={{ fontSize: 14 }} />}
      onClick={() => {
        if (params.has('lang')) {
          const p = new URLSearchParams(params);
          p.set('lang', next);
          setParams(p, { replace: true, preventScrollReset: true });
        }
        changeLanguage(next);
      }}
      sx={{ minWidth: 0, px: 1.25, fontWeight: 700, fontFamily: next === 'ar' ? '"Readex Pro", sans-serif' : SITE_FONTS.body, justifyContent: full ? 'flex-start' : 'center' }}
    >
      {t('nav.switchLanguage')}
    </Button>
  );
}

function SiteHeader() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  // The menu belongs to the page it was opened on, so any navigation closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === location.pathname;
  const [scrolled, setScrolled] = useState(false);
  const panelId = useId();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const linkSx = {
    position: 'relative',
    px: 1.5,
    py: 1,
    color: tokens.inkMuted,
    textDecoration: 'none',
    fontWeight: 700,
    fontSize: '0.9375rem',
    whiteSpace: 'nowrap',
    borderRadius: '8px',
    '&:hover': { color: tokens.ink },
    '&.active': { color: tokens.ink },
    '&.active::after': { content: '""', position: 'absolute', left: 12, right: 12, bottom: 2, height: 3, borderRadius: 2, bgcolor: tokens.teal },
  } as const;

  const actions = user ? (
    <Button component={RouterLink} to={appHomeFor(user)} variant="contained" sx={{ whiteSpace: 'nowrap' }}>
      {t('site.nav.openApp')}
    </Button>
  ) : (
    <>
      <Button component={RouterLink} to="/login" color="secondary" sx={{ whiteSpace: 'nowrap' }}>
        {t('site.nav.login')}
      </Button>
      <Button component={RouterLink} to="/register" variant="contained" sx={{ whiteSpace: 'nowrap' }}>
        {t('site.nav.getStarted')}
      </Button>
    </>
  );

  return (
    <Box
      component="header"
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 1100,
        bgcolor: scrolled || open ? 'rgba(242,243,239,.94)' : tokens.limestone,
        backdropFilter: scrolled ? 'saturate(1.4) blur(10px)' : undefined,
        borderBottom: `1px solid ${scrolled || open ? tokens.line : 'transparent'}`,
        transition: 'border-color .2s ease, background-color .2s ease',
        pt: 'env(safe-area-inset-top)',
      }}
    >
      <OfflineBanner />
      <Container maxWidth="lg" sx={{ height: { xs: 60, md: 72 }, display: 'flex', alignItems: 'center', gap: 2 }}>
        <Box component={RouterLink} to="/" aria-label={t('site.nav.home')} sx={{ textDecoration: 'none', flexShrink: 0, display: 'flex' }} dir="ltr">
          <Logo />
        </Box>
        <Stack component="nav" aria-label={t('site.nav.label')} direction="row" spacing={0.5} sx={{ display: { xs: 'none', md: 'flex' }, ml: 3 }}>
          {NAV.map((n) => (
            <Box key={n.to} component={NavLink} to={n.to} end sx={linkSx}>
              {t(n.key)}
              {n.to === '/merchants' && (
                <Box component="span" sx={{ ml: 1, px: 0.875, py: 0.25, borderRadius: 999, bgcolor: tokens.saffronTint, color: tokens.saffronDark, fontSize: '0.75rem', fontWeight: 700, verticalAlign: 'middle' }}>
                  {t('site.nav.freeTag')}
                </Box>
              )}
            </Box>
          ))}
        </Stack>
        <Box sx={{ flexGrow: 1 }} />
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', display: { xs: 'none', md: 'flex' } }}>
          <SiteLanguageSwitch />
          {actions}
        </Stack>
        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', display: { xs: 'flex', md: 'none' } }}>
          {!user && (
            <Button component={RouterLink} to="/register" variant="contained" size="small" sx={{ whiteSpace: 'nowrap', display: { xs: 'none', sm: 'inline-flex' } }}>
              {t('site.nav.getStarted')}
            </Button>
          )}
          <IconButton aria-label={open ? t('site.nav.closeMenu') : t('site.nav.menu')} aria-expanded={open} aria-controls={panelId} onClick={() => setOpenOn(open ? null : location.pathname)} sx={{ mr: -1 }}>
            <FontAwesomeIcon icon={open ? faXmark : faBars} style={{ fontSize: 20, color: tokens.ink }} />
          </IconButton>
        </Stack>
      </Container>
      <Collapse in={open} id={panelId} sx={{ display: { md: 'none' } }} unmountOnExit onClick={(e) => (e.target as HTMLElement).closest('a') && setOpenOn(null)}>
        <Container maxWidth="lg" sx={{ pb: 3, pt: 1 }}>
          <Stack component="nav" aria-label={t('site.nav.label')} sx={{ borderTop: `1px solid ${tokens.line}` }}>
            {NAV.map((n) => (
              <Box
                key={n.to}
                component={NavLink}
                to={n.to}
                end
                sx={{ py: 1.75, borderBottom: `1px solid ${tokens.line}`, color: tokens.ink, textDecoration: 'none', fontWeight: 700, fontSize: '1.0625rem', '&.active': { color: tokens.tealDark } }}
              >
                {t(n.key)}
              </Box>
            ))}
          </Stack>
          <Stack spacing={1.25} sx={{ mt: 2.5 }}>
            {user ? (
              <Button component={RouterLink} to={appHomeFor(user)} variant="contained" size="large" fullWidth>
                {t('site.nav.openApp')}
              </Button>
            ) : (
              <>
                <Button component={RouterLink} to="/register" variant="contained" size="large" fullWidth>
                  {t('site.nav.getStarted')}
                </Button>
                <Button component={RouterLink} to="/login" variant="outlined" color="secondary" size="large" fullWidth>
                  {t('site.nav.login')}
                </Button>
              </>
            )}
            <Box>
              <SiteLanguageSwitch full />
            </Box>
          </Stack>
        </Container>
      </Collapse>
    </Box>
  );
}

function SiteFooter() {
  const { t } = useTranslation();
  const { user } = useAuth();
  // Account links only for people who aren't signed in.
  const guest = (links: Array<[string, string]>) => (user ? [] : links);
  const linkSx = { color: 'rgba(255,255,255,.78)', textDecoration: 'none', '&:hover': { color: '#fff', textDecoration: 'underline' } } as const;
  const col = (title: string, links: Array<[string, string]>) => (
    <Box component="nav" aria-label={title}>
      <Typography sx={{ fontWeight: 700, color: '#fff', mb: 1.5 }}>{title}</Typography>
      <Stack component="ul" spacing={1} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {links.map(([to, label]) => (
          <li key={to}>
            <Box component={RouterLink} to={to} sx={linkSx}>
              {label}
            </Box>
          </li>
        ))}
      </Stack>
    </Box>
  );
  return (
    <Box component="footer" sx={{ bgcolor: tokens.ink, color: '#fff', pt: { xs: 6, md: 8 }, pb: 'calc(32px + env(safe-area-inset-bottom))' }}>
      <Container maxWidth="lg">
        <Box sx={{ display: 'grid', gap: 4, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '2fr 1fr 1fr' } }}>
          <Box sx={{ maxWidth: 360, gridColumn: { sm: '1 / -1', md: 'auto' } }}>
            {/* The logo, drawn for a dark background. */}
            <Stack direction="row" spacing={1} aria-label="DealMate" dir="ltr" sx={{ display: 'inline-flex', alignItems: 'center', mb: 2 }}>
              <Stack direction="row" spacing="3px" aria-hidden>
                <Box sx={{ width: 8, height: 18, borderRadius: '3px', bgcolor: '#3BA393' }} />
                <Box sx={{ width: 8, height: 18, borderRadius: '3px', bgcolor: '#3BA393' }} />
                <Box sx={{ width: 8, height: 18, borderRadius: '3px', border: `1.5px dashed ${tokens.saffron}` }} />
              </Stack>
              <Typography component="span" sx={{ fontFamily: '"Readex Pro", "Segoe UI", system-ui, sans-serif', fontWeight: 700, fontSize: '1.2rem', letterSpacing: '-0.02em', color: '#fff' }}>
                DealMate
              </Typography>
            </Stack>
            <Typography sx={{ color: 'rgba(255,255,255,.78)' }}>{t('site.footer.tagline')}</Typography>
          </Box>
          {col(t('site.footer.shoppers'), [
            ['/discover', t('site.footer.explore')],
            ['/how-it-works', t('site.nav.how')],
            ...guest([
              ['/register', t('site.footer.createAccount')],
              ['/login', t('site.nav.login')],
            ]),
          ])}
          {col(t('site.footer.stores'), [
            ['/merchants', t('site.nav.merchants')],
            ['/merchant/register', t('site.footer.partner')],
            ...guest([['/login', t('site.footer.merchantLogin')]]),
          ])}
        </Box>
        <Stack direction="row" sx={{ mt: 6, pt: 3, borderTop: '1px solid rgba(255,255,255,.14)', flexWrap: 'wrap', columnGap: 3, rowGap: 1 }}>
          <Typography variant="body2" sx={{ color: 'rgba(255,255,255,.6)' }}>
            {t('site.footer.copyright', { year: YEAR })}
          </Typography>
          <Typography variant="body2" component={RouterLink} to="/privacy" sx={linkSx}>
            {t('site.footer.privacy')}
          </Typography>
          <Typography variant="body2" component="a" href={`mailto:${CONTACT_EMAIL}`} dir="ltr" sx={{ ...linkSx, unicodeBidi: 'isolate' }}>
            {CONTACT_EMAIL}
          </Typography>
        </Stack>
      </Container>
    </Box>
  );
}

/** Pages that sit in a plain column (sign-in, registration…) rather than full-width sections. */
export function SiteColumn() {
  return (
    <Container maxWidth="lg" sx={{ py: { xs: 3, md: 6 } }}>
      <Outlet />
    </Container>
  );
}

/**
 * The public website: landing, merchants, how it works, and the sign-in/registration pages.
 * `/` is the marketing page only for visitors who aren't signed in. AuthProvider renders nothing until
 * the session check has finished, so `user` is settled here and a signed-in person never sees the
 * landing page flash. The installed app (PWA) also opens straight into DealMate.
 */
export function PublicLayout() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { pathname, hash, search } = useLocation();

  useEffect(() => {
    if (hash) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [pathname, hash]);

  if (pathname === '/' && user) return <Navigate to={appHomeFor(user)} replace />;
  if (pathname === '/' && (isStandalone() || new URLSearchParams(search).get('source') === 'pwa')) return <Navigate to="/discover" replace />;

  return (
    <SiteTheme>
      <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: tokens.limestone, color: tokens.ink, fontFamily: SITE_FONTS.body }}>
        <Box component="a" href="#main" sx={{ position: 'absolute', left: -9999, '&:focus': { left: 16, top: 8, zIndex: 2000, bgcolor: '#fff', p: 1, borderRadius: 1 } }}>
          {t('nav.skip')}
        </Box>
        <SiteHeader />
        <Box component="main" id="main" sx={{ flexGrow: 1 }}>
          <Outlet />
        </Box>
        <SiteFooter />
        <UpdateToast />
      </Box>
    </SiteTheme>
  );
}
