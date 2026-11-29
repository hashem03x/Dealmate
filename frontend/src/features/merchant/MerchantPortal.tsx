import {
  faArrowUpRightFromSquare,
  faAward,
  faChartLine,
  faCircleCheck,
  faCircleExclamation,
  faCircleXmark,
  faClock,
  faCopy,
  faGear,
  faListCheck,
  faPlug,
  faRotate,
  faStore,
  faUserGroup,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  IconButton,
  LinearProgress,
  Link,
  MenuItem,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, Link as RouterLink, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router';
import { Bdi, EmptyState, ErrorState, GroupStatusPill, KeyValue, Money, StatusPill } from '../../components/common';
import { errorText, fieldErrors } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { useLocale } from '../../i18n/LocaleProvider';
import { api } from '../../services/api';
import { tokens } from '../../theme/theme';
import { LanguageSwitch } from '../../layouts/AppLayout';
import { RequireAuth } from '../auth/AuthPages';
import { useAuth } from '../auth/AuthContext';
import {
  COUNTRIES,
  countryName,
  merchantKeys,
  useMerchantStores,
  type ApprovalDetail,
  type ConnectionState,
  type MerchantGroupDetail,
  type MerchantGroupRow,
  type MerchantStats,
  type MerchantStore,
  type StepStatus,
  type StoreState,
} from './merchant';

/* ------------------------------------------------------------------------------------------------
 * Merchant portal: store connection, onboarding and read-only group monitoring.
 * Everything shown is computed by the backend for stores this account owns.
 * ---------------------------------------------------------------------------------------------- */

const panel = { bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: { xs: 2, sm: 3 } } as const;
const SELECTED_KEY = 'dm_merchant_store';

interface PortalCtx {
  store: MerchantStore;
  stores: MerchantStore[];
}
const usePortal = () => useOutletContext<PortalCtx>();

function useInvalidateStore() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['merchant'] });
}

