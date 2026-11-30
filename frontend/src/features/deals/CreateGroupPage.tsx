import { faArrowLeft, faLink, faStore } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  InputAdornment,
  MenuItem,
  Radio,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router';
import { AddressPicker } from '../../components/Addresses';
import { formatAddress, useAddresses } from '../../components/addressUtils';
import { Bdi, DirIcon, KeyValue, Money, StoreMark } from '../../components/common';
import { SelectionEditor, ShareSummary } from '../../components/SelectionEditor';
import { computeShare } from '../../components/share';
import { SpotRail } from '../../components/SpotRail';
import { errorText, tDyn } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { ApiError, api, assetUrl, newIdempotencyKey } from '../../services/api';
import { useOnline } from '../../pwa/pwa';
import { tokens } from '../../theme/theme';
import { VerifiedStoreBadge } from '../groups/GroupExtras';
import type { GroupDetail, ResolvedDeal, Selection } from '../../types';

function durationOptions(t: TFunction, min: number, max: number) {
  return [6, 12, 24, 48, 72, 120, 168]
    .filter((h) => h >= min && h <= max)
    .map((h) => ({ hours: h, label: h < 24 ? t('create.hours', { count: h }) : t('create.days', { count: h / 24 }) }));
}

function UnsupportedStore({ message, prelaunchUrl }: { message: string; prelaunchUrl?: string | null }) {
  const { t } = useTranslation();
  return (
    <Alert severity="info" icon={<FontAwesomeIcon icon={faStore} />} sx={{ bgcolor: '#EEF1EC', color: tokens.ink }}>
      <AlertTitle>{t('create.unsupportedTitle')}</AlertTitle>
      {message}
      {prelaunchUrl && (
        <Box sx={{ mt: 1.5 }}>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t('prelaunch.offer')}
          </Typography>
          <Button component={RouterLink} to={`/prelaunch/start?url=${encodeURIComponent(prelaunchUrl)}`} variant="contained" size="small">
            {t('prelaunch.startCta')}
          </Button>
        </Box>
      )}
    </Alert>
  );
}

