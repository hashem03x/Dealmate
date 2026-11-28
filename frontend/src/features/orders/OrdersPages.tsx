import { faArrowUpRightFromSquare, faTruckFast } from '@fortawesome/free-solid-svg-icons';
import { Alert, Box, Button, Card, CardActionArea, Link, Skeleton, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router';
import { formatAddress } from '../../components/addressUtils';
import { Bdi, DirIcon, EmptyState, ErrorState, KeyValue, Money, PageHeader, StatusPill, StoreMark } from '../../components/common';
import { errorText, tDyn } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { api, assetUrl, newIdempotencyKey } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { CustomerOrder, Payment } from '../../types';
import { ORDER_TONE } from '../../utils/status';

function OrderStatus({ status }: { status: string }) {
  const { t } = useTranslation();
  return <StatusPill tone={ORDER_TONE[status] ?? 'progress'}>{tDyn(t, `orderStatus.${status}`, status)}</StatusPill>;
}

function OrderRow({ order }: { order: CustomerOrder }) {
  const { t } = useTranslation();
  const latest = order.shipments[order.shipments.length - 1];
  return (
    <Card>
      <CardActionArea component={RouterLink} to={`/orders/${order.id}`} sx={{ p: 2, display: 'flex', gap: 2, alignItems: 'center', justifyContent: 'flex-start' }}>
        <Box sx={{ width: 72, height: 72, flexShrink: 0, borderRadius: `${tokens.radius.md}px`, overflow: 'hidden', bgcolor: '#E8EBE6' }}>
          {order.product.imageUrl && <Box component="img" src={assetUrl(order.product.imageUrl)} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
        </Box>
        <Box sx={{ minWidth: 0, flexGrow: 1 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography noWrap sx={{ fontWeight: 600, minWidth: 0 }}>
              <Bdi>{order.product.title}</Bdi>
            </Typography>
            <OrderStatus status={order.status} />
          </Stack>
          <Typography variant="body2" color="text.secondary" noWrap>
            <Bdi>{order.lines.map((l) => `${l.quantity} × ${l.variantTitle ?? l.componentTitle}`).join(t('common.listSeparator'))}</Bdi>
          </Typography>
          <Stack direction="row" spacing={2} sx={{ mt: 0.5 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              <Money amount={order.totalAmount} currency={order.currency} />
            </Typography>
            {latest && (
              <Typography variant="body2" color="text.secondary">
                {t(`shipmentStatus.${latest.status}`)}
              </Typography>
            )}
          </Stack>
        </Box>
      </CardActionArea>
    </Card>
  );
}

export function OrdersPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const state = (params.get('state') as 'active' | 'completed' | 'cancelled') || 'active';
  const q = useQuery({ queryKey: ['orders', state], queryFn: () => api<{ orders: CustomerOrder[] }>(`/me/orders?state=${state}`).then((r) => r.orders) });
  return (
    <Box sx={{ maxWidth: 760 }}>
      <PageHeader title={t('orders.title')} subtitle={t('orders.subtitle')} />
      <Tabs value={state} onChange={(_, v) => setParams(v === 'active' ? {} : { state: v }, { replace: true })} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 3 }}>
        <Tab value="active" label={t('orders.active')} />
        <Tab value="completed" label={t('orders.delivered')} />
        <Tab value="cancelled" label={t('orders.cancelled')} />
      </Tabs>
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Stack spacing={1.5}>
          {[0, 1].map((i) => (
            <Skeleton key={i} variant="rounded" height={104} />
          ))}
        </Stack>
      ) : q.data?.length ? (
        <Stack spacing={1.5}>
          {q.data.map((o) => (
            <OrderRow key={o.id} order={o} />
          ))}
        </Stack>
      ) : (
        !q.isError && (
          <EmptyState
            title={state === 'active' ? t('orders.emptyActive') : state === 'completed' ? t('orders.emptyDelivered') : t('orders.emptyCancelled')}
            body={state === 'active' ? t('orders.emptyActiveBody') : undefined}
            action={state === 'active' ? { label: t('orders.seeGroups'), to: '/me/groups' } : undefined}
          />
        )
      )}
    </Box>
  );
}

/** Position on the progress bar: payment secured → accepted → preparing → shipped → delivered. */
const PROGRESS: Record<string, number> = {
  PENDING_SUBMISSION: 0,
  SUBMITTED: 0,
  MERCHANT_ACCEPTED: 1,
  PAID: 1,
  PROCESSING: 2,
  PARTIALLY_SHIPPED: 3,
  SHIPPED: 3,
  DELIVERED: 4,
};

export function OrderPage() {
  const { t } = useTranslation();
  const f = useFormat();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const payKey = useRef(newIdempotencyKey());
  const q = useQuery({ queryKey: ['orders', 'detail', id], queryFn: () => api<{ order: CustomerOrder; paymentsAvailable: boolean }>(`/orders/${id}`) });
  const pay = useMutation({
    mutationFn: (groupId: string) => api<{ payment: Payment }>(`/groups/${groupId}/payments`, { method: 'POST', idempotencyKey: payKey.current }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      const next = r.payment.nextAction;
      // Only https checkout pages from the provider are followed.
      if (next?.type === 'redirect' && next.url.startsWith('https://')) window.location.assign(next.url);
    },
    onError: () => {
      payKey.current = newIdempotencyKey();
    },
  });

  if (q.isPending) return <Skeleton variant="rounded" height={320} sx={{ maxWidth: 760 }} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { order: o, paymentsAvailable } = q.data;
  const reached = PROGRESS[o.status] ?? -1;
  const awaitingPayment = o.status === 'AWAITING_PAYMENT' && o.group?.status === 'AWAITING_PAYMENT';
  const secured = o.payment && ['AUTHORIZED', 'CAPTURED'].includes(o.payment.status);
  const paymentPending = o.payment && ['REQUIRES_ACTION', 'PROCESSING', 'CREATED'].includes(o.payment.status);
  const progress = [t('orders.progressPaid'), t('orders.progressAccepted'), t('orders.progressPreparing'), t('orders.progressShipped'), t('orders.progressDelivered')];

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 1 }}>
        <StoreMark store={o.store} />
        {o.externalOrderName && (
          <Typography variant="body2" color="text.secondary">
            {t('orders.orderNo', { name: o.externalOrderName })}
          </Typography>
        )}
      </Stack>
      <PageHeader title={<Bdi>{o.product.title}</Bdi>} subtitle={<Bdi>{o.offer.title}</Bdi>} action={<OrderStatus status={o.status} />} />

      {awaitingPayment && secured && (
        <Alert severity="success" sx={{ mb: 3 }}>
          {t('orders.secured')}
        </Alert>
      )}
      {awaitingPayment && !secured && (
        <Alert
          severity="warning"
          sx={{ mb: 3 }}
          action={
            paymentsAvailable && (
              <Button color="inherit" variant="outlined" size="small" disabled={pay.isPending} onClick={() => pay.mutate(o.groupId)}>
                {paymentPending ? t('orders.continuePay') : t('orders.pay')}
              </Button>
            )
          }
        >
          {paymentsAvailable ? t('orders.payDue', { deadline: o.group?.paymentDeadline ? f.dateTime(o.group.paymentDeadline) : '' }) : t('orders.payNoProvider')}
          {pay.error && <Box sx={{ mt: 1 }}>{errorText(t, pay.error)}</Box>}
        </Alert>
      )}

      {!['CANCELLED', 'MERCHANT_REJECTED', 'REFUNDED', 'REFUND_PENDING', 'AWAITING_PAYMENT'].includes(o.status) && (
        <Stack component="ol" direction="row" sx={{ listStyle: 'none', p: 0, m: 0, mb: 4, gap: 0.75 }} aria-label={t('orders.progressLabel')}>
          {progress.map((label, i) => (
            <Box component="li" key={label} sx={{ flex: 1, minWidth: 0 }} aria-current={i === reached ? 'step' : undefined}>
              <Box sx={{ height: 6, borderRadius: 3, bgcolor: i <= reached ? tokens.teal : tokens.line }} />
              <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: i <= reached ? tokens.ink : tokens.inkSubtle, fontWeight: i === reached ? 600 : 400 }}>
                {label}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}

      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { md: 'minmax(0, 1fr) minmax(0, 1fr)' } }}>
        <Box>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('orders.items')}
          </Typography>
          {o.lines.map((l, i) => (
            <KeyValue key={i} label={<><span className="tnum">{l.quantity} × </span><Bdi>{l.variantTitle ?? l.componentTitle}</Bdi></>}>
              <Money amount={l.lineAmount} currency={o.currency} />
            </KeyValue>
          ))}
          {o.fees.map((fee) => (
            <KeyValue key={fee.code} label={<Bdi>{fee.label}</Bdi>}>
              <Money amount={fee.amount} currency={o.currency} />
            </KeyValue>
          ))}
          <Box sx={{ borderTop: `1px solid ${tokens.line}`, mt: 1 }}>
            <KeyValue label={t('orders.total')}>
              <strong>
                <Money amount={o.totalAmount} currency={o.currency} />
              </strong>
            </KeyValue>
          </Box>
          {o.payment && <KeyValue label={t('orders.payment')}>{tDyn(t, `paymentStatus.${o.payment.status}`, o.payment.status)}</KeyValue>}
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
            {t('orders.deliveringTo')}
          </Typography>
          <Typography sx={{ fontWeight: 600 }}>
            <Bdi>{o.shippingAddress.recipientName}</Bdi>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            <Bdi>{formatAddress(t, o.shippingAddress)}</Bdi>
          </Typography>
          <Typography variant="body2" color="text.secondary" dir="ltr" sx={{ textAlign: 'start' }}>
            {o.shippingAddress.phone}
          </Typography>
          {o.shippingAddress.landmark && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {t('address.landmarkShort')}: <Bdi>{o.shippingAddress.landmark}</Bdi>
            </Typography>
          )}
          {o.shippingAddress.deliveryNotes && (
            <Typography variant="body2" color="text.secondary">
              {t('address.deliveryNotesShort')}: <Bdi>{o.shippingAddress.deliveryNotes}</Bdi>
            </Typography>
          )}
        </Box>
      </Box>

      <Box sx={{ mt: 4 }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1.5 }}>
          {t('orders.tracking')}
        </Typography>
        {o.shipments.length === 0 ? (
          <Typography color="text.secondary">{t('orders.trackingEmpty', { store: o.store?.name ?? t('orders.theStore') })}</Typography>
        ) : (
          <Stack spacing={1.5}>
            {o.shipments.map((s) => (
              <Box key={s.id} sx={{ border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: 2, bgcolor: 'background.paper' }}>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', minWidth: 0 }}>
                    <DirIcon icon={faTruckFast} style={{ color: tokens.teal }} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{t(`shipmentStatus.${s.status}`)}</Typography>
                      <Typography variant="body2" color="text.secondary" dir="auto">
                        {[s.carrier, s.trackingNumber].filter(Boolean).join(' — ') || t('orders.carrierMissing')}
                      </Typography>
                    </Box>
                  </Stack>
                  {s.trackingUrl && (
                    <Link href={s.trackingUrl} target="_blank" rel="noopener noreferrer nofollow" sx={{ display: 'inline-flex', gap: 0.75, alignItems: 'center', fontWeight: 500, flexShrink: 0 }}>
                      {t('orders.track')} <DirIcon icon={faArrowUpRightFromSquare} style={{ fontSize: 12 }} />
                    </Link>
                  )}
                </Stack>
                {s.estimatedDeliveryAt && s.status !== 'DELIVERED' && (
                  <Typography variant="body2" sx={{ mt: 1 }}>
                    {t('orders.expected', { date: f.dateTime(s.estimatedDeliveryAt) })}
                  </Typography>
                )}
                <Typography variant="caption">{t('orders.updated', { ago: f.ago(s.updatedAt) })}</Typography>
              </Box>
            ))}
          </Stack>
        )}
      </Box>

      <Box sx={{ mt: 4 }}>
        <Typography variant="h4" component="h2" sx={{ mb: 1.5 }}>
          {t('orders.history')}
        </Typography>
        <Stack component="ol" spacing={1.25} sx={{ listStyle: 'none', p: 0, m: 0, borderLeft: `2px solid ${tokens.line}`, pl: 2 }}>
          {[...o.statusHistory].reverse().map((h, i) => (
            <Box component="li" key={i}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {tDyn(t, `orderStatus.${h.status}`, h.status)}
              </Typography>
              <Typography variant="caption">{f.dateTime(h.at)}</Typography>
            </Box>
          ))}
        </Stack>
        <Button component={RouterLink} to={`/groups/${o.groupId}`} sx={{ mt: 2, px: 0 }}>
          {t('orders.viewGroup')}
        </Button>
      </Box>
    </Box>
  );
}

