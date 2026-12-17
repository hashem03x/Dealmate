import { Alert, Box, Button, CircularProgress, Link, Stack, TextField, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Navigate, Link as RouterLink, useLocation, useNavigate, useSearchParams } from 'react-router';
import { errorText, fieldErrors } from '../../i18n/errors';
import { api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { Me } from '../../types';
import { useAuth } from './AuthContext';

/** Link to the privacy policy from a form: opens in a new tab so nothing typed is lost. Trans fills in the text. */
export function PrivacyLink({ children }: { children?: ReactNode }) {
  return (
    <Link component={RouterLink} to="/privacy" target="_blank" rel="noopener" sx={{ fontWeight: 600 }}>
      {children}
    </Link>
  );
}

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <Box sx={{ maxWidth: 440, mx: 'auto', py: { xs: 2, md: 6 } }}>
      <Typography variant="h2" component="h1">
        {title}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>
        {subtitle}
      </Typography>
      <Box sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: { xs: 2.5, sm: 3.5 } }}>{children}</Box>
    </Box>
  );
}

/** Email/phone/password inputs are always left-to-right, whatever the interface language. */
const ltrInput = { htmlInput: { dir: 'ltr' } } as const;

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready)
    return (
      <Box sx={{ py: 8, display: 'grid', placeItems: 'center' }}>
        <CircularProgress />
      </Box>
    );
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { t } = useTranslation();
  return <RequireAuth>{user?.role === 'admin' ? children : <Alert severity="warning">{t('auth.adminOnly')}</Alert>}</RequireAuth>;
}

