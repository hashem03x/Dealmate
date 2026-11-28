import { faCheck, faCircleCheck, faShareNodes, faUserPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Box, Button, Chip, Snackbar, Stack, Tooltip, Typography } from '@mui/material';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bdi, Money } from '../../components/common';
import { useFormat } from '../../i18n/format';
import { tokens } from '../../theme/theme';
import type { Group, GroupStatus, PublicStore } from '../../types';

/** Shown only when DealMate's team actually verified the store (server field), never by default. */
export function VerifiedStoreBadge({ store }: { store: PublicStore | null }) {
  const { t } = useTranslation();
  if (!store?.verified) return null;
  return (
    <Tooltip title={t('trust.integrated')}>
      <Box component="span" tabIndex={0} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: tokens.tealDark, fontSize: '0.8125rem', fontWeight: 600, whiteSpace: 'nowrap' }}>
        <FontAwesomeIcon icon={faCircleCheck} />
        {t('trust.verifiedStore')}
      </Box>
    </Tooltip>
  );
}

/** Web Share sheet on phones (WhatsApp, Messenger…), copy-link fallback elsewhere. */
export function useShareGroup(group: Group) {
  const { t } = useTranslation();
  const f = useFormat();
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/groups/${group.id}`;
  const text = t('group.shareText', { product: group.product.title, price: f.money(group.unitPriceFrom, group.offer.currency) });
  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: group.product.title, text, url });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return; // user closed the sheet
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setCopied(true);
    } catch {
      window.prompt(t('group.share'), url);
    }
  };
  const toast = <Snackbar open={copied} autoHideDuration={2500} onClose={() => setCopied(false)} message={t('group.copied')} anchorOrigin={{ vertical: 'top', horizontal: 'center' }} />;
  return { share, toast };
}

export function ShareButtons({ group, invite }: { group: Group; invite?: boolean }) {
  const { t } = useTranslation();
  const { share, toast } = useShareGroup(group);
  return (
    <>
      <Button variant="outlined" color="secondary" onClick={share} startIcon={<FontAwesomeIcon icon={invite ? faUserPlus : faShareNodes} />}>
        {invite ? t('group.invite') : t('group.share')}
      </Button>
      {toast}
    </>
  );
}

const STEP_OF: Partial<Record<GroupStatus, number>> = {
  OPEN: 0,
  FULL: 1,
  REVALIDATING: 1,
  AWAITING_PAYMENT: 2,
  AWAITING_MERCHANT_CONFIRMATION: 3,
  PAID: 3,
  PROCESSING: 3,
  PARTIALLY_SHIPPED: 4,
  SHIPPED: 4,
  PARTIALLY_DELIVERED: 4,
  COMPLETED: 5,
};

/** The real lifecycle in five plain steps, with the group's current step marked. */
export function HowItWorks({ status }: { status: GroupStatus }) {
  const { t } = useTranslation();
  const current = STEP_OF[status];
  if (current === undefined) return null; // expired / cancelled / rejected / refunds: the status alert explains it
  const steps = [t('group.howStep1'), t('group.howStep2'), t('group.howStep3'), t('group.howStep4'), t('group.howStep5')];
  return (
    <Box component="section" aria-labelledby="how-title">
      <Typography id="how-title" variant="h4" component="h2" sx={{ mb: 1.5 }}>
        {t('group.howTitle')}
      </Typography>
      <Stack component="ol" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {steps.map((label, i) => {
          const done = i < current;
          const now = i === current;
          return (
            <Stack component="li" key={i} direction="row" spacing={1.5} aria-current={now ? 'step' : undefined} sx={{ position: 'relative', pb: i < steps.length - 1 ? 2 : 0 }}>
              {i < steps.length - 1 && <Box sx={{ position: 'absolute', insetInlineStart: 13, top: 28, bottom: 0, width: 2, bgcolor: done ? tokens.teal : tokens.line }} />}
              <Box
                sx={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  flexShrink: 0,
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: '0.8125rem',
                  fontWeight: 600,
                  bgcolor: done ? tokens.teal : now ? tokens.ink : tokens.surface,
                  color: done || now ? '#fff' : tokens.inkMuted,
                  border: done || now ? 'none' : `1.5px solid ${tokens.lineStrong}`,
                  zIndex: 1,
                }}
                className="tnum"
              >
                {done ? <FontAwesomeIcon icon={faCheck} /> : i + 1}
              </Box>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minHeight: 28 }}>
                <Typography variant="body2" sx={{ fontWeight: now ? 600 : 400, color: done || now ? tokens.ink : tokens.inkMuted }}>
                  {label}
                </Typography>
                {now && (
                  <Box component="span" sx={{ px: 1, borderRadius: 999, bgcolor: tokens.saffronTint, color: tokens.saffronDark, fontSize: '0.75rem', fontWeight: 600 }}>
                    {t('group.howNow')}
                  </Box>
                )}
              </Stack>
            </Stack>
          );
        })}
      </Stack>
    </Box>
  );
}

/** Variant chips for the items still open (only options the store reports as available). */
export function AvailableOptions({ group }: { group: Group }) {
  const { t } = useTranslation();
  const openIds = new Set(group.components.filter((c) => c.openQuantity > 0).flatMap((c) => c.variantIds));
  const variants = group.product.variants.filter((v) => openIds.has(v.id) && v.available !== false);
  if (variants.length < 2) return null;
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('group.options')}
      </Typography>
      <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {variants.slice(0, 12).map((v) => (
          <Chip key={v.id} size="small" variant="outlined" label={<Bdi>{v.title}</Bdi>} />
        ))}
        {variants.length > 12 && <Chip size="small" label={`+${variants.length - 12}`} />}
      </Stack>
    </Box>
  );
}

/** Mobile: the primary action stays reachable above the tab bar while the page scrolls. */
export function MobileActionBar({ group, children }: { group: Group; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Box
      sx={{
        display: { xs: 'flex', md: 'none' },
        position: 'fixed',
        insetInline: 0,
        bottom: 'calc(64px + env(safe-area-inset-bottom))',
        zIndex: 1090,
        px: 2,
        py: 1.25,
        gap: 1.5,
        alignItems: 'center',
        bgcolor: tokens.surface,
        borderTop: `1px solid ${tokens.line}`,
        boxShadow: '0 -8px 24px rgba(26,36,33,.08)',
      }}
    >
      <Box sx={{ minWidth: 0, flexShrink: 0 }}>
        <Typography variant="caption" component="p" sx={{ lineHeight: 1.2 }}>
          {t('group.shareFrom')}
        </Typography>
        <Typography sx={{ fontWeight: 700, color: tokens.tealDark }}>
          <Money amount={group.unitPriceFrom} currency={group.offer.currency} />
        </Typography>
      </Box>
      <Box sx={{ flexGrow: 1, display: 'flex', '& > *': { flexGrow: 1 } }}>{children}</Box>
    </Box>
  );
}