export function RequireMerchant({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { t } = useTranslation();
  return (
    <RequireAuth>
      {user?.role === 'merchant' ? (
        children
      ) : (
        <Alert severity="info" action={<Button component={RouterLink} to="/merchant/register" color="inherit" size="small">{t('merchantCta.action')}</Button>}>
          {t('merchant.merchantOnly')}
        </Alert>
      )}
    </RequireAuth>
  );
}

// ---- Status vocabulary ----
const STORE_TONE: Record<StoreState, 'success' | 'warning' | 'danger' | 'progress'> = { ACTIVE: 'success', AWAITING_ACTIVATION: 'progress', NOT_READY: 'warning', SUSPENDED: 'danger' };
export function StoreStatePill({ state }: { state: StoreState }) {
  const { t } = useTranslation();
  return <StatusPill tone={STORE_TONE[state]}>{t(`merchant.storeStatus.${state}`)}</StatusPill>;
}
const CONNECTION_TONE: Record<ConnectionState, 'success' | 'warning' | 'danger' | 'progress' | 'ended'> = {
  CONNECTED: 'success',
  CONNECTION_PENDING: 'progress',
  VERIFICATION_REQUIRED: 'warning',
  CONNECTION_ERROR: 'danger',
  DISCONNECTED: 'danger',
  NOT_CONNECTED: 'ended',
};
function ConnectionPill({ state }: { state: ConnectionState }) {
  const { t } = useTranslation();
  return <StatusPill tone={CONNECTION_TONE[state]}>{t(`merchant.connection.${state}`)}</StatusPill>;
}
const STEP_ICON: Record<StepStatus, { icon: IconDefinition; color: string }> = {
  COMPLETED: { icon: faCircleCheck, color: tokens.teal },
  PENDING: { icon: faClock, color: tokens.inkSubtle },
  FAILED: { icon: faCircleXmark, color: tokens.brick },
  ACTION_REQUIRED: { icon: faCircleExclamation, color: tokens.saffronDark },
};

function CopyField({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <TextField
      label={label}
      value={value}
      fullWidth
      size="small"
      slotProps={{
        htmlInput: { readOnly: true, dir: 'ltr', style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' } },
        input: {
          endAdornment: (
            <Tooltip title={copied ? t('merchant.copied') : t('merchant.copy')}>
              <IconButton
                aria-label={t('merchant.copy')}
                onClick={async () => {
                  await navigator.clipboard?.writeText(value).catch(() => undefined);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                edge="end"
              >
                <FontAwesomeIcon icon={faCopy} style={{ fontSize: 14 }} />
              </IconButton>
            </Tooltip>
          ),
        },
      }}
    />
  );
}

// ---- Layout ----
type SectionKey = 'overview' | 'storeSetup' | 'integration' | 'onboarding' | 'groups' | 'badge' | 'account';
const SECTIONS: Array<{ to: string; key: SectionKey; icon: IconDefinition }> = [
  { to: '', key: 'overview', icon: faChartLine },
  { to: 'store', key: 'storeSetup', icon: faStore },
  { to: 'integration', key: 'integration', icon: faPlug },
  { to: 'onboarding', key: 'onboarding', icon: faListCheck },
  { to: 'groups', key: 'groups', icon: faUserGroup },
  { to: 'badge', key: 'badge', icon: faAward },
  { to: 'account', key: 'account', icon: faGear },
];

export function MerchantPortal() {
  const { t } = useTranslation();
  const q = useMerchantStores();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [selected, setSelected] = useState<string | null>(() => {
    try {
      return params.get('store') ?? localStorage.getItem(SELECTED_KEY);
    } catch {
      return params.get('store');
    }
  });
  const fromQuery = params.get('store');
  useEffect(() => {
    if (fromQuery) setSelected(fromQuery);
  }, [fromQuery]);

  const stores = q.data ?? [];
  const store = stores.find((s) => s.id === selected) ?? stores[0];
  useEffect(() => {
    if (!store) return;
    try {
      localStorage.setItem(SELECTED_KEY, store.id);
    } catch {
      /* storage unavailable */
    }
  }, [store]);

  const section = location.pathname.replace(/^\/merchant\/?/, '').split('/')[0];
  const tab = SECTIONS.some((s) => s.to === section) ? section : '';

  if (q.isPending)
    return (
      <Stack spacing={2}>
        <Skeleton variant="rounded" height={96} />
        <Skeleton variant="rounded" height={48} />
        <Skeleton variant="rounded" height={280} />
      </Stack>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!store) return <AddStorePanel />;

  return (
    <>
      <Box sx={{ ...panel, mb: 2, display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
        <StoreLogo store={store} size={52} />
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="overline" sx={{ color: tokens.inkSubtle, letterSpacing: '.08em' }}>
            {t('merchant.portalTitle')}
          </Typography>
          <Typography variant="h3" component="h1" sx={{ lineHeight: 1.2 }}>
            <Bdi>{store.name}</Bdi>
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 0.75, flexWrap: 'wrap', rowGap: 0.75 }}>
            <StoreStatePill state={store.onboarding.status} />
            <ConnectionPill state={store.onboarding.connection} />
            <StatusPill tone="ended">{store.platform === 'shopify' ? 'Shopify' : store.platform === 'woocommerce' ? 'WooCommerce' : store.platform}</StatusPill>
          </Stack>
        </Box>
        {stores.length > 1 && (
          <TextField
            select
            size="small"
            label={t('merchant.switchStore')}
            value={store.id}
            onChange={(e) => {
              setSelected(e.target.value);
              const next = new URLSearchParams(params);
              next.delete('store');
              setParams(next, { replace: true });
            }}
            sx={{ minWidth: 200 }}
          >
            {stores.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.name}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Box>
      <Tabs value={tab} variant="scrollable" allowScrollButtonsMobile aria-label={t('merchant.sections')} sx={{ mb: 3, borderBottom: `1px solid ${tokens.line}` }}>
        {SECTIONS.map((s) => (
          <Tab
            key={s.key}
            value={s.to}
            component={RouterLink}
            to={`/merchant${s.to ? `/${s.to}` : ''}`}
            label={t(`merchant.nav.${s.key}`)}
            icon={<FontAwesomeIcon icon={s.icon} style={{ fontSize: 14 }} />}
            iconPosition="start"
            sx={{ minHeight: 48 }}
          />
        ))}
      </Tabs>
      <Outlet context={{ store, stores } satisfies PortalCtx} />
    </>
  );
}

function StoreLogo({ store, size }: { store: Pick<MerchantStore, 'name' | 'logoUrl'>; size: number }) {
  const [broken, setBroken] = useState(false);
  return store.logoUrl && !broken ? (
    <Box component="img" src={store.logoUrl} alt="" onError={() => setBroken(true)} sx={{ width: size, height: size, borderRadius: '12px', objectFit: 'cover', border: `1px solid ${tokens.line}`, flexShrink: 0 }} />
  ) : (
    <Box sx={{ width: size, height: size, borderRadius: '12px', bgcolor: tokens.tealTint, color: tokens.tealDark, display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: size * 0.42, flexShrink: 0 }} aria-hidden>
      {store.name.trim().charAt(0).toUpperCase()}
    </Box>
  );
}

function AddStorePanel() {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const invalidate = useInvalidateStore();
  const [form, setForm] = useState({ storeName: '', platform: 'shopify', websiteUrl: 'https://', country: 'EG' });
  const m = useMutation({ mutationFn: () => api('/merchant/stores', { body: form }), onSuccess: invalidate });
  const errs = fieldErrors(t, m.error);
  return (
    <Box sx={{ ...panel, maxWidth: 560 }}>
      <Typography variant="h3" component="h1">
        {t('merchant.addStoreTitle')}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.75, mb: 2.5 }}>
        {t('merchant.addStoreBody')}
      </Typography>
      <Stack spacing={2} component="form" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        {m.error && !Object.keys(errs).length && <Alert severity="error">{errorText(t, m.error)}</Alert>}
        <TextField label={t('merchantSignup.storeName')} value={form.storeName} onChange={(e) => setForm({ ...form, storeName: e.target.value })} error={!!errs.storeName} helperText={errs.storeName} />
        <TextField select label={t('merchantSignup.platform')} value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
          <MenuItem value="shopify">Shopify</MenuItem>
          <MenuItem value="woocommerce">WooCommerce</MenuItem>
        </TextField>
        <TextField label={t('merchantSignup.websiteUrl')} value={form.websiteUrl} onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })} error={!!errs.websiteUrl} helperText={errs.websiteUrl} slotProps={{ htmlInput: { dir: 'ltr' } }} />
        <TextField select label={t('merchantSignup.country')} value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })}>
          {COUNTRIES.map((c) => (
            <MenuItem key={c} value={c}>
              {countryName(c, lang)}
            </MenuItem>
          ))}
        </TextField>
        <Button type="submit" variant="contained" disabled={m.isPending}>
          {t('merchant.addStore')}
        </Button>
      </Stack>
    </Box>
  );
}

// ---- Overview ----
function StatTile({ label, value, primary = false, hint }: { label: string; value: number | undefined; primary?: boolean; hint?: string }) {
  return (
    <Box
      sx={{
        ...panel,
        p: { xs: 2, sm: 2.5 },
        ...(primary && { bgcolor: tokens.teal, borderColor: tokens.teal, color: '#fff', gridColumn: { xs: '1 / -1', md: 'span 2' } }),
      }}
    >
      <Typography variant="body2" sx={{ color: primary ? 'rgba(255,255,255,.85)' : 'text.secondary', fontWeight: 600 }}>
        {label}
      </Typography>
      <Typography className="tnum" sx={{ fontSize: primary ? '2.75rem' : '2rem', fontWeight: 700, lineHeight: 1.1, mt: 0.5 }}>
        {value === undefined ? <Skeleton width={48} sx={{ bgcolor: primary ? 'rgba(255,255,255,.2)' : undefined }} /> : value}
      </Typography>
      {hint && (
        <Typography variant="caption" sx={{ color: primary ? 'rgba(255,255,255,.75)' : 'text.secondary' }}>
          {hint}
        </Typography>
      )}
    </Box>
  );
}

