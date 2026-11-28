import { faHourglassHalf } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Slide, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AddressPicker } from '../../components/Addresses';
import { Bdi } from '../../components/common';
import { SelectionEditor, ShareSummary } from '../../components/SelectionEditor';
import { computeShare } from '../../components/share';
import { errorText } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { ApiError, api, newIdempotencyKey } from '../../services/api';
import { useOnline } from '../../pwa/pwa';
import { tokens } from '../../theme/theme';
import type { GroupDetail, Reservation, Selection } from '../../types';

function HoldTimer({ expiresAt, onExpire }: { expiresAt: string; onExpire: () => void }) {
  const { t } = useTranslation();
  const f = useFormat();
  const [left, setLeft] = useState(() => new Date(expiresAt).getTime() - Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      const ms = new Date(expiresAt).getTime() - Date.now();
      setLeft(ms);
      if (ms <= 0) {
        clearInterval(timer);
        onExpire();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt, onExpire]);
  const urgent = left < 2 * 60_000;
  return (
    <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', p: 1.5, borderRadius: `${tokens.radius.md}px`, bgcolor: tokens.saffronTint, color: tokens.saffronDark }}>
      <FontAwesomeIcon icon={faHourglassHalf} />
      <Typography variant="body2" color="inherit" aria-live={urgent ? 'polite' : 'off'}>
        {t('join.heldFor', { time: f.clock(left) })}
      </Typography>
    </Stack>
  );
}

/**
 * Two steps: hold (reserve units for a few minutes) → confirm (address + consent). The dialog is
 * remounted for every opening (see GroupPage `key`), so it always starts from the current hold.
 */
