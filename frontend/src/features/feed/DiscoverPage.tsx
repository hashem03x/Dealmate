import { faChevronDown, faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Accordion, AccordionDetails, AccordionSummary, Box, Button, Chip, InputAdornment, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink, useSearchParams } from 'react-router';
import { Bdi, EmptyState, ErrorState } from '../../components/common';
import { cardGridSx, GroupCard, GroupCardSkeleton } from '../../components/GroupCard';
import { MerchantCta } from '../merchant/MerchantSignupPage';
import { PrelaunchFeedSection } from '../prelaunch/PrelaunchFeed';
import { api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { Group } from '../../types';
import { useAuth } from '../auth/AuthContext';

interface FeedPage {
  groups: Group[];
  nextCursor: string | null;
}

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setV(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return v;
}

/** One orchestrated moment: a bundle filling spot by spot, then holding. Respects reduced motion. */
function HeroRail() {
  const { t } = useTranslation();
  const people = [
    { name: t('hero.you'), item: t('hero.exampleItem1') },
    { name: t('hero.exampleKarim'), item: t('hero.exampleItem2') },
    { name: t('hero.exampleLaila'), item: t('hero.exampleItem3') },
  ];
  return (
    <Box aria-label={t('hero.exampleLabel')} role="figure" sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.xl}px`, p: { xs: 2.5, sm: 3 }, maxWidth: 440, width: '100%' }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {t('hero.exampleOffer')}
        </Typography>
        {/* Illustration only — never presented as a real group or real people. */}
        <Box component="span" sx={{ px: 1, py: 0.25, borderRadius: 999, bgcolor: tokens.saffronTint, color: tokens.saffronDark, fontSize: '0.75rem', fontWeight: 600, flexShrink: 0 }}>
          {t('hero.exampleLabel')}
        </Box>
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
        {people.map((p, i) => (
          <Box key={p.name} sx={{ flex: 1, minWidth: 0 }}>
            <Box
              sx={{
                height: 56,
                borderRadius: `${tokens.radius.md}px`,
                border: `1.5px dashed ${tokens.lineStrong}`,
                position: 'relative',
                overflow: 'hidden',
                '&::after': {
                  content: '""',
                  position: 'absolute',
                  inset: -2,
                  bgcolor: tokens.teal,
                  transformOrigin: 'bottom',
                  animation: `dm-fill 0.5s ${0.4 + i * 0.55}s cubic-bezier(.2,.7,.2,1) both`,
                },
                '@keyframes dm-fill': { from: { transform: 'scaleY(0)' }, to: { transform: 'scaleY(1)' } },
              }}
            />
            <Typography variant="body2" sx={{ mt: 1, fontWeight: 600 }}>
              {p.name}
            </Typography>
            <Typography variant="caption" component="p">
              {p.item}
            </Typography>
            <Typography variant="body2" className="tnum" color="primary.dark" sx={{ fontWeight: 600 }}>
              {t('hero.examplePrice')}
            </Typography>
          </Box>
        ))}
      </Stack>
      <Typography variant="body2" sx={{ mt: 2, pt: 2, borderTop: `1px solid ${tokens.line}` }} color="text.secondary">
        {t('hero.exampleFoot')}
      </Typography>
    </Box>
  );
}

function Hero() {
  const { t } = useTranslation();
  const steps = [
    [t('hero.step1Title'), t('hero.step1Body')],
    [t('hero.step2Title'), t('hero.step2Body')],
    [t('hero.step3Title'), t('hero.step3Body')],
  ];
  return (
    <Box component="section" sx={{ display: 'grid', gap: { xs: 4, md: 6 }, gridTemplateColumns: { md: 'minmax(0, 1.1fr) minmax(0, 1fr)' }, alignItems: 'center', pb: { xs: 5, md: 7 }, mb: { xs: 4, md: 5 }, borderBottom: `1px solid ${tokens.line}` }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="h1" sx={{ fontSize: { xs: '1.875rem', md: '2.75rem' }, maxWidth: 560 }}>
          {t('hero.title')}
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 2, maxWidth: 520, fontSize: '1.0625rem' }}>
          {t('hero.subtitle')}
        </Typography>
        <Typography variant="h5" component="h2" sx={{ mt: 4, mb: 1.5 }}>
          {t('hero.howTitle')}
        </Typography>
        <Stack component="ol" spacing={2} sx={{ listStyle: 'none', p: 0, m: 0, maxWidth: 520 }}>
          {steps.map(([title, body], i) => (
            <Stack component="li" key={title} direction="row" spacing={2}>
              <Box sx={{ width: 28, height: 28, flexShrink: 0, borderRadius: '50%', border: `1.5px solid ${tokens.ink}`, display: 'grid', placeItems: 'center', fontWeight: 600, fontSize: '0.875rem' }}>{i + 1}</Box>
              <Box>
                <Typography sx={{ fontWeight: 600 }}>{title}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {body}
                </Typography>
              </Box>
            </Stack>
          ))}
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 4 }}>
          <Button component={RouterLink} to="/start" variant="contained" size="large">
            {t('hero.startCta')}
          </Button>
          <Button component="a" href="#groups" variant="outlined" color="secondary" size="large">
            {t('hero.browse')}
          </Button>
        </Stack>
      </Box>
      <Box sx={{ display: 'flex', justifyContent: { md: 'flex-end' }, minWidth: 0 }}>
        <HeroRail />
      </Box>
    </Box>
  );
}

/** Plain answers to the questions that decide whether someone trusts a group purchase. */
function Faq() {
  const { t } = useTranslation();
  const items = [1, 2, 3, 4] as const;
  return (
    <Box component="section" aria-labelledby="faq-title" sx={{ mt: { xs: 6, md: 8 }, maxWidth: 760 }}>
      <Typography id="faq-title" variant="h3" component="h2" sx={{ mb: 2 }}>
        {t('landing.faqTitle')}
      </Typography>
      {items.map((n) => (
        <Accordion key={n} disableGutters elevation={0} sx={{ bgcolor: 'transparent', borderBottom: `1px solid ${tokens.line}`, '&::before': { display: 'none' } }}>
          <AccordionSummary expandIcon={<FontAwesomeIcon icon={faChevronDown} style={{ fontSize: 14 }} />} sx={{ px: 0, minHeight: 56 }}>
            <Typography sx={{ fontWeight: 600 }}>{t(`landing.faq${n}Q`)}</Typography>
          </AccordionSummary>
          <AccordionDetails sx={{ px: 0, pt: 0 }}>
            <Typography color="text.secondary">{t(`landing.faq${n}A`)}</Typography>
          </AccordionDetails>
        </Accordion>
      ))}
    </Box>
  );
}

export function DiscoverPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as 'open' | 'filled') || 'open';
  const category = params.get('category') ?? '';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDebounced(search.trim());

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (q) next.set('q', q);
    else next.delete('q');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [q, params, setParams]);

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<{ categories: string[] }>('/groups/categories'), staleTime: 300_000 });
  const feed = useInfiniteQuery({
    queryKey: ['feed', { q, category, status }],
    queryFn: ({ pageParam, signal }) => {
      const sp = new URLSearchParams({ status, limit: '12' });
      if (q) sp.set('search', q);
      if (category) sp.set('category', category);
      if (pageParam) sp.set('cursor', pageParam);
      return api<FeedPage>(`/groups?${sp}`, { signal });
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const groups = feed.data?.pages.flatMap((p) => p.groups) ?? [];
  const filtered = Boolean(q || category);

  return (
    <>
      {!user && <Hero />}
      <Box component="section" id="groups" aria-labelledby="groups-title">
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { md: 'flex-end' }, mb: 2 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography id="groups-title" variant="h2" component={user ? 'h1' : 'h2'}>
              {status === 'open' ? t('feed.openTitle') : t('feed.filledTitle')}
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>
              {status === 'open' ? t('feed.openSubtitle') : t('feed.filledSubtitle')}
            </Typography>
          </Box>
          <TextField
            placeholder={t('feed.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            size="small"
            sx={{ width: { xs: '100%', md: 320 }, flexShrink: 0 }}
            slotProps={{
              input: { startAdornment: <InputAdornment position="start"><FontAwesomeIcon icon={faMagnifyingGlass} style={{ color: tokens.inkSubtle }} /></InputAdornment> },
              htmlInput: { 'aria-label': t('feed.searchLabel'), maxLength: 60, dir: 'auto' },
            }}
          />
        </Stack>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' }, mb: 3, minWidth: 0 }}>
          <Tabs value={status} onChange={(_, v) => setParam('status', v === 'open' ? null : v)} aria-label={t('feed.statusLabel')} sx={{ flexShrink: 0 }}>
            <Tab value="open" label={t('feed.open')} />
            <Tab value="filled" label={t('feed.filled')} />
          </Tabs>
          {(categories.data?.categories.length ?? 0) > 0 && (
            <Stack direction="row" spacing={1} sx={{ overflowX: 'auto', pb: 0.5, minWidth: 0 }} role="group" aria-label={t('feed.categoryLabel')}>
              <Chip label={t('feed.all')} onClick={() => setParam('category', null)} color={!category ? 'secondary' : 'default'} variant={!category ? 'filled' : 'outlined'} />
              {categories.data?.categories.map((c) => (
                <Chip key={c} label={<Bdi>{c}</Bdi>} onClick={() => setParam('category', c === category ? null : c)} color={c === category ? 'secondary' : 'default'} variant={c === category ? 'filled' : 'outlined'} />
              ))}
            </Stack>
          )}
        </Stack>

        {feed.isError && <ErrorState error={feed.error} onRetry={() => feed.refetch()} />}
        {feed.isPending ? (
          <Box sx={cardGridSx}>
            {Array.from({ length: 6 }, (_, i) => (
              <GroupCardSkeleton key={i} />
            ))}
          </Box>
        ) : groups.length === 0 && !feed.isError ? (
          filtered ? (
            <EmptyState title={t('feed.noMatchTitle')} body={t('feed.noMatchBody')} />
          ) : (
            <EmptyState
              title={status === 'open' ? t('feed.emptyOpenTitle') : t('feed.emptyFilledTitle')}
              body={t('feed.emptyBody')}
              action={user ? { label: t('nav.startGroup'), to: '/start' } : { label: t('nav.createAccount'), to: '/register' }}
            />
          )
        ) : (
          <>
            <Box sx={cardGridSx}>
              {groups.map((g) => (
                <GroupCard key={g.id} group={g} />
              ))}
            </Box>
            {feed.hasNextPage && (
              <Box sx={{ mt: 4 }}>
                <Button variant="outlined" color="secondary" onClick={() => feed.fetchNextPage()} disabled={feed.isFetchingNextPage}>
                  {feed.isFetchingNextPage ? t('feed.loadingMore') : t('feed.showMore')}
                </Button>
              </Box>
            )}
          </>
        )}
      </Box>
      <PrelaunchFeedSection />
      {(!user || user.role === 'user') && <MerchantCta />}
      {!user && <Faq />}
    </>
  );
}