function StatusBanner({ store }: { store: MerchantStore }) {
  const { t } = useTranslation();
  const o = store.onboarding;
  const active = o.status === 'ACTIVE';
  return (
    <Box
      sx={{
        ...panel,
        mb: 3,
        borderColor: active ? tokens.teal : o.status === 'SUSPENDED' ? tokens.brick : tokens.saffron,
        borderInlineStartWidth: 6,
        display: 'flex',
        gap: 2,
        alignItems: { sm: 'center' },
        flexDirection: { xs: 'column', sm: 'row' },
      }}
    >
      <Box sx={{ flex: 1 }}>
        <Typography variant="h4" component="h2">
          {t('merchant.storeStatusLabel')}: {t(`merchant.storeStatus.${o.status}`)}
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5 }}>
          {active ? t('merchant.activeBody') : o.status === 'SUSPENDED' ? t('merchant.suspendedBody') : o.status === 'AWAITING_ACTIVATION' ? t('merchant.awaitingBody') : t('merchant.remainingBody', { count: o.remaining })}
        </Typography>
      </Box>
      {!active && o.status !== 'SUSPENDED' && (
        <Button component={RouterLink} to="/merchant/onboarding" variant="contained" sx={{ flexShrink: 0 }}>
          {t('merchant.continueSetup')}
        </Button>
      )}
    </Box>
  );
}

export function MerchantOverview() {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { store } = usePortal();
  const stats = useQuery({ queryKey: merchantKeys.stats(store.id), queryFn: () => api<{ stats: MerchantStats }>(`/merchant/stores/${store.id}/dashboard`).then((r) => r.stats) });
  const recent = useQuery({
    queryKey: merchantKeys.groups(store.id, 'active', 1),
    queryFn: () => api<{ groups: MerchantGroupRow[]; total: number }>(`/merchant/stores/${store.id}/groups?status=active&page=1`),
  });
  const s = stats.data;
  return (
    <>
      <StatusBanner store={store} />
      {stats.isError && <ErrorState error={stats.error} onRetry={() => stats.refetch()} />}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(6, 1fr)' }, gap: 2, mb: 3 }}>
        <StatTile primary label={t('merchant.stats.activeGroups')} value={s?.activeGroups} hint={t('merchant.stats.activeHint')} />
        <StatTile label={t('merchant.stats.openGroups')} value={s?.openGroups} />
        <StatTile label={t('merchant.stats.fullGroups')} value={s?.fullGroups} />
        <StatTile label={t('merchant.stats.completedGroups')} value={s?.completedGroups} />
        <StatTile label={t('merchant.stats.participants')} value={s?.activeParticipants} hint={t('merchant.stats.participantsHint')} />
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.4fr 1fr' }, gap: 2 }}>
        <Box sx={panel}>
          <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'baseline', mb: 1.5 }}>
            <Typography variant="h4" component="h2">
              {t('merchant.recentActive')}
            </Typography>
            <Link component={RouterLink} to="/merchant/groups" variant="body2">
              {t('merchant.viewAll')}
            </Link>
          </Stack>
          {recent.isPending ? (
            <Skeleton variant="rounded" height={120} />
          ) : recent.isError ? (
            <ErrorState error={recent.error} onRetry={() => recent.refetch()} />
          ) : recent.data.groups.length ? (
            <Stack divider={<Divider />}>
              {recent.data.groups.slice(0, 5).map((g) => (
                <GroupLine key={g.id} g={g} />
              ))}
            </Stack>
          ) : (
            <Typography color="text.secondary">{store.onboarding.eligible ? t('merchant.noActiveYet') : t('merchant.noActiveNotReady')}</Typography>
          )}
        </Box>
        <Box sx={panel}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('merchant.storeInfo')}
          </Typography>
          <KeyValue label={t('merchant.fields.website')}>
            {store.websiteUrl ? (
              <Link href={store.websiteUrl} target="_blank" rel="noopener" dir="ltr">
                {store.websiteUrl.replace(/^https?:\/\//, '')}
              </Link>
            ) : (
              '—'
            )}
          </KeyValue>
          <KeyValue label={t('merchant.fields.platform')}>{store.platform === 'shopify' ? 'Shopify' : 'WooCommerce'}</KeyValue>
          <KeyValue label={t('merchant.fields.connection')}>
            <ConnectionPill state={store.onboarding.connection} />
          </KeyValue>
          <KeyValue label={t('merchant.fields.eligibility')}>
            <StoreStatePill state={store.onboarding.status} />
          </KeyValue>
          <KeyValue label={t('merchant.fields.country')}>{store.country ? countryName(store.country, lang) : '—'}</KeyValue>
          {store.verificationStatus === 'VERIFIED' && (
            <Button component="a" href={`/stores/${store.slug}`} target="_blank" rel="noopener" size="small" sx={{ mt: 1 }} endIcon={<FontAwesomeIcon icon={faArrowUpRightFromSquare} style={{ fontSize: 12 }} />}>
              {t('merchant.viewPublicPage')}
            </Button>
          )}
        </Box>
      </Box>
    </>
  );
}

