import { faArrowUpRightFromSquare, faCircleCheck, faEnvelope, faPhone } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Box, Button, Link, Skeleton, Stack, Typography } from '@mui/material';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { Bdi, EmptyState, ErrorState } from '../../components/common';
import { cardGridSx, GroupCard, GroupCardSkeleton } from '../../components/GroupCard';
import { ApiError, api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { Group } from '../../types';

interface PublicStoreProfile {
  name: string;
  slug: string;
  logoUrl: string | null;
  description: string;
  websiteUrl: string | null;
  platform: string;
  contact: { email: string | null; phone: string | null };
  verified: boolean;
  active: boolean;
}

/** Public store page: the destination of the "Available on DealMate" badge. Verified stores only. */
export function StorePage() {
  const { t } = useTranslation();
  const { slug = '' } = useParams();
  const [logoBroken, setLogoBroken] = useState(false);
  const q = useQuery({ queryKey: ['store-page', slug], queryFn: () => api<{ store: PublicStoreProfile }>(`/stores/${encodeURIComponent(slug)}`).then((r) => r.store), retry: false });
  const groups = useInfiniteQuery({
    queryKey: ['store-page', slug, 'groups'],
    queryFn: ({ pageParam }) => {
      const sp = new URLSearchParams({ store: slug, status: 'open', limit: '12' });
      if (pageParam) sp.set('cursor', pageParam);
      return api<{ groups: Group[]; nextCursor: string | null }>(`/groups?${sp}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: q.isSuccess,
  });

  if (q.isPending) return <Skeleton variant="rounded" height={180} />;
  if (q.isError) {
    if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState title={t('storePage.notFoundTitle')} body={t('storePage.notFoundBody')} action={{ label: t('storePage.browse'), to: '/discover' }} />;
    return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  }
  const s = q.data;
  const list = groups.data?.pages.flatMap((p) => p.groups) ?? [];

  return (
    <>
      <Box sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.xl}px`, p: { xs: 2.5, sm: 4 }, mb: 4, display: 'flex', gap: 3, flexDirection: { xs: 'column', sm: 'row' } }}>
        {s.logoUrl && !logoBroken ? (
          <Box component="img" src={s.logoUrl} alt="" onError={() => setLogoBroken(true)} sx={{ width: 88, height: 88, borderRadius: '16px', objectFit: 'cover', border: `1px solid ${tokens.line}`, flexShrink: 0 }} />
        ) : (
          <Box sx={{ width: 88, height: 88, borderRadius: '16px', bgcolor: tokens.tealTint, color: tokens.tealDark, display: 'grid', placeItems: 'center', fontSize: 36, fontWeight: 700, flexShrink: 0 }} aria-hidden>
            {s.name.trim().charAt(0).toUpperCase()}
          </Box>
        )}
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="h2" component="h1">
              <Bdi>{s.name}</Bdi>
            </Typography>
            {s.verified && (
              <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', color: tokens.tealDark, fontWeight: 600, fontSize: '0.875rem' }}>
                <FontAwesomeIcon icon={faCircleCheck} />
                <span>{t('trust.verifiedStore')}</span>
              </Stack>
            )}
          </Stack>
          {s.description && (
            <Typography color="text.secondary" sx={{ mt: 1, maxWidth: 720, whiteSpace: 'pre-line' }} dir="auto">
              {s.description}
            </Typography>
          )}
          <Stack direction="row" spacing={2.5} sx={{ mt: 2, flexWrap: 'wrap', rowGap: 1 }}>
            {s.websiteUrl && (
              <Link href={s.websiteUrl} target="_blank" rel="noopener" dir="ltr" sx={{ display: 'inline-flex', gap: 0.75, alignItems: 'center' }}>
                {s.websiteUrl.replace(/^https?:\/\//, '')}
                <FontAwesomeIcon icon={faArrowUpRightFromSquare} style={{ fontSize: 11 }} />
              </Link>
            )}
            {s.contact.email && (
              <Link href={`mailto:${s.contact.email}`} dir="ltr" sx={{ display: 'inline-flex', gap: 0.75, alignItems: 'center' }}>
                <FontAwesomeIcon icon={faEnvelope} style={{ fontSize: 13 }} />
                {s.contact.email}
              </Link>
            )}
            {s.contact.phone && (
              <Link href={`tel:${s.contact.phone.replace(/[^+\d]/g, '')}`} dir="ltr" sx={{ display: 'inline-flex', gap: 0.75, alignItems: 'center' }}>
                <FontAwesomeIcon icon={faPhone} style={{ fontSize: 13 }} />
                {s.contact.phone}
              </Link>
            )}
          </Stack>
        </Box>
      </Box>

      {!s.active && (
        <Alert severity="info" sx={{ mb: 3 }}>
          {t('storePage.notActive')}
        </Alert>
      )}

      <Typography variant="h3" component="h2" sx={{ mb: 2 }}>
        {t('storePage.openGroups')}
      </Typography>
      {groups.isError && <ErrorState error={groups.error} onRetry={() => groups.refetch()} />}
      {groups.isPending ? (
        <Box sx={cardGridSx}>
          {Array.from({ length: 3 }, (_, i) => (
            <GroupCardSkeleton key={i} />
          ))}
        </Box>
      ) : list.length === 0 ? (
        <EmptyState title={t('storePage.noGroupsTitle')} body={s.active ? t('storePage.noGroupsBody') : t('storePage.notActive')} action={s.active ? { label: t('nav.startGroup'), to: '/start' } : undefined} />
      ) : (
        <>
          <Box sx={cardGridSx}>
            {list.map((g) => (
              <GroupCard key={g.id} group={g} />
            ))}
          </Box>
          {groups.hasNextPage && (
            <Button sx={{ mt: 3 }} variant="outlined" color="secondary" onClick={() => groups.fetchNextPage()} disabled={groups.isFetchingNextPage}>
              {t('feed.showMore')}
            </Button>
          )}
        </>
      )}
    </>
  );
}
