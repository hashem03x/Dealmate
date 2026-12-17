import { faStore } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  FormHelperText,
  Link,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Navigate, Link as RouterLink, useNavigate } from 'react-router';
import { errorText, fieldErrors } from '../../i18n/errors';
import { useLocale } from '../../i18n/LocaleProvider';
import { tokens } from '../../theme/theme';
import { useAuth, type MerchantSignup } from '../auth/AuthContext';
import { PrivacyLink } from '../auth/AuthPages';
import { COUNTRIES, countryName } from './merchant';

const ltrInput = { htmlInput: { dir: 'ltr' } } as const;

/** "Are you a store owner?" call to action, shown on public pages. */
export function MerchantCta({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <Box
      component="section"
      aria-labelledby="merchant-cta-title"
      sx={{
        my: compact ? 3 : 6,
        p: { xs: 2.5, sm: compact ? 3 : 4 },
        borderRadius: `${tokens.radius.xl}px`,
        bgcolor: tokens.ink,
        color: '#fff',
        display: 'flex',
        flexDirection: { xs: 'column', md: 'row' },
        gap: 3,
        alignItems: { md: 'center' },
        justifyContent: 'space-between',
        backgroundImage: `radial-gradient(circle at 100% 0%, rgba(233,162,59,.22), transparent 45%)`,
      }}
    >
      <Stack direction="row" spacing={2} sx={{ alignItems: 'flex-start', minWidth: 0 }}>
        <Box sx={{ width: 44, height: 44, borderRadius: '12px', bgcolor: 'rgba(255,255,255,.1)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <FontAwesomeIcon icon={faStore} style={{ color: tokens.saffron, fontSize: 20 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography id="merchant-cta-title" variant="h3" component="h2" sx={{ color: '#fff' }}>
            {t('merchantCta.title')}
          </Typography>
          <Typography sx={{ mt: 0.75, color: 'rgba(255,255,255,.78)', maxWidth: 620 }}>{t('merchantCta.body')}</Typography>
        </Box>
      </Stack>
      <Button component={RouterLink} to="/merchant/register" variant="contained" color="warning" size="large" sx={{ flexShrink: 0, color: tokens.ink, fontWeight: 700 }}>
        {t('merchantCta.action')}
      </Button>
    </Box>
  );
}

export function MerchantSignupPage() {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { registerMerchant, user } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState<MerchantSignup>({
    displayName: '',
    email: '',
    phone: '',
    password: '',
    storeName: '',
    platform: 'shopify',
    websiteUrl: 'https://',
    country: 'EG',
    acceptTerms: false,
  });
  const m = useMutation({ mutationFn: () => registerMerchant(form), onSuccess: () => navigate('/merchant/integration', { replace: true }) });
  const errs = fieldErrors(t, m.error);
  const set = (k: keyof MerchantSignup) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  // Already signed in → the portal. Not while this form's own signup is finishing: `user` is set before the
  // mutation reports success, and onSuccess sends the new merchant to connect their store.
  if (user && !m.isPending && !m.isSuccess) return <Navigate to={user.role === 'merchant' ? '/merchant' : '/'} replace />;

  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1.15fr' }, gap: { xs: 3, md: 6 }, py: { xs: 1, md: 4 }, alignItems: 'start' }}>
      <Box sx={{ position: { md: 'sticky' }, top: { md: 96 } }}>
        <Typography variant="overline" sx={{ color: tokens.tealDark, fontWeight: 700, letterSpacing: '.08em' }}>
          {t('merchantSignup.eyebrow')}
        </Typography>
        <Typography variant="h1" sx={{ mt: 1 }}>
          {t('merchantCta.title')}
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 1.5, fontSize: '1.0625rem' }}>
          {t('merchantCta.body')}
        </Typography>
        <Stack component="ol" spacing={1.5} sx={{ mt: 3, pl: 0, listStyle: 'none' }}>
          {(['step1', 'step2', 'step3'] as const).map((k, i) => (
            <Stack component="li" key={k} direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
              <Box sx={{ width: 28, height: 28, borderRadius: '50%', bgcolor: tokens.tealTint, color: tokens.tealDark, display: 'grid', placeItems: 'center', fontWeight: 700, flexShrink: 0 }} className="tnum">
                {i + 1}
              </Box>
              <Typography sx={{ pt: 0.25 }}>{t(`merchantSignup.${k}`)}</Typography>
            </Stack>
          ))}
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>
          {t('merchantSignup.customerHint')}{' '}
          <Link component={RouterLink} to="/register">
            {t('merchantSignup.customerLink')}
          </Link>
        </Typography>
      </Box>

      <Box sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.xl}px`, p: { xs: 2.5, sm: 4 } }}>
        <Stack
          component="form"
          spacing={2.25}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <Typography variant="h3" component="h2">
            {t('merchantSignup.title')}
          </Typography>
          {m.error && !Object.keys(errs).length && <Alert severity="error">{errorText(t, m.error)}</Alert>}

          <Typography variant="subtitle2" color="text.secondary">
            {t('merchantSignup.ownerSection')}
          </Typography>
          <TextField label={t('merchantSignup.fullName')} autoComplete="name" value={form.displayName} onChange={set('displayName')} error={!!errs.displayName} helperText={errs.displayName} required fullWidth />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={t('merchantSignup.businessEmail')} type="email" autoComplete="email" value={form.email} onChange={set('email')} error={!!errs.email} helperText={errs.email} required fullWidth slotProps={ltrInput} />
            <TextField label={t('merchantSignup.phone')} type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} error={!!errs.phone} helperText={errs.phone} required fullWidth slotProps={ltrInput} />
          </Stack>
          <TextField label={t('auth.password')} type="password" autoComplete="new-password" value={form.password} onChange={set('password')} error={!!errs.password} helperText={errs.password ?? t('auth.passwordHelp')} required fullWidth slotProps={ltrInput} />

          <Typography variant="subtitle2" color="text.secondary" sx={{ pt: 1 }}>
            {t('merchantSignup.storeSection')}
          </Typography>
          <TextField label={t('merchantSignup.storeName')} value={form.storeName} onChange={set('storeName')} error={!!errs.storeName} helperText={errs.storeName} required fullWidth />
          <Box>
            <Typography variant="body2" sx={{ mb: 1, fontWeight: 600 }} id="platform-label">
              {t('merchantSignup.platform')}
            </Typography>
            <ToggleButtonGroup exclusive fullWidth value={form.platform} onChange={(_, v) => v && setForm({ ...form, platform: v })} aria-labelledby="platform-label" color="secondary">
              <ToggleButton value="shopify">Shopify</ToggleButton>
              <ToggleButton value="woocommerce">WooCommerce</ToggleButton>
            </ToggleButtonGroup>
            {errs.platform && <FormHelperText error>{errs.platform}</FormHelperText>}
          </Box>
          <TextField
            label={t('merchantSignup.websiteUrl')}
            type="url"
            value={form.websiteUrl}
            onChange={set('websiteUrl')}
            error={!!errs.websiteUrl}
            helperText={errs.websiteUrl ?? t('merchantSignup.websiteHelp')}
            required
            fullWidth
            slotProps={ltrInput}
          />
          <TextField select label={t('merchantSignup.country')} value={form.country} onChange={set('country')} error={!!errs.country} helperText={errs.country} fullWidth>
            {COUNTRIES.map((c) => (
              <MenuItem key={c} value={c}>
                {countryName(c, lang)}
              </MenuItem>
            ))}
          </TextField>

          <Box>
            <FormControlLabel
              control={<Checkbox checked={form.acceptTerms} onChange={(e) => setForm({ ...form, acceptTerms: e.target.checked })} />}
              label={
                <Typography variant="body2">
                  <Trans i18nKey="merchantSignup.acceptTerms" components={{ privacy: <PrivacyLink /> }} />
                </Typography>
              }
            />
            {errs.acceptTerms && <FormHelperText error>{errs.acceptTerms}</FormHelperText>}
          </Box>

          <Button type="submit" variant="contained" size="large" disabled={m.isPending || !form.acceptTerms}>
            {m.isPending ? t('merchantSignup.creating') : t('merchantSignup.submit')}
          </Button>
          <Typography variant="body2" color="text.secondary">
            {t('auth.haveAccount')}{' '}
            <Link component={RouterLink} to="/login" state={{ from: '/merchant' }} sx={{ fontWeight: 600 }}>
              {t('nav.signIn')}
            </Link>
          </Typography>
        </Stack>
      </Box>
    </Box>
  );
}