function ProgressCell({ g }: { g: MerchantGroupRow }) {
  const { t } = useTranslation();
  return (
    <Box sx={{ minWidth: 140 }}>
      <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
        <Typography variant="caption" className="tnum">
          {t('merchant.groups.confirmedOf', { confirmed: g.confirmedQuantity, required: g.requiredQuantity })}
        </Typography>
        <Typography variant="caption" className="tnum" sx={{ fontWeight: 700 }}>
          {g.progress}%
        </Typography>
      </Stack>
      <LinearProgress variant="determinate" value={g.progress} aria-label={t('merchant.groups.progress')} sx={{ height: 6, borderRadius: 3, mt: 0.5 }} />
    </Box>
  );
}

function GroupLine({ g }: { g: MerchantGroupRow }) {
  const f = useFormat();
  return (
    <Box component={RouterLink} to={`/merchant/groups/${g.id}`} sx={{ display: 'flex', gap: 2, alignItems: 'center', py: 1.25, color: 'inherit', textDecoration: 'none', '&:hover .title': { textDecoration: 'underline' } }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography className="title" sx={{ fontWeight: 600 }} noWrap>
          <Bdi>{g.productTitle}</Bdi>
        </Typography>
        <Typography variant="caption" color="text.secondary" dir="ltr" component="div" sx={{ textAlign: 'start' }}>
          {g.reference} · {f.ago(g.createdAt)}
        </Typography>
      </Box>
      <ProgressCell g={g} />
      <GroupStatusPill status={g.status} />
    </Box>
  );
}

// ---- Store setup ----
export function MerchantStoreSetup() {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { store } = usePortal();
  const invalidate = useInvalidateStore();
  const connected = store.integration?.connectionStatus && store.integration.connectionStatus !== 'PENDING';
  const initial = useMemo(
    () => ({
      name: store.name,
      description: store.description,
      logoUrl: store.logoUrl ?? '',
      websiteUrl: store.websiteUrl ?? '',
      country: store.country ?? 'EG',
      platform: store.platform === 'sandbox' ? 'shopify' : store.platform,
      contactEmail: store.publicContact.email ?? '',
      contactPhone: store.publicContact.phone ?? '',
    }),
    [store],
  );
  const [form, setForm] = useState(initial);
  useEffect(() => setForm(initial), [initial]);
  const m = useMutation({
    mutationFn: () =>
      api(`/merchant/stores/${store.id}`, {
        method: 'PATCH',
        body: {
          name: form.name,
          description: form.description,
          logoUrl: form.logoUrl,
          websiteUrl: form.websiteUrl,
          country: form.country,
          ...(connected ? {} : { platform: form.platform }),
          publicContact: { email: form.contactEmail, phone: form.contactPhone },
        },
      }),
    onSuccess: invalidate,
  });
  const errs = fieldErrors(t, m.error);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.5fr 1fr' }, gap: 2, alignItems: 'start' }}>
      <Box sx={panel}>
        <Typography variant="h4" component="h2">
          {t('merchant.setup.title')}
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2.5 }}>
          {t('merchant.setup.body')}
        </Typography>
        <Stack spacing={2} component="form" noValidate onSubmit={(e) => (e.preventDefault(), m.mutate())}>
          {m.isSuccess && <Alert severity="success">{t('merchant.saved')}</Alert>}
          {m.error && !Object.keys(errs).length && <Alert severity="error">{errorText(t, m.error)}</Alert>}
          <TextField label={t('merchant.fields.displayName')} value={form.name} onChange={set('name')} error={!!errs.name} helperText={errs.name} required />
          <TextField label={t('merchant.fields.description')} value={form.description} onChange={set('description')} multiline minRows={3} error={!!errs.description} helperText={errs.description ?? t('merchant.setup.descriptionHelp')} slotProps={{ htmlInput: { maxLength: 600 } }} />
          <TextField label={t('merchant.fields.logoUrl')} value={form.logoUrl} onChange={set('logoUrl')} error={!!errs.logoUrl} helperText={errs.logoUrl ?? t('merchant.setup.logoHelp')} slotProps={{ htmlInput: { dir: 'ltr' } }} />
          <TextField label={t('merchant.fields.website')} value={form.websiteUrl} onChange={set('websiteUrl')} error={!!errs.websiteUrl} helperText={errs.websiteUrl} slotProps={{ htmlInput: { dir: 'ltr' } }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select fullWidth label={t('merchant.fields.country')} value={form.country} onChange={set('country')}>
              {COUNTRIES.map((c) => (
                <MenuItem key={c} value={c}>
                  {countryName(c, lang)}
                </MenuItem>
              ))}
            </TextField>
            <TextField select fullWidth label={t('merchant.fields.platform')} value={form.platform} onChange={set('platform')} disabled={Boolean(connected)} helperText={connected ? t('merchant.setup.platformLocked') : undefined}>
              <MenuItem value="shopify">Shopify</MenuItem>
              <MenuItem value="woocommerce">WooCommerce</MenuItem>
            </TextField>
          </Stack>
          <Typography variant="subtitle2" color="text.secondary" sx={{ pt: 1 }}>
            {t('merchant.setup.publicContact')}
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField fullWidth label={t('merchant.fields.contactEmail')} value={form.contactEmail} onChange={set('contactEmail')} error={!!errs['publicContact.email']} helperText={errs['publicContact.email']} slotProps={{ htmlInput: { dir: 'ltr' } }} />
            <TextField fullWidth label={t('merchant.fields.contactPhone')} value={form.contactPhone} onChange={set('contactPhone')} error={!!errs['publicContact.phone']} helperText={errs['publicContact.phone']} slotProps={{ htmlInput: { dir: 'ltr' } }} />
          </Stack>
          <Box>
            <Button type="submit" variant="contained" disabled={m.isPending}>
              {m.isPending ? t('merchant.saving') : t('merchant.save')}
            </Button>
          </Box>
        </Stack>
      </Box>
      <Box sx={{ ...panel, bgcolor: tokens.limestone }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('merchant.setup.managedByDealmate')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('merchant.setup.managedBody')}
        </Typography>
        <KeyValue label={t('merchant.fields.verification')}>{t(`merchant.verification.${store.verificationStatus}`)}</KeyValue>
        <KeyValue label={t('merchant.fields.groupBuying')}>{store.groupBuyingEnabled ? t('merchant.on') : t('merchant.off')}</KeyValue>
        <KeyValue label={t('merchant.fields.domains')}>
          <Box dir="ltr">{store.domains.length ? store.domains.join(', ') : t('merchant.setup.noVerifiedDomain')}</Box>
        </KeyValue>
      </Box>
    </Box>
  );
}

