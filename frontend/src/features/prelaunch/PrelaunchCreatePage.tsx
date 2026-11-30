import { faArrowLeft, faLink, faPlus, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Box, Button, Checkbox, CircularProgress, FormControlLabel, IconButton, InputAdornment, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router';
import { Bdi, DirIcon, KeyValue } from '../../components/common';
import { errorText } from '../../i18n/errors';
import { useFormat } from '../../i18n/format';
import { ApiError, api, newIdempotencyKey } from '../../services/api';
import { useOnline } from '../../pwa/pwa';
import { tokens } from '../../theme/theme';
import type { DraftLine, PrelaunchDetail, PrelaunchPreview, ProductOption } from './prelaunch';
import { blankLine, ExternalStoreMark, LinesEditor, linesComplete, linesPayload, PrelaunchBadge, PrelaunchNotice } from './PrelaunchUi';

const DURATIONS = [3, 7, 14, 21, 30, 45, 60, 90];

interface OptionDraft {
  name: string;
  values: string;
}

/** Product details as unverified, editable suggestions (only for a product nobody submitted yet). */
function DetailsForm({ value, onChange, extracted }: { value: Details; onChange: (d: Details) => void; extracted: boolean }) {
  const { t } = useTranslation();
  const set = (patch: Partial<Details>) => onChange({ ...value, ...patch });
  return (
    <Stack spacing={2}>
      <Alert severity="info" sx={{ bgcolor: '#EEF1F6', color: tokens.ink }}>
        {extracted ? t('prelaunch.create.extractedHelp') : t('prelaunch.create.manualHelp')}
      </Alert>
      <TextField label={t('prelaunch.create.name')} value={value.title} onChange={(e) => set({ title: e.target.value })} required slotProps={{ htmlInput: { maxLength: 200 } }} />
      <TextField label={t('prelaunch.create.image')} value={value.imageUrl} onChange={(e) => set({ imageUrl: e.target.value })} placeholder="https://…" helperText={t('prelaunch.create.imageHelp')} slotProps={{ htmlInput: { maxLength: 1000, dir: 'ltr', inputMode: 'url' } }} />
      {value.imageUrl.startsWith('https://') && (
        <Box component="img" src={value.imageUrl} alt="" referrerPolicy="no-referrer" sx={{ width: 120, height: 120, objectFit: 'cover', borderRadius: `${tokens.radius.md}px`, bgcolor: '#E8EBE6' }} />
      )}
      <TextField label={t('prelaunch.create.description')} value={value.description} onChange={(e) => set({ description: e.target.value })} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
      <Stack direction="row" spacing={1.5}>
        <TextField
          label={t('prelaunch.create.price')}
          value={value.price}
          onChange={(e) => set({ price: e.target.value.replace(/[^\d.]/g, '') })}
          helperText={t('prelaunch.create.priceHelp')}
          sx={{ flexGrow: 1 }}
          slotProps={{ htmlInput: { inputMode: 'decimal', dir: 'ltr', maxLength: 12 } }}
        />
        <TextField select label={t('prelaunch.create.currency')} value={value.currency} onChange={(e) => set({ currency: e.target.value })} sx={{ width: 110 }}>
          {['EGP', 'USD', 'EUR', 'SAR', 'AED', 'GBP'].map((c) => (
            <MenuItem key={c} value={c}>
              {c}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <Box>
        <Typography variant="h5" component="h3" sx={{ mb: 0.5 }}>
          {t('prelaunch.create.options')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('prelaunch.create.optionsHelp')}
        </Typography>
        <Stack spacing={1.5}>
          {value.options.map((o, i) => (
            <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField size="small" label={t('prelaunch.create.optionName')} placeholder={t('prelaunch.create.optionNameExample')} value={o.name} onChange={(e) => set({ options: value.options.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} slotProps={{ htmlInput: { maxLength: 30 } }} />
              <TextField size="small" label={t('prelaunch.create.optionValues')} placeholder={t('prelaunch.create.optionValuesExample')} value={o.values} onChange={(e) => set({ options: value.options.map((x, j) => (j === i ? { ...x, values: e.target.value } : x)) })} sx={{ flexGrow: 1 }} />
              <IconButton aria-label={t('prelaunch.removeLine')} onClick={() => set({ options: value.options.filter((_, j) => j !== i) })}>
                <FontAwesomeIcon icon={faTrashCan} />
              </IconButton>
            </Stack>
          ))}
          {value.options.length < 3 && (
            <Box>
              <Button size="small" color="secondary" startIcon={<FontAwesomeIcon icon={faPlus} />} onClick={() => set({ options: [...value.options, { name: '', values: '' }] })}>
                {t('prelaunch.create.addOption')}
              </Button>
            </Box>
          )}
        </Stack>
      </Box>
      <TextField label={t('prelaunch.create.notes')} value={value.notes} onChange={(e) => set({ notes: e.target.value })} helperText={t('prelaunch.create.notesHelp')} slotProps={{ htmlInput: { maxLength: 500 } }} />
    </Stack>
  );
}

interface Details {
  title: string;
  imageUrl: string;
  description: string;
  price: string;
  currency: string;
  options: OptionDraft[];
  notes: string;
}

const parseOptions = (drafts: OptionDraft[]): ProductOption[] =>
  drafts
    .map((o) => ({ name: o.name.trim(), values: [...new Set(o.values.split(/[,،]/).map((v) => v.trim()).filter(Boolean))] }))
    .filter((o) => o.name && o.values.length);

export function PrelaunchCreatePage() {
  const { t } = useTranslation();
  const f = useFormat();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const online = useOnline();
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState(params.get('url') ?? '');
  const [preview, setPreview] = useState<PrelaunchPreview | null>(null);
  const [details, setDetails] = useState<Details>({ title: '', imageUrl: '', description: '', price: '', currency: 'EGP', options: [], notes: '' });
  const [lines, setLines] = useState<DraftLine[]>([{ options: {}, quantity: 1 }]);
  const [target, setTarget] = useState(10);
  const [days, setDays] = useState(14);
  const [note, setNote] = useState('');
  const [consent, setConsent] = useState(false);
  const idemKey = useRef(newIdempotencyKey());

  const check = useMutation({
    mutationFn: (u: string) => api<PrelaunchPreview>('/prelaunch/preview', { body: { url: u } }),
    onSuccess: (p) => {
      setPreview(p);
      const s = p.suggested;
      setDetails({
        title: s?.title ?? '',
        imageUrl: s?.imageUrl ?? '',
        description: s?.description ?? '',
        price: s?.expectedPrice ? String(s.expectedPrice.amount / 100) : '',
        currency: s?.expectedPrice?.currency ?? 'EGP',
        options: [],
        notes: '',
      });
      setLines([blankLine(p.product?.options ?? [])]);
      setDays(Math.min(14, p.limits.maxDurationDays));
      if (!(p.existingGroup?.joinable ?? false)) setStep(1);
    },
  });

  const options = preview?.product ? preview.product.options : parseOptions(details.options);
  const quantity = lines.reduce((s, l) => s + l.quantity, 0);
  const limits = preview?.limits;
  const priceMinor = details.price ? Math.round(Number(details.price) * 100) : null;
  const detailsOk = Boolean(preview?.product) || details.title.trim().length >= 2;
  const requestOk = linesComplete(options, lines) && limits && target > quantity && target >= limits.minTarget && target <= limits.maxTarget;

  const create = useMutation({
    mutationFn: () =>
      api<PrelaunchDetail>('/prelaunch/groups', {
        idempotencyKey: idemKey.current,
        body: {
          url: preview!.canonicalUrl,
          product: preview!.product
            ? undefined
            : {
                title: details.title.trim(),
                imageUrl: details.imageUrl.trim() || undefined,
                description: details.description.trim() || undefined,
                expectedPrice: priceMinor && priceMinor > 0 ? { amount: priceMinor, currency: details.currency } : undefined,
                options: parseOptions(details.options),
                notes: details.notes.trim() || undefined,
              },
          targetQuantity: target,
          durationDays: days,
          lines: linesPayload(options, lines),
          note: note.trim() || undefined,
        },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['my-groups'] });
      qc.invalidateQueries({ queryKey: ['prelaunch'] });
      navigate(`/prelaunch/${r.group.id}`, { replace: true, state: { created: true } });
    },
    onError: () => {
      idemKey.current = newIdempotencyKey();
    },
  });

  const checkError = check.error instanceof ApiError ? check.error : null;
  const createError = create.error instanceof ApiError ? create.error : null;
  const conflictId = (createError?.details?.group as { id: string } | undefined)?.id;

  return (
    <Box sx={{ maxWidth: 760 }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 1 }}>
        <PrelaunchBadge />
      </Stack>
      <Typography variant="h2" component="h1">
        {t('prelaunch.create.title')}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.75, mb: 3 }}>
        {t('prelaunch.create.subtitle')}
      </Typography>

      {step === 0 && (
        <Stack
          component="form"
          spacing={2}
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) check.mutate(url.trim());
          }}
        >
          <TextField
            label={t('create.productLink')}
            placeholder="https://store.example/products/…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            fullWidth
            autoFocus
            error={checkError?.code === 'INVALID_URL'}
            helperText={checkError?.code === 'INVALID_URL' ? errorText(t, checkError) : t('prelaunch.create.linkHelp')}
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><FontAwesomeIcon icon={faLink} style={{ color: tokens.inkSubtle }} /></InputAdornment> }, htmlInput: { inputMode: 'url', maxLength: 2048, dir: 'ltr' } }}
          />
          {checkError?.code === 'PARTNER_STORE' && (
            <Alert severity="success" action={<Button component={RouterLink} to={`/start?url=${encodeURIComponent(url.trim())}`} color="inherit" size="small">{t('prelaunch.create.useRegular')}</Button>}>
              {errorText(t, checkError)}
            </Alert>
          )}
          {checkError && !['INVALID_URL', 'PARTNER_STORE'].includes(checkError.code) && <Alert severity="warning">{errorText(t, checkError)}</Alert>}
          {preview?.existingGroup?.joinable && (
            <Alert severity="info" action={<Button component={RouterLink} to={`/prelaunch/${preview.existingGroup.id}?join=1`} color="inherit" size="small">{t('create.joinIt')}</Button>}>
              {t('prelaunch.create.existing', { remaining: preview.existingGroup.remainingQuantity })}
            </Alert>
          )}
          <Box>
            <Button type="submit" variant="contained" size="large" disabled={!url.trim() || check.isPending || !online} startIcon={check.isPending ? <CircularProgress size={16} color="inherit" /> : undefined}>
              {check.isPending ? t('create.checking') : t('create.check')}
            </Button>
          </Box>
        </Stack>
      )}

      {step === 1 && preview && limits && (
        <Stack spacing={3}>
          <PrelaunchNotice store={preview.store} />
          <ExternalStoreMark store={preview.store} />
          {preview.suggestedUrl && (
            <Alert severity="info" action={<Button color="inherit" size="small" onClick={() => { setUrl(preview.suggestedUrl!); setStep(0); check.mutate(preview.suggestedUrl!); }}>{t('prelaunch.create.useLink')}</Button>}>
              {t('prelaunch.create.redirected')} <Bdi>{preview.suggestedUrl}</Bdi>
            </Alert>
          )}

          {preview.product ? (
            <Box sx={{ display: 'grid', gridTemplateColumns: '96px minmax(0,1fr)', gap: 2 }}>
              <Box sx={{ aspectRatio: '1', bgcolor: '#E8EBE6', borderRadius: `${tokens.radius.lg}px`, overflow: 'hidden' }}>
                {preview.product.imageUrl && <Box component="img" src={preview.product.imageUrl} alt="" referrerPolicy="no-referrer" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="h4" component="h2">
                  <Bdi>{preview.product.title}</Bdi>
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {preview.product.detailsReviewed ? t('prelaunch.detailsReviewed') : t('prelaunch.detailsUnverified')}
                </Typography>
              </Box>
            </Box>
          ) : (
            <DetailsForm value={details} onChange={setDetails} extracted={preview.extraction === 'EXTRACTED'} />
          )}

          <Box>
            <Typography variant="h4" component="h2" sx={{ mb: 1.5 }}>
              {t('prelaunch.create.yourRequest')}
            </Typography>
            <LinesEditor options={options} value={lines.map((l) => ({ ...l, options: Object.fromEntries(options.map((o) => [o.name, l.options[o.name] ?? ''])) }))} onChange={setLines} max={limits.maxUnitsPerMember} />
          </Box>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              type="number"
              label={t('prelaunch.create.target')}
              value={target}
              onChange={(e) => setTarget(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              helperText={target <= quantity ? t('prelaunch.create.targetTooLow') : t('prelaunch.create.targetHelp', { max: limits.maxTarget })}
              error={target <= quantity || target > limits.maxTarget}
              slotProps={{ htmlInput: { min: limits.minTarget, max: limits.maxTarget, inputMode: 'numeric' } }}
              sx={{ maxWidth: 260 }}
            />
            <TextField select label={t('create.openFor')} value={days} onChange={(e) => setDays(Number(e.target.value))} sx={{ maxWidth: 220 }}>
              {DURATIONS.filter((d) => d >= limits.minDurationDays && d <= limits.maxDurationDays).map((d) => (
                <MenuItem key={d} value={d}>
                  {t('create.days', { count: d })}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <TextField label={t('prelaunch.noteLabel')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />

          <Stack direction="row" spacing={1.5}>
            <Button onClick={() => setStep(0)} color="secondary" startIcon={<DirIcon icon={faArrowLeft} />}>
              {t('create.differentLink')}
            </Button>
            <Button variant="contained" size="large" disabled={!detailsOk || !requestOk} onClick={() => setStep(2)}>
              {t('create.review')}
            </Button>
          </Stack>
        </Stack>
      )}

      {step === 2 && preview && limits && (
        <Stack spacing={3}>
          <Box sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: { xs: 2, sm: 3 } }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
              <ExternalStoreMark store={preview.store} />
              <PrelaunchBadge size="sm" />
            </Stack>
            <Typography variant="h3" component="h2">
              <Bdi>{preview.product?.title ?? details.title}</Bdi>
            </Typography>
            <Box sx={{ mt: 2 }}>
              <KeyValue label={t('prelaunch.create.yourRequest')}>
                <Bdi>{lines.map((l) => `${l.quantity} × ${options.map((o) => l.options[o.name]).join(' / ') || t('prelaunch.anyVariant')}`).join(t('common.listSeparator'))}</Bdi>
              </KeyValue>
              <KeyValue label={t('prelaunch.create.target')}>{f.items(target)}</KeyValue>
              <KeyValue label={t('create.openForLabel')}>{t('create.days', { count: days })}</KeyValue>
              {!preview.product && priceMinor ? <KeyValue label={t('prelaunch.expectedPrice')}>{`${f.money(priceMinor, details.currency)} · ${t('prelaunch.unverified')}`}</KeyValue> : null}
            </Box>
          </Box>
          <PrelaunchNotice store={preview.store} />
          <FormControlLabel control={<Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} />} label={t('prelaunch.create.consent')} />
          {!online && <Alert severity="info">{t('offline.actionDisabled')}</Alert>}
          {createError?.code === 'ACTIVE_GROUP_EXISTS' && conflictId && (
            <Alert severity="info" action={<Button component={RouterLink} to={`/prelaunch/${conflictId}?join=1`} color="inherit" size="small">{t('create.openIt')}</Button>}>
              {t('create.justStarted')}
            </Alert>
          )}
          {createError && createError.code !== 'ACTIVE_GROUP_EXISTS' && <Alert severity="error">{errorText(t, createError)}</Alert>}
          <Stack direction="row" spacing={1.5}>
            <Button onClick={() => setStep(1)} color="secondary" startIcon={<DirIcon icon={faArrowLeft} />} disabled={create.isPending}>
              {t('common.back')}
            </Button>
            <Button variant="contained" size="large" disabled={!consent || create.isPending || !online} onClick={() => create.mutate()}>
              {create.isPending ? t('create.publishing') : t('prelaunch.create.publish')}
            </Button>
          </Stack>
        </Stack>
      )}
    </Box>
  );
}
