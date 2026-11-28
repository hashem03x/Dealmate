import { faArrowUpFromBracket, faBell, faMobileScreen, faSquarePlus, faWifi, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Box, Button, Drawer, IconButton, Paper, Snackbar, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { tokens } from '../theme/theme';
import { applyUpdate, dismissInstall, promptInstall, useInstallState, useOnline, useUpdateReady } from './pwa';
import { currentSubscription, disablePush, enablePush, pushConfigured, pushSupport } from './push';

/** Thin, persistent banner while offline. Writes are blocked in the API client as well. */
export function OfflineBanner() {
  const { t } = useTranslation();
  const online = useOnline();
  if (online) return null;
  return (
    <Box role="status" aria-live="polite" sx={{ bgcolor: tokens.ink, color: '#fff', px: 2, py: 1, display: 'flex', gap: 1.25, alignItems: 'center', fontSize: '0.875rem' }}>
      <Box component="span" sx={{ position: 'relative', display: 'inline-flex', opacity: 0.85 }}>
        <FontAwesomeIcon icon={faWifi} />
        <Box component="span" sx={{ position: 'absolute', inset: '45% -2px auto', height: 2, bgcolor: tokens.saffron, transform: 'rotate(-35deg)' }} />
      </Box>
      <span>{t('offline.banner')}</span>
    </Box>
  );
}

/** Offer — never force — a reload when a new version has been downloaded. */
export function UpdateToast() {
  const { t } = useTranslation();
  const ready = useUpdateReady();
  const [hidden, setHidden] = useState(false);
  return (
    <Snackbar
      open={Boolean(ready) && !hidden}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      sx={{ bottom: { xs: 'calc(88px + env(safe-area-inset-bottom))', md: 24 } }}
    >
      <Alert
        severity="info"
        icon={false}
        sx={{ bgcolor: tokens.ink, color: '#fff', alignItems: 'center', boxShadow: '0 12px 32px rgba(26,36,33,.25)' }}
        action={
          <Stack direction="row" spacing={0.5}>
            <Button size="small" sx={{ color: tokens.saffron }} onClick={applyUpdate}>
              {t('pwa.update')}
            </Button>
            <IconButton size="small" aria-label={t('common.close')} onClick={() => setHidden(true)} sx={{ color: '#fff' }}>
              <FontAwesomeIcon icon={faXmark} />
            </IconButton>
          </Stack>
        }
      >
        {t('pwa.updateReady')}
      </Alert>
    </Snackbar>
  );
}

/** Step-by-step "Add to Home Screen" instructions for iOS Safari (no programmatic install there). */
export function IosInstallSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const steps = [
    { icon: faArrowUpFromBracket, text: t('pwa.iosStep1') },
    { icon: faSquarePlus, text: t('pwa.iosStep2') },
    { icon: faMobileScreen, text: t('pwa.iosStep3') },
  ];
  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={onClose}
      slotProps={{ paper: { sx: { borderTopLeftRadius: 20, borderTopRightRadius: 20, px: 2.5, pt: 1.5, pb: 'calc(24px + env(safe-area-inset-bottom))', maxWidth: 560, mx: 'auto' } } }}
    >
      <Box sx={{ width: 40, height: 4, borderRadius: 2, bgcolor: tokens.lineStrong, mx: 'auto', mb: 2 }} />
      <Typography variant="h4" component="h2" sx={{ mb: 2 }}>
        {t('pwa.iosTitle')}
      </Typography>
      <Stack component="ol" spacing={1.5} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {steps.map((s, i) => (
          <Stack component="li" key={i} direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
            <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: tokens.tealTint, color: tokens.tealDark, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <FontAwesomeIcon icon={s.icon} />
            </Box>
            <Typography>
              <Box component="span" className="tnum" sx={{ fontWeight: 600, color: tokens.inkMuted, mr: 0.75 }}>
                {i + 1}.
              </Box>
              {s.text}
            </Typography>
          </Stack>
        ))}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        {t('pwa.iosNote')}
      </Typography>
      <Button fullWidth variant="contained" size="large" sx={{ mt: 2.5 }} onClick={onClose}>
        {t('common.done')}
      </Button>
    </Drawer>
  );
}

/**
 * Non-intrusive install card. Appears only after real engagement, never on the first visit, never in the
 * installed app, and stays away for three weeks after "Not now".
 */
