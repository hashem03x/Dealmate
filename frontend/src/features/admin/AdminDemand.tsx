import { faCopy, faDownload } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Link,
  MenuItem,
  Skeleton,
  Snackbar,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useParams } from 'react-router';
import { Bdi, ErrorState, KeyValue, Money, PageHeader, StatusPill } from '../../components/common';
import { errorText, tDyn } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { api, apiDownload } from '../../services/api';
import { tokens } from '../../theme/theme';
import { PARTNERSHIP_STATUSES, type PartnershipStatus, type PrelaunchDetail, type PrelaunchProduct, type PrelaunchStatus } from '../prelaunch/prelaunch';
import { PrelaunchBadge, PrelaunchStatusPill } from '../prelaunch/PrelaunchUi';

/**
 * Store demand insights (merchant acquisition) and Pre-Launch Group conversion. Every figure comes
 * from the API's live aggregation; customer identities are never part of these responses.
 */

interface Demand {
  interestedCustomers: number;
  requestedUnits: number;
  groupsCreated: number;
  productsRequested: number;
  activeGroups: number;
  completedGroups: number;
  expiredGroups: number;
  convertingGroups: number;
  acceptedUnits: number;
  firstInterestAt: string | null;
  lastInterestAt: string | null;
}

interface DemandStore {
  id: string;
  domain: string;
  name: string;
  logoUrl: string | null;
  partnershipStatus: PartnershipStatus;
  partnershipChangedAt: string | null;
  partnerStoreId: string | null;
  blocked: boolean;
  blockedReason: string | null;
  createdAt: string;
  demand: Demand;
}

interface StoreDetail {
  store: DemandStore & { notes: string };
  partnerStore: { id: string; name: string; slug: string; domains: string[]; verificationStatus: string; groupBuyingEnabled: boolean; status: string } | null;
  demand: Demand;
  products: Array<PrelaunchProduct & { detailsStatus: string; blocked: boolean; reportCount: number; demand: Demand; variants: Array<{ label: string; units: number }> }>;
  groups: Array<{ id: string; productId: string; title: string; status: PrelaunchStatus; blockedReason: string | null; requiredQuantity: number; requestedQuantity: number; confirmedQuantity: number; memberCount: number; expiresAt: string; createdAt: string }>;
  audit?: Array<{ action: string; from: string | null; to: string | null; actorType: string; createdAt: string }>;
}

const partnershipLabel = (t: ReturnType<typeof useTranslation>['t'], s: string) => tDyn(t, `prelaunch.partnershipStatus.${s}`, s);
const PARTNER_TONE: Record<PartnershipStatus, 'open' | 'progress' | 'success' | 'warning' | 'ended' | 'danger'> = {
  NOT_CONTACTED: 'ended',
  CONTACTED: 'progress',
  IN_NEGOTIATION: 'progress',
  APPROVED: 'warning',
  INTEGRATION_PENDING: 'warning',
  ACTIVE_PARTNER: 'success',
  REJECTED: 'danger',
};

function PartnershipPill({ status }: { status: PartnershipStatus }) {
  const { t } = useTranslation();
  return <StatusPill tone={PARTNER_TONE[status]}>{partnershipLabel(t, status)}</StatusPill>;
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Box sx={{ p: 2, borderRadius: `${tokens.radius.lg}px`, bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, minWidth: 0 }}>
      <Typography variant="body2" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="h3" component="p" className="tnum" sx={{ mt: 0.5 }}>
        {value}
      </Typography>
      {hint && (
        <Typography variant="caption" color="text.secondary">
          {hint}
        </Typography>
      )}
    </Box>
  );
}

