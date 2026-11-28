import { faPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Radio,
  Skeleton,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorText, fieldErrors } from '../i18n/errors';
import { api } from '../services/api';
import { tokens } from '../theme/theme';
import type { Address } from '../types';
import { COUNTRIES, EG_GOVERNORATES, formatAddress, useAddresses } from './addressUtils';
import { Bdi } from './common';

const empty = {
  label: '',
  recipientName: '',
  phone: '',
  line1: '',
  line2: '',
  building: '',
  floor: '',
  apartment: '',
  landmark: '',
  deliveryNotes: '',
  city: '',
  region: '',
  regionCode: '',
  postalCode: '',
  countryCode: 'EG',
  isDefault: false,
};
type Form = typeof empty;

export function AddressDialog({ open, onClose, initial, onSaved }: { open: boolean; onClose: () => void; initial?: Address | null; onSaved?: (a: Address) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() =>
    initial ? { ...empty, ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ''])), isDefault: initial.isDefault } : empty,
  );
  const egypt = form.countryCode === 'EG';
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const m = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { ...form };
      delete body.id;
      if (egypt) {
        delete body.region; // derived from the governorate on the server
        delete body.line2; // building / floor / apartment replace the free-form second line
      } else delete body.regionCode;
      for (const k of Object.keys(body)) if (body[k] === '') delete body[k];
      return initial ? api<{ address: Address }>(`/me/addresses/${initial.id}`, { method: 'PUT', body }) : api<{ address: Address }>('/me/addresses', { body });
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['addresses'] });
      onSaved?.(r.address);
      onClose();
    },
  });
  const errs = fieldErrors(t, m.error);
  const field = (k: keyof Form, label: string, props: Record<string, unknown> = {}) => (
    <TextField label={label} value={form[k] as string} onChange={(e) => setForm({ ...form, [k]: e.target.value })} error={!!errs[k]} helperText={errs[k]} fullWidth {...props} />
  );

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" fullScreen={phone}>
      <DialogTitle>{initial ? t('address.editTitle') : t('address.addTitle')}</DialogTitle>
      <DialogContent>
        <Stack
          component="form"
          id="address-form"
          spacing={2}
          sx={{ pt: 1 }}
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <Typography variant="body2" color="text.secondary">
            {t('address.privacy')}
          </Typography>
          {m.error && !Object.keys(errs).length && <Alert severity="error">{errorText(t, m.error)}</Alert>}
          {field('recipientName', t('address.recipient'), { required: true, autoComplete: 'name' })}
          {field('phone', t('address.mobile'), {
            required: true,
            type: 'tel',
            autoComplete: 'tel',
            placeholder: egypt ? '01X XXXX XXXX' : undefined,
            helperText: errs.phone ?? (egypt ? t('address.phoneHint') : undefined),
            slotProps: { htmlInput: { dir: 'ltr', inputMode: 'tel', maxLength: 20 } },
          })}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label={t('address.country')} value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value, regionCode: '' })} fullWidth>
              {COUNTRIES.map((code) => (
                <MenuItem key={code} value={code}>
                  {t(`countries.${code}`)}
                </MenuItem>
              ))}
            </TextField>
            {egypt ? (
              <TextField select required label={t('address.governorate')} value={form.regionCode} onChange={(e) => setForm({ ...form, regionCode: e.target.value })} error={!!errs.regionCode} helperText={errs.regionCode} fullWidth>
                {EG_GOVERNORATES.map((code) => (
                  <MenuItem key={code} value={code}>
                    {t(`governorates.${code}`)}
                  </MenuItem>
                ))}
              </TextField>
            ) : (
              field('region', t('address.region'), { autoComplete: 'address-level1' })
            )}
          </Stack>
          {field('city', t('address.city'), { required: true, autoComplete: 'address-level2', placeholder: egypt ? t('address.cityPlaceholder') : undefined })}
          {field('line1', t('address.line1'), { required: true, autoComplete: 'address-line1' })}
          {egypt ? (
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1.5 }}>
              {field('building', t('address.building'), { slotProps: { htmlInput: { maxLength: 40 } } })}
              {field('floor', t('address.floor'), { slotProps: { htmlInput: { maxLength: 20 } } })}
              {field('apartment', t('address.apartment'), { slotProps: { htmlInput: { maxLength: 20 } } })}
            </Box>
          ) : (
            field('line2', t('address.line2'), { autoComplete: 'address-line2' })
          )}
          {field('landmark', t('address.landmark'), { placeholder: t('address.landmarkPlaceholder'), slotProps: { htmlInput: { maxLength: 120 } } })}
          {field('deliveryNotes', t('address.deliveryNotes'), { placeholder: t('address.deliveryNotesPlaceholder'), multiline: true, minRows: 2, slotProps: { htmlInput: { maxLength: 300 } } })}
          {!egypt && field('postalCode', t('address.postal'), { autoComplete: 'postal-code', slotProps: { htmlInput: { dir: 'ltr' } } })}
          {field('label', t('address.label'), { placeholder: t('address.labelPlaceholder') })}
          <FormControlLabel control={<Checkbox checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />} label={t('address.makeDefault')} />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pt: 1.5, pb: phone ? 'calc(16px + env(safe-area-inset-bottom))' : 2.5, borderTop: phone ? `1px solid ${tokens.line}` : 'none' }}>
        <Button onClick={onClose} color="secondary">
          {t('common.cancel')}
        </Button>
        <Button type="submit" form="address-form" variant="contained" disabled={m.isPending}>
          {m.isPending ? t('common.saving') : t('address.save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Radio list of saved addresses with an inline "add" action. Preselects the default address. */
export function AddressPicker({ value, onChange }: { value: string | null; onChange: (id: string) => void }) {
  const { t } = useTranslation();
  const q = useAddresses();
  const [adding, setAdding] = useState(false);
  const list = q.data ?? [];
  useEffect(() => {
    if (!value && q.data?.length) onChange((q.data.find((a) => a.isDefault) ?? q.data[0]).id);
  }, [value, q.data, onChange]);

  if (q.isPending) return <Skeleton variant="rounded" height={72} />;
  return (
    <Stack spacing={1.25} role="radiogroup" aria-label={t('address.radioLabel')}>
      {list.map((a) => {
        const selected = value === a.id;
        return (
          <Box
            key={a.id}
            component="label"
            sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', p: 1.5, borderRadius: `${tokens.radius.md}px`, cursor: 'pointer', border: `1.5px solid ${selected ? tokens.teal : tokens.line}`, bgcolor: selected ? tokens.tealTint : 'background.paper' }}
          >
            <Radio checked={selected} onChange={() => onChange(a.id)} value={a.id} sx={{ p: 0.5 }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600 }}>
                <Bdi>{a.recipientName}</Bdi>
                {a.label && (
                  <Typography component="span" variant="body2" color="text.secondary">
                    {' ('}
                    <Bdi>{a.label}</Bdi>
                    {')'}
                  </Typography>
                )}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                <Bdi>{formatAddress(t, a)}</Bdi>
              </Typography>
            </Box>
          </Box>
        );
      })}
      {list.length === 0 && <Typography color="text.secondary">{t('address.emptyHint')}</Typography>}
      <Box>
        <Button startIcon={<FontAwesomeIcon icon={faPlus} />} onClick={() => setAdding(true)} variant={list.length ? 'text' : 'outlined'}>
          {t('address.add')}
        </Button>
      </Box>
      {adding && <AddressDialog open onClose={() => setAdding(false)} onSaved={(a) => onChange(a.id)} />}
    </Stack>
  );
}