export function InstallBanner() {
  const { t } = useTranslation();
  const state = useInstallState();
  const [iosOpen, setIosOpen] = useState(false);
  const [gone, setGone] = useState(false);
  if (!state.showBanner || gone) return <IosInstallSheet open={iosOpen} onClose={() => setIosOpen(false)} />;
  const close = () => {
    dismissInstall();
    setGone(true);
  };
  return (
    <>
      <Paper
        role="complementary"
        aria-label={t('pwa.installTitle')}
        sx={{
          position: 'fixed',
          zIndex: 1200,
          insetInline: { xs: 12, md: 'auto' },
          insetInlineEnd: { md: 24 },
          bottom: { xs: 'calc(84px + env(safe-area-inset-bottom))', md: 24 },
          maxWidth: { md: 380 },
          p: 2,
          border: `1px solid ${tokens.line}`,
          boxShadow: '0 16px 40px rgba(26,36,33,.18)',
          borderRadius: `${tokens.radius.xl}px`,
        }}
      >
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
          <Box component="img" src="/icons/icon-192.png" alt="" sx={{ width: 44, height: 44, borderRadius: 2.5, flexShrink: 0 }} />
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 600 }}>{t('pwa.installTitle')}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t('pwa.installBody')}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
              <Button
                variant="contained"
                size="small"
                onClick={async () => {
                  if (state.canPrompt) {
                    await promptInstall();
                    setGone(true);
                  } else setIosOpen(true);
                }}
              >
                {state.canPrompt ? t('pwa.install') : t('pwa.showHow')}
              </Button>
              <Button size="small" color="secondary" onClick={close}>
                {t('pwa.notNow')}
              </Button>
            </Stack>
          </Box>
          <IconButton size="small" aria-label={t('common.close')} onClick={close} sx={{ mt: -0.5, mr: -0.5 }}>
            <FontAwesomeIcon icon={faXmark} />
          </IconButton>
        </Stack>
      </Paper>
      <IosInstallSheet
        open={iosOpen}
        onClose={() => {
          setIosOpen(false);
          close();
        }}
      />
    </>
  );
}

/** Profile section: install on demand (ignores the dismissal timer — the user asked for it). */
export function InstallSection() {
  const { t } = useTranslation();
  const state = useInstallState();
  const [iosOpen, setIosOpen] = useState(false);
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
        <Box component="img" src="/icons/icon-192.png" alt="" sx={{ width: 40, height: 40, borderRadius: 2 }} />
        <Box sx={{ flexGrow: 1 }}>
          <Typography variant="h5" component="h2">
            {t('pwa.appSection')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {state.installed ? t('pwa.installed') : t('pwa.appSectionBody')}
          </Typography>
        </Box>
      </Stack>
      {!state.installed && (state.canPrompt || state.iosManual) && (
        <Button sx={{ mt: 2 }} variant="outlined" onClick={() => (state.canPrompt ? promptInstall() : setIosOpen(true))}>
          {state.canPrompt ? t('pwa.install') : t('pwa.showHow')}
        </Button>
      )}
      <IosInstallSheet open={iosOpen} onClose={() => setIosOpen(false)} />
    </Paper>
  );
}

type PushUiState = 'loading' | 'off' | 'on' | 'denied' | 'unsupported' | 'ios-needs-install' | 'not-configured';

export function PushSection() {
  const { t } = useTranslation();
  const [state, setState] = useState<PushUiState>('loading');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const online = useOnline();

  useEffect(() => {
    let alive = true;
    (async () => {
      const support = pushSupport();
      if (support !== 'supported') return alive && setState(support);
      const cfg = await pushConfigured().catch(() => ({ enabled: false, publicKey: null }));
      if (!cfg.enabled) return alive && setState('not-configured');
      if (Notification.permission === 'denied') return alive && setState('denied');
      const sub = await currentSubscription().catch(() => null);
      if (alive) setState(sub ? 'on' : 'off');
    })();
    return () => {
      alive = false;
    };
  }, []);

  const message: Partial<Record<PushUiState, string>> = {
    on: t('push.enabled'),
    denied: t('push.denied'),
    unsupported: t('push.unsupported'),
    'ios-needs-install': t('push.iosNeedsInstall'),
    'not-configured': t('push.notConfigured'),
  };

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
        <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: tokens.saffronTint, color: tokens.saffronDark, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <FontAwesomeIcon icon={faBell} />
        </Box>
        <Box sx={{ flexGrow: 1 }}>
          <Typography variant="h5" component="h2">
            {t('push.title')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('push.body')}
          </Typography>
          {message[state] && (
            <Typography variant="body2" sx={{ mt: 1, fontWeight: 500, color: state === 'on' ? tokens.tealDark : tokens.inkMuted }}>
              {message[state]}
            </Typography>
          )}
          {failed && (
            <Typography variant="body2" role="alert" sx={{ mt: 1, color: tokens.brick }}>
              {t('push.failed')}
            </Typography>
          )}
        </Box>
      </Stack>
      {(state === 'off' || state === 'on') && (
        <Button
          sx={{ mt: 2 }}
          variant={state === 'off' ? 'contained' : 'outlined'}
          disabled={busy || !online}
          onClick={async () => {
            setBusy(true);
            setFailed(false);
            try {
              if (state === 'on') {
                await disablePush();
                setState('off');
              } else {
                const perm = await enablePush();
                setState(perm === 'granted' ? 'on' : perm === 'denied' ? 'denied' : 'off');
              }
            } catch (err) {
              if ((err as Error).message === 'not-configured') setState('not-configured');
              else setFailed(true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {state === 'off' ? t('push.enable') : t('push.disable')}
        </Button>
      )}
    </Paper>
  );
}
