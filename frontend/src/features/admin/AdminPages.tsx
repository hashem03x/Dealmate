import { faCheck, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link,
  MenuItem,
  Skeleton,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router';
import { Bdi, ErrorState, GroupStatusPill, KeyValue, Money, PageHeader, StatusPill } from '../../components/common';
import { errorText, fieldErrors } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { ApiError, api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { Group, GroupStatus } from '../../types';
import type { ConnectionState, OnboardingStep, StoreState } from '../merchant/merchant';
import { DemandTab } from './AdminDemand';

/** Internal operations area. Labels are translated; technical identifiers stay as-is for ops staff. */

interface Check {
  key: string;
  ok: boolean;
  message: string;
}
interface AdminStore {
  id: string;
  name: string;
  platform: string;
  domains: string[];
  currency: string | null;
  verificationStatus: string;
  status: string;
  suspendedReason: string | null;
  groupBuyingEnabled: boolean;
  commissionRateBps: number | null;
  integration: null | {
    connectionStatus: string;
    externalShopId: string | null;
    scopes: string[];
    apiVersion: string | null;
    pluginVersion: string | null;
    health: { status: string; checkedAt: string | null; latencyMs: number | null; lastError: string | null };
    capabilities: Record<string, { supported: boolean; verifiedAt: string | null; detail: string | null }>;
    lastWebhookAt: string | null;
  };
  readiness: { ready: boolean; eligible: boolean; checks: Check[] };
  owner: null | { id: string; displayName: string; email: string; phone: string | null; status: string };
  websiteUrl: string | null;
  country: string | null;
  onboarding: { status: StoreState; remaining: number; connection: ConnectionState; items: OnboardingStep[] };
  activeGroups: number;
  createdAt: string;
}

const panel = { bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: { xs: 2, sm: 2.5 } } as const;
const Scroll = ({ children }: { children: ReactNode }) => <Box sx={{ overflowX: 'auto', ...panel, p: 0 }}>{children}</Box>;
function Ok({ ok }: { ok: boolean }) {
  return <FontAwesomeIcon icon={ok ? faCheck : faXmark} style={{ color: ok ? tokens.teal : tokens.brick }} aria-label={ok ? 'OK' : 'Failing'} />;
}
const healthTone = (s?: string) => (s === 'HEALTHY' ? 'success' : s === 'DEGRADED' ? 'warning' : s === 'UNHEALTHY' ? 'danger' : 'ended');

export function AdminHome() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'stores';
  return (
    <>
      <PageHeader title={t('admin.title')} subtitle={t('admin.subtitle')} />
      <Tabs value={tab} onChange={(_, v) => setParams({ tab: v })} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 3 }}>
        <Tab value="stores" label={t('admin.stores')} />
        <Tab value="webhooks" label={t('admin.webhooks')} />
        <Tab value="groups" label={t('admin.groups')} />
        <Tab value="users" label={t('admin.users')} />
        <Tab value="demand" label={t('admin.demand')} />
      </Tabs>
      {tab === 'stores' && <StoresList />}
      {tab === 'webhooks' && <WebhookEvents />}
      {tab === 'groups' && <GroupsList />}
      {tab === 'users' && <UsersList />}
      {tab === 'demand' && <DemandTab />}
    </>
  );
}

