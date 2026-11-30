import { Box, Button, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { createBrowserRouter, Link as RouterLink, useRouteError } from 'react-router';
import { AdminGroupPage, AdminHome, AdminStorePage } from '../features/admin/AdminPages';
import { AdminDemandStorePage, AdminPrelaunchGroupPage } from '../features/admin/AdminDemand';
import { ForgotPasswordPage, LoginPage, RegisterPage, RequireAdmin, RequireAuth, ResetPasswordPage, VerifyEmailPage } from '../features/auth/AuthPages';
import { CreateGroupPage } from '../features/deals/CreateGroupPage';
import {
  MerchantAccount,
  MerchantBadge,
  MerchantGroupDetail,
  MerchantGroups,
  MerchantIntegration,
  MerchantOnboarding,
  MerchantOverview,
  MerchantPortal,
  MerchantStoreSetup,
  RequireMerchant,
} from '../features/merchant/MerchantPortal';
import { MerchantSignupPage } from '../features/merchant/MerchantSignupPage';
import { StorePage } from '../features/merchant/StorePage';
import { DiscoverPage } from '../features/feed/DiscoverPage';
import { GroupPage } from '../features/groups/GroupPage';
import { MyGroupsPage } from '../features/groups/MyGroupsPage';
import { NotificationsPage } from '../features/notifications/NotificationsPage';
import { OrderPage, OrdersPage } from '../features/orders/OrdersPages';
import { PrelaunchCreatePage } from '../features/prelaunch/PrelaunchCreatePage';
import { PrelaunchGroupPage } from '../features/prelaunch/PrelaunchGroupPage';
import { ProfilePage } from '../features/profile/ProfilePage';
import { AppLayout } from '../layouts/AppLayout';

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
      <Button component={RouterLink} to="/" variant="contained">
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

const authed = (el: React.ReactNode) => <RequireAuth>{el}</RequireAuth>;
const admin = (el: React.ReactNode) => <RequireAdmin>{el}</RequireAdmin>;

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <DiscoverPage /> },
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/verify-email', element: <VerifyEmailPage /> },
      { path: '/groups/:id', element: <GroupPage /> },
      { path: '/prelaunch/start', element: authed(<PrelaunchCreatePage />) },
      { path: '/prelaunch/:id', element: <PrelaunchGroupPage /> },
      { path: '/stores/:slug', element: <StorePage /> },
      { path: '/merchant/register', element: <MerchantSignupPage /> },
      {
        path: '/merchant',
        element: (
          <RequireMerchant>
            <MerchantPortal />
          </RequireMerchant>
        ),
        children: [
          { index: true, element: <MerchantOverview /> },
          { path: 'store', element: <MerchantStoreSetup /> },
          { path: 'integration', element: <MerchantIntegration /> },
          { path: 'onboarding', element: <MerchantOnboarding /> },
          { path: 'groups', element: <MerchantGroups /> },
          { path: 'groups/:groupId', element: <MerchantGroupDetail /> },
          { path: 'badge', element: <MerchantBadge /> },
          { path: 'account', element: <MerchantAccount /> },
        ],
      },
      { path: '/start', element: authed(<CreateGroupPage />) },
      { path: '/me/groups', element: authed(<MyGroupsPage />) },
      { path: '/orders', element: authed(<OrdersPage />) },
      { path: '/orders/:id', element: authed(<OrderPage />) },
      { path: '/notifications', element: authed(<NotificationsPage />) },
      { path: '/profile', element: authed(<ProfilePage />) },
      { path: '/admin', element: admin(<AdminHome />) },
      { path: '/admin/stores/:id', element: admin(<AdminStorePage />) },
      { path: '/admin/groups/:id', element: admin(<AdminGroupPage />) },
      { path: '/admin/demand/:id', element: admin(<AdminDemandStorePage />) },
      { path: '/admin/prelaunch/:id', element: admin(<AdminPrelaunchGroupPage />) },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
