import { faArrowUpRightFromSquare, faFlag, faShareNodes } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, MenuItem, Skeleton, Snackbar, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { Bdi, ErrorState, KeyValue, Money, TimeLeft, UserAvatar } from '../../components/common';
import { errorText, tDyn } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { ApiError, api, newIdempotencyKey } from '../../services/api';
import { tokens } from '../../theme/theme';
import { useAuth } from '../auth/AuthContext';
import type { DraftLine, PrelaunchDetail, PrelaunchGroup } from './prelaunch';
import { blankLine, DemandProgress, ExternalStoreMark, LinesEditor, linesComplete, linesPayload, PrelaunchBadge, PrelaunchNotice, PrelaunchStatusPill } from './PrelaunchUi';

const REPORT_REASONS = ['NOT_A_PRODUCT', 'SPAM', 'SCAM', 'OFFENSIVE', 'OTHER'] as const;

function useShare(group: PrelaunchGroup) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/prelaunch/${group.id}`;
  const text = t('prelaunch.shareText', { product: group.product.title, store: group.store.name });
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: group.product.title, text, url });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setCopied(true);
    } catch {
      window.prompt(t('group.share'), url);
    }
  };
  const toast = <Snackbar open={copied} autoHideDuration={2500} onClose={() => setCopied(false)} message={t('group.copied')} anchorOrigin={{ vertical: 'top', horizontal: 'center' }} />;
  return { share, toast };
}

function ReportDialog({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<(typeof REPORT_REASONS)[number]>('NOT_A_PRODUCT');
  const [details, setDetails] = useState('');
  const send = useMutation({ mutationFn: () => api(`/prelaunch/groups/${groupId}/report`, { body: { reason, details: details.trim() || undefined } }) });
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t('prelaunch.report.title')}</DialogTitle>
      <DialogContent>
        {send.isSuccess ? (
          <Alert severity="success">{t('prelaunch.report.thanks')}</Alert>
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField select label={t('prelaunch.report.reason')} value={reason} onChange={(e) => setReason(e.target.value as (typeof REPORT_REASONS)[number])}>
              {REPORT_REASONS.map((r) => (
                <MenuItem key={r} value={r}>
                  {t(`prelaunch.report.reasons.${r}`)}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={t('prelaunch.report.details')} value={details} onChange={(e) => setDetails(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
            {send.isError && <Alert severity="error">{errorText(t, send.error)}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="secondary">
          {send.isSuccess ? t('common.close') : t('common.cancel')}
        </Button>
        {!send.isSuccess && (
          <Button variant="contained" onClick={() => send.mutate()} disabled={send.isPending}>
            {t('prelaunch.report.send')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function FinalOfferCard({ detail, onDecided }: { detail: PrelaunchDetail; onDecided: (d: PrelaunchDetail) => void }) {
  const { t } = useTranslation();
  const f = useFormat();
  const offer = detail.group.finalOffer!;
  const membership = detail.viewer?.membership;
  const [consent, setConsent] = useState(false);
  const decide = useMutation({
    mutationFn: (decision: 'ACCEPT' | 'DECLINE') => api<PrelaunchDetail>(`/prelaunch/groups/${detail.group.id}/final-offer`, { body: decision === 'ACCEPT' ? { decision, acceptTerms: true } : { decision } }),
    onSuccess: onDecided,
  });
  const continueUrl = `/start?url=${encodeURIComponent(offer.partnerProductUrl)}`;
  return (
    <Box component="section" aria-labelledby="final-offer" sx={{ p: { xs: 2, sm: 3 }, borderRadius: `${tokens.radius.lg}px`, border: `1.5px solid ${tokens.teal}`, bgcolor: 'background.paper' }}>
      <Typography id="final-offer" variant="h4" component="h2">
        {t('prelaunch.final.title')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
        {t('prelaunch.final.subtitle', { store: detail.group.store.name })}
      </Typography>
      {offer.priceChanged && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('prelaunch.final.priceChanged')}
        </Alert>
      )}
      {offer.title && (
        <Typography sx={{ fontWeight: 600, mb: 1 }}>
          <Bdi>{offer.title}</Bdi>
        </Typography>
      )}
      <KeyValue label={t('prelaunch.final.unitPrice')}>
        {offer.unitPriceFrom === offer.unitPriceTo ? <Money amount={offer.unitPriceFrom} currency={offer.currency} /> : `${f.money(offer.unitPriceFrom, offer.currency)} – ${f.money(offer.unitPriceTo, offer.currency)}`}
      </KeyValue>
      <KeyValue label={t('prelaunch.final.bundle')}>{t('create.priceForUnits', { price: f.money(offer.bundlePrice, offer.currency), count: offer.bundleQuantity })}</KeyValue>
      {offer.memberFees.map((fee) => (
        <KeyValue key={fee.code} label={t('create.perPerson', { label: fee.label })}>
          <Money amount={fee.amount} currency={offer.currency} />
        </KeyValue>
      ))}
      {offer.shippingNote && (
        <KeyValue label={t('prelaunch.final.shipping')}>
          <Bdi>{offer.shippingNote}</Bdi>
        </KeyValue>
      )}
      {offer.terms && (
        <Typography variant="body2" sx={{ mt: 1.5, whiteSpace: 'pre-line' }}>
          <Bdi>{offer.terms}</Bdi>
        </Typography>
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {t('prelaunch.final.howItWorks')}
      </Typography>

      {membership && membership.decision === 'ACCEPTED' ? (
        <Stack spacing={1.5} sx={{ mt: 2 }}>
          <Alert severity="success">{t('prelaunch.final.accepted')}</Alert>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <Button component={RouterLink} to={continueUrl} variant="contained">
              {t('prelaunch.final.continue')}
            </Button>
            <Button color="secondary" onClick={() => decide.mutate('DECLINE')} disabled={decide.isPending}>
              {t('prelaunch.final.changeToDecline')}
            </Button>
          </Stack>
        </Stack>
      ) : membership ? (
        <Stack spacing={1.5} sx={{ mt: 2 }}>
          {membership.decision === 'DECLINED' && <Alert severity="info">{t('prelaunch.final.declined')}</Alert>}
          <FormControlLabel control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} />} label={t('prelaunch.final.consent')} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <Button variant="contained" disabled={!consent || decide.isPending} onClick={() => decide.mutate('ACCEPT')}>
              {t('prelaunch.final.accept')}
            </Button>
            {membership.decision !== 'DECLINED' && (
              <Button color="secondary" disabled={decide.isPending} onClick={() => decide.mutate('DECLINE')}>
                {t('prelaunch.final.decline')}
              </Button>
            )}
          </Stack>
        </Stack>
      ) : null}
      {decide.isError && <Alert severity="error" sx={{ mt: 1.5 }}>{errorText(t, decide.error)}</Alert>}
    </Box>
  );
}

export function PrelaunchGroupPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const f = useFormat();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [note, setNote] = useState('');
  const [reporting, setReporting] = useState(false);
  const idemKey = useRef(newIdempotencyKey());
  const joinRef = useRef<HTMLDivElement>(null);

  const q = useQuery({ queryKey: ['prelaunch', id, user?.id ?? null], queryFn: () => api<PrelaunchDetail>(`/prelaunch/groups/${id}`) });
  const setDetail = (d: PrelaunchDetail) => qc.setQueryData(['prelaunch', id, user?.id ?? null], d);
  const group = q.data?.group;
  const membership = q.data?.viewer?.membership ?? null;

  useEffect(() => {
    if (group && lines.length === 0) setLines([blankLine(group.product.options)]);
  }, [group, lines.length]);
  useEffect(() => {
    if (params.get('join') && group && joinRef.current) joinRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [params, group]);

  const join = useMutation({
    mutationFn: () => api<PrelaunchDetail>(`/prelaunch/groups/${id}/join`, { idempotencyKey: idemKey.current, body: { lines: linesPayload(group!.product.options, lines), note: note.trim() || undefined } }),
    onSuccess: (d) => {
      setDetail(d);
      qc.invalidateQueries({ queryKey: ['my-groups'] });
      idemKey.current = newIdempotencyKey();
      if (params.get('join')) setParams({}, { replace: true });
    },
    onError: () => {
      idemKey.current = newIdempotencyKey();
    },
  });
  const leave = useMutation({ mutationFn: () => api<PrelaunchDetail>(`/prelaunch/groups/${id}/leave`, { body: {} }), onSuccess: setDetail });
  const cancel = useMutation({ mutationFn: () => api<PrelaunchDetail>(`/prelaunch/groups/${id}/cancel`, { body: {} }), onSuccess: setDetail });
  const { share, toast } = useShare(group ?? ({ id: id ?? '', product: { title: '' }, store: { name: '' } } as PrelaunchGroup));

  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!group || !q.data) {
    return (
      <Stack spacing={2}>
        <Skeleton variant="rounded" height={48} />
        <Skeleton variant="rounded" height={280} />
      </Stack>
    );
  }

  const open = group.status === 'OPEN' && new Date(group.expiresAt) > new Date();
  const created = (location.state as { created?: boolean } | null)?.created;
  const joinError = join.error instanceof ApiError ? join.error : null;
  const product = group.product;

  return (
    <Box sx={{ maxWidth: 980 }}>
      {created && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {t('prelaunch.createdBanner')}
        </Alert>
      )}
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', mb: 1.5 }}>
        <PrelaunchBadge />
        <PrelaunchStatusPill status={group.status} />
      </Stack>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 5fr) minmax(0, 4fr)' }, gap: { xs: 3, md: 4 }, alignItems: 'start' }}>
        <Stack spacing={2.5} sx={{ minWidth: 0 }}>
          <Box sx={{ aspectRatio: '4 / 3', bgcolor: '#E8EBE6', borderRadius: `${tokens.radius.xl}px`, overflow: 'hidden' }}>
            {product.imageUrl && <Box component="img" src={product.imageUrl} alt="" referrerPolicy="no-referrer" sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
          </Box>
          <ExternalStoreMark store={group.store} />
          <Box>
            <Typography variant="h2" component="h1">
              <Bdi>{product.title}</Bdi>
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {product.detailsReviewed ? t('prelaunch.detailsReviewed') : t('prelaunch.detailsUnverified')}
            </Typography>
          </Box>
          {product.description && (
            <Typography color="text.secondary">
              <Bdi>{product.description}</Bdi>
            </Typography>
          )}
          {product.expectedPrice && (
            <KeyValue label={t('prelaunch.expectedPrice')}>
              <Money amount={product.expectedPrice.amount} currency={product.expectedPrice.currency} /> <Typography component="span" variant="body2" color="text.secondary">· {t('prelaunch.unverified')}</Typography>
            </KeyValue>
          )}
          {product.notes && (
            <KeyValue label={t('prelaunch.create.notes')}>
              <Bdi>{product.notes}</Bdi>
            </KeyValue>
          )}
          {product.url && (
            <Link href={product.url} target="_blank" rel="noopener noreferrer nofollow" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, fontWeight: 600 }}>
              {t('prelaunch.viewOnStore', { store: group.store.name })} <FontAwesomeIcon icon={faArrowUpRightFromSquare} style={{ fontSize: '0.8em' }} />
            </Link>
          )}
          {q.data.variantDemand.some((v) => v.label) && (
            <Box>
              <Typography variant="h5" component="h2" sx={{ mb: 1 }}>
                {t('prelaunch.requestedVariants')}
              </Typography>
              {q.data.variantDemand.map((v) => (
                <KeyValue key={v.label} label={<Bdi>{v.label || t('prelaunch.anyVariant')}</Bdi>}>
                  {f.items(v.quantity)}
                </KeyValue>
              ))}
            </Box>
          )}
        </Stack>

        <Stack spacing={2.5} sx={{ minWidth: 0 }}>
          <Box sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: `${tokens.radius.lg}px`, bgcolor: 'background.paper', border: `1px solid ${tokens.line}` }}>
            <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'baseline', mb: 1 }}>
              <Typography variant="h3" component="p" className="tnum">
                {t('prelaunch.requestedOf', { requested: group.requestedQuantity, required: group.requiredQuantity })}
              </Typography>
              {open && <TimeLeft iso={group.expiresAt} />}
            </Stack>
            <DemandProgress requested={group.requestedQuantity} required={group.requiredQuantity} />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {t('prelaunch.interested', { count: group.memberCount })}
              {group.remainingQuantity > 0 && open ? ` · ${t('prelaunch.moreNeeded', { items: f.items(group.remainingQuantity) })}` : ''}
            </Typography>
            <Typography variant="body2" sx={{ mt: 1.5 }}>
              {tDyn(t, `prelaunch.status.${group.status}.explain`, '')}
            </Typography>
            {group.blockedReason && group.status === 'REVALIDATION_REQUIRED' && (
              <Alert severity="warning" sx={{ mt: 1.5 }}>
                {tDyn(t, `prelaunch.blocked.${group.blockedReason}`, t('prelaunch.blocked.default'))}
              </Alert>
            )}
            <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
              <Button variant="outlined" color="secondary" onClick={share} startIcon={<FontAwesomeIcon icon={faShareNodes} />}>
                {membership ? t('group.invite') : t('group.share')}
              </Button>
            </Stack>
          </Box>

          <PrelaunchNotice store={group.store} />

          {group.status === 'READY_FOR_CONFIRMATION' && group.finalOffer && <FinalOfferCard detail={q.data} onDecided={(d) => { setDetail(d); qc.invalidateQueries({ queryKey: ['my-groups'] }); }} />}

          {membership && (
            <Box sx={{ p: 2, borderRadius: `${tokens.radius.lg}px`, bgcolor: tokens.tealTint }}>
              <Typography sx={{ fontWeight: 700 }}>{membership.role === 'CREATOR' ? t('prelaunch.youStarted') : t('prelaunch.youJoined')}</Typography>
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                <Bdi>{membership.lines.map((l) => `${l.quantity} × ${l.label || t('prelaunch.anyVariant')}`).join(t('common.listSeparator'))}</Bdi>
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {t('prelaunch.noChargeReminder')}
              </Typography>
              {open && (
                <Box sx={{ mt: 1.5 }}>
                  {membership.role === 'CREATOR' ? (
                    <Button color="error" size="small" disabled={cancel.isPending} onClick={() => window.confirm(t('prelaunch.cancelConfirm')) && cancel.mutate()}>
                      {t('prelaunch.cancelGroup')}
                    </Button>
                  ) : (
                    <Button color="secondary" size="small" disabled={leave.isPending} onClick={() => leave.mutate()}>
                      {t('prelaunch.leave')}
                    </Button>
                  )}
                </Box>
              )}
              {(leave.isError || cancel.isError) && <Alert severity="error" sx={{ mt: 1 }}>{errorText(t, leave.error ?? cancel.error)}</Alert>}
            </Box>
          )}

          {!membership && open && group.remainingQuantity > 0 && (
            <Box ref={joinRef} component="section" aria-labelledby="join-prelaunch" sx={{ p: { xs: 2, sm: 2.5 }, borderRadius: `${tokens.radius.lg}px`, bgcolor: 'background.paper', border: `1px solid ${tokens.line}` }}>
              <Typography id="join-prelaunch" variant="h4" component="h2" sx={{ mb: 0.5 }}>
                {t('prelaunch.joinTitle')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {t('prelaunch.joinSubtitle')}
              </Typography>
              {user ? (
                <Stack spacing={2}>
                  <LinesEditor options={product.options} value={lines} onChange={setLines} max={Math.min(group.remainingQuantity, 1000)} />
                  <TextField size="small" label={t('prelaunch.noteLabel')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
                  <PrelaunchNotice compact />
                  {joinError && <Alert severity={joinError.code === 'ALREADY_MEMBER' ? 'info' : 'error'}>{errorText(t, joinError)}</Alert>}
                  <Button variant="contained" size="large" disabled={!linesComplete(product.options, lines) || join.isPending} onClick={() => join.mutate()}>
                    {join.isPending ? t('prelaunch.joining') : t('prelaunch.joinFree')}
                  </Button>
                </Stack>
              ) : (
                <Button variant="contained" onClick={() => navigate('/login', { state: { from: `/prelaunch/${id}?join=1` } })}>
                  {t('prelaunch.signInToJoin')}
                </Button>
              )}
            </Box>
          )}

          {q.data.members.length > 0 && (
            <Box>
              <Typography variant="h5" component="h2" sx={{ mb: 1 }}>
                {t('prelaunch.members', { count: q.data.members.length })}
              </Typography>
              <Stack spacing={1}>
                {q.data.members.map((m, i) => (
                  <Stack key={i} direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                    <UserAvatar user={m.user} size={28} />
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      <Bdi>{m.user?.name ?? ''}</Bdi>
                    </Typography>
                    <Typography variant="body2" color="text.secondary" className="tnum">
                      {f.items(m.quantity)}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}

          {user && (
            <Box>
              <Button size="small" color="secondary" startIcon={<FontAwesomeIcon icon={faFlag} />} onClick={() => setReporting(true)}>
                {t('prelaunch.report.open')}
              </Button>
            </Box>
          )}
        </Stack>
      </Box>
      {reporting && <ReportDialog groupId={group.id} onClose={() => setReporting(false)} />}
      {toast}
    </Box>
  );
}