function StoresList() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['admin', 'stores'], queryFn: () => api<{ stores: AdminStore[] }>('/admin/stores').then((r) => r.stores) });
  const [registering, setRegistering] = useState(false);
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}>
        <Typography variant="body2" color="text.secondary">
          {t('admin.storesHint')}
        </Typography>
        <Button variant="outlined" color="secondary" onClick={() => setRegistering(true)} sx={{ flexShrink: 0 }}>
          {t('admin.registerWoo')}
        </Button>
      </Stack>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Skeleton variant="rounded" height={200} />
      ) : q.data?.length ? (
        <Scroll>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('admin.store')}</TableCell>
                <TableCell>{t('admin.platform')}</TableCell>
                <TableCell>{t('admin.verification')}</TableCell>
                <TableCell>{t('admin.connection')}</TableCell>
                <TableCell>{t('admin.health')}</TableCell>
                <TableCell>{t('admin.ready')}</TableCell>
                <TableCell>{t('admin.groupBuying')}</TableCell>
                <TableCell>{t('admin.owner')}</TableCell>
                <TableCell>{t('admin.activeGroupsCol')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {q.data.map((s) => (
                <TableRow key={s.id} hover>
                  <TableCell>
                    <Link component={RouterLink} to={`/admin/stores/${s.id}`} sx={{ fontWeight: 600 }}>
                      <Bdi>{s.name}</Bdi>
                    </Link>
                    <Typography variant="caption" component="div" dir="ltr" sx={{ textAlign: 'start' }}>
                      {s.domains[0]}
                    </Typography>
                  </TableCell>
                  <TableCell>{s.platform}</TableCell>
                  <TableCell>{s.status === 'SUSPENDED' ? <StatusPill tone="danger">{t('admin.suspended')}</StatusPill> : s.verificationStatus}</TableCell>
                  <TableCell>{s.integration?.connectionStatus ?? '—'}</TableCell>
                  <TableCell>
                    <StatusPill tone={healthTone(s.integration?.health.status)}>{s.integration?.health.status ?? 'UNKNOWN'}</StatusPill>
                  </TableCell>
                  <TableCell>
                    <Ok ok={s.readiness.ready} />
                  </TableCell>
                  <TableCell>{s.groupBuyingEnabled ? <StatusPill tone="success">{t('admin.on')}</StatusPill> : <StatusPill tone="ended">{t('admin.off')}</StatusPill>}</TableCell>
                  <TableCell>
                    {s.owner ? (
                      <>
                        <Bdi>{s.owner.displayName}</Bdi>
                        <Typography variant="caption" component="div" dir="ltr" sx={{ textAlign: 'start' }}>
                          {s.owner.email}
                        </Typography>
                      </>
                    ) : (
                      <Typography variant="caption" color="text.secondary">
                        {t('admin.noOwner')}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell className="tnum">{s.activeGroups}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Scroll>
      ) : (
        <Typography color="text.secondary">{t('admin.noStores')}</Typography>
      )}
      {registering && <RegisterStoreDialog onClose={() => setRegistering(false)} />}
    </Stack>
  );
}

function RegisterStoreDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', domain: '' });
  const m = useMutation({
    mutationFn: () => api<{ connectionCode: string }>('/admin/stores', { body: { name: form.name, platform: 'woocommerce', domains: [form.domain] } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'stores'] }),
  });
  const errs = fieldErrors(t, m.error);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('admin.registerTitle')}</DialogTitle>
      <DialogContent>
        {m.data ? (
          <Stack spacing={2}>
            <Alert severity="success">{t('admin.registered')}</Alert>
            <TextField label={t('admin.connectionCode')} value={m.data.connectionCode} fullWidth slotProps={{ input: { readOnly: true, sx: { fontFamily: 'monospace' } }, htmlInput: { dir: 'ltr' } }} onFocus={(e) => e.target.select()} />
            <Typography variant="body2" color="text.secondary">
              {t('admin.registerNext')}
            </Typography>
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            {m.error && !Object.keys(errs).length && <Alert severity="error">{errorText(t, m.error)}</Alert>}
            <TextField label={t('admin.storeName')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={!!errs.name} helperText={errs.name} />
            <TextField label={t('admin.storeDomain')} placeholder="shop.example.com" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} error={!!errs['domains.0']} helperText={errs['domains.0'] ?? t('admin.storeDomainHelp')} slotProps={{ htmlInput: { dir: 'ltr' } }} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button color="secondary" onClick={onClose}>
          {m.data ? t('common.done') : t('common.cancel')}
        </Button>
        {!m.data && (
          <Button variant="contained" disabled={!form.name || !form.domain || m.isPending} onClick={() => m.mutate()}>
            {t('admin.register')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function AdminStorePage() {
  const { t } = useTranslation();
  const f = useFormat();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['admin', 'store', id],
    queryFn: () =>
      api<{ store: AdminStore; audit: Array<{ action: string; from: string | null; to: string | null; actorType: string; createdAt: string }>; groups: Array<{ id: string; title: string; status: GroupStatus; createdAt: string }> }>(`/admin/stores/${id}`),
  });
  const act = useMutation({
    mutationFn: ({ path, body, method }: { path: string; body?: unknown; method?: string }) => api<{ store?: AdminStore; connectionCode?: string }>(`/admin/stores/${id}/${path}`, { body: body ?? {}, method }),
    onSuccess: (r) => {
      if (r.connectionCode) setCode(r.connectionCode);
      qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });

  if (q.isPending) return <Skeleton variant="rounded" height={320} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data.store;
  const i = s.integration;
  const failed = act.error instanceof ApiError ? (act.error.details?.failed as Check[] | undefined) : undefined;

  return (
    <>
      <Button component={RouterLink} to="/admin" color="secondary" sx={{ px: 0, mb: 1 }}>
        {t('admin.allStores')}
      </Button>
      <PageHeader
        title={<Bdi>{s.name}</Bdi>}
        subtitle={<span dir="ltr">{`${s.platform} — ${s.domains.join(', ')}`}</span>}
        action={s.groupBuyingEnabled ? <StatusPill tone="success">{`${t('admin.groupBuying')}: ${t('admin.on')}`}</StatusPill> : <StatusPill tone="ended">{`${t('admin.groupBuying')}: ${t('admin.off')}`}</StatusPill>}
      />
      {act.error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {errorText(t, act.error)}
          {failed && (
            <Box component="ul" sx={{ m: 0, mt: 1, pl: 2 }} dir="ltr">
              {failed.map((c) => (
                <li key={c.key}>
                  {c.key}: {c.message}
                </li>
              ))}
            </Box>
          )}
        </Alert>
      )}
      {code && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {t('admin.newCode')}{' '}
          <Box component="code" dir="ltr" sx={{ fontFamily: 'monospace' }}>
            {code}
          </Box>
        </Alert>
      )}

      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 3 }}>
        <Button variant="outlined" color="secondary" disabled={act.isPending} onClick={() => act.mutate({ path: 'health-check' })}>
          {t('admin.healthCheck')}
        </Button>
        {s.verificationStatus !== 'VERIFIED' ? (
          <Button variant="outlined" color="secondary" disabled={act.isPending} onClick={() => act.mutate({ path: 'verification', body: { status: 'VERIFIED' } })}>
            {t('admin.markVerified')}
          </Button>
        ) : (
          <Button variant="outlined" color="secondary" disabled={act.isPending} onClick={() => act.mutate({ path: 'verification', body: { status: 'PENDING_REVIEW' } })}>
            {t('admin.backToReview')}
          </Button>
        )}
        <Button variant="contained" disabled={act.isPending} onClick={() => act.mutate({ path: 'group-buying', body: { enabled: !s.groupBuyingEnabled } })}>
          {s.groupBuyingEnabled ? t('admin.turnOff') : t('admin.turnOn')}
        </Button>
        {s.status === 'ACTIVE' ? (
          <Button color="error" disabled={act.isPending} onClick={() => setSuspendOpen(true)}>
            {t('admin.suspend')}
          </Button>
        ) : (
          <Button color="secondary" disabled={act.isPending} onClick={() => act.mutate({ path: 'reactivate' })}>
            {t('admin.reactivate')}
          </Button>
        )}
        {s.platform === 'woocommerce' && (
          <Button color="secondary" disabled={act.isPending} onClick={() => act.mutate({ path: 'connection-code' })}>
            {t('admin.newConnectionCode')}
          </Button>
        )}
      </Stack>

      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { md: 'minmax(0, 1fr) minmax(0, 1fr)' }, mb: 2.5 }}>
        <Box sx={panel}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('admin.merchantOwner')}
          </Typography>
          {s.owner ? (
            <>
              <KeyValue label={t('admin.name')}>
                <Bdi>{s.owner.displayName}</Bdi>
              </KeyValue>
              <KeyValue label={t('admin.email')}>
                <span dir="ltr">{s.owner.email}</span>
              </KeyValue>
              <KeyValue label={t('admin.phone')}>
                <span dir="ltr">{s.owner.phone ?? '—'}</span>
              </KeyValue>
              <KeyValue label={t('admin.declaredWebsite')}>
                <span dir="ltr">{s.websiteUrl ?? '—'}</span>
              </KeyValue>
            </>
          ) : (
            <Typography color="text.secondary">{t('admin.noOwnerBody')}</Typography>
          )}
          <KeyValue label={t('admin.activeGroupsCol')}>{s.activeGroups}</KeyValue>
        </Box>
        <Box sx={panel}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('admin.merchantOnboarding')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t(`merchant.storeStatus.${s.onboarding.status}`)} · {t(`merchant.connection.${s.onboarding.connection}`)}
          </Typography>
          {s.onboarding.items.map((it) => (
            <Stack key={it.key} direction="row" spacing={1.5} sx={{ alignItems: 'center', py: 0.4 }}>
              <Ok ok={it.status === 'COMPLETED'} />
              <Typography variant="body2" sx={{ flexGrow: 1 }}>
                {t(`merchant.steps.${it.key}.title`)}
              </Typography>
              <Typography variant="caption" dir="ltr">
                {it.status === 'COMPLETED' ? '' : (it.detail ?? it.status)}
              </Typography>
            </Stack>
          ))}
        </Box>
      </Box>

      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { md: 'minmax(0, 1fr) minmax(0, 1fr)' } }}>
        <Box sx={panel}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('admin.readiness')}
          </Typography>
          {s.readiness.checks.map((c) => (
            <Stack key={c.key} direction="row" spacing={1.5} sx={{ alignItems: 'center', py: 0.5 }} dir="ltr">
              <Ok ok={c.ok} />
              <Typography variant="body2" sx={{ flexGrow: 1 }}>
                {c.key}
              </Typography>
              <Typography variant="caption">{c.message}</Typography>
            </Stack>
          ))}
        </Box>
        <Stack spacing={2.5}>
          <Box sx={panel}>
            <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
              {t('admin.integration')}
            </Typography>
            <KeyValue label={t('admin.connection')}>{i?.connectionStatus ?? '—'}</KeyValue>
            <KeyValue label={t('admin.shop')}>
              <span dir="ltr">{i?.externalShopId ?? '—'}</span>
            </KeyValue>
            <KeyValue label={t('admin.health')}>
              <StatusPill tone={healthTone(i?.health.status)}>{i?.health.status ?? 'UNKNOWN'}</StatusPill>
            </KeyValue>
            <KeyValue label={t('admin.lastChecked')}>{i?.health.checkedAt ? f.ago(i.health.checkedAt) : t('admin.never')}</KeyValue>
            {i?.health.lastError && (
              <Alert severity="warning" sx={{ mt: 1 }} dir="ltr">
                {i.health.lastError}
              </Alert>
            )}
            <KeyValue label={t('admin.version')}>{i?.apiVersion ?? i?.pluginVersion ?? '—'}</KeyValue>
            <KeyValue label={t('admin.lastWebhook')}>{i?.lastWebhookAt ? f.ago(i.lastWebhookAt) : t('admin.noneYet')}</KeyValue>
          </Box>
          <Box sx={panel}>
            <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
              {t('admin.commission')}
            </Typography>
            <CommissionForm store={s} onSave={(bps) => act.mutate({ path: 'commission', method: 'PATCH', body: { commissionRateBps: bps } })} />
          </Box>
        </Stack>
      </Box>

      <Box sx={{ ...panel, mt: 2.5 }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('admin.recentGroups')}
        </Typography>
        {q.data.groups.length === 0 && <Typography color="text.secondary">{t('admin.noGroups')}</Typography>}
        {q.data.groups.map((g) => (
          <Stack key={g.id} direction="row" spacing={2} sx={{ alignItems: 'center', py: 0.75 }}>
            <Link component={RouterLink} to={`/admin/groups/${g.id}`} sx={{ flexGrow: 1, minWidth: 0 }}>
              <Bdi>{g.title}</Bdi>
            </Link>
            <GroupStatusPill status={g.status} />
          </Stack>
        ))}
      </Box>

      <Box sx={{ ...panel, mt: 2.5 }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('admin.audit')}
        </Typography>
        {q.data.audit.map((a, idx) => (
          <Stack key={idx} direction="row" spacing={2} sx={{ py: 0.5 }}>
            <Typography variant="body2" sx={{ minWidth: 140 }} color="text.secondary">
              {f.dateTime(a.createdAt)}
            </Typography>
            <Typography variant="body2" dir="ltr">
              {a.action}
              {a.to ? ` → ${a.to}` : ''} ({a.actorType})
            </Typography>
          </Stack>
        ))}
      </Box>

      <Dialog open={suspendOpen} onClose={() => setSuspendOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t('admin.suspendTitle', { name: s.name })}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {t('admin.suspendBody')}
          </Typography>
          <TextField label={t('admin.reason')} value={reason} onChange={(e) => setReason(e.target.value)} fullWidth multiline minRows={2} />
        </DialogContent>
        <DialogActions>
          <Button color="secondary" onClick={() => setSuspendOpen(false)}>
            {t('admin.keepActive')}
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={reason.trim().length < 3}
            onClick={() => {
              act.mutate({ path: 'suspend', body: { reason } });
              setSuspendOpen(false);
            }}
          >
            {t('admin.suspend')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function CommissionForm({ store, onSave }: { store: AdminStore; onSave: (bps: number | null) => void }) {
  const { t } = useTranslation();
  const [pct, setPct] = useState(store.commissionRateBps === null ? '' : String(store.commissionRateBps / 100));
  const value = pct === '' ? null : Math.round(Number(pct) * 100);
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        {t('admin.commissionHelp')}
      </Typography>
      <Stack direction="row" spacing={1}>
        <TextField size="small" label={t('admin.rate')} value={pct} onChange={(e) => setPct(e.target.value.replace(/[^\d.]/g, ''))} sx={{ width: 140 }} slotProps={{ htmlInput: { dir: 'ltr', inputMode: 'decimal' } }} />
        <Button variant="outlined" color="secondary" disabled={value !== null && (Number.isNaN(value) || value > 5000)} onClick={() => onSave(value)}>
          {t('common.save')}
        </Button>
      </Stack>
    </Stack>
  );
}