export function CreateGroupPage() {
  const { t } = useTranslation();
  const f = useFormat();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState(params.get('url') ?? '');
  const [deal, setDeal] = useState<ResolvedDeal | null>(null);
  const [offerKey, setOfferKey] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection[]>([]);
  const [hours, setHours] = useState(48);
  const [addressId, setAddressId] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const idemKey = useRef(newIdempotencyKey());
  const addresses = useAddresses();
  const online = useOnline();
  const steps = [t('create.step0'), t('create.step1'), t('create.step2'), t('create.step3'), t('create.step4')];

  const resolve = useMutation({
    mutationFn: (u: string) => api<ResolvedDeal>('/deals/resolve', { body: { url: u } }),
    onSuccess: (d) => {
      setDeal(d);
      const firstEligible = d.offers.find((o) => o.eligible && !o.existingGroup) ?? d.offers[0];
      setOfferKey(firstEligible?.dealKey ?? null);
      setSelection([]);
      setHours(Math.min(Math.max(48, d.limits.minDurationHours), d.limits.maxDurationHours));
      setStep(1);
    },
  });

  const chosen = deal?.offers.find((o) => o.dealKey === offerKey) ?? null;
  const required = chosen ? chosen.offer.components.reduce((s, c) => s + c.quantity, 0) : 0;
  const share = chosen ? computeShare(chosen.offer.components, selection, chosen.offer.memberFees) : null;
  const tooMany = share ? share.quantity >= required : false;

  const publish = useMutation({
    mutationFn: () =>
      api<GroupDetail>('/groups', {
        idempotencyKey: idemKey.current,
        body: {
          url: deal!.canonicalUrl,
          externalOfferId: chosen!.offer.externalOfferId,
          offerFingerprint: chosen!.fingerprint,
          selection,
          durationHours: hours,
          shippingAddressId: addressId,
        },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['feed'] });
      qc.invalidateQueries({ queryKey: ['my-groups'] });
      navigate(`/groups/${r.group.id}`, { replace: true, state: { created: true } });
    },
    onError: () => {
      idemKey.current = newIdempotencyKey();
    },
  });

  const editable = useMemo(
    () => chosen?.offer.components.map((c) => ({ key: c.key, title: c.title, unitAmount: c.unitAmount, variantIds: c.variantIds, capacity: c.quantity })) ?? [],
    [chosen],
  );

  const resolveError = resolve.error instanceof ApiError ? resolve.error : null;
  const publishError = publish.error instanceof ApiError ? publish.error : null;
  const address = addresses.data?.find((a) => a.id === addressId);
  const conflictGroupId = (publishError?.details?.group as { id: string } | undefined)?.id;

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Typography variant="h2" component="h1">
        {t('create.title')}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.75, mb: 3 }}>
        {t('create.subtitle')}
      </Typography>

      <Stepper activeStep={step} alternativeLabel sx={{ mb: 4, display: { xs: 'none', sm: 'flex' } }}>
        {steps.map((s) => (
          <Step key={s}>
            <StepLabel>{s}</StepLabel>
          </Step>
        ))}
      </Stepper>
      <Box sx={{ display: { sm: 'none' }, mb: 2.5 }}>
        <Box role="progressbar" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={step + 1} aria-label={t('create.title')} sx={{ display: 'grid', gridTemplateColumns: `repeat(${steps.length}, 1fr)`, gap: 0.75, mb: 1 }}>
          {steps.map((s, i) => (
            <Box key={s} sx={{ height: 4, borderRadius: 2, bgcolor: i <= step ? tokens.teal : tokens.line }} />
          ))}
        </Box>
        <Typography variant="body2" color="text.secondary">
          {t('create.stepOf', { n: step + 1, total: steps.length, name: steps[step] })}
        </Typography>
      </Box>

      {step === 0 && (
        <Stack
          component="form"
          spacing={2}
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) resolve.mutate(url.trim());
          }}
        >
          <TextField
            label={t('create.productLink')}
            placeholder="https://store.example/products/…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            fullWidth
            autoFocus
            error={resolveError?.code === 'INVALID_URL'}
            helperText={resolveError?.code === 'INVALID_URL' ? errorText(t, resolveError) : t('create.linkHelp')}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><FontAwesomeIcon icon={faLink} style={{ color: tokens.inkSubtle }} /></InputAdornment> }, htmlInput: { inputMode: 'url', maxLength: 2048, dir: 'ltr' } }}
          />
          {resolveError?.code === 'STORE_NOT_SUPPORTED' && <UnsupportedStore message={errorText(t, resolveError)} prelaunchUrl={resolveError.details?.prelaunch ? url.trim() : null} />}
          {resolveError && !['STORE_NOT_SUPPORTED', 'INVALID_URL'].includes(resolveError.code) && <Alert severity="warning">{errorText(t, resolveError)}</Alert>}
          <Box>
            <Button type="submit" variant="contained" size="large" disabled={!url.trim() || resolve.isPending || !online} startIcon={resolve.isPending ? <CircularProgress size={16} color="inherit" /> : undefined}>
              {resolve.isPending ? t('create.checking') : t('create.check')}
            </Button>
          </Box>
        </Stack>
      )}

      {step === 1 && deal && (
        <Stack spacing={3}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '96px minmax(0, 1fr)', sm: '200px minmax(0, 1fr)' }, gap: { xs: 2, sm: 2.5 }, alignItems: 'start' }}>
            <Box sx={{ aspectRatio: '1', bgcolor: '#E8EBE6', borderRadius: `${tokens.radius.lg}px`, overflow: 'hidden' }}>
              {deal.product.images[0] && <Box component="img" src={assetUrl(deal.product.images[0])} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
            </Box>
            <Stack spacing={1} sx={{ minWidth: 0 }}>
              <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                <StoreMark store={deal.store} />
                <VerifiedStoreBadge store={deal.store} />
              </Stack>
              <Typography variant="h3" component="h2">
                <Bdi>{deal.product.title}</Bdi>
              </Typography>
              {deal.product.description && (
                <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 520 }}>
                  <Bdi>{deal.product.description}</Bdi>
                </Typography>
              )}
              <Typography variant="body2" color="text.secondary">
                {t('create.inStock', { options: t('common.options', { count: deal.product.variants.filter((v) => v.available).length }) })}
              </Typography>
            </Stack>
          </Box>

          <Box>
            <Typography variant="h4" component="h3" sx={{ mb: 1.5 }}>
              {deal.offers.length > 1 ? t('create.chooseOffer') : t('create.theOffer')}
            </Typography>
            <Stack spacing={1.5} role="radiogroup">
              {deal.offers.map((o) => {
                const on = o.dealKey === offerKey;
                const units = o.offer.components.reduce((s, c) => s + c.quantity, 0);
                return (
                  <Box key={o.dealKey} component="label" sx={{ display: 'block', cursor: 'pointer', p: 2, borderRadius: `${tokens.radius.lg}px`, border: `1.5px solid ${on ? tokens.teal : tokens.line}`, bgcolor: 'background.paper' }}>
                    <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
                      {deal.offers.length > 1 && <Radio checked={on} onChange={() => setOfferKey(o.dealKey)} sx={{ p: 0.25 }} />}
                      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ justifyContent: 'space-between' }}>
                          <Typography sx={{ fontWeight: 600 }}>
                            <Bdi>{o.offer.title}</Bdi>
                          </Typography>
                          <Typography className="tnum" sx={{ fontWeight: 600 }}>
                            {t('create.priceForUnits', { price: f.money(o.offer.bundlePrice, o.offer.currency), count: units })}
                          </Typography>
                        </Stack>
                        {o.offer.description && (
                          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                            <Bdi>{o.offer.description}</Bdi>
                          </Typography>
                        )}
                        <Box sx={{ mt: 1.5 }}>
                          {o.offer.components.map((c) => (
                            <KeyValue key={c.key} label={<><span className="tnum">{c.quantity} × </span><Bdi>{c.title}</Bdi></>}>
                              {c.unitAmount === 0 ? t('common.free') : <><Money amount={c.unitAmount} currency={o.offer.currency} /> {t('common.each')}</>}
                            </KeyValue>
                          ))}
                          {o.offer.memberFees.map((fee) => (
                            <KeyValue key={fee.code} label={t('create.perPerson', { label: fee.label })}>
                              <Money amount={fee.amount} currency={o.offer.currency} />
                            </KeyValue>
                          ))}
                        </Box>
                        {o.offer.conditions.length > 0 && (
                          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5, color: 'text.secondary', typography: 'body2' }}>
                            {o.offer.conditions.map((c) => (
                              <li key={c}>
                                <Bdi>{c}</Bdi>
                              </li>
                            ))}
                          </Box>
                        )}
                        {!o.eligible && (
                          <Alert severity="warning" sx={{ mt: 1.5 }}>
                            <AlertTitle>{t('create.cantShare')}</AlertTitle>
                            {[...new Set(o.problems.map((p) => p.code))].map((code) => tDyn(t, `errors.${code}`, o.problems.find((p) => p.code === code)?.message ?? '')).join(' ')}
                          </Alert>
                        )}
                        {o.existingGroup && (
                          <Alert
                            severity="info"
                            sx={{ mt: 1.5 }}
                            action={
                              <Button component={RouterLink} to={`/groups/${o.existingGroup.id}${o.existingGroup.joinable ? '?join=1' : ''}`} color="inherit" size="small">
                                {o.existingGroup.joinable ? t('create.joinIt') : t('create.viewIt')}
                              </Button>
                            }
                          >
                            {o.existingGroup.joinable ? t('create.existingOpen', { spots: f.spots(o.existingGroup.remainingQuantity) }) : t('create.existingBusy')}
                          </Alert>
                        )}
                      </Box>
                    </Stack>
                  </Box>
                );
              })}
            </Stack>
          </Box>
          <Stack direction="row" spacing={1.5}>
            <Button onClick={() => setStep(0)} color="secondary" startIcon={<DirIcon icon={faArrowLeft} />}>
              {t('create.differentLink')}
            </Button>
            <Button variant="contained" size="large" disabled={!chosen || !chosen.eligible || Boolean(chosen.existingGroup)} onClick={() => setStep(2)}>
              {t('create.chooseItems')}
            </Button>
          </Stack>
        </Stack>
      )}

      {step === 2 && deal && chosen && share && (
        <Stack spacing={3}>
          <Box>
            <Typography variant="h4" component="h2">
              {t('create.whatDoYouWant')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {t('create.leaveOne')}
            </Typography>
          </Box>
          <SelectionEditor components={editable} variants={deal.product.variants} value={selection} onChange={setSelection} currency={chosen.offer.currency} maxPerMember={chosen.offer.maxUnitsPerMember} />
          {tooMany && <Alert severity="warning">{t('create.wholeBundle')}</Alert>}

          <TextField select label={t('create.openFor')} value={hours} onChange={(e) => setHours(Number(e.target.value))} sx={{ maxWidth: 320 }} helperText={chosen.offer.endsAt ? t('create.offerEndHelp') : t('create.noFillHelp')}>
            {durationOptions(t, deal.limits.minDurationHours, deal.limits.maxDurationHours).map((d) => (
              <MenuItem key={d.hours} value={d.hours}>
                {d.label}
              </MenuItem>
            ))}
          </TextField>

          <ShareSummary items={share.items} fees={share.fees} feeLines={chosen.offer.memberFees} currency={chosen.offer.currency} quantity={share.quantity} />
          <Stack direction="row" spacing={1.5}>
            <Button onClick={() => setStep(1)} color="secondary" startIcon={<DirIcon icon={faArrowLeft} />}>
              {t('common.back')}
            </Button>
            <Button variant="contained" size="large" disabled={share.quantity === 0 || tooMany} onClick={() => setStep(3)}>
              {t('create.continue')}
            </Button>
          </Stack>
        </Stack>
      )}

      {step === 3 && deal && chosen && share && (
        <Stack spacing={3}>
          <Typography variant="h4" component="h2">
            {t('create.whereTo')}
          </Typography>
          <AddressPicker value={addressId} onChange={setAddressId} />
          <Stack direction="row" spacing={1.5}>
            <Button onClick={() => setStep(2)} color="secondary" startIcon={<DirIcon icon={faArrowLeft} />}>
              {t('common.back')}
            </Button>
            <Button variant="contained" size="large" disabled={!addressId} onClick={() => setStep(4)}>
              {t('create.review')}
            </Button>
          </Stack>
        </Stack>
      )}

      {step === 4 && deal && chosen && share && (
        <Stack spacing={3}>
          <Box sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: { xs: 2, sm: 3 } }}>
            <StoreMark store={deal.store} />
            <Typography variant="h3" component="h2" sx={{ mt: 1 }}>
              <Bdi>{deal.product.title}</Bdi>
            </Typography>
            <Typography color="text.secondary">
              <Bdi>{chosen.offer.title}</Bdi>
            </Typography>
            <Box sx={{ my: 2.5 }}>
              <SpotRail required={required} confirmed={share.quantity} reserved={0} mine={share.quantity} size="md" showLegend />
            </Box>
            <KeyValue label={t('create.yourItems')}>
              <Bdi>{selection.map((l) => `${l.quantity} × ${deal.product.variants.find((v) => v.id === l.variantId)?.title}`).join(t('common.listSeparator'))}</Bdi>
            </KeyValue>
            <KeyValue label={t('create.othersNeed')}>{f.items(required - share.quantity)}</KeyValue>
            <KeyValue label={t('create.openForLabel')}>{durationOptions(t, 1, 10000).find((d) => d.hours === hours)?.label}</KeyValue>
            <KeyValue label={t('create.shipToLabel')}>{address ? <Bdi>{`${address.recipientName}${t('common.listSeparator')}${formatAddress(t, address)}`}</Bdi> : ''}</KeyValue>
          </Box>
          <ShareSummary items={share.items} fees={share.fees} feeLines={chosen.offer.memberFees} currency={chosen.offer.currency} quantity={share.quantity} title={t('create.youllPay')} />
          <Typography variant="body2" color="text.secondary">
            {t('create.notChargedNow', { store: deal.store.name })}
          </Typography>
          <FormControlLabel control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} />} label={t('create.consent', { store: deal.store.name })} />
          {!online && <Alert severity="info">{t('offline.actionDisabled')}</Alert>}
          {publishError?.code === 'ACTIVE_GROUP_EXISTS' && conflictGroupId && (
            <Alert severity="info" action={<Button component={RouterLink} to={`/groups/${conflictGroupId}?join=1`} color="inherit" size="small">{t('create.openIt')}</Button>}>
              {t('create.justStarted')}
            </Alert>
          )}
          {publishError?.code === 'OFFER_CHANGED' && (
            <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => resolve.mutate(deal.canonicalUrl)}>{t('create.reloadOffer')}</Button>}>
              {errorText(t, publishError)}
            </Alert>
          )}
          {publishError?.code === 'STORE_NOT_SUPPORTED' && <UnsupportedStore message={errorText(t, publishError)} />}
          {publishError && !['ACTIVE_GROUP_EXISTS', 'OFFER_CHANGED', 'STORE_NOT_SUPPORTED'].includes(publishError.code) && <Alert severity="error">{errorText(t, publishError)}</Alert>}
          <Stack direction="row" spacing={1.5}>
            <Button onClick={() => setStep(3)} color="secondary" startIcon={<DirIcon icon={faArrowLeft} />} disabled={publish.isPending}>
              {t('common.back')}
            </Button>
            <Button variant="contained" size="large" disabled={!consent || publish.isPending || !online} onClick={() => publish.mutate()}>
              {publish.isPending ? t('create.publishing') : t('create.publish')}
            </Button>
          </Stack>
        </Stack>
      )}
    </Box>
  );
}
