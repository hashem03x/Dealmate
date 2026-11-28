import { Box, Button, Card, CardActionArea, Skeleton, Stack, Typography } from '@mui/material';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink } from 'react-router';
import { assetUrl } from '../services/api';
import { tokens } from '../theme/theme';
import type { Group } from '../types';
import { Bdi, GroupStatusPill, Money, StoreMark, TimeLeft, UserAvatar } from './common';
import { SpotRail } from './SpotRail';

/** Memoised: feeds re-render on every page fetch, and each card owns a ticking timer. */
export const GroupCard = memo(function GroupCard({ group }: { group: Group }) {
  const { t } = useTranslation();
  const open = group.status === 'OPEN';
  const priceRange = group.unitPriceFrom !== group.unitPriceTo;
  const delivering = group.fulfillment && ['PARTIALLY_DELIVERED', 'SHIPPED', 'PARTIALLY_SHIPPED'].includes(group.status);
  return (
    <Card sx={{ display: 'flex', flexDirection: 'column', height: '100%', '&:hover': { borderColor: tokens.lineStrong } }}>
      <CardActionArea component={RouterLink} to={`/groups/${group.id}`} sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
        <Box sx={{ position: 'relative', aspectRatio: '4 / 3', bgcolor: '#E8EBE6', overflow: 'hidden' }}>
          {group.product.images[0] && (
            <Box component="img" src={assetUrl(group.product.images[0])} alt="" loading="lazy" sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
          )}
          <Box sx={{ position: 'absolute', top: 12, insetInlineStart: 12 }}>
            {open ? (
              group.remainingQuantity > 0 && (
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', px: 1.25, height: 28, borderRadius: 999, bgcolor: tokens.ink, color: '#fff', fontSize: '0.8125rem', fontWeight: 600, boxShadow: '0 2px 8px rgba(0,0,0,.18)' }}>
                  {t('card.remaining', { items: t('common.items', { count: group.remainingQuantity }) })}
                </Box>
              )
            ) : (
              <GroupStatusPill status={group.status} />
            )}
          </Box>
        </Box>
        <Stack spacing={1.5} sx={{ p: 2, flexGrow: 1 }}>
          <StoreMark store={group.store} size={22} />
          <Box>
            <Typography variant="h4" component="h3" sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              <Bdi>{group.product.title}</Bdi>
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
              <Bdi>{group.offer.title}</Bdi>
            </Typography>
          </Box>
          {/* Mixed-price bundles (e.g. 800 / 500 / free) show the set price: a "from" price would mislead. */}
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
            {!priceRange && (
              <Typography variant="body2" color="text.secondary" sx={{ width: '100%' }}>
                {t('card.yourPrice')}
              </Typography>
            )}
            <Typography variant="h3" component="p" color="primary.dark">
              <Money amount={priceRange ? group.offer.bundlePrice : group.unitPriceFrom} currency={group.offer.currency} />
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {priceRange ? t('card.forTheSet') : t('common.perItem')}
            </Typography>
          </Stack>
          <Box sx={{ mt: 'auto' }}>
            <SpotRail required={group.requiredQuantity} confirmed={group.confirmedQuantity} reserved={group.reservedQuantity} size="sm" />
            <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', mt: 1 }}>
              <Typography variant="body2" className="tnum">
                {delivering
                  ? t('card.delivered', { delivered: group.fulfillment!.delivered, total: group.fulfillment!.total - group.fulfillment!.cancelled })
                  : t('card.claimedOf', { confirmed: group.confirmedQuantity, required: group.requiredQuantity })}
                {!delivering && group.reservedQuantity > 0 && <Box component="span" sx={{ color: tokens.saffronDark }}>{t('card.onHold', { count: group.reservedQuantity })}</Box>}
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
            {group.memberCount > 1
              ? t('card.creatorAndOthers', { name: group.creator?.name, others: t('common.others', { count: group.memberCount - 1 }) })
              : t('card.startedBy', { name: group.creator?.name })}
          </Typography>
        </Stack>
        {open && group.remainingQuantity > 0 && (
          <Button component={RouterLink} to={`/groups/${group.id}?join=1`} variant="contained" size="small" sx={{ flexShrink: 0 }}>
            {t('card.join')}
          </Button>
        )}
      </Stack>
    </Card>
  );
});

export function GroupCardSkeleton() {
  return (
    <Card>
      <Skeleton variant="rectangular" sx={{ aspectRatio: '4 / 3', height: 'auto' }} />
      <Stack spacing={1.25} sx={{ p: 2 }}>
        <Skeleton width="40%" />
        <Skeleton width="85%" height={28} />
        <Skeleton width="50%" />
        <Skeleton width="35%" height={34} />
        <Skeleton variant="rounded" height={14} />
      </Stack>
    </Card>
  );
}

export const cardGridSx = {
  display: 'grid',
  gap: { xs: 2, md: 2.5 },
  gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' },
} as const;
