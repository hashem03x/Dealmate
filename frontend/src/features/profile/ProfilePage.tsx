import { faCamera, faPen, faTrash } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Box, Button, Chip, IconButton, Skeleton, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router';
import { AddressDialog } from '../../components/Addresses';
import { formatAddress, useAddresses } from '../../components/addressUtils';
import { Bdi, PageHeader, UserAvatar } from '../../components/common';
import { errorText, fieldErrors } from '../../i18n/errors';
import { useLocale } from '../../i18n/LocaleProvider';
import { api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { Address, Me } from '../../types';
import { InstallSection, PushSection } from '../../pwa/PwaUi';
import { useAuth } from '../auth/AuthContext';

const section = { bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, p: { xs: 2.5, sm: 3 } } as const;

export function ProfilePage() {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { user, setUser, signOut, changeLanguage } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const addresses = useAddresses();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({ displayName: user?.displayName ?? '', phone: user?.phone ?? '' });
  const [editing, setEditing] = useState<Address | null | 'new'>(null);

  const save = useMutation({
    mutationFn: () => api<{ user: Me }>('/me', { method: 'PATCH', body: { displayName: form.displayName, phone: form.phone || null } }),
    onSuccess: (r) => setUser(r.user),
  });
  const avatar = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('avatar', file);
      return api<{ user: Me }>('/me/avatar', { method: 'PUT', formData: fd });
    },
    onSuccess: (r) => setUser(r.user),
  });
  const resend = useMutation({ mutationFn: () => api('/auth/verify-email/resend', { method: 'POST' }) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/me/addresses/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['addresses'] }) });

  if (!user) return null;
  const errs = fieldErrors(t, save.error);

  return (
    <Box sx={{ maxWidth: 760 }}>
      <PageHeader title={t('profile.title')} subtitle={t('profile.subtitle')} />
      {params.get('welcome') && (
        <Alert severity="success" sx={{ mb: 3 }}>
          {t('profile.welcome')}
        </Alert>
      )}
      {!user.emailVerified && (
        <Alert
          severity="info"
          sx={{ mb: 3 }}
          action={
            <Button color="inherit" size="small" onClick={() => resend.mutate()} disabled={resend.isPending || resend.isSuccess}>
              {resend.isSuccess ? t('profile.sent') : t('profile.resend')}
            </Button>
          }
        >
          {t('profile.verifyEmail', { email: user.email })}
        </Alert>
      )}

      <Stack spacing={3}>
        <Box sx={section}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} sx={{ alignItems: { sm: 'flex-start' } }}>
            <Box sx={{ position: 'relative', width: 'fit-content' }}>
              <UserAvatar user={{ name: user.displayName, avatarUrl: user.avatarUrl }} size={88} />
              <IconButton
                aria-label={t('profile.changePhoto')}
                onClick={() => fileRef.current?.click()}
                sx={{ position: 'absolute', right: -4, bottom: -4, bgcolor: tokens.ink, color: '#fff', width: 34, height: 34, '&:hover': { bgcolor: tokens.ink } }}
              >
                <FontAwesomeIcon icon={faCamera} style={{ fontSize: 14 }} />
              </IconButton>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) avatar.mutate(file);
                  e.target.value = '';
                }}
              />
            </Box>
            <Stack
              component="form"
              spacing={2}
              sx={{ flexGrow: 1, minWidth: 0 }}
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate();
              }}
            >
              {avatar.error && <Alert severity="error">{errorText(t, avatar.error)}</Alert>}
              <TextField label={t('profile.fullName')} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} error={!!errs.displayName} helperText={errs.displayName} />
              <TextField label={t('profile.mobile')} type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} error={!!errs.phone} helperText={errs.phone} slotProps={{ htmlInput: { dir: 'ltr' } }} />
              <TextField label={t('profile.email')} value={user.email} disabled helperText={user.emailVerified ? t('profile.confirmed') : t('profile.notConfirmed')} slotProps={{ htmlInput: { dir: 'ltr' } }} />
              <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                <Button type="submit" variant="contained" disabled={save.isPending}>
                  {save.isPending ? t('common.saving') : t('profile.saveChanges')}
                </Button>
                {save.isSuccess && (
                  <Typography variant="body2" color="primary.dark">
                    {t('profile.saved')}
                  </Typography>
                )}
              </Stack>
            </Stack>
          </Stack>
        </Box>

        <Box sx={section}>
          <Typography variant="h4" component="h2">
            {t('profile.language')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('profile.languageHelp')}
          </Typography>
          <ToggleButtonGroup exclusive value={lang} onChange={(_, v) => v && changeLanguage(v)} aria-label={t('profile.language')}>
            <ToggleButton value="ar" lang="ar" sx={{ px: 3 }}>
              العربية
            </ToggleButton>
            <ToggleButton value="en" lang="en" sx={{ px: 3 }}>
              English
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>

        <Box sx={section}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' }, mb: 2 }}>
            <Box>
              <Typography variant="h4" component="h2">
                {t('profile.addresses')}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t('profile.addressesSub')}
              </Typography>
            </Box>
            <Button variant="outlined" color="secondary" onClick={() => setEditing('new')} sx={{ flexShrink: 0 }}>
              {t('profile.addAddress')}
            </Button>
          </Stack>
          {addresses.isPending ? (
            <Skeleton variant="rounded" height={72} />
          ) : addresses.data?.length ? (
            <Stack divider={<Box sx={{ borderTop: `1px solid ${tokens.line}` }} />}>
              {addresses.data.map((a) => {
                const name = a.label ?? t('profile.address');
                return (
                  <Stack key={a.id} direction="row" spacing={2} sx={{ alignItems: 'flex-start', py: 1.5 }}>
                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <Typography sx={{ fontWeight: 600 }}>
                          <Bdi>{a.label ?? a.recipientName}</Bdi>
                        </Typography>
                        {a.isDefault && <Chip size="small" label={t('profile.default')} />}
                      </Stack>
                      <Typography variant="body2" color="text.secondary">
                        <Bdi>{`${a.label ? `${a.recipientName}${t('common.listSeparator')}` : ''}${formatAddress(t, a)}`}</Bdi>
                      </Typography>
                      <Typography variant="body2" color="text.secondary" dir="ltr" sx={{ textAlign: 'start' }}>
                        {a.phone}
                      </Typography>
                    </Box>
                    <IconButton aria-label={t('profile.edit', { label: name })} onClick={() => setEditing(a)}>
                      <FontAwesomeIcon icon={faPen} style={{ fontSize: 14 }} />
                    </IconButton>
                    <IconButton aria-label={t('profile.delete', { label: name })} onClick={() => remove.mutate(a.id)} disabled={remove.isPending}>
                      <FontAwesomeIcon icon={faTrash} style={{ fontSize: 14 }} />
                    </IconButton>
                  </Stack>
                );
              })}
            </Stack>
          ) : (
            <Typography color="text.secondary">{t('profile.noAddresses')}</Typography>
          )}
        </Box>

        <PushSection />
        <InstallSection />

        <Stack direction="row" spacing={1.5} sx={{ display: { md: 'none' } }}>
          {user.role === 'admin' && (
            <Button component={RouterLink} to="/admin" variant="outlined" color="secondary">
              {t('nav.storeOps')}
            </Button>
          )}
          <Button
            color="secondary"
            onClick={async () => {
              await signOut();
              navigate('/');
            }}
          >
            {t('nav.signOut')}
          </Button>
        </Stack>
      </Stack>
      {editing && <AddressDialog open onClose={() => setEditing(null)} initial={editing === 'new' ? null : editing} />}
    </Box>
  );
}