export function JoinDialog({ detail, open, onClose }: { detail: GroupDetail; open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { group, viewer } = detail;
  const qc = useQueryClient();
  const theme = useTheme();
  // Phones: a bottom sheet that slides up over the page, thumb-reachable actions, safe-area aware.
  const sheet = useMediaQuery(theme.breakpoints.down('sm'));
  const online = useOnline();
  const [selection, setSelection] = useState<Selection[]>([]);
  const [hold, setHold] = useState<Reservation | null>(viewer?.reservation ?? null);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [expired, setExpired] = useState(false);
  const holdKey = useRef(newIdempotencyKey());
  const confirmKey = useRef(newIdempotencyKey());

  const editable = useMemo(
    () => group.components.map((c) => ({ key: c.key, title: c.title, unitAmount: c.unitAmount, variantIds: c.variantIds, capacity: c.openQuantity })),
    [group.components],
  );
  const share = computeShare(group.components, selection, group.offer.memberFees);
  const refresh = () => qc.invalidateQueries({ queryKey: ['group', group.id] });

  const holdM = useMutation({
    mutationFn: () => api<{ reservation: Reservation }>(`/groups/${group.id}/reservations`, { idempotencyKey: holdKey.current, body: { selection } }),
    onSuccess: (r) => {
      setHold(r.reservation);
      holdKey.current = newIdempotencyKey();
      refresh();
    },
    onError: () => {
      holdKey.current = newIdempotencyKey();
      refresh();
    },
  });
  const confirmM = useMutation({
    mutationFn: () => api<GroupDetail>(`/reservations/${hold!.id}/confirm`, { idempotencyKey: confirmKey.current, body: { shippingAddressId: addressId, acceptTerms: true } }),
    onSuccess: (d) => {
      qc.setQueryData(['group', group.id], d);
      qc.invalidateQueries({ queryKey: ['my-groups'] });
      qc.invalidateQueries({ queryKey: ['feed'] });
      setSelection([]);
      onClose();
    },
    onError: () => {
      confirmKey.current = newIdempotencyKey();
    },
  });
  const releaseM = useMutation({
    mutationFn: () => api(`/reservations/${hold!.id}`, { method: 'DELETE' }),
    onSettled: () => {
      setHold(null);
      refresh();
    },
  });

  const err = (holdM.error ?? confirmM.error) as ApiError | null;
  const close = () => {
    if (!confirmM.isPending) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      fullWidth
      maxWidth="sm"
      aria-labelledby="join-title"
      slots={sheet ? { transition: Slide } : undefined}
      slotProps={sheet ? { transition: { direction: 'up' } as object } : undefined}
      sx={
        sheet
          ? {
              '& .MuiDialog-container': { alignItems: 'flex-end' },
              '& .MuiDialog-paper': { m: 0, width: '100%', maxWidth: '100%', maxHeight: '92dvh', borderBottomLeftRadius: 0, borderBottomRightRadius: 0, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
            }
          : undefined
      }
    >
      {sheet && <Box aria-hidden sx={{ width: 40, height: 4, borderRadius: 2, bgcolor: tokens.lineStrong, mx: 'auto', mt: 1.25 }} />}
      <DialogTitle id="join-title">{hold ? t('join.confirmTitle') : t('join.title')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          {!online && <Alert severity="info">{t('offline.actionDisabled')}</Alert>}
          {err && <Alert severity={err.code === 'OFFER_CHANGED' ? 'warning' : 'error'}>{errorText(t, err)}</Alert>}
          {!hold ? (
            <>
              <Typography variant="body2" color="text.secondary">
                {t('join.pick')}
              </Typography>
              <SelectionEditor components={editable} variants={group.product.variants} value={selection} onChange={setSelection} currency={group.offer.currency} maxPerMember={group.offer.maxUnitsPerMember} />
              {share.quantity > 0 && <ShareSummary items={share.items} fees={share.fees} feeLines={group.offer.memberFees} currency={group.offer.currency} quantity={share.quantity} />}
            </>
          ) : expired ? (
            <Alert severity="warning">{t('join.expired')}</Alert>
          ) : (
            <>
              <HoldTimer expiresAt={hold.expiresAt} onExpire={() => setExpired(true)} />
              <Box>
                <Typography sx={{ fontWeight: 600, mb: 0.5 }}>{t('join.claiming')}</Typography>
                {hold.lines.map((l) => (
                  <Typography key={l.variantId} variant="body2">
                    <span className="tnum">{l.quantity} × </span>
                    <Bdi>{l.variantTitle ?? l.componentTitle}</Bdi>
                  </Typography>
                ))}
              </Box>
              <ShareSummary items={hold.quote.itemsAmount} fees={hold.quote.feesAmount} feeLines={hold.quote.fees} currency={hold.quote.currency} quantity={hold.quantity} title={t('create.youllPay')} />
              <Box>
                <Typography sx={{ fontWeight: 600, mb: 1 }}>{t('create.shipTo')}</Typography>
                <AddressPicker value={addressId} onChange={setAddressId} />
              </Box>
              <Typography variant="body2" color="text.secondary">
                {t('join.notCharged', { store: group.store?.name ?? '' })}
              </Typography>
              <FormControlLabel control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} />} label={t('create.consent', { store: group.store?.name ?? '' })} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2, sm: 3 }, pt: 2, pb: sheet ? 'calc(16px + env(safe-area-inset-bottom))' : 2, gap: 1, flexWrap: 'wrap', '& > .MuiButton-sizeLarge': { flexGrow: { xs: 1, sm: 0 } } }}>
        {hold && !expired ? (
          <>
            <Button color="secondary" onClick={() => releaseM.mutate()} disabled={releaseM.isPending || confirmM.isPending}>
              {t('join.release')}
            </Button>
            <Button variant="contained" size="large" onClick={() => confirmM.mutate()} disabled={!addressId || !consent || confirmM.isPending || !online}>
              {confirmM.isPending ? t('join.joining') : t('join.confirm')}
            </Button>
          </>
        ) : (
          <>
            <Button color="secondary" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="contained"
              size="large"
              disabled={share.quantity === 0 || holdM.isPending || !online}
              onClick={() => {
                setExpired(false);
                setHold(null);
                holdM.mutate();
              }}
            >
              {holdM.isPending ? t('join.holding') : share.quantity ? t('join.hold', { items: t('common.items', { count: share.quantity }) }) : t('join.holdItems')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