export function LoginPage() {
  const { t } = useTranslation();
  const { signIn, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const m = useMutation({ mutationFn: () => signIn(email, password), onSuccess: (me) => navigate(me.role === 'merchant' && from === '/' ? '/merchant' : from, { replace: true }) });

  if (user && !m.isSuccess) return <Navigate to={from} replace />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate();
  };
  return (
    <AuthShell title={t('auth.welcomeBack')} subtitle={t('auth.signInSubtitle')}>
      <Stack component="form" spacing={2.25} onSubmit={submit} noValidate>
        {m.error && <Alert severity="error">{errorText(t, m.error)}</Alert>}
        <TextField label={t('auth.email')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required fullWidth autoFocus slotProps={ltrInput} />
        <TextField label={t('auth.password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required fullWidth slotProps={ltrInput} />
        <Button type="submit" variant="contained" size="large" disabled={m.isPending || !email || !password}>
          {m.isPending ? t('auth.signingIn') : t('nav.signIn')}
        </Button>
        <Link component={RouterLink} to="/forgot-password" variant="body2">
          {t('auth.forgot')}
        </Link>
        <Typography variant="body2" color="text.secondary">
          {t('auth.newHere')}{' '}
          <Link component={RouterLink} to="/register" state={location.state} sx={{ fontWeight: 600 }}>
            {t('auth.createAnAccount')}
          </Link>
        </Typography>
      </Stack>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { t } = useTranslation();
  const { register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  const [form, setForm] = useState({ displayName: '', email: '', phone: '', password: '' });
  const m = useMutation({
    mutationFn: () => register({ ...form, phone: form.phone || undefined }),
    onSuccess: () => navigate(from === '/' ? '/profile?welcome=1' : from, { replace: true }),
  });
  const errs = fieldErrors(t, m.error);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <AuthShell title={t('auth.createTitle')} subtitle={t('auth.createSubtitle')}>
      <Stack
        component="form"
        spacing={2.25}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        {m.error && !Object.keys(errs).length && <Alert severity="error">{errorText(t, m.error)}</Alert>}
        <TextField label={t('auth.fullName')} autoComplete="name" value={form.displayName} onChange={set('displayName')} error={!!errs.displayName} helperText={errs.displayName ?? t('auth.fullNameHelp')} required fullWidth autoFocus />
        <TextField label={t('auth.email')} type="email" autoComplete="email" value={form.email} onChange={set('email')} error={!!errs.email} helperText={errs.email} required fullWidth slotProps={ltrInput} />
        <TextField label={t('auth.mobileOptional')} type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} error={!!errs.phone} helperText={errs.phone} fullWidth slotProps={ltrInput} />
        <TextField label={t('auth.password')} type="password" autoComplete="new-password" value={form.password} onChange={set('password')} error={!!errs.password} helperText={errs.password ?? t('auth.passwordHelp')} required fullWidth slotProps={ltrInput} />
        <Typography variant="body2" color="text.secondary">
          <Trans i18nKey="auth.privacyNotice" components={{ privacy: <PrivacyLink /> }} />
        </Typography>
        <Button type="submit" variant="contained" size="large" disabled={m.isPending}>
          {m.isPending ? t('auth.creating') : t('nav.createAccount')}
        </Button>
        <Typography variant="body2" color="text.secondary">
          {t('auth.haveAccount')}{' '}
          <Link component={RouterLink} to="/login" state={location.state} sx={{ fontWeight: 600 }}>
            {t('nav.signIn')}
          </Link>
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t('merchantCta.short')}{' '}
          <Link component={RouterLink} to="/merchant/register" sx={{ fontWeight: 600 }}>
            {t('merchantCta.action')}
          </Link>
        </Typography>
      </Stack>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const m = useMutation({ mutationFn: () => api('/auth/password/forgot', { body: { email } }) });
  return (
    <AuthShell title={t('auth.forgotTitle')} subtitle={t('auth.forgotSubtitle')}>
      {m.isSuccess ? (
        <Stack spacing={2}>
          <Alert severity="success">{t('auth.forgotSent')}</Alert>
          <Button component={RouterLink} to="/login" variant="outlined" color="secondary">
            {t('nav.signIn')}
          </Button>
        </Stack>
      ) : (
        <Stack
          component="form"
          spacing={2.25}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          {m.error && <Alert severity="error">{errorText(t, m.error)}</Alert>}
          <TextField label={t('auth.email')} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required fullWidth autoFocus slotProps={ltrInput} />
          <Button type="submit" variant="contained" size="large" disabled={!email || m.isPending}>
            {m.isPending ? t('auth.sendingLink') : t('auth.sendLink')}
          </Button>
        </Stack>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const m = useMutation({ mutationFn: () => api('/auth/password/reset', { body: { token, password } }) });
  const errs = fieldErrors(t, m.error);
  return (
    <AuthShell title={t('auth.resetTitle')} subtitle={t('auth.resetSubtitle')}>
      {!token ? (
        <Alert severity="info">{t('auth.resetMissing')}</Alert>
      ) : m.isSuccess ? (
        <Stack spacing={2}>
          <Alert severity="success">{t('auth.resetDone')}</Alert>
          <Button component={RouterLink} to="/login" variant="contained">
            {t('nav.signIn')}
          </Button>
        </Stack>
      ) : (
        <Stack
          component="form"
          spacing={2.25}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          {m.error && !Object.keys(errs).length && <Alert severity="error">{errorText(t, m.error)}</Alert>}
          <TextField label={t('auth.newPassword')} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={!!errs.password} helperText={errs.password ?? t('auth.passwordHelp')} required fullWidth autoFocus slotProps={ltrInput} />
          <Button type="submit" variant="contained" size="large" disabled={!password || m.isPending}>
            {m.isPending ? t('auth.resetting') : t('auth.resetButton')}
          </Button>
        </Stack>
      )}
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const { setUser, user } = useAuth();
  const m = useMutation({
    mutationFn: () => api<{ user: Me }>('/auth/verify-email', { body: { token: params.get('token') ?? '' } }),
    onSuccess: (r) => user && setUser(r.user),
  });
  const { mutate } = m;
  useEffect(() => {
    if (params.get('token')) mutate();
  }, [params, mutate]);

  return (
    <AuthShell title={t('auth.verifyTitle')} subtitle={t('auth.verifySubtitle')}>
      {m.isPending && <CircularProgress />}
      {m.isSuccess && (
        <Stack spacing={2}>
          <Alert severity="success">{t('auth.verified')}</Alert>
          <Button component={RouterLink} to="/discover" variant="contained">
            {t('auth.discoverGroups')}
          </Button>
        </Stack>
      )}
      {m.isError && <Alert severity="error">{errorText(t, m.error)}</Alert>}
      {!params.get('token') && <Alert severity="info">{t('auth.verifyOpenLink')}</Alert>}
    </AuthShell>
  );
}