// ---- Integration ----
export function MerchantIntegration() {
  const { t } = useTranslation();
  const f = useFormat();
  const { store } = usePortal();
  const [params] = useSearchParams();
  const invalidate = useInvalidateStore();
  const check = useMutation({ mutationFn: () => api(`/merchant/stores/${store.id}/health-check`, { method: 'POST' }), onSuccess: invalidate });
  const integ = store.integration;
  const connected = integ?.connectionStatus === 'CONNECTED';

  return (
    <Stack spacing={2}>
      {params.get('shopify') === 'connected' && <Alert severity="success">{t('merchant.integration.shopifyConnected')}</Alert>}
      <Box sx={panel}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}>
          <Box>
            <Typography variant="h4" component="h2">
              {t('merchant.integration.statusTitle')}
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              {t(`merchant.connectionHelp.${store.onboarding.connection}`)}
            </Typography>
          </Box>
          <ConnectionPill state={store.onboarding.connection} />
        </Stack>
        {connected && (
          <Box sx={{ mt: 2 }}>
            <Divider sx={{ mb: 1 }} />
            {integ.shopDomain && (
              <KeyValue label={t('merchant.integration.connectedTo')}>
                <span dir="ltr">{integ.shopDomain}</span>
              </KeyValue>
            )}
            {integ.connectedAt && <KeyValue label={t('merchant.integration.connectedAt')}>{f.dateTime(integ.connectedAt)}</KeyValue>}
            <KeyValue label={t('merchant.integration.lastCheck')}>{integ.health.checkedAt ? f.dateTime(integ.health.checkedAt) : t('merchant.never')}</KeyValue>
            {integ.health.lastError && (
              <Alert severity="warning" sx={{ mt: 1 }}>
                <span dir="ltr">{integ.health.lastError}</span>
              </Alert>
            )}
            {check.error && (
              <Alert severity="error" sx={{ mt: 1 }}>
                {errorText(t, check.error)}
              </Alert>
            )}
            <Button sx={{ mt: 1.5 }} variant="outlined" color="secondary" onClick={() => check.mutate()} disabled={check.isPending} startIcon={check.isPending ? <CircularProgress size={14} /> : <FontAwesomeIcon icon={faRotate} />}>
              {t('merchant.integration.runCheck')}
            </Button>
          </Box>
        )}
      </Box>
      {store.platform === 'shopify' ? <ShopifyConnect store={store} /> : store.platform === 'woocommerce' ? <WooConnect store={store} /> : null}
    </Stack>
  );
}

function ShopifyConnect({ store }: { store: MerchantStore }) {
  const { t } = useTranslation();
  const [shop, setShop] = useState(store.integration?.shopDomain ?? '');
  const connected = store.integration?.connectionStatus === 'CONNECTED';
  const m = useMutation({
    mutationFn: () => api<{ url: string }>(`/merchant/stores/${store.id}/shopify/install`, { body: { shop: shop.trim() } }),
    // Leaves DealMate for Shopify's own approval screen; Shopify sends the merchant back here.
    onSuccess: (r) => window.location.assign(r.url),
  });
  return (
    <Box sx={panel}>
      <Typography variant="h4" component="h2">
        {connected ? t('merchant.integration.shopifyReconnectTitle') : t('merchant.integration.shopifyTitle')}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
        {t('merchant.integration.shopifyBody')}
      </Typography>
      <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <TextField
          label={t('merchant.integration.shopDomain')}
          placeholder="your-store.myshopify.com"
          value={shop}
          onChange={(e) => setShop(e.target.value)}
          fullWidth
          size="small"
          helperText={t('merchant.integration.shopDomainHelp')}
          slotProps={{ htmlInput: { dir: 'ltr', autoCapitalize: 'none', spellCheck: false } }}
        />
        <Button type="submit" variant="contained" disabled={!shop.trim() || m.isPending} sx={{ flexShrink: 0, alignSelf: { sm: 'flex-start' } }}>
          {connected ? t('merchant.actions.RECONNECT') : t('merchant.integration.connectShopify')}
        </Button>
      </Stack>
      {m.error && (
        <Alert severity="error" sx={{ mt: 1.5 }}>
          {errorText(t, m.error)}
        </Alert>
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {t('merchant.integration.shopifyTrust')}
      </Typography>
    </Box>
  );
}

function WooConnect({ store }: { store: MerchantStore }) {
  const { t } = useTranslation();
  const f = useFormat();
  const invalidate = useInvalidateStore();
  const connected = store.integration?.connectionStatus === 'CONNECTED';
  const code = useMutation({ mutationFn: () => api<{ code: string; apiUrl: string; expiresAt: string }>(`/merchant/stores/${store.id}/woocommerce/connection-code`, { method: 'POST' }), onSuccess: invalidate });
  const steps = ['wooStep1', 'wooStep2', 'wooStep3', 'wooStep4'] as const;
  return (
    <Box sx={panel}>
      <Typography variant="h4" component="h2">
        {t('merchant.integration.wooTitle')}
      </Typography>
      <Stack component="ol" spacing={2} sx={{ mt: 2, pl: 0, listStyle: 'none' }}>
        {steps.map((k, i) => (
          <Stack component="li" key={k} direction="row" spacing={1.5}>
            <Box sx={{ width: 26, height: 26, borderRadius: '50%', bgcolor: tokens.tealTint, color: tokens.tealDark, display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 13, flexShrink: 0 }}>{i + 1}</Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600 }}>{t(`merchant.integration.${k}Title`)}</Typography>
              <Typography variant="body2" color="text.secondary">
                {t(`merchant.integration.${k}Body`)}
              </Typography>
              {k === 'wooStep2' && !connected && (
                <Box sx={{ mt: 1.5 }}>
                  {code.data ? (
                    <Stack spacing={1.5}>
                      <CopyField label={t('merchant.integration.apiUrl')} value={code.data.apiUrl} />
                      <CopyField label={t('merchant.integration.connectionCode')} value={code.data.code} />
                      <Typography variant="caption" color="text.secondary">
                        {t('merchant.integration.codeExpires', { when: f.dateTime(code.data.expiresAt) })}
                      </Typography>
                    </Stack>
                  ) : (
                    <Button variant="contained" onClick={() => code.mutate()} disabled={code.isPending}>
                      {t('merchant.integration.generateCode')}
                    </Button>
                  )}
                  {code.error && (
                    <Alert severity="error" sx={{ mt: 1 }}>
                      {errorText(t, code.error)}
                    </Alert>
                  )}
                </Box>
              )}
            </Box>
          </Stack>
        ))}
      </Stack>
      {connected && (
        <Alert severity="info" sx={{ mt: 2 }}>
          {t('merchant.integration.wooReconnectHint')}
        </Alert>
      )}
    </Box>
  );
}

