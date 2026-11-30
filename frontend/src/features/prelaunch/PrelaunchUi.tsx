import { faMinus, faPlus, faRocket, faStore, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Avatar, Box, Button, Card, CardActionArea, IconButton, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink } from 'react-router';
import { Bdi, StatusPill, TimeLeft, UserAvatar } from '../../components/common';
import { tDyn } from '../../i18n/errors';
import { tokens } from '../../theme/theme';
import type { Tone } from '../../utils/status';
import type { DraftLine, ExternalStore, PrelaunchGroup, PrelaunchStatus, ProductOption } from './prelaunch';

/** The "PRE-LAUNCH GROUP" badge: distinct from partner groups, but not alarming. */
export function PrelaunchBadge({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        px: size === 'sm' ? 1 : 1.25,
        height: size === 'sm' ? 24 : 28,
        borderRadius: 999,
        bgcolor: '#2F3E55',
        color: '#fff',
        fontSize: size === 'sm' ? '0.72rem' : '0.78rem',
        fontWeight: 700,
        letterSpacing: '0.04em',
        whiteSpace: 'nowrap',
      }}
    >
      <FontAwesomeIcon icon={faRocket} style={{ fontSize: '0.85em' }} />
      {t('prelaunch.badge')}
    </Box>
  );
}

/**
 * Shown wherever a non-partner store appears (product, create, group, join, my groups). Informative —
 * styled as a calm notice, never as an error — and explicit that nothing is charged or ordered.
 */
export function PrelaunchNotice({ store, compact = false }: { store?: ExternalStore | null; compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <Box role="note" sx={{ p: compact ? 1.5 : { xs: 2, sm: 2.5 }, borderRadius: `${tokens.radius.lg}px`, bgcolor: '#EEF1F6', border: '1px solid #D5DCE8', color: tokens.ink }}>
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
        <Box sx={{ color: '#2F3E55', pt: 0.25 }}>
          <FontAwesomeIcon icon={faStore} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700 }}>{t('prelaunch.notice.title')}</Typography>
          {!compact && (
            <>
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                {t('prelaunch.notice.body')}
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                {t('prelaunch.notice.orders')}
              </Typography>
            </>
          )}
          <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5, typography: 'body2', color: tokens.inkMuted, '& li': { mb: 0.25 } }}>
            <li>{t('prelaunch.notice.free')}</li>
            <li>{t('prelaunch.notice.noPayment')}</li>
            {!compact && <li>{t('prelaunch.notice.noOrder')}</li>}
            {!compact && <li>{t('prelaunch.notice.notGuaranteed')}</li>}
          </Box>
          {store && (
            <Typography variant="body2" sx={{ mt: 1 }}>
              {t('prelaunch.partnership')}: <strong>{tDyn(t, `prelaunch.partnershipStatus.${store.partnershipStatus}`, store.partnershipStatus)}</strong>
            </Typography>
          )}
        </Box>
      </Stack>
    </Box>
  );
}

const TONE: Record<PrelaunchStatus, Tone> = {
  OPEN: 'open',
  COMPLETED: 'success',
  STORE_OUTREACH: 'progress',
  PARTNERSHIP_PENDING: 'progress',
  PARTNER_APPROVED: 'success',
  REVALIDATION_REQUIRED: 'warning',
  READY_FOR_CONFIRMATION: 'warning',
  CANCELLED: 'ended',
  EXPIRED: 'ended',
};

export function PrelaunchStatusPill({ status }: { status: PrelaunchStatus }) {
  const { t } = useTranslation();
  return <StatusPill tone={TONE[status]}>{tDyn(t, `prelaunch.status.${status}.label`, status)}</StatusPill>;
}

