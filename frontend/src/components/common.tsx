import { faCircleExclamation, faClock, type IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon, type FontAwesomeIconProps } from '@fortawesome/react-fontawesome';
import { Alert, Avatar, Box, Button, Stack, Typography, type SxProps } from '@mui/material';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink } from 'react-router';
import { errorText } from '../i18n/errors';
import { useFormat } from '../i18n/format';
import { useLocale } from '../i18n/LocaleProvider';
import { assetUrl } from '../services/api';
import { tokens } from '../theme/theme';
import type { GroupStatus, PublicStore, PublicUser } from '../types';
import { initials } from '../utils/format';
import { GROUP_TONE, type Tone } from '../utils/status';

/** Merchant- or user-provided text keeps its own language and direction inside either UI language. */
export function Bdi({ children, sx }: { children: ReactNode; sx?: SxProps }) {
  return (
    <Box component="bdi" dir="auto" sx={{ unicodeBidi: 'isolate', ...sx }}>
      {children}
    </Box>
  );
}

/** Icons that point somewhere (arrows, "open externally") mirror in RTL; others never do. */
export function DirIcon({ icon, ...rest }: { icon: IconDefinition } & Omit<FontAwesomeIconProps, 'icon'>) {
  const { dir } = useLocale();
  return <FontAwesomeIcon icon={icon} flip={dir === 'rtl' ? 'horizontal' : undefined} {...rest} />;
}

export function Money({ amount, currency, sx }: { amount: number; currency: string; sx?: SxProps }) {
  const f = useFormat();
  return (
    <Box component="span" className="tnum" dir="ltr" sx={{ whiteSpace: 'nowrap', unicodeBidi: 'isolate', ...sx }}>
      {f.money(amount, currency)}
    </Box>
  );
}

const TONES: Record<Tone, { bg: string; fg: string }> = {
  open: { bg: tokens.tealTint, fg: tokens.tealDark },
  progress: { bg: '#E6EAF0', fg: '#2F3E55' },
  success: { bg: tokens.tealTint, fg: tokens.tealDark },
  warning: { bg: tokens.saffronTint, fg: tokens.saffronDark },
  ended: { bg: '#ECEEEA', fg: tokens.inkMuted },
  danger: { bg: tokens.brickTint, fg: tokens.brick },
};

export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  const t = TONES[tone];
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', px: 1.25, height: 26, borderRadius: 999, bgcolor: t.bg, color: t.fg, fontSize: '0.8125rem', fontWeight: 600, whiteSpace: 'nowrap' }}>
      {children}
    </Box>
  );
}

export function GroupStatusPill({ status }: { status: GroupStatus }) {
  const { t } = useTranslation();
  return <StatusPill tone={GROUP_TONE[status]}>{t(`groupStatus.${status}.label`)}</StatusPill>;
}

export function StoreMark({ store, size = 28 }: { store: PublicStore | null; size?: number }) {
  const { t } = useTranslation();
  if (!store) return null;
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
      <Avatar src={assetUrl(store.logoUrl)} variant="rounded" sx={{ width: size, height: size, bgcolor: tokens.ink, fontSize: size * 0.45, borderRadius: `${tokens.radius.sm}px` }}>
        {store.name[0]}
      </Avatar>
      <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
        <Bdi>{store.name}</Bdi>
      </Typography>
      {store.platform === 'sandbox' && <StatusPill tone="warning">{t('common.sandbox')}</StatusPill>}
    </Stack>
  );
}

export function UserAvatar({ user, size = 32 }: { user: PublicUser | { name: string; avatarUrl: string | null } | null; size?: number }) {
  if (!user) return null;
  return (
    <Avatar src={assetUrl(user.avatarUrl)} alt="" sx={{ width: size, height: size, fontSize: size * 0.4, bgcolor: '#D5DCD6', color: tokens.ink, fontWeight: 600 }}>
      {initials(user.name)}
    </Avatar>
  );
}

export function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function TimeLeft({ iso }: { iso: string }) {
  const now = useNow();
  const f = useFormat();
  const tl = f.timeLeft(iso, now);
  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', color: tl.urgent ? tokens.saffronDark : 'text.secondary' }}>
      <FontAwesomeIcon icon={faClock} style={{ fontSize: 13 }} />
      <Typography variant="body2" className="tnum" color="inherit" sx={{ fontWeight: tl.urgent ? 600 : 400 }}>
        {tl.label}
      </Typography>
    </Stack>
  );
}

export function PageHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'flex-end' }, mb: 3 }}>
      <Box sx={{ maxWidth: 640, minWidth: 0 }}>
        <Typography variant="h2" component="h1">
          {title}
        </Typography>
        {subtitle && (
          <Typography color="text.secondary" sx={{ mt: 0.75 }}>
            {subtitle}
          </Typography>
        )}
      </Box>
      {action}
    </Stack>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: { label: string; to: string } }) {
  return (
    <Box sx={{ border: `1.5px dashed ${tokens.lineStrong}`, borderRadius: `${tokens.radius.lg}px`, p: { xs: 3, sm: 5 } }}>
      <Typography variant="h4" component="p">
        {title}
      </Typography>
      {body && (
        <Typography color="text.secondary" sx={{ mt: 0.75, maxWidth: 520 }}>
          {body}
        </Typography>
      )}
      {action && (
        <Button component={RouterLink} to={action.to} variant="contained" sx={{ mt: 2.5 }}>
          {action.label}
        </Button>
      )}
    </Box>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <Alert
      severity="error"
      icon={<FontAwesomeIcon icon={faCircleExclamation} />}
      action={
        onRetry && (
          <Button color="inherit" size="small" onClick={onRetry}>
            {t('common.tryAgain')}
          </Button>
        )
      }
    >
      {errorText(t, error)}
    </Alert>
  );
}

export function KeyValue({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', py: 0.75 }}>
      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }}>
        {label}
      </Typography>
      <Typography variant="body2" component="div" sx={{ fontWeight: 500, textAlign: 'end', flexShrink: 0 }}>
        {children}
      </Typography>
    </Stack>
  );
}
