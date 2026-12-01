import {
  faArrowLeft,
  faAward,
  faBagShopping,
  faBell,
  faCompass,
  faGlobe,
  faPlus,
  faScrewdriverWrench,
  faStore,
  faUser,
  faUserGroup,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  Alert,
  Badge,
  Box,
  Button,
  Container,
  Divider,
  IconButton,
  ListItemIcon,
  Menu,
  MenuItem,
  Stack,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { DirIcon, UserAvatar } from '../components/common';
import { Logo } from '../components/Logo';
import { useAuth } from '../features/auth/AuthContext';
import { useUnreadCount } from '../hooks/useNotifications';
import { useLocale } from '../i18n/LocaleProvider';
import { InstallBanner, OfflineBanner, UpdateToast } from '../pwa/PwaUi';
import { recordEngagement } from '../pwa/pwa';
import { tokens } from '../theme/theme';

type NavKey = 'nav.discover' | 'nav.startGroup' | 'nav.myGroups' | 'nav.orders' | 'nav.profile';
const NAV: Array<{ to: string; label: NavKey; short?: 'nav.start' | 'nav.groupsShort'; icon: IconDefinition; auth?: boolean }> = [
  { to: '/discover', label: 'nav.discover', icon: faCompass },
  { to: '/start', label: 'nav.startGroup', short: 'nav.start', icon: faPlus, auth: true },
  { to: '/me/groups', label: 'nav.myGroups', short: 'nav.groupsShort', icon: faUserGroup, auth: true },
  { to: '/orders', label: 'nav.orders', icon: faBagShopping, auth: true },
];

function TopNavLink({ to, label }: { to: string; label: string }) {
  return (
    <Box
      component={NavLink}
      to={to}
      end={to === '/'}
      sx={{
        px: 1.5,
        py: 1,
        borderRadius: `${tokens.radius.md}px`,
        color: tokens.inkMuted,
        textDecoration: 'none',
        fontWeight: 500,
        fontSize: '0.9375rem',
        whiteSpace: 'nowrap',
        '&:hover': { color: tokens.ink, bgcolor: '#E8EBE6' },
        '&.active': { color: tokens.ink, fontWeight: 600 },
      }}
    >
      {label}
    </Box>
  );
}

type BottomKey = 'nav.deals' | 'nav.myGroups' | 'nav.create' | 'nav.orders' | 'nav.account' | 'nav.dashboard' | 'nav.storeGroups' | 'nav.badge';
const BOTTOM: Array<{ to: string; label: BottomKey; icon: IconDefinition; primary?: boolean }> = [
  { to: '/discover', label: 'nav.deals', icon: faCompass },
  { to: '/me/groups', label: 'nav.myGroups', icon: faUserGroup },
  { to: '/start', label: 'nav.create', icon: faPlus, primary: true },
  { to: '/orders', label: 'nav.orders', icon: faBagShopping },
  { to: '/profile', label: 'nav.account', icon: faUser },
];
// Merchant accounts don't shop or start groups: their tab bar is the merchant portal.
const MERCHANT_BOTTOM: typeof BOTTOM = [
  { to: '/discover', label: 'nav.deals', icon: faCompass },
  { to: '/merchant', label: 'nav.dashboard', icon: faStore, primary: true },
  { to: '/merchant/groups', label: 'nav.storeGroups', icon: faUserGroup },
  { to: '/merchant/badge', label: 'nav.badge', icon: faAward },
  { to: '/merchant/account', label: 'nav.account', icon: faUser },
];

/** Mobile tab bar: the five real journeys, with "start a group" as the raised centre action. */
function BottomNav({ merchant = false }: { merchant?: boolean }) {
  const { t } = useTranslation();
  const location = useLocation();
  const items = merchant ? MERCHANT_BOTTOM : BOTTOM;
  const isActive = (to: string) => (to === '/' || to === '/merchant' ? location.pathname === to : location.pathname.startsWith(to));
  return (
    <Box
      component="nav"
      aria-label={t('nav.main')}
      sx={{
        position: 'fixed',
        bottom: 0,
        insetInline: 0,
        zIndex: 1100,
        bgcolor: 'rgba(255,255,255,0.96)',
        backdropFilter: 'saturate(1.4) blur(10px)',
        borderTop: `1px solid ${tokens.line}`,
        pb: 'env(safe-area-inset-bottom)',
      }}
    >
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', height: 64, alignItems: 'stretch' }}>
        {items.map((n) => {
          const active = isActive(n.to);
          return (
            <Box component="li" key={n.to} sx={{ display: 'flex' }}>
              <Box
                component={RouterLink}
                to={n.to}
                aria-current={active ? 'page' : undefined}
                sx={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 0.5,
                  textDecoration: 'none',
                  color: active ? tokens.tealDark : tokens.inkMuted,
                  fontSize: '0.75rem',
                  fontWeight: active ? 600 : 500,
                  lineHeight: 1.2,
                  whiteSpace: 'nowrap',
                  minWidth: 0,
                  '&:focus-visible': { outlineOffset: -3 },
                }}
              >
                {n.primary ? (
                  <Box sx={{ width: 44, height: 44, mt: -2.5, borderRadius: '14px', bgcolor: tokens.teal, color: '#fff', display: 'grid', placeItems: 'center', boxShadow: '0 6px 16px rgba(11,110,99,.35)', border: '3px solid #fff' }}>
                    <FontAwesomeIcon icon={n.icon} style={{ fontSize: 18 }} />
                  </Box>
                ) : (
                  <Box sx={{ position: 'relative', display: 'grid', placeItems: 'center', height: 24 }}>
                    <FontAwesomeIcon icon={n.icon} style={{ fontSize: 18 }} />
                    {active && <Box sx={{ position: 'absolute', top: -10, width: 20, height: 3, borderRadius: 2, bgcolor: tokens.teal }} />}
                  </Box>
                )}
                <span>{t(n.label)}</span>
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

/** Detail pages get a back affordance — essential in the installed app, which has no browser back button. */
const DETAIL = /^\/(groups|orders|stores)\/[^/]+|^\/merchant\/groups\/[^/]+|^\/(notifications|start)$/;

/** Language switch: always shows the *other* language in its own script. */
export function LanguageSwitch({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { changeLanguage } = useAuth();
  const next = lang === 'ar' ? 'en' : 'ar';
  return (
    <Button
      color="secondary"
      onClick={() => changeLanguage(next)}
      aria-label={t('nav.switchLanguageLabel')}
      lang={next}
      startIcon={compact ? undefined : <FontAwesomeIcon icon={faGlobe} style={{ fontSize: 14 }} />}
      sx={{ minWidth: 0, px: compact ? 1 : 1.5, fontWeight: 600 }}
    >
      {t('nav.switchLanguage')}
    </Button>
  );
}

export function AppLayout() {
  const { t } = useTranslation();
  const { user, signOut, expired } = useAuth();
  const unread = useUnreadCount();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const location = useLocation();
  const navigate = useNavigate();
  const [menuEl, setMenuEl] = useState<HTMLElement | null>(null);
  const { dir } = useLocale();
  // Popover origins are physical: the menu hangs from the inline end of the avatar.
  const end = dir === 'rtl' ? 'left' : 'right';

  const showBack = !desktop && DETAIL.test(location.pathname);
  const merchant = user?.role === 'merchant';
  useEffect(() => {
    // Viewing a group / starting one counts as engagement for the (never first-visit) install banner.
    if (/^\/(groups\/|start)/.test(location.pathname)) recordEngagement();
  }, [location.pathname]);

  return (
    <Box sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <Box component="a" href="#main" sx={{ position: 'absolute', left: -9999, '&:focus': { left: 16, top: 8, zIndex: 2000, bgcolor: '#fff', p: 1, borderRadius: 1 } }}>
        {t('nav.skip')}
      </Box>
      <Box component="header" sx={{ position: 'sticky', top: 0, zIndex: 1100, bgcolor: 'rgba(242, 243, 239, 0.92)', backdropFilter: 'saturate(1.4) blur(8px)', borderBottom: `1px solid ${tokens.line}`, pt: 'env(safe-area-inset-top)' }}>
        <OfflineBanner />
        <Container maxWidth="lg" sx={{ height: { xs: 56, md: 64 }, display: 'flex', alignItems: 'center', gap: { xs: 0.5, sm: 2 } }}>
          {showBack && (
            <IconButton aria-label={t('nav.back')} onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))} sx={{ ml: -1 }}>
              <DirIcon icon={faArrowLeft} style={{ fontSize: 18, color: tokens.ink }} />
            </IconButton>
          )}
          <Box component={RouterLink} to="/" sx={{ textDecoration: 'none', mr: { md: 2 }, flexShrink: 0 }} dir="ltr">
            <Logo />
          </Box>
          {desktop && (
            <Stack component="nav" aria-label={t('nav.main')} direction="row" spacing={0.5}>
              {NAV.filter((n) => (!n.auth || (user && !merchant)) && n.to !== '/start').map((n) => (
                <TopNavLink key={n.to} to={n.to} label={t(n.label)} />
              ))}
              {merchant && <TopNavLink to="/merchant" label={t('nav.merchantDashboard')} />}
            </Stack>
          )}
          <Box sx={{ flexGrow: 1 }} />
          {user ? (
            <Stack direction="row" spacing={{ xs: 0.5, sm: 1 }} sx={{ alignItems: 'center' }}>
              {desktop &&
                (merchant ? (
                  <Button component={RouterLink} to="/merchant" variant="contained" startIcon={<FontAwesomeIcon icon={faStore} />}>
                    {t('nav.merchantDashboard')}
                  </Button>
                ) : (
                  <Button component={RouterLink} to="/start" variant="contained" startIcon={<FontAwesomeIcon icon={faPlus} />}>
                    {t('nav.startGroup')}
                  </Button>
                ))}
              {desktop && <LanguageSwitch compact />}
              <IconButton component={RouterLink} to="/notifications" aria-label={unread ? t('nav.notificationsUnread', { count: unread }) : t('nav.notifications')}>
                <Badge badgeContent={unread} color="warning" max={99}>
                  <FontAwesomeIcon icon={faBell} style={{ fontSize: 18, color: tokens.ink }} />
                </Badge>
              </IconButton>
              {desktop && (
                <IconButton onClick={(e) => setMenuEl(e.currentTarget)} aria-label={t('nav.accountMenu')} aria-haspopup="menu">
                  <UserAvatar user={{ name: user.displayName, avatarUrl: user.avatarUrl }} size={32} />
                </IconButton>
              )}
              <Menu anchorEl={menuEl} open={Boolean(menuEl)} onClose={() => setMenuEl(null)} anchorOrigin={{ vertical: 'bottom', horizontal: end }} transformOrigin={{ vertical: 'top', horizontal: end }}>
                <Box sx={{ px: 2, py: 1 }}>
                  <Typography sx={{ fontWeight: 600 }} dir="auto">
                    {user.displayName}
                  </Typography>
                  <Typography variant="caption" dir="ltr" component="p" sx={{ textAlign: 'start' }}>
                    {user.email}
                  </Typography>
                </Box>
                <Divider />
                <MenuItem component={RouterLink} to="/profile" onClick={() => setMenuEl(null)}>
                  <ListItemIcon>
                    <FontAwesomeIcon icon={faUser} />
                  </ListItemIcon>
                  {t('nav.profileAndAddresses')}
                </MenuItem>
                {merchant && (
                  <MenuItem component={RouterLink} to="/merchant" onClick={() => setMenuEl(null)}>
                    <ListItemIcon>
                      <FontAwesomeIcon icon={faStore} />
                    </ListItemIcon>
                    {t('nav.merchantDashboard')}
                  </MenuItem>
                )}
                {user.role === 'admin' && (
                  <MenuItem component={RouterLink} to="/admin" onClick={() => setMenuEl(null)}>
                    <ListItemIcon>
                      <FontAwesomeIcon icon={faScrewdriverWrench} />
                    </ListItemIcon>
                    {t('nav.storeOps')}
                  </MenuItem>
                )}
                <Divider />
                <MenuItem
                  onClick={async () => {
                    setMenuEl(null);
                    await signOut();
                    navigate('/');
                  }}
                >
                  {t('nav.signOut')}
                </MenuItem>
              </Menu>
            </Stack>
          ) : (
            <Stack direction="row" spacing={{ xs: 0.5, sm: 1 }} sx={{ alignItems: 'center' }}>
              {desktop && (
                <Button component={RouterLink} to="/merchants" color="secondary" sx={{ whiteSpace: 'nowrap' }}>
                  {t('nav.forMerchants')}
                </Button>
              )}
              <LanguageSwitch compact />
              <Button component={RouterLink} to="/login" state={{ from: location.pathname }} color="secondary" sx={{ whiteSpace: 'nowrap', px: { xs: 1, sm: 2 } }}>
                {t('nav.signIn')}
              </Button>
              <Button component={RouterLink} to="/register" variant="contained" sx={{ whiteSpace: 'nowrap', px: { xs: 1.5, sm: 2 }, display: { xs: 'none', sm: 'inline-flex' } }}>
                {t('nav.createAccount')}
              </Button>
            </Stack>
          )}
        </Container>
      </Box>

      <Box component="main" id="main" sx={{ flexGrow: 1, pb: { xs: 'calc(96px + env(safe-area-inset-bottom))', md: 6 }, pt: { xs: 2.5, md: 4 } }}>
        <Container maxWidth="lg">
          {expired && !user && (
            <Alert severity="info" sx={{ mb: 3 }} action={<Button component={RouterLink} to="/login" state={{ from: location.pathname }} color="inherit" size="small">{t('nav.signIn')}</Button>}>
              {t('auth.sessionExpired')}
            </Alert>
          )}
          <Outlet />
        </Container>
      </Box>

      {!desktop && <BottomNav merchant={merchant} />}
      <InstallBanner />
      <UpdateToast />
    </Box>
  );
}