function DemandStats({ demand }: { demand: Demand }) {
  const { t } = useTranslation();
  const f = useFormat();
  return (
    <>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', md: 'repeat(5, minmax(0,1fr))' }, gap: 1.5 }}>
        <Stat label={t('demand.customers')} value={demand.interestedCustomers} />
        <Stat label={t('demand.groups')} value={demand.groupsCreated} hint={t('demand.activeCount', { count: demand.activeGroups })} />
        <Stat label={t('demand.units')} value={demand.requestedUnits} />
        <Stat label={t('demand.products')} value={demand.productsRequested} />
        <Stat label={t('demand.reached')} value={demand.completedGroups} hint={demand.acceptedUnits ? t('demand.acceptedUnits', { count: demand.acceptedUnits }) : undefined} />
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {demand.firstInterestAt ? t('demand.interestRange', { first: f.dateTime(demand.firstInterestAt), last: f.dateTime(demand.lastInterestAt ?? demand.firstInterestAt) }) : t('demand.noInterest')}
      </Typography>
      <Alert severity="info" sx={{ mt: 1.5, bgcolor: '#EEF1F6', color: tokens.ink }}>
        {t('demand.definitions')}
      </Alert>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------
// Tab: store demand overview
// ---------------------------------------------------------------------------------------------------

export function DemandTab() {
  const { t } = useTranslation();
  const f = useFormat();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'' | PartnershipStatus>('');
  const [sort, setSort] = useState<'units' | 'customers' | 'recent' | 'name'>('units');
  const deferred = useDeferredValue(search.trim());
  const qs = new URLSearchParams({ sort, ...(deferred ? { search: deferred } : {}), ...(status ? { status } : {}) }).toString();
  const q = useQuery({ queryKey: ['admin', 'demand', qs], queryFn: () => api<{ stores: DemandStore[] }>(`/admin/prelaunch/stores?${qs}`).then((r) => r.stores) });
  const exportCsv = useMutation({ mutationFn: () => apiDownload(`/admin/prelaunch/stores.csv?${qs}`, 'dealmate-store-demand.csv') });

  return (
    <Stack spacing={3}>
      <Typography color="text.secondary">{t('demand.intro')}</Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
        <TextField size="small" label={t('demand.search')} value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 220 }} />
        <TextField size="small" select label={t('demand.partnership')} value={status} onChange={(e) => setStatus(e.target.value as PartnershipStatus | '')} sx={{ minWidth: 200 }}>
          <MenuItem value="">{t('demand.allStatuses')}</MenuItem>
          {PARTNERSHIP_STATUSES.map((s) => (
            <MenuItem key={s} value={s}>
              {partnershipLabel(t, s)}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" select label={t('demand.sort')} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} sx={{ minWidth: 180 }}>
          {(['units', 'customers', 'recent', 'name'] as const).map((s) => (
            <MenuItem key={s} value={s}>
              {t(`demand.sortBy.${s}`)}
            </MenuItem>
          ))}
        </TextField>
        <Button variant="outlined" color="secondary" startIcon={<FontAwesomeIcon icon={faDownload} />} disabled={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
          {t('demand.exportCsv')}
        </Button>
      </Stack>
      {exportCsv.isError && <Alert severity="error">{errorText(t, exportCsv.error)}</Alert>}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Skeleton variant="rounded" height={240} />
      ) : (q.data ?? []).length === 0 ? (
        <Typography color="text.secondary">{t('demand.empty')}</Typography>
      ) : (
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('demand.store')}</TableCell>
                <TableCell>{t('demand.partnership')}</TableCell>
                <TableCell align="right">{t('demand.customers')}</TableCell>
                <TableCell align="right">{t('demand.units')}</TableCell>
                <TableCell align="right">{t('demand.groups')}</TableCell>
                <TableCell align="right">{t('demand.reached')}</TableCell>
                <TableCell>{t('demand.latest')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {(q.data ?? []).map((s) => (
                <TableRow key={s.id} hover>
                  <TableCell>
                    <Link component={RouterLink} to={`/admin/demand/${s.id}`} sx={{ fontWeight: 600 }}>
                      <Bdi>{s.name}</Bdi>
                    </Link>
                    <Typography variant="caption" color="text.secondary" component="p" dir="ltr" sx={{ textAlign: 'start' }}>
                      {s.domain}
                    </Typography>
                    {s.blocked && <StatusPill tone="danger">{t('demand.blocked')}</StatusPill>}
                  </TableCell>
                  <TableCell>
                    <PartnershipPill status={s.partnershipStatus} />
                  </TableCell>
                  <TableCell align="right" className="tnum">{s.demand.interestedCustomers}</TableCell>
                  <TableCell align="right" className="tnum">{s.demand.requestedUnits}</TableCell>
                  <TableCell align="right" className="tnum">{s.demand.groupsCreated}</TableCell>
                  <TableCell align="right" className="tnum">{s.demand.completedGroups}</TableCell>
                  <TableCell>{s.demand.lastInterestAt ? f.ago(s.demand.lastInterestAt) : '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      <ReportedProducts />
    </Stack>
  );
}

type AdminProduct = PrelaunchProduct & { store: { id: string; domain: string; name: string } | null; originalUrl: string; detailsStatus: string; blocked: boolean; blockedReason: string | null; reportCount: number; openReports: Record<string, number>; createdAt: string };

function ProductActions({ product, onDone }: { product: { id: string; detailsReviewed: boolean; blocked: boolean }; onDone: () => void }) {
  const { t } = useTranslation();
  const act = useMutation({ mutationFn: (body: object) => api(`/admin/prelaunch/products/${product.id}`, { method: 'PATCH', body }), onSuccess: onDone });
  return (
    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
      {!product.detailsReviewed && (
        <Button size="small" variant="outlined" color="secondary" disabled={act.isPending} onClick={() => act.mutate({ reviewed: true, resolveReports: true })}>
          {t('demand.markReviewed')}
        </Button>
      )}
      {product.blocked ? (
        <Button size="small" color="secondary" disabled={act.isPending} onClick={() => act.mutate({ blocked: false })}>
          {t('demand.unblock')}
        </Button>
      ) : (
        <Button
          size="small"
          color="error"
          disabled={act.isPending}
          onClick={() => {
            const reason = window.prompt(t('demand.blockReason'));
            if (reason && reason.trim().length >= 3) act.mutate({ blocked: true, blockedReason: reason.trim(), resolveReports: true });
          }}
        >
          {t('demand.block')}
        </Button>
      )}
      {act.isError && <Typography color="error" variant="body2">{errorText(t, act.error)}</Typography>}
    </Stack>
  );
}

function ReportedProducts() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'prelaunch-reported'], queryFn: () => api<{ products: AdminProduct[] }>('/admin/prelaunch/products?reported=true').then((r) => r.products) });
  const items = (q.data ?? []).filter((p) => Object.keys(p.openReports).length > 0);
  return (
    <Box component="section">
      <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
        {t('demand.reportedTitle')}
      </Typography>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!q.isPending && items.length === 0 && <Typography color="text.secondary">{t('demand.noReports')}</Typography>}
      <Stack spacing={1.5}>
        {items.map((p) => (
          <Box key={p.id} sx={{ p: 2, border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.md}px`, bgcolor: 'background.paper' }}>
            <Typography sx={{ fontWeight: 600 }}>
              <Bdi>{p.title}</Bdi>
            </Typography>
            <Typography variant="body2" color="text.secondary" dir="ltr" sx={{ textAlign: 'start', wordBreak: 'break-all' }}>
              {p.originalUrl}
            </Typography>
            <Typography variant="body2" sx={{ my: 1 }}>
              {Object.entries(p.openReports)
                .map(([r, n]) => `${tDyn(t, `prelaunch.report.reasons.${r}`, r)}: ${n}`)
                .join(' · ')}
            </Typography>
            <ProductActions product={p} onDone={() => qc.invalidateQueries({ queryKey: ['admin'] })} />
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------------------------------
// Store demand detail
// ---------------------------------------------------------------------------------------------------

function PartnershipForm({ detail }: { detail: StoreDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [status, setStatus] = useState<PartnershipStatus>(detail.store.partnershipStatus);
  const [partnerStoreId, setPartnerStoreId] = useState(detail.store.partnerStoreId ?? '');
  const [notes, setNotes] = useState(detail.store.notes);
  const stores = useQuery({ queryKey: ['admin', 'stores'], queryFn: () => api<{ stores: Array<{ id: string; name: string; domains: string[] }> }>('/admin/stores').then((r) => r.stores) });
  const save = useMutation({
    mutationFn: (body: object) => api<StoreDetail>(`/admin/prelaunch/stores/${detail.store.id}`, { method: 'PATCH', body }),
    onSuccess: (d) => qc.setQueryData(['admin', 'demand-store', detail.store.id], (old: StoreDetail | undefined) => ({ ...old, ...d })),
    onSettled: () => qc.invalidateQueries({ queryKey: ['admin', 'demand-store', detail.store.id] }),
  });
  return (
    <Box component="section" sx={{ p: 2, border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, bgcolor: 'background.paper' }}>
      <Typography variant="h4" component="h2" sx={{ mb: 1.5 }}>
        {t('demand.partnershipTitle')}
      </Typography>
      <Stack spacing={2}>
        <TextField select size="small" label={t('demand.partnership')} value={status} onChange={(e) => setStatus(e.target.value as PartnershipStatus)}>
          {PARTNERSHIP_STATUSES.map((s) => (
            <MenuItem key={s} value={s}>
              {partnershipLabel(t, s)}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('demand.partnerStore')} value={partnerStoreId} onChange={(e) => setPartnerStoreId(e.target.value)} helperText={t('demand.partnerStoreHelp')}>
          <MenuItem value="">{t('demand.none')}</MenuItem>
          {(stores.data ?? []).map((s) => (
            <MenuItem key={s.id} value={s.id}>
              {s.name} — {s.domains.join(', ') || '—'}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label={t('demand.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 2000 } }} />
        {save.isError && <Alert severity="error">{errorText(t, save.error)}</Alert>}
        {save.isSuccess && <Alert severity="success">{t('demand.saved')}</Alert>}
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate({ partnershipStatus: status, partnerStoreId: partnerStoreId || null, notes: notes.trim() || null })}>
            {t('common.save')}
          </Button>
          {detail.store.blocked ? (
            <Button color="secondary" disabled={save.isPending} onClick={() => save.mutate({ blocked: false })}>
              {t('demand.unblockStore')}
            </Button>
          ) : (
            <Button
              color="error"
              disabled={save.isPending}
              onClick={() => {
                const reason = window.prompt(t('demand.blockReason'));
                if (reason && reason.trim().length >= 3) save.mutate({ blocked: true, blockedReason: reason.trim() });
              }}
            >
              {t('demand.blockStore')}
            </Button>
          )}
        </Stack>
      </Stack>
    </Box>
  );
}

function OutreachSummary({ storeId }: { storeId: string }) {
  const { t, i18n } = useTranslation();
  const [lang, setLang] = useState<'en' | 'ar'>(i18n.language === 'ar' ? 'ar' : 'en');
  const [copied, setCopied] = useState(false);
  const q = useQuery({ queryKey: ['admin', 'outreach', storeId], queryFn: () => api<{ message: { en: string; ar: string } }>(`/admin/prelaunch/stores/${storeId}/outreach`) });
  const text = q.data?.message[lang] ?? '';
  return (
    <Box component="section" sx={{ p: 2, border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, bgcolor: 'background.paper' }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Typography variant="h4" component="h2">
          {t('demand.outreachTitle')}
        </Typography>
        <ToggleButtonGroup size="small" exclusive value={lang} onChange={(_, v) => v && setLang(v)}>
          <ToggleButton value="en">English</ToggleButton>
          <ToggleButton value="ar">العربية</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {t('demand.outreachHelp')}
      </Typography>
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <TextField value={text} multiline minRows={10} fullWidth slotProps={{ htmlInput: { readOnly: true, dir: lang === 'ar' ? 'rtl' : 'ltr' } }} />
      )}
      <Button
        sx={{ mt: 1.5 }}
        variant="outlined"
        color="secondary"
        startIcon={<FontAwesomeIcon icon={faCopy} />}
        disabled={!text}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          } catch {
            window.prompt(t('demand.copy'), text);
          }
        }}
      >
        {t('demand.copy')}
      </Button>
      <Snackbar open={copied} autoHideDuration={2500} onClose={() => setCopied(false)} message={t('group.copied')} />
    </Box>
  );
}

export function AdminDemandStorePage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'demand-store', id], queryFn: () => api<StoreDetail>(`/admin/prelaunch/stores/${id}`) });
  const markAll = useMutation({ mutationFn: () => api<{ marked: number }>(`/admin/prelaunch/stores/${id}/revalidation`, { body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'demand-store', id] }) });
  const exportCsv = useMutation({ mutationFn: () => apiDownload(`/admin/prelaunch/stores/${id}/export.csv`, `dealmate-demand-${q.data?.store.domain ?? id}.csv`) });

  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton variant="rounded" height={320} />;
  const d = q.data;
  const approved = d.groups.filter((g) => g.status === 'PARTNER_APPROVED').length;

  return (
    <Stack spacing={3}>
      <Link component={RouterLink} to="/admin?tab=demand">
        {t('demand.back')}
      </Link>
      <PageHeader
        title={<Bdi>{d.store.name}</Bdi>}
        subtitle={<span dir="ltr">{d.store.domain}</span>}
        action={
          <Button variant="outlined" color="secondary" startIcon={<FontAwesomeIcon icon={faDownload} />} disabled={exportCsv.isPending} onClick={() => exportCsv.mutate()}>
            {t('demand.exportCsv')}
          </Button>
        }
      />
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        <PartnershipPill status={d.store.partnershipStatus} />
        {d.store.blocked && <StatusPill tone="danger">{t('demand.blocked')}</StatusPill>}
      </Stack>
      <DemandStats demand={d.demand} />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2 }}>
        <PartnershipForm key={`${d.store.partnershipStatus}-${d.store.partnerStoreId}`} detail={d} />
        <OutreachSummary storeId={d.store.id} />
      </Box>
      {d.partnerStore && (
        <Alert severity={d.partnerStore.groupBuyingEnabled ? 'success' : 'info'}>
          {t('demand.linkedPartner', { name: d.partnerStore.name, domains: d.partnerStore.domains.join(', ') })}{' '}
          <Link component={RouterLink} to={`/admin/stores/${d.partnerStore.id}`}>
            {t('demand.openPartner')}
          </Link>
        </Alert>
      )}

      <Box component="section">
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('demand.productsTitle')}
        </Typography>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('demand.product')}</TableCell>
                <TableCell align="right">{t('demand.customers')}</TableCell>
                <TableCell align="right">{t('demand.units')}</TableCell>
                <TableCell align="right">{t('demand.groups')}</TableCell>
                <TableCell>{t('demand.variants')}</TableCell>
                <TableCell>{t('demand.review')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {d.products.map((p) => (
                <TableRow key={p.id}>
                  <TableCell sx={{ minWidth: 200 }}>
                    {p.url ? (
                      <Link href={p.url} target="_blank" rel="noopener noreferrer nofollow">
                        <Bdi>{p.title}</Bdi>
                      </Link>
                    ) : (
                      <Bdi>{p.title}</Bdi>
                    )}
                    <Typography variant="caption" color="text.secondary" component="p">
                      {p.detailsReviewed ? t('prelaunch.detailsReviewed') : t('prelaunch.detailsUnverified')}
                      {p.expectedPrice ? ` · ${f.money(p.expectedPrice.amount, p.expectedPrice.currency)}` : ''}
                      {p.reportCount ? ` · ${t('demand.reports', { count: p.reportCount })}` : ''}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" className="tnum">{p.demand.interestedCustomers}</TableCell>
                  <TableCell align="right" className="tnum">{p.demand.requestedUnits}</TableCell>
                  <TableCell align="right" className="tnum">
                    {p.demand.groupsCreated} / {p.demand.completedGroups}
                  </TableCell>
                  <TableCell sx={{ minWidth: 160 }}>
                    <Bdi>{p.variants.filter((v) => v.label).map((v) => `${v.label} (${v.units})`).join(', ') || '—'}</Bdi>
                  </TableCell>
                  <TableCell>
                    <ProductActions product={p} onDone={() => qc.invalidateQueries({ queryKey: ['admin', 'demand-store', id] })} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </Box>

      <Box component="section">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between', mb: 1 }}>
          <Typography variant="h4" component="h2">
            {t('demand.groupsTitle')}
          </Typography>
          {d.store.partnershipStatus === 'ACTIVE_PARTNER' && approved > 0 && (
            <Button variant="contained" disabled={markAll.isPending} onClick={() => markAll.mutate()}>
              {t('demand.markAllRevalidation', { count: approved })}
            </Button>
          )}
        </Stack>
        {markAll.isError && <Alert severity="error">{errorText(t, markAll.error)}</Alert>}
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('demand.product')}</TableCell>
                <TableCell>{t('admin.status')}</TableCell>
                <TableCell align="right">{t('demand.unitsOfTarget')}</TableCell>
                <TableCell align="right">{t('demand.members')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {d.groups.map((g) => (
                <TableRow key={g.id} hover>
                  <TableCell>
                    <Link component={RouterLink} to={`/admin/prelaunch/${g.id}`}>
                      <Bdi>{g.title}</Bdi>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <PrelaunchStatusPill status={g.status} />
                    {g.blockedReason && (
                      <Typography variant="caption" color="warning.dark" component="p">
                        {tDyn(t, `prelaunch.blocked.${g.blockedReason}`, g.blockedReason)}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" className="tnum">
                    {g.requestedQuantity} / {g.requiredQuantity}
                  </TableCell>
                  <TableCell align="right" className="tnum">{g.memberCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      </Box>

      {d.audit && d.audit.length > 0 && (
        <Box component="section">
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('demand.history')}
          </Typography>
          {d.audit.map((a, i) => (
            <KeyValue key={i} label={f.dateTime(a.createdAt)}>
              {a.action}
              {a.to ? ` → ${a.to}` : ''}
            </KeyValue>
          ))}
        </Box>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------------------------------
// Pre-Launch Group (ops)
// ---------------------------------------------------------------------------------------------------

interface AdminPrelaunchGroup {
  group: PrelaunchDetail['group'];
  externalStoreId: string;
  variantDemand: Array<{ label: string; quantity: number }>;
  decisions: Record<string, { members: number; units: number }>;
  finalOffer: (NonNullable<PrelaunchDetail['group']['finalOffer']> & { externalOfferId: string; availableUnits: number | null; partnerStoreId: string }) | null;
  statusHistory: Array<{ status: string; at: string; actorType: string; reason: string | null }>;
  audit: Array<{ action: string; actorType: string; from: string | null; to: string | null; metadata: Record<string, unknown> | null; createdAt: string }>;
}

function RevalidateForm({ groupId, onDone }: { groupId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState('');
  const [offerId, setOfferId] = useState('');
  const [shippingNote, setShippingNote] = useState('');
  const [terms, setTerms] = useState('');
  const [shippingConfirmed, setShippingConfirmed] = useState(false);
  const [acceptPriceChange, setAcceptPriceChange] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; code?: string; message?: string } | null>(null);
  const run = useMutation({
    mutationFn: () =>
      api<{ result: { ok: boolean; code?: string; message?: string } }>(`/admin/prelaunch/groups/${groupId}/revalidate`, {
        body: { partnerProductUrl: url.trim(), externalOfferId: offerId.trim() || undefined, shippingNote: shippingNote.trim(), terms: terms.trim() || undefined, shippingConfirmed, acceptPriceChange },
      }),
    onSuccess: (r) => {
      setResult(r.result);
      onDone();
    },
    onError: () => setResult(null),
  });
  return (
    <Box component="section" sx={{ p: 2, border: `1.5px solid ${tokens.teal}`, borderRadius: `${tokens.radius.lg}px`, bgcolor: 'background.paper' }}>
      <Typography variant="h4" component="h2" sx={{ mb: 0.5 }}>
        {t('demand.revalidateTitle')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('demand.revalidateHelp')}
      </Typography>
      <Stack spacing={2}>
        <TextField size="small" label={t('demand.partnerProductUrl')} value={url} onChange={(e) => setUrl(e.target.value)} slotProps={{ htmlInput: { dir: 'ltr', inputMode: 'url' } }} />
        <TextField size="small" label={t('demand.offerId')} value={offerId} onChange={(e) => setOfferId(e.target.value)} helperText={t('demand.offerIdHelp')} />
        <TextField size="small" label={t('demand.shippingNote')} value={shippingNote} onChange={(e) => setShippingNote(e.target.value)} required slotProps={{ htmlInput: { maxLength: 500 } }} />
        <TextField size="small" label={t('demand.terms')} value={terms} onChange={(e) => setTerms(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
        <FormControlLabel control={<Checkbox checked={shippingConfirmed} onChange={(e) => setShippingConfirmed(e.target.checked)} />} label={t('demand.shippingConfirmed')} />
        <FormControlLabel control={<Checkbox checked={acceptPriceChange} onChange={(e) => setAcceptPriceChange(e.target.checked)} />} label={t('demand.acceptPriceChange')} />
        {result?.ok && <Alert severity="success">{t('demand.revalidated')}</Alert>}
        {result && !result.ok && <Alert severity="warning">{tDyn(t, `prelaunch.blocked.${result.code}`, result.message ?? '')}</Alert>}
        {run.isError && <Alert severity="warning">{errorText(t, run.error)}</Alert>}
        <Box>
          <Button variant="contained" disabled={!url.trim() || shippingNote.trim().length < 3 || !shippingConfirmed || run.isPending} onClick={() => run.mutate()}>
            {t('demand.runRevalidation')}
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}

export function AdminPrelaunchGroupPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const f = useFormat();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'prelaunch-group', id], queryFn: () => api<AdminPrelaunchGroup>(`/admin/prelaunch/groups/${id}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'prelaunch-group', id] });
  const act = useMutation({ mutationFn: ({ path, body }: { path: string; body?: object }) => api(`/admin/prelaunch/groups/${id}/${path}`, { body: body ?? {} }), onSettled: refresh });

  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton variant="rounded" height={320} />;
  const { group } = q.data;
  const terminal = ['CANCELLED', 'EXPIRED'].includes(group.status);
  const status = (to: string) => {
    const reason = window.prompt(t('demand.reasonPrompt'));
    if (reason && reason.trim().length >= 3) act.mutate({ path: 'status', body: { to, reason: reason.trim() } });
  };

  return (
    <Stack spacing={3}>
      <Link component={RouterLink} to={`/admin/demand/${q.data.externalStoreId}`}>
        {t('demand.backToStore', { store: group.store.name })}
      </Link>
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <PrelaunchBadge />
        <PrelaunchStatusPill status={group.status} />
      </Stack>
      <PageHeader title={<Bdi>{group.product.title}</Bdi>} subtitle={<span dir="ltr">{group.store.domain}</span>} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0,1fr))', md: 'repeat(4, minmax(0,1fr))' }, gap: 1.5 }}>
        <Stat label={t('demand.unitsOfTarget')} value={`${group.requestedQuantity} / ${group.requiredQuantity}`} />
        <Stat label={t('demand.members')} value={group.memberCount} />
        <Stat label={t('demand.acceptedUnitsLabel')} value={group.confirmedQuantity} />
        <Stat label={t('demand.expires')} value={<Typography variant="body1">{f.dateTime(group.expiresAt)}</Typography>} />
      </Box>
      {group.blockedReason && <Alert severity="warning">{tDyn(t, `prelaunch.blocked.${group.blockedReason}`, group.blockedReason)}</Alert>}
      {act.isError && <Alert severity="error">{errorText(t, act.error)}</Alert>}

      {!terminal && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {['COMPLETED', 'PARTNERSHIP_PENDING'].includes(group.status) && (
            <Button variant="outlined" color="secondary" disabled={act.isPending} onClick={() => status('STORE_OUTREACH')}>
              {t('demand.toOutreach')}
            </Button>
          )}
          {['COMPLETED', 'STORE_OUTREACH'].includes(group.status) && (
            <Button variant="outlined" color="secondary" disabled={act.isPending} onClick={() => status('PARTNERSHIP_PENDING')}>
              {t('demand.toPartnershipPending')}
            </Button>
          )}
          {['PARTNER_APPROVED', 'READY_FOR_CONFIRMATION'].includes(group.status) && (
            <Button variant="contained" disabled={act.isPending} onClick={() => act.mutate({ path: 'revalidation' })}>
              {t('demand.markRevalidation')}
            </Button>
          )}
          <Button color="error" disabled={act.isPending} onClick={() => status('CANCELLED')}>
            {t('demand.cancelGroup')}
          </Button>
        </Stack>
      )}

      {group.status === 'REVALIDATION_REQUIRED' && <RevalidateForm groupId={group.id} onDone={refresh} />}

      {q.data.finalOffer && (
        <Box component="section" sx={{ p: 2, border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, bgcolor: 'background.paper' }}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('prelaunch.final.title')}
          </Typography>
          <KeyValue label={t('prelaunch.final.unitPrice')}>
            <Money amount={q.data.finalOffer.unitPriceTo} currency={q.data.finalOffer.currency} />
          </KeyValue>
          <KeyValue label={t('prelaunch.final.bundle')}>{t('create.priceForUnits', { price: f.money(q.data.finalOffer.bundlePrice, q.data.finalOffer.currency), count: q.data.finalOffer.bundleQuantity })}</KeyValue>
          <KeyValue label={t('demand.availableUnits')}>{q.data.finalOffer.availableUnits ?? t('demand.untracked')}</KeyValue>
          <KeyValue label={t('prelaunch.final.shipping')}>
            <Bdi>{q.data.finalOffer.shippingNote}</Bdi>
          </KeyValue>
          <KeyValue label={t('demand.decisions')}>
            {(['ACCEPTED', 'DECLINED', 'PENDING'] as const).map((k) => `${t(`demand.decision.${k}`)}: ${q.data.decisions[k]?.members ?? 0}`).join(' · ')}
          </KeyValue>
        </Box>
      )}

      {q.data.variantDemand.length > 0 && (
        <Box component="section">
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('prelaunch.requestedVariants')}
          </Typography>
          {q.data.variantDemand.map((v) => (
            <KeyValue key={v.label} label={<Bdi>{v.label || t('prelaunch.anyVariant')}</Bdi>}>
              {f.items(v.quantity)}
            </KeyValue>
          ))}
        </Box>
      )}

      <Box component="section">
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('demand.history')}
        </Typography>
        {q.data.statusHistory
          .slice()
          .reverse()
          .map((h, i) => (
            <KeyValue key={i} label={f.dateTime(h.at)}>
              {tDyn(t, `prelaunch.status.${h.status}.label`, h.status)}
              {h.reason ? ` — ${h.reason}` : ''}
            </KeyValue>
          ))}
      </Box>
    </Stack>
  );
}