// ---- Onboarding checklist ----
export function MerchantOnboarding() {
  const { t } = useTranslation();
  const f = useFormat();
  const navigate = useNavigate();
  const { store } = usePortal();
  const invalidate = useInvalidateStore();
  const check = useMutation({ mutationFn: () => api(`/merchant/stores/${store.id}/health-check`, { method: 'POST' }), onSuccess: invalidate });
  const items = store.onboarding.items;
  const done = items.filter((i) => i.status === 'COMPLETED').length;
  const act = (action: string | null) => {
    if (action === 'RUN_CHECK') check.mutate();
    else if (action === 'EDIT_STORE') navigate('/merchant/store');
    else if (action === 'CONNECT' || action === 'RECONNECT') navigate('/merchant/integration');
  };
  return (
    <>
      <StatusBanner store={store} />
      <Box sx={panel}>
        <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'baseline', mb: 1 }}>
          <Typography variant="h4" component="h2">
            {t('merchant.onboardingTitle')}
          </Typography>
          <Typography variant="body2" className="tnum" sx={{ fontWeight: 700 }}>
            {t('merchant.stepsDone', { done, total: items.length })}
          </Typography>
        </Stack>
        <LinearProgress variant="determinate" value={(done / items.length) * 100} sx={{ height: 8, borderRadius: 4, mb: 2 }} aria-label={t('merchant.onboardingTitle')} />
        {check.error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {errorText(t, check.error)}
          </Alert>
        )}
        <Stack component="ol" divider={<Divider />} sx={{ pl: 0, m: 0, listStyle: 'none' }}>
          {items.map((item, idx) => {
            const ic = STEP_ICON[item.status];
            return (
              <Stack component="li" key={item.key} direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 1, sm: 2 }} sx={{ py: 1.75, alignItems: { sm: 'center' } }}>
                <Stack direction="row" spacing={1.5} sx={{ flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
                  <FontAwesomeIcon icon={ic.icon} style={{ color: ic.color, fontSize: 20, marginTop: 2, flexShrink: 0 }} aria-hidden />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      <Box component="span" className="tnum" sx={{ color: tokens.inkSubtle, mr: 1 }}>
                        {idx + 1}.
                      </Box>
                      {t(`merchant.steps.${item.key}.title`)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {t(`merchant.steps.${item.key}.body`)}
                    </Typography>
                    {item.detail && (
                      <Typography variant="caption" component="div" sx={{ mt: 0.5, color: item.status === 'FAILED' ? tokens.brick : tokens.inkMuted }}>
                        {item.key === 'dealmateApproval' ? t(`merchant.approval.${item.detail as ApprovalDetail}`) : item.key === 'platformConnected' ? t(`merchant.connection.${item.detail as ConnectionState}`) : <span dir="ltr">{item.detail}</span>}
                      </Typography>
                    )}
                    {item.checkedAt && (
                      <Typography variant="caption" color="text.secondary" component="div">
                        {t('merchant.lastVerified', { when: f.ago(item.checkedAt) })}
                      </Typography>
                    )}
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexShrink: 0, pl: { xs: 4.5, sm: 0 } }}>
                  <StatusPill tone={item.status === 'COMPLETED' ? 'success' : item.status === 'FAILED' ? 'danger' : item.status === 'ACTION_REQUIRED' ? 'warning' : 'ended'}>{t(`merchant.stepStatus.${item.status}`)}</StatusPill>
                  {item.action && (
                    <Button size="small" variant="outlined" color="secondary" onClick={() => act(item.action)} disabled={item.action === 'RUN_CHECK' && check.isPending}>
                      {t(`merchant.actions.${item.action}`)}
                    </Button>
                  )}
                </Stack>
              </Stack>
            );
          })}
        </Stack>
      </Box>
    </>
  );
}

// ---- Groups ----
const GROUP_FILTERS = ['active', 'open', 'full', 'completed', 'all'] as const;