function WebhookEvents() {
  const { t } = useTranslation();
  const f = useFormat();
  const [status, setStatus] = useState('');
  const q = useQuery({
    queryKey: ['admin', 'webhooks', status],
    queryFn: () =>
      api<{ events: Array<{ id: string; source: string; topic: string | null; status: string; signatureValid: boolean; attempts: number; error: string | null; createdAt: string }> }>(`/admin/webhook-events${status ? `?status=${status}` : ''}`).then(
        (r) => r.events,
      ),
  });
  return (
    <Stack spacing={2}>
      <TextField select size="small" label={t('admin.show')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ width: 240 }}>
        <MenuItem value="">{t('admin.failedAndRejected')}</MenuItem>
        <MenuItem value="FAILED">{t('admin.failed')}</MenuItem>
        <MenuItem value="REJECTED">{t('admin.rejected')}</MenuItem>
        <MenuItem value="PROCESSED">{t('admin.processed')}</MenuItem>
        <MenuItem value="IGNORED">{t('admin.ignored')}</MenuItem>
      </TextField>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Skeleton variant="rounded" height={160} />
      ) : q.data?.length ? (
        <Scroll>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('admin.received')}</TableCell>
                <TableCell>{t('admin.source')}</TableCell>
                <TableCell>{t('admin.topic')}</TableCell>
                <TableCell>{t('admin.status')}</TableCell>
                <TableCell>{t('admin.attempts')}</TableCell>
                <TableCell>{t('admin.error')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {q.data.map((e) => (
                <TableRow key={e.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{f.dateTime(e.createdAt)}</TableCell>
                  <TableCell>{e.source}</TableCell>
                  <TableCell>{e.topic ?? '—'}</TableCell>
                  <TableCell>
                    <StatusPill tone={e.status === 'PROCESSED' ? 'success' : e.status === 'IGNORED' ? 'ended' : 'danger'}>{e.status}</StatusPill>
                  </TableCell>
                  <TableCell>{e.attempts}</TableCell>
                  <TableCell sx={{ maxWidth: 360 }} dir="ltr">
                    {e.error ?? ''}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Scroll>
      ) : (
        <Typography color="text.secondary">{t('admin.noEvents')}</Typography>
      )}
    </Stack>
  );
}

const ADMIN_STATUSES: GroupStatus[] = ['OPEN', 'FULL', 'REVALIDATING', 'AWAITING_PAYMENT', 'AWAITING_MERCHANT_CONFIRMATION', 'PROCESSING', 'PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'COMPLETED', 'REJECTED', 'REFUND_PENDING'];

interface AdminGroupRow {
  id: string;
  title: string;
  storeName: string;
  status: GroupStatus;
  creatorName: string | null;
  memberCount: number;
  blockedReason: string | null;
  confirmedQuantity: number;
  requiredQuantity: number;
  lastError: string | null;
  expiresAt: string;
  updatedAt: string;
}

function GroupsList() {
  const { t } = useTranslation();
  const f = useFormat();
  // Opens on the groups that are still running; "All" includes finished ones.
  const [status, setStatus] = useState('active');
  const q = useQuery({
    queryKey: ['admin', 'groups', status],
    queryFn: () => api<{ groups: AdminGroupRow[] }>(`/admin/groups${status ? `?status=${status}` : ''}`).then((r) => r.groups),
  });
  return (
    <Stack spacing={2}>
      <TextField select size="small" label={t('admin.status')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ width: 280 }}>
        <MenuItem value="active">{t('admin.currentGroups')}</MenuItem>
        <MenuItem value="">{t('admin.allStatuses')}</MenuItem>
        {ADMIN_STATUSES.map((s) => (
          <MenuItem key={s} value={s}>
            {t(`groupStatus.${s}.label`)}
          </MenuItem>
        ))}
      </TextField>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Skeleton variant="rounded" height={160} />
      ) : !q.data?.length ? (
        <Typography color="text.secondary">{t('admin.noGroups')}</Typography>
      ) : (
        <Scroll>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('admin.group')}</TableCell>
                <TableCell>{t('admin.store')}</TableCell>
                <TableCell>{t('admin.creator')}</TableCell>
                <TableCell>{t('admin.status')}</TableCell>
                <TableCell>{t('admin.claimed')}</TableCell>
                <TableCell>{t('admin.members')}</TableCell>
                <TableCell>{t('admin.expires')}</TableCell>
                <TableCell>{t('admin.blocked')}</TableCell>
                <TableCell>{t('admin.updated')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {q.data.map((g) => (
                <TableRow key={g.id} hover>
                  <TableCell>
                    <Link component={RouterLink} to={`/admin/groups/${g.id}`}>
                      <Bdi>{g.title}</Bdi>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Bdi>{g.storeName}</Bdi>
                  </TableCell>
                  <TableCell>
                    <Bdi>{g.creatorName ?? '—'}</Bdi>
                  </TableCell>
                  <TableCell>
                    <GroupStatusPill status={g.status} />
                  </TableCell>
                  <TableCell className="tnum">
                    {g.confirmedQuantity}/{g.requiredQuantity}
                  </TableCell>
                  <TableCell className="tnum">{g.memberCount}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{f.dateTime(g.expiresAt)}</TableCell>
                  <TableCell dir="ltr">{g.blockedReason ?? g.lastError ?? ''}</TableCell>
                  <TableCell>{f.ago(g.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Scroll>
      )}
    </Stack>
  );
}

interface AdminUserRow {
  id: string;
  displayName: string;
  email: string;
  phone: string | null;
  role: 'user' | 'merchant' | 'admin';
  status: 'ACTIVE' | 'SUSPENDED';
  emailVerified: boolean;
  locale: string;
  createdAt: string;
  groupsCreated: number;
  activeMemberships: number;
  storesOwned: number;
}

function UsersList() {
  const { t } = useTranslation();
  const f = useFormat();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [page, setPage] = useState(1);
  const term = useDeferredValue(search.trim());
  const qs = new URLSearchParams({ page: String(page), ...(term ? { search: term } : {}), ...(role ? { role } : {}) });
  const q = useQuery({
    queryKey: ['admin', 'users', term, role, page],
    queryFn: () => api<{ total: number; page: number; pageSize: number; users: AdminUserRow[] }>(`/admin/users?${qs}`),
    placeholderData: (prev) => prev,
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
        <TextField
          size="small"
          label={t('admin.searchUsers')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          slotProps={{ htmlInput: { maxLength: 100 } }}
          sx={{ width: { xs: '100%', sm: 320 } }}
        />
        <TextField
          select
          size="small"
          label={t('admin.role')}
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setPage(1);
          }}
          sx={{ width: 180 }}
        >
          <MenuItem value="">{t('admin.allStatuses')}</MenuItem>
          <MenuItem value="user">user</MenuItem>
          <MenuItem value="merchant">merchant</MenuItem>
          <MenuItem value="admin">admin</MenuItem>
        </TextField>
        {q.data && (
          <Typography variant="body2" color="text.secondary" className="tnum">
            {t('admin.usersTotal', { count: q.data.total })}
          </Typography>
        )}
      </Stack>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Skeleton variant="rounded" height={200} />
      ) : !q.data?.users.length ? (
        <Typography color="text.secondary">{t('admin.noUsers')}</Typography>
      ) : (
        <Scroll>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('admin.name')}</TableCell>
                <TableCell>{t('admin.email')}</TableCell>
                <TableCell>{t('admin.phone')}</TableCell>
                <TableCell>{t('admin.role')}</TableCell>
                <TableCell>{t('admin.status')}</TableCell>
                <TableCell>{t('admin.verified')}</TableCell>
                <TableCell>{t('admin.groupsCreated')}</TableCell>
                <TableCell>{t('admin.activeMemberships')}</TableCell>
                <TableCell>{t('admin.storesOwned')}</TableCell>
                <TableCell>{t('admin.joined')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {q.data.users.map((u) => (
                <TableRow key={u.id} hover>
                  <TableCell sx={{ fontWeight: 600 }}>
                    <Bdi>{u.displayName}</Bdi>
                  </TableCell>
                  <TableCell dir="ltr" sx={{ textAlign: 'start' }}>
                    {u.email}
                  </TableCell>
                  <TableCell dir="ltr" sx={{ textAlign: 'start', whiteSpace: 'nowrap' }}>
                    {u.phone ?? '—'}
                  </TableCell>
                  <TableCell>{u.role === 'admin' ? <StatusPill tone="warning">admin</StatusPill> : u.role === 'merchant' ? <StatusPill tone="progress">merchant</StatusPill> : 'user'}</TableCell>
                  <TableCell>
                    <StatusPill tone={u.status === 'ACTIVE' ? 'success' : 'danger'}>{u.status}</StatusPill>
                  </TableCell>
                  <TableCell>
                    <Ok ok={u.emailVerified} />
                  </TableCell>
                  <TableCell className="tnum">{u.groupsCreated}</TableCell>
                  <TableCell className="tnum">{u.activeMemberships}</TableCell>
                  <TableCell className="tnum">{u.storesOwned}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{f.dateTime(u.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Scroll>
      )}
      {pages > 1 && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'flex-end' }}>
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

export function AdminGroupPage() {
  const { t } = useTranslation();
  const f = useFormat();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const q = useQuery({
    queryKey: ['admin', 'group', id],
    queryFn: () =>
      api<{
        group: Group;
        lifecycle: { attempts: number; lastError: string | null; nextAttemptAt: string | null };
        members: Array<{ userId: string; role: string; status: string; quantity: number; totalAmount: number; paymentStatus: string }>;
        groupOrder: { status: string; totalAmount: number; reconciled: boolean } | null;
        orders: Array<{ id: string; userId: string; status: string; externalOrderName: string | null; merchantDecision: string | null; lastError: string | null; totalAmount: number }>;
        audit: Array<{ action: string; actorType: string; from: string | null; to: string | null; createdAt: string }>;
      }>(`/admin/groups/${id}`),
  });
  const cancel = useMutation({ mutationFn: () => api(`/admin/groups/${id}/cancel`, { body: { reason } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }) });
  if (q.isPending) return <Skeleton variant="rounded" height={320} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const cur = d.group.offer.currency;
  return (
    <>
      <Button component={RouterLink} to="/admin?tab=groups" color="secondary" sx={{ px: 0, mb: 1 }}>
        {t('admin.allGroups')}
      </Button>
      <PageHeader title={<Bdi>{d.group.product.title}</Bdi>} subtitle={<Bdi>{`${d.group.store?.name ?? ''} — ${d.group.offer.title}`}</Bdi>} action={<GroupStatusPill status={d.group.status} />} />
      <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { md: 'minmax(0, 1fr) minmax(0, 1fr)' } }}>
        <Box sx={panel}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('admin.lifecycle')}
          </Typography>
          <KeyValue label={t('admin.claimed')}>{`${d.group.confirmedQuantity} / ${d.group.requiredQuantity}`}</KeyValue>
          <KeyValue label={t('admin.blockedReason')}>{d.group.blockedReason ?? '—'}</KeyValue>
          <KeyValue label={t('admin.retries')}>{d.lifecycle.attempts}</KeyValue>
          <KeyValue label={t('admin.nextAttempt')}>{d.lifecycle.nextAttemptAt ? f.dateTime(d.lifecycle.nextAttemptAt) : '—'}</KeyValue>
          {d.lifecycle.lastError && (
            <Alert severity="warning" dir="ltr">
              {d.lifecycle.lastError}
            </Alert>
          )}
          {d.groupOrder && (
            <>
              <KeyValue label={t('admin.groupOrder')}>{d.groupOrder.status}</KeyValue>
              <KeyValue label={t('admin.reconciled')}>{d.groupOrder.reconciled ? t('admin.yes') : t('admin.no')}</KeyValue>
            </>
          )}
          {d.group.status === 'OPEN' && (
            <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
              <TextField size="small" label={t('admin.cancelReason')} value={reason} onChange={(e) => setReason(e.target.value)} sx={{ flexGrow: 1 }} />
              <Button color="error" variant="outlined" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancel.mutate()}>
                {t('admin.cancelGroup')}
              </Button>
            </Stack>
          )}
        </Box>
        <Box sx={panel}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('admin.membersOrders')}
          </Typography>
          {d.members.map((m) => {
            const o = d.orders.find((x) => x.userId === m.userId);
            return (
              <Box key={m.userId} sx={{ py: 1, borderTop: `1px solid ${tokens.line}` }}>
                <Typography variant="body2" dir="ltr" sx={{ textAlign: 'start' }}>
                  {m.role} — {m.quantity} — <Money amount={m.totalAmount} currency={cur} /> — {m.paymentStatus} — {m.status}
                </Typography>
                {o && (
                  <Typography variant="caption" component="div" dir="ltr" sx={{ textAlign: 'start' }}>
                    {o.externalOrderName ?? t('admin.notCreated')}: {o.status}
                    {o.lastError ? ` — ${o.lastError}` : ''}
                  </Typography>
                )}
              </Box>
            );
          })}
        </Box>
      </Box>
      <Box sx={{ ...panel, mt: 2.5 }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('admin.audit')}
        </Typography>
        {d.audit.map((a, i) => (
          <Stack key={i} direction="row" spacing={2} sx={{ py: 0.5 }}>
            <Typography variant="body2" sx={{ minWidth: 140 }} color="text.secondary">
              {f.dateTime(a.createdAt)}
            </Typography>
            <Typography variant="body2" dir="ltr">
              {a.action} {a.from ? `${a.from} → ` : ''}
              {a.to ?? ''} ({a.actorType})
            </Typography>
          </Stack>
        ))}
      </Box>
    </>
  );
}
