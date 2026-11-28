import { faArrowUpRightFromSquare, faCircleInfo, faTruckFast } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Skeleton, Stack, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { Bdi, DirIcon, ErrorState, GroupStatusPill, KeyValue, Money, StoreMark, TimeLeft, UserAvatar } from '../../components/common';
import { SpotRail } from '../../components/SpotRail';
import { errorText } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { api, assetUrl } from '../../services/api';
import { getSocket, watchGroup } from '../../services/socket';
import { tokens } from '../../theme/theme';
import type { GroupDetail } from '../../types';
import { GROUP_TONE, HAS_ORDERS } from '../../utils/status';
import { useAuth } from '../auth/AuthContext';
import { AvailableOptions, HowItWorks, MobileActionBar, ShareButtons, VerifiedStoreBadge } from './GroupExtras';
import { JoinDialog } from './JoinDialog';
import { useOnline } from '../../pwa/pwa';

function Gallery({ images, title }: { images: string[]; title: string }) {
  const { t } = useTranslation();
  const [i, setI] = useState(0);
  return (
    <Box>
      <Box sx={{ aspectRatio: '4 / 3', bgcolor: '#E8EBE6', borderRadius: `${tokens.radius.lg}px`, overflow: 'hidden' }}>
        {images[i] && <Box component="img" src={assetUrl(images[i])} alt={title} sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
      </Box>
      {images.length > 1 && (
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          {images.slice(0, 6).map((src, idx) => (
            <Box
              key={src}
              component="button"
              type="button"
              onClick={() => setI(idx)}
              aria-label={t('group.image', { n: idx + 1 })}
              aria-pressed={idx === i}
              sx={{ p: 0, width: 64, height: 64, borderRadius: `${tokens.radius.md}px`, overflow: 'hidden', cursor: 'pointer', border: `2px solid ${idx === i ? tokens.ink : 'transparent'}`, bgcolor: '#E8EBE6' }}
            >
              <Box component="img" src={assetUrl(src)} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            </Box>
          ))}
        </Stack>
      )}
    </Box>
  );
}

function activityText(t: TFunction, a: GroupDetail['activity'][number]) {
  const name = a.actor?.name ?? t('group.someone');
  const items = t('common.items', { count: a.quantity ?? 0 });
  switch (a.type) {
    case 'CREATED':
      return t('group.activityCreated', { name, items });
    case 'MEMBER_JOINED':
      return t('group.activityJoined', { name, items });
    case 'MEMBER_LEFT':
      return t('group.activityLeft', { name, items });
    default:
      return a.status ? t(`groupStatus.${a.status}.label`) : '';
  }
}

export function GroupPage() {
  const { t } = useTranslation();
  const f = useFormat();
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const online = useOnline();
  const [confirmLeave, setConfirmLeave] = useState<'leave' | 'cancel' | null>(null);
  const q = useQuery({ queryKey: ['group', id], queryFn: () => api<GroupDetail>(`/groups/${id}`) });
  const joinOpen = params.get('join') === '1';
  const created = (location.state as { created?: boolean } | null)?.created;

  useEffect(() => {
    const stop = watchGroup(id);
    const s = getSocket();
    const onProgress = (p: { id: string }) => {
      if (p.id === id) qc.invalidateQueries({ queryKey: ['group', id] });
    };
    s.on('group:progress', onProgress);
    return () => {
      s.off('group:progress', onProgress);
      stop();
    };
  }, [id, qc]);

  const leave = useMutation({
    mutationFn: (kind: 'leave' | 'cancel') => api<GroupDetail>(`/groups/${id}/${kind}`, { method: 'POST' }),
    onSuccess: (d) => {
      qc.setQueryData(['group', id], d);
      qc.invalidateQueries({ queryKey: ['my-groups'] });
      setConfirmLeave(null);
    },
  });

  const setJoin = (on: boolean) => {
    if (on && !user) {
      navigate('/login', { state: { from: `/groups/${id}?join=1` } });
      return;
    }
    const next = new URLSearchParams(params);
    if (on) next.set('join', '1');
    else next.delete('join');
    setParams(next, { replace: true });
  };

  if (q.isPending)
    return (
      <Box sx={{ display: 'grid', gap: 4, gridTemplateColumns: { md: '1.3fr 1fr' } }}>
        <Skeleton variant="rounded" sx={{ aspectRatio: '4 / 3', height: 'auto' }} />
        <Stack spacing={2}>
          <Skeleton width="60%" height={40} />
          <Skeleton variant="rounded" height={40} />
          <Skeleton variant="rounded" height={160} />
        </Stack>
      </Box>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const d = q.data;
  const g = d.group;
  const me = d.viewer?.membership;
  const hold = d.viewer?.reservation;
  const open = g.status === 'OPEN';
  const canJoin = open && !me && g.remainingQuantity > 0;
  const blocked = g.blockedReason === 'PAYMENTS_UNAVAILABLE' ? t('blocked.PAYMENTS_UNAVAILABLE') : null;
  const live = g.fulfillment ? g.fulfillment.total - g.fulfillment.cancelled : 0;

  return (
    <>
      {created && (
        <Alert severity="success" sx={{ mb: 3 }}>
          {t('group.live')}
        </Alert>
      )}
      <Box sx={{ display: 'grid', gap: { xs: 3, md: 5 }, gridTemplateColumns: { md: 'minmax(0, 1.3fr) minmax(0, 1fr)' }, alignItems: 'start' }}>
        <Stack spacing={4} sx={{ minWidth: 0 }}>
          <Gallery images={g.product.images} title={g.product.title} />
          <HowItWorks status={g.status} />
          <Box>
            <Typography variant="h4" component="h2" sx={{ mb: 1 }}>
              {t('group.about')}
            </Typography>
            {g.offer.description && (
              <Typography sx={{ mb: 1.5, maxWidth: 640 }}>
                <Bdi>{g.offer.description}</Bdi>
              </Typography>
            )}
            {g.product.description && (
              <Typography color="text.secondary" sx={{ maxWidth: 640 }}>
                <Bdi>{g.product.description}</Bdi>
              </Typography>
            )}
            <Box sx={{ mt: 2, maxWidth: 480 }}>
              {g.components.map((c) => (
                <KeyValue key={c.key} label={<><span className="tnum">{c.requiredQuantity} × </span><Bdi>{c.title}</Bdi></>}>
                  {c.unitAmount === 0 ? t('common.free') : <><Money amount={c.unitAmount} currency={g.offer.currency} /> {t('common.each')}</>}
                </KeyValue>
              ))}
              {g.offer.memberFees.map((fee) => (
                <KeyValue key={fee.code} label={t('create.perPerson', { label: fee.label })}>
                  <Money amount={fee.amount} currency={g.offer.currency} />
                </KeyValue>
              ))}
              <KeyValue label={t('group.wholeBundle')}>
                <Money amount={g.offer.bundlePrice} currency={g.offer.currency} />
              </KeyValue>
            </Box>
            {g.offer.conditions.length > 0 && (
              <Box component="ul" sx={{ pl: 2.5, mt: 1.5, color: 'text.secondary' }}>
                {g.offer.conditions.map((c) => (
                  <li key={c}>
                    <Typography variant="body2">
                      <Bdi>{c}</Bdi>
                    </Typography>
                  </li>
                ))}
              </Box>
            )}
            {g.product.url && (
              <Link href={g.product.url} target="_blank" rel="noopener noreferrer nofollow" sx={{ display: 'inline-flex', gap: 1, alignItems: 'center', mt: 1, fontWeight: 500 }}>
                {t('group.viewAt', { store: g.store?.name ?? '' })} <DirIcon icon={faArrowUpRightFromSquare} style={{ fontSize: 12 }} />
              </Link>
            )}
          </Box>

          <Stack direction="row" spacing={1.5} sx={{ p: 2, borderRadius: `${tokens.radius.lg}px`, bgcolor: '#E8EBE6' }}>
            <FontAwesomeIcon icon={faTruckFast} style={{ marginTop: 4, color: tokens.inkMuted }} />
            <Typography variant="body2" color="text.secondary">
              {t('group.deliveryInfo')}
            </Typography>
          </Stack>

          <Box>
            <Typography variant="h4" component="h2" sx={{ mb: 1.5 }}>
              {t('group.whosIn')}
            </Typography>
            <Stack divider={<Box sx={{ borderTop: `1px solid ${tokens.line}` }} />}>
              {d.members.map((m) => (
                <Stack key={m.user.id} direction="row" spacing={1.5} sx={{ alignItems: 'center', py: 1.25 }}>
                  <UserAvatar user={m.user} size={36} />
                  <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      <Bdi>{m.user.name}</Bdi>
                      {m.role === 'CREATOR' && (
                        <Typography component="span" variant="body2" color="text.secondary">
                          {' '}
                          {t('group.startedThis')}
                        </Typography>
                      )}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      <Bdi>{m.items.map((it) => `${it.quantity} × ${it.variantTitle ?? it.componentTitle}`).join(t('common.listSeparator'))}</Bdi>
                    </Typography>
                  </Box>
                  <Typography variant="body2" className="tnum" color="text.secondary" sx={{ flexShrink: 0 }}>
                    {f.items(m.quantity)}
                  </Typography>
                </Stack>
              ))}
              {g.remainingQuantity > 0 && open && (
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', py: 1.25 }}>
                  <Box sx={{ width: 36, height: 36, borderRadius: '50%', border: `1.5px dashed ${tokens.lineStrong}`, flexShrink: 0 }} />
                  <Typography color="text.secondary">{t('group.stillOpen', { items: f.items(g.remainingQuantity) })}</Typography>
                </Stack>
              )}
            </Stack>
          </Box>

          <Box>
            <Typography variant="h4" component="h2" sx={{ mb: 1.5 }}>
              {t('group.activity')}
            </Typography>
            <Stack component="ol" spacing={1.5} sx={{ listStyle: 'none', p: 0, m: 0, borderLeft: `2px solid ${tokens.line}`, pl: 2 }}>
              {d.activity.map((a) => (
                <Box component="li" key={a.id}>
                  <Typography variant="body2">
                    <Bdi>{activityText(t, a)}</Bdi>
                  </Typography>
                  <Typography variant="caption">{f.ago(a.createdAt)}</Typography>
                </Box>
              ))}
            </Stack>
          </Box>
        </Stack>

        <Box sx={{ position: { md: 'sticky' }, top: { md: 88 }, order: { xs: -1, md: 0 }, minWidth: 0 }}>
          <Stack spacing={2.5} sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.xl}px`, p: { xs: 2.5, sm: 3 } }}>
            <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', minWidth: 0 }}>
                <StoreMark store={g.store} />
                <VerifiedStoreBadge store={g.store} />
              </Stack>
              <GroupStatusPill status={g.status} />
            </Stack>
            <Box>
              <Typography variant="h2" component="h1" sx={{ fontSize: { xs: '1.5rem', md: '1.75rem' } }}>
                <Bdi>{g.product.title}</Bdi>
              </Typography>
              <Typography color="text.secondary" sx={{ mt: 0.5 }}>
                <Bdi>{g.offer.title}</Bdi>
              </Typography>
            </Box>

            <SpotRail required={g.requiredQuantity} confirmed={g.confirmedQuantity} reserved={g.reservedQuantity} mine={me?.quantity ?? 0} size="lg" showLegend />

            {g.components.length > 1 && (
              <Stack spacing={1}>
                {g.components.map((c) => (
                  <Stack key={c.key} direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="body2" sx={{ minWidth: 0 }}>
                      <Bdi>{c.title}</Bdi>
                    </Typography>
                    <Typography variant="body2" className="tnum" color={c.openQuantity ? 'text.primary' : 'text.secondary'} sx={{ fontWeight: c.openQuantity ? 600 : 400, flexShrink: 0 }}>
                      {c.openQuantity ? t('group.componentOpen', { count: c.openQuantity }) : c.reservedQuantity ? t('group.componentHeld') : t('group.componentClaimed')}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            )}

            {open && <AvailableOptions group={g} />}

            <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" color="text.secondary">
                  {t('group.shareFrom')}
                </Typography>
                <Typography variant="h3" component="p" color="primary.dark">
                  {g.unitPriceFrom !== g.unitPriceTo ? (
                    <>
                      <Money amount={g.unitPriceFrom} currency={g.offer.currency} /> – <Money amount={g.unitPriceTo} currency={g.offer.currency} />
                    </>
                  ) : (
                    <Money amount={g.unitPriceFrom} currency={g.offer.currency} />
                  )}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {g.offer.taxesIncluded ? t('group.taxesIncluded') : t('group.beforeTaxes')}
                </Typography>
              </Box>
              {open && <TimeLeft iso={g.expiresAt} />}
            </Stack>
            {open && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: -1 }}>
                {t('group.ifNotFull')}
              </Typography>
            )}

            {!open && (
              <Alert severity={GROUP_TONE[g.status] === 'danger' ? 'error' : 'info'} icon={<FontAwesomeIcon icon={faCircleInfo} />}>
                {blocked ?? t(`groupStatus.${g.status}.explain`)}
                {g.fulfillment && live > 0 && ['PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'COMPLETED'].includes(g.status) && (
                  <Box component="span" className="tnum" sx={{ display: 'block', mt: 0.5, fontWeight: 600 }}>
                    {t('card.delivered', { delivered: g.fulfillment.delivered, total: live })}
                  </Box>
                )}
              </Alert>
            )}

            {me ? (
              <Box sx={{ bgcolor: tokens.tealTint, borderRadius: `${tokens.radius.lg}px`, p: 2 }}>
                <Typography sx={{ fontWeight: 600 }}>{t('group.youreIn')}</Typography>
                <Typography variant="body2" sx={{ mt: 0.5 }}>
                  <Bdi>{me.lines.map((l) => `${l.quantity} × ${l.variantTitle ?? l.componentTitle}`).join(t('common.listSeparator'))}</Bdi>
                </Typography>
                <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 1 }}>
                  <Typography variant="body2">{t('group.yourShare')}</Typography>
                  <Typography sx={{ fontWeight: 600 }}>
                    <Money amount={me.totalAmount} currency={me.currency} />
                  </Typography>
                </Stack>
                {open && (
                  <Button size="small" color="secondary" sx={{ mt: 1, px: 0 }} onClick={() => setConfirmLeave(d.viewer?.isCreator ? 'cancel' : 'leave')}>
                    {d.viewer?.isCreator ? t('group.cancelGroup') : t('group.leaveGroup')}
                  </Button>
                )}
                {HAS_ORDERS.includes(g.status) && (
                  <Button component={RouterLink} to="/orders" size="small" sx={{ mt: 1, px: 0 }}>
                    {t('group.trackOrder')}
                  </Button>
                )}
              </Box>
            ) : hold ? (
              <Button variant="contained" size="large" disabled={!online} onClick={() => setJoin(true)} sx={{ bgcolor: tokens.saffron, color: tokens.ink, '&:hover': { bgcolor: '#d8912c' } }}>
                {t('group.finishJoining')}
              </Button>
            ) : canJoin ? (
              <Button variant="contained" size="large" disabled={!online} onClick={() => setJoin(true)}>
                {t('group.join')}
              </Button>
            ) : open ? (
              <Typography variant="body2" color="text.secondary">
                {t('group.allOnHold')}
              </Typography>
            ) : null}

            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <UserAvatar user={g.creator} size={24} />
              <Typography variant="body2" color="text.secondary">
                {t('group.startedByAgo', { name: g.creator?.name ?? '', ago: f.ago(g.createdAt) })}
              </Typography>
            </Stack>
            {!online && (canJoin || hold) && (
              <Typography variant="body2" color="text.secondary">
                {t('offline.actionDisabled')}
              </Typography>
            )}
            {open && <ShareButtons group={g} invite={Boolean(me)} />}
          </Stack>
        </Box>
      </Box>

      {(canJoin || hold) && !joinOpen && (
        <MobileActionBar group={g}>
          <Button variant="contained" size="large" disabled={!online} onClick={() => setJoin(true)} sx={hold ? { bgcolor: tokens.saffron, color: tokens.ink, '&:hover': { bgcolor: '#d8912c' } } : undefined}>
            {hold ? t('group.finishJoining') : t('group.join')}
          </Button>
        </MobileActionBar>
      )}
      {(canJoin || hold) && <Box sx={{ display: { xs: 'block', md: 'none' }, height: 72 }} />}

      {user && (canJoin || hold) && <JoinDialog key={`${joinOpen}-${hold?.id ?? ''}`} detail={d} open={joinOpen} onClose={() => setJoin(false)} />}

      <Dialog open={Boolean(confirmLeave)} onClose={() => setConfirmLeave(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{confirmLeave === 'cancel' ? t('group.cancelTitle') : t('group.leaveTitle')}</DialogTitle>
        <DialogContent>
          <Typography>{confirmLeave === 'cancel' ? t('group.cancelBody') : t('group.leaveBody')}</Typography>
          {leave.error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorText(t, leave.error)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button color="secondary" onClick={() => setConfirmLeave(null)}>
            {t('group.keepIt')}
          </Button>
          <Button color="error" variant="contained" disabled={leave.isPending} onClick={() => confirmLeave && leave.mutate(confirmLeave)}>
            {confirmLeave === 'cancel' ? t('group.cancelGroup') : t('group.leaveGroup')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