export function MerchantGroups() {
  const { t } = useTranslation();
  const f = useFormat();
  const { store } = usePortal();
  const [status, setStatus] = useState<(typeof GROUP_FILTERS)[number]>('active');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: merchantKeys.groups(store.id, status, page),
    queryFn: () => api<{ groups: MerchantGroupRow[]; total: number; page: number; pageSize: number }>(`/merchant/stores/${store.id}/groups?status=${status}&page=${page}`),
    placeholderData: (prev) => prev,
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}>
        <Box>
          <Typography variant="h4" component="h2">
            {t('merchant.groups.title')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('merchant.groups.privacy')}
          </Typography>
        </Box>
        <TextField select size="small" label={t('merchant.groups.show')} value={status} onChange={(e) => (setStatus(e.target.value as typeof status), setPage(1))} sx={{ minWidth: 200 }}>
          {GROUP_FILTERS.map((s) => (
            <MenuItem key={s} value={s}>
              {t(`merchant.groups.filter.${s}`)}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Skeleton variant="rounded" height={240} />
      ) : !q.data?.groups.length ? (
        <EmptyState title={t('merchant.groups.emptyTitle')} body={store.onboarding.eligible ? t('merchant.groups.emptyBody') : t('merchant.noActiveNotReady')} />
      ) : (
        <Box sx={{ display: 'grid', gap: 1.5 }}>
          {q.data.groups.map((g) => (
            <Box
              key={g.id}
              component={RouterLink}
              to={`/merchant/groups/${g.id}`}
              sx={{ ...panel, p: 2, color: 'inherit', textDecoration: 'none', display: 'grid', gap: 2, alignItems: 'center', gridTemplateColumns: { xs: '1fr', md: '2fr 1fr 1.2fr 1.4fr auto' }, '&:hover': { borderColor: tokens.lineStrong } }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 600 }} noWrap>
                  <Bdi>{g.productTitle}</Bdi>
                </Typography>
                <Typography variant="caption" color="text.secondary" dir="ltr" component="div" sx={{ textAlign: 'start' }}>
                  {g.reference}
                </Typography>
              </Box>
              <Typography variant="body2" color="text.secondary">
                {t('merchant.groups.created', { when: f.dateTime(g.createdAt) })}
              </Typography>
              <Typography variant="body2" className="tnum">
                {t('merchant.groups.quantities', { reserved: g.reservedQuantity, members: g.memberCount })}
              </Typography>
              <ProgressCell g={g} />
              <GroupStatusPill status={g.status} />
            </Box>
          ))}
        </Box>
      )}
      {pages > 1 && (
        <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end', alignItems: 'center' }}>
          <Button size="small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t('admin.prevPage')}
          </Button>
          <Typography variant="body2" className="tnum">
            {page} / {pages}
          </Typography>
          <Button size="small" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            {t('admin.nextPage')}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}

export function MerchantGroupDetail() {
  const { t } = useTranslation();
  const f = useFormat();
  const { store } = usePortal();
  const { groupId = '' } = useParams();
  const q = useQuery({ queryKey: merchantKeys.group(store.id, groupId), queryFn: () => api<{ group: MerchantGroupDetail }>(`/merchant/stores/${store.id}/groups/${groupId}`).then((r) => r.group) });
  if (q.isPending) return <Skeleton variant="rounded" height={320} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const g = q.data;
  return (
    <Stack spacing={2}>
      <Link component={RouterLink} to="/merchant/groups" variant="body2">
        ← {t('merchant.groups.back')}
      </Link>
      <Box sx={{ ...panel, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        {g.imageUrl && <Box component="img" src={g.imageUrl} alt="" sx={{ width: 72, height: 72, borderRadius: '12px', objectFit: 'cover' }} />}
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant="h3" component="h2">
            <Bdi>{g.productTitle}</Bdi>
          </Typography>
          <Typography variant="body2" color="text.secondary" dir="ltr" sx={{ textAlign: 'start' }}>
            {g.reference}
          </Typography>
        </Box>
        <GroupStatusPill status={g.status} />
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1.4fr' }, gap: 2, alignItems: 'start' }}>
        <Box sx={panel}>
          <KeyValue label={t('merchant.groups.bundlePrice')}>
            <Money amount={g.bundlePrice} currency={g.currency} />
          </KeyValue>
          <KeyValue label={t('merchant.groups.createdAt')}>{f.dateTime(g.createdAt)}</KeyValue>
          <KeyValue label={t('merchant.groups.endsAt')}>{f.dateTime(g.expiresAt)}</KeyValue>
          <KeyValue label={t('merchant.groups.members')}>{g.memberCount}</KeyValue>
          <KeyValue label={t('merchant.groups.required')}>{g.requiredQuantity}</KeyValue>
          <KeyValue label={t('merchant.groups.reserved')}>{g.reservedQuantity}</KeyValue>
          <KeyValue label={t('merchant.groups.confirmed')}>{g.confirmedQuantity}</KeyValue>
          <Box sx={{ mt: 1.5 }}>
            <ProgressCell g={g} />
          </Box>
        </Box>
        <Box sx={panel}>
          <Typography variant="h4" component="h3" sx={{ mb: 1 }}>
            {t('merchant.groups.items')}
          </Typography>
          <Stack divider={<Divider />}>
            {g.components.map((c) => (
              <Box key={c.key} sx={{ py: 1.25 }}>
                <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    <Bdi>{c.title ?? c.key}</Bdi>
                  </Typography>
                  <Typography variant="body2" className="tnum">
                    {t('merchant.groups.confirmedOf', { confirmed: c.confirmedQuantity, required: c.requiredQuantity })}
                  </Typography>
                </Stack>
                {c.byVariant.length > 0 && (
                  <Typography variant="body2" color="text.secondary">
                    {c.byVariant.map((v) => `${v.quantity} × ${v.variantTitle ?? '—'}`).join(t('common.listSeparator'))}
                  </Typography>
                )}
              </Box>
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
            {t('merchant.groups.privacy')}
          </Typography>
        </Box>
      </Box>
    </Stack>
  );
}

// ---- Badge ----
export function BadgePreview({ variant = 'light' }: { variant?: 'light' | 'dark' | 'brand' }) {
  const { t } = useTranslation();
  const colors = { light: { bg: '#fff', fg: tokens.ink, border: tokens.line }, dark: { bg: tokens.ink, fg: '#fff', border: tokens.ink }, brand: { bg: tokens.tealTint, fg: tokens.tealDark, border: '#bcdcd3' } }[variant];
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, p: 1.75, border: `1px solid ${colors.border}`, borderRadius: '12px', bgcolor: colors.bg, color: colors.fg, maxWidth: 520 }}>
      <Box component="svg" viewBox="0 0 32 32" sx={{ width: 36, height: 36, flexShrink: 0 }} aria-hidden>
        <rect width="32" height="32" rx="8" fill="#0B6E63" />
        <rect x="6" y="12" width="5" height="8" rx="2" fill="#fff" />
        <rect x="13.5" y="12" width="5" height="8" rx="2" fill="#fff" />
        <rect x="21" y="12" width="5" height="8" rx="2" fill="none" stroke="#E9A23B" strokeWidth="1.6" strokeDasharray="2 1.6" />
      </Box>
      <Box sx={{ flex: '1 1 180px', minWidth: 0 }}>
        <Typography sx={{ fontWeight: 700 }}>{t('merchant.badge.previewTitle')}</Typography>
        <Typography variant="body2" sx={{ opacity: 0.8 }}>
          {t('merchant.badge.previewText')}
        </Typography>
      </Box>
      <Box sx={{ px: 1.5, py: 0.85, borderRadius: '8px', bgcolor: variant === 'dark' ? '#fff' : tokens.teal, color: variant === 'dark' ? tokens.tealDark : '#fff', fontWeight: 600, fontSize: '0.875rem' }}>{t('merchant.badge.previewCta')}</Box>
    </Box>
  );
}

export function MerchantBadge() {
  const { t } = useTranslation();
  const { store } = usePortal();
  const live = store.onboarding.eligible;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.2fr 1fr' }, gap: 2, alignItems: 'start' }}>
      <Stack spacing={2}>
        <Box sx={panel}>
          <Typography variant="h4" component="h2">
            {t('merchant.badge.title')}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
            {t('merchant.badge.body')}
          </Typography>
          <Alert severity={live ? 'success' : 'info'}>{live ? t('merchant.badge.live') : t('merchant.badge.hidden')}</Alert>
        </Box>
        <Box sx={panel}>
          {store.platform === 'shopify' ? (
            <>
              <Typography variant="h4" component="h3">
                {t('merchant.badge.shopifyTitle')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {t('merchant.badge.shopifyBody')}
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2 }}>
                <Button variant="contained" disabled={!store.themeEditor} component="a" href={store.themeEditor?.badge} target="_blank" rel="noopener" endIcon={<FontAwesomeIcon icon={faArrowUpRightFromSquare} style={{ fontSize: 12 }} />}>
                  {t('merchant.badge.addBadge')}
                </Button>
                <Button variant="outlined" color="secondary" disabled={!store.themeEditor} component="a" href={store.themeEditor?.groupBuyButton} target="_blank" rel="noopener">
                  {t('merchant.badge.addButton')}
                </Button>
              </Stack>
              {!store.themeEditor && (
                <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
                  {t('merchant.badge.connectFirst')}
                </Typography>
              )}
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                {t('merchant.badge.shopifyManual')}
              </Typography>
            </>
          ) : (
            <>
              <Typography variant="h4" component="h3">
                {t('merchant.badge.wooTitle')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
                {t('merchant.badge.wooBody')}
              </Typography>
              <CopyField label={t('merchant.badge.shortcode')} value="[dealmate_store_badge]" />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                {t('merchant.badge.wooOptions')}
              </Typography>
            </>
          )}
        </Box>
      </Stack>
      <Box sx={{ ...panel, bgcolor: tokens.limestone }}>
        <Typography variant="h4" component="h3" sx={{ mb: 2 }}>
          {t('merchant.badge.preview')}
        </Typography>
        <Stack spacing={1.5}>
          <BadgePreview variant="light" />
          <BadgePreview variant="brand" />
          <BadgePreview variant="dark" />
        </Stack>
      </Box>
    </Box>
  );
}

// ---- Account ----
export function MerchantAccount() {
  const { t } = useTranslation();
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  if (!user) return <Navigate to="/login" replace />;
  return (
    <Box sx={{ ...panel, maxWidth: 560 }}>
      <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
        {t('merchant.account.title')}
      </Typography>
      <KeyValue label={t('merchantSignup.fullName')}>
        <Bdi>{user.displayName}</Bdi>
      </KeyValue>
      <KeyValue label={t('merchantSignup.businessEmail')}>
        <span dir="ltr">{user.email}</span>
      </KeyValue>
      <KeyValue label={t('merchantSignup.phone')}>
        <span dir="ltr">{user.phone ?? '—'}</span>
      </KeyValue>
      <KeyValue label={t('merchant.account.type')}>{t('merchant.account.merchant')}</KeyValue>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {t('merchant.account.customerNote')}
      </Typography>
      <Stack direction="row" spacing={1.5} sx={{ mt: 2.5, flexWrap: 'wrap', rowGap: 1 }}>
        <Button component={RouterLink} to="/profile" variant="outlined" color="secondary">
          {t('merchant.account.edit')}
        </Button>
        <LanguageSwitch />
        <Button
          color="secondary"
          onClick={async () => {
            await signOut();
            navigate('/');
          }}
        >
          {t('nav.signOut')}
        </Button>
      </Stack>
    </Box>
  );
}