/** Requested units vs. the target. Units, not people: one person can ask for several. */
export function DemandProgress({ requested, required, size = 'md' }: { requested: number; required: number; size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  const pct = Math.min(100, Math.round((requested / Math.max(1, required)) * 100));
  return (
    <Box>
      <Box role="progressbar" aria-valuemin={0} aria-valuemax={required} aria-valuenow={requested} aria-label={t('prelaunch.progressLabel', { requested, required })} sx={{ height: size === 'sm' ? 6 : 10, borderRadius: 999, bgcolor: tokens.line, overflow: 'hidden' }}>
        <Box sx={{ width: `${pct}%`, height: '100%', bgcolor: '#2F3E55', borderRadius: 999, transition: 'width .3s ease' }} />
      </Box>
    </Box>
  );
}

export const PrelaunchCard = memo(function PrelaunchCard({ group }: { group: PrelaunchGroup }) {
  const { t } = useTranslation();
  const open = group.status === 'OPEN';
  return (
    <Card sx={{ display: 'flex', flexDirection: 'column', height: '100%', '&:hover': { borderColor: tokens.lineStrong } }}>
      <CardActionArea component={RouterLink} to={`/prelaunch/${group.id}`} sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
        <Box sx={{ position: 'relative', aspectRatio: '4 / 3', bgcolor: '#E8EBE6', overflow: 'hidden' }}>
          {group.product.imageUrl && <Box component="img" src={group.product.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
          <Stack direction="row" spacing={1} useFlexGap sx={{ position: 'absolute', top: 12, insetInlineStart: 12, flexWrap: 'wrap' }}>
            <PrelaunchBadge size="sm" />
            {!open && <PrelaunchStatusPill status={group.status} />}
          </Stack>
        </Box>
        <Stack spacing={1.25} sx={{ p: 2, flexGrow: 1 }}>
          <ExternalStoreMark store={group.store} size={22} />
          <Typography variant="h4" component="h3" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            <Bdi>{group.product.title}</Bdi>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('prelaunch.cardNoPayment')}
          </Typography>
          <Box sx={{ mt: 'auto' }}>
            <DemandProgress requested={group.requestedQuantity} required={group.requiredQuantity} size="sm" />
            <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', mt: 1 }}>
              <Typography variant="body2" className="tnum">
                {t('prelaunch.requestedOf', { requested: group.requestedQuantity, required: group.requiredQuantity })}
              </Typography>
              {open && <TimeLeft iso={group.expiresAt} />}
            </Stack>
          </Box>
        </Stack>
      </CardActionArea>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1.5, borderTop: `1px solid ${tokens.line}` }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
          <UserAvatar user={group.creator} size={24} />
          <Typography variant="body2" color="text.secondary" noWrap>
            {t('prelaunch.interested', { count: group.memberCount })}
          </Typography>
        </Stack>
        {open && group.remainingQuantity > 0 && (
          <Button component={RouterLink} to={`/prelaunch/${group.id}?join=1`} variant="outlined" color="secondary" size="small" sx={{ flexShrink: 0 }}>
            {t('prelaunch.joinShort')}
          </Button>
        )}
      </Stack>
    </Card>
  );
});

export function ExternalStoreMark({ store, size = 28 }: { store: ExternalStore; size?: number }) {
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
      <Avatar src={store.logoUrl ?? undefined} variant="rounded" sx={{ width: size, height: size, bgcolor: '#2F3E55', fontSize: size * 0.45, borderRadius: `${tokens.radius.sm}px` }}>
        {store.name[0]?.toUpperCase()}
      </Avatar>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
          <Bdi>{store.name}</Bdi>
        </Typography>
        {store.name !== store.domain && (
          <Typography variant="caption" color="text.secondary" noWrap component="p" dir="ltr" sx={{ textAlign: 'start' }}>
            {store.domain}
          </Typography>
        )}
      </Box>
    </Stack>
  );
}

/** Picks requested variants (one row per option combination) and quantities. */
export function LinesEditor({ options, value, onChange, max }: { options: ProductOption[]; value: DraftLine[]; onChange: (v: DraftLine[]) => void; max: number }) {
  const { t } = useTranslation();
  const total = value.reduce((s, l) => s + l.quantity, 0);
  const update = (i: number, patch: Partial<DraftLine>) => onChange(value.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const blank = (): DraftLine => ({ options: Object.fromEntries(options.map((o) => [o.name, ''])), quantity: 1 });
  return (
    <Stack spacing={1.5}>
      {value.map((line, i) => (
        <Box key={i} sx={{ p: 1.5, border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.md}px`, bgcolor: 'background.paper' }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
            {options.map((o) => (
              <TextField key={o.name} select size="small" label={o.name} value={line.options[o.name] ?? ''} onChange={(e) => update(i, { options: { ...line.options, [o.name]: e.target.value } })} sx={{ minWidth: 140 }}>
                {o.values.map((v) => (
                  <MenuItem key={v} value={v}>
                    <Bdi>{v}</Bdi>
                  </MenuItem>
                ))}
              </TextField>
            ))}
            <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', marginInlineStart: { sm: 'auto' } }}>
              <IconButton aria-label={t('prelaunch.less')} size="small" disabled={line.quantity <= 1} onClick={() => update(i, { quantity: line.quantity - 1 })}>
                <FontAwesomeIcon icon={faMinus} />
              </IconButton>
              <Typography className="tnum" sx={{ minWidth: 28, textAlign: 'center', fontWeight: 600 }} aria-live="polite">
                {line.quantity}
              </Typography>
              <IconButton aria-label={t('prelaunch.more')} size="small" disabled={total >= max} onClick={() => update(i, { quantity: line.quantity + 1 })}>
                <FontAwesomeIcon icon={faPlus} />
              </IconButton>
              {value.length > 1 && (
                <IconButton aria-label={t('prelaunch.removeLine')} size="small" onClick={() => onChange(value.filter((_, j) => j !== i))}>
                  <FontAwesomeIcon icon={faTrashCan} />
                </IconButton>
              )}
            </Stack>
          </Stack>
        </Box>
      ))}
      {options.length > 0 && value.length < 10 && total < max && (
        <Box>
          <Button size="small" color="secondary" onClick={() => onChange([...value, blank()])} startIcon={<FontAwesomeIcon icon={faPlus} />}>
            {t('prelaunch.addVariant')}
          </Button>
        </Box>
      )}
      <Typography variant="body2" color="text.secondary">
        {t('prelaunch.totalRequested', { count: total, max })}
      </Typography>
    </Stack>
  );
}

export const linesComplete = (options: ProductOption[], lines: DraftLine[]) => lines.length > 0 && lines.every((l) => l.quantity > 0 && options.every((o) => o.values.includes(l.options[o.name] ?? '')));
export const linesPayload = (options: ProductOption[], lines: DraftLine[]) => lines.map((l) => ({ options: Object.fromEntries(options.map((o) => [o.name, l.options[o.name]])), quantity: l.quantity }));
export const blankLine = (options: ProductOption[]): DraftLine => ({ options: Object.fromEntries(options.map((o) => [o.name, ''])), quantity: 1 });
