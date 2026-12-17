import { Box, Button, CircularProgress, Typography } from '@mui/material';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { createBrowserRouter, Navigate, Link as RouterLink, useLocation, useRouteError, type RouteObject } from 'react-router';
import { ForgotPasswordPage, LoginPage, RegisterPage, RequireAdmin, RequireAuth, ResetPasswordPage, VerifyEmailPage } from '../features/auth/AuthPages';
import { HowItWorksPage } from '../features/site/HowItWorksPage';
import { LandingPage } from '../features/site/LandingPage';
import { MerchantsPage } from '../features/site/MerchantsPage';
import { PublicLayout, SiteColumn } from '../features/site/PublicLayout';

function NotFound() {
  const { t } = useTranslation();
  return (
    <Box sx={{ py: 6, maxWidth: 520 }}>
      <Typography variant="h2" component="h1">
        {t('pages.notFoundTitle')}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>
        {t('pages.notFoundBody')}
      </Typography>
      <Button component={RouterLink} to="/discover" variant="contained">
        {t('pages.goDiscover')}
      </Button>
    </Box>
  );
}

function RouteError() {
  const { t } = useTranslation();
  const error = useRouteError() as Error | undefined;
  return (
    <Box sx={{ p: 4, maxWidth: 560 }}>
      <Typography variant="h3" component="h1">
        {t('pages.errorTitle')}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>
        {import.meta.env.DEV && error?.message ? error.message : t('pages.errorBody')}
      </Typography>
      <Button variant="contained" onClick={() => window.location.reload()}>
        {t('common.reload')}
      </Button>
    </Box>
  );
}

/** Shown while the first application screen's code loads (public pages are in the main bundle). */
function Loading() {
  return (
    <Box sx={{ minHeight: '60dvh', display: 'grid', placeItems: 'center' }}>
      <CircularProgress aria-label="Loading" />
    </Box>
  );
}

/** The common alternative address of the privacy policy, keeping `?lang=`. */
function ToPrivacy() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/privacy', search }} replace />;
}

type Guard = 'auth' | 'admin';

/**
 * Route-level code splitting: an application screen's code loads only when someone opens it, so
 * visitors of the public website never download the app. Guards wrap the screen exactly as before.
 */
function screen<M>(load: () => Promise<M>, pick: (m: M) => ComponentType, guard?: Guard): Pick<RouteObject, 'lazy'> {
  return {
    lazy: async () => {
      const Screen = pick(await load());
      if (guard === 'auth') return { Component: () => <RequireAuth><Screen /></RequireAuth> };
      if (guard === 'admin') return { Component: () => <RequireAdmin><Screen /></RequireAdmin> };
      return { Component: Screen };
    },
  };
}

const merchant = () => import('../features/merchant/MerchantPortal');
const admin = () => import('../features/admin/AdminPages');
const demand = () => import('../features/admin/AdminDemand');

export const routes: RouteObject[] = [
  {
    errorElement: <RouteError />,
    hydrateFallbackElement: <Loading />,
    children: [
      // Public website. `/` sends signed-in people (and the installed app) into DealMate: see PublicLayout.
      {
        element: <PublicLayout />,
        children: [
          { path: '/', element: <LandingPage /> },
          { path: '/merchants', element: <MerchantsPage /> },
          { path: '/how-it-works', element: <HowItWorksPage /> },
          { path: '/privacy', ...screen(() => import('../features/site/privacy/PrivacyPage'), (m) => m.PrivacyPage) },
          { path: '/privacy-policy', element: <ToPrivacy /> },
          {
            element: <SiteColumn />,
            children: [
              { path: '/login', element: <LoginPage /> },
              { path: '/register', element: <RegisterPage /> },
              { path: '/forgot-password', element: <ForgotPasswordPage /> },
              { path: '/reset-password', element: <ResetPasswordPage /> },
              { path: '/merchant/register', ...screen(() => import('../features/merchant/MerchantSignupPage'), (m) => m.MerchantSignupPage) },
            ],
          },
        ],
      },
      // The DealMate application.
      {
        lazy: async () => ({ Component: (await import('../layouts/AppLayout')).AppLayout }),
        children: [
          { path: '/discover', ...screen(() => import('../features/feed/DiscoverPage'), (m) => m.DiscoverPage) },
          { path: '/verify-email', element: <VerifyEmailPage /> },
          { path: '/groups/:id', ...screen(() => import('../features/groups/GroupPage'), (m) => m.GroupPage) },
          { path: '/prelaunch/start', ...screen(() => import('../features/prelaunch/PrelaunchCreatePage'), (m) => m.PrelaunchCreatePage, 'auth') },
          { path: '/prelaunch/:id', ...screen(() => import('../features/prelaunch/PrelaunchGroupPage'), (m) => m.PrelaunchGroupPage) },
          { path: '/stores/:slug', ...screen(() => import('../features/merchant/StorePage'), (m) => m.StorePage) },
          {
            path: '/merchant',
            lazy: async () => {
              const { RequireMerchant, MerchantPortal } = await merchant();
              return { Component: () => <RequireMerchant><MerchantPortal /></RequireMerchant> };
            },
            children: [
              { index: true, ...screen(merchant, (m) => m.MerchantOverview) },
              { path: 'store', ...screen(merchant, (m) => m.MerchantStoreSetup) },
              { path: 'integration', ...screen(merchant, (m) => m.MerchantIntegration) },
              { path: 'onboarding', ...screen(merchant, (m) => m.MerchantOnboarding) },
              { path: 'groups', ...screen(merchant, (m) => m.MerchantGroups) },
              { path: 'groups/:groupId', ...screen(merchant, (m) => m.MerchantGroupDetail) },
              { path: 'badge', ...screen(merchant, (m) => m.MerchantBadge) },
              { path: 'account', ...screen(merchant, (m) => m.MerchantAccount) },
            ],
          },
          { path: '/start', ...screen(() => import('../features/deals/CreateGroupPage'), (m) => m.CreateGroupPage, 'auth') },
          { path: '/me/groups', ...screen(() => import('../features/groups/MyGroupsPage'), (m) => m.MyGroupsPage, 'auth') },
          { path: '/orders', ...screen(() => import('../features/orders/OrdersPages'), (m) => m.OrdersPage, 'auth') },
          { path: '/orders/:id', ...screen(() => import('../features/orders/OrdersPages'), (m) => m.OrderPage, 'auth') },
          { path: '/notifications', ...screen(() => import('../features/notifications/NotificationsPage'), (m) => m.NotificationsPage, 'auth') },
          { path: '/profile', ...screen(() => import('../features/profile/ProfilePage'), (m) => m.ProfilePage, 'auth') },
          { path: '/admin', ...screen(admin, (m) => m.AdminHome, 'admin') },
          { path: '/admin/stores/:id', ...screen(admin, (m) => m.AdminStorePage, 'admin') },
          { path: '/admin/groups/:id', ...screen(admin, (m) => m.AdminGroupPage, 'admin') },
          { path: '/admin/demand/:id', ...screen(demand, (m) => m.AdminDemandStorePage, 'admin') },
          { path: '/admin/prelaunch/:id', ...screen(demand, (m) => m.AdminPrelaunchGroupPage, 'admin') },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
