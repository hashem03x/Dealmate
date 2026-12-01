import { Box, Button, Container, Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink } from 'react-router';
import { tokens } from '../../theme/theme';
import { usePageMeta } from './seo';
import { FaqList, MiniRail, Section, SectionHead, Shot, SpotList, StepList, useDisplay } from './ui';

const PARTNER_SIGNUP = '/merchant/register';

/**
 * The partnership offer. There is no subscription or checkout in the product: registering is free and
 * the DealMate team confirms partnership terms (including the free month) directly with the merchant.
 */
function FreeMonth({ headingId, compact = false }: { headingId: string; compact?: boolean }) {
  const { t } = useTranslation();
  const d = useDisplay();
  return (
    <Box
      sx={{
        position: 'relative',
        p: { xs: 3, md: compact ? 4 : 4.5 },
        borderRadius: '16px',
        border: `2px dashed ${tokens.saffron}`,
        bgcolor: tokens.saffronTint,
        width: '100%',
        maxWidth: 480,
      }}
    >
      <Box sx={{ mb: 2.5, width: 72 }}>
        <MiniRail kinds={['other', 'other', 'empty']} height={22} />
      </Box>
      <Typography id={headingId} variant="h2" sx={{ ...d.h2, fontSize: d.rtl ? 'clamp(1.75rem, 1.2rem + 2vw, 2.5rem)' : 'clamp(1.9rem, 1.3rem + 2.2vw, 2.85rem)', color: tokens.ink }}>
        {t('site.merchants.free.title')}
      </Typography>
      <Typography sx={{ mt: 1.25, fontSize: '1.0625rem', color: tokens.ink }}>{t('site.merchants.free.body')}</Typography>
      <Button component={RouterLink} to={PARTNER_SIGNUP} variant="contained" size="large" fullWidth sx={{ mt: 3 }}>
        {t('site.merchants.free.cta')}
      </Button>
      <Typography variant="body2" sx={{ mt: 2, color: tokens.saffronDark }}>
        {t('site.merchants.free.note')}
      </Typography>
    </Box>
  );
}

function Hero() {
  const { t } = useTranslation();
  const d = useDisplay();
  return (
    <Box component="section" aria-labelledby="merchants-title" sx={{ pt: { xs: 4, md: 9 }, pb: { xs: 7, md: 12 } }}>
      <Container maxWidth="lg" sx={{ display: 'grid', gap: { xs: 5, md: 6 }, gridTemplateColumns: { md: 'minmax(0, 7fr) minmax(0, 5fr)' }, alignItems: 'center' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography id="merchants-title" variant="h1" sx={{ ...d.hero, fontSize: d.rtl ? 'clamp(2.1rem, 1.2rem + 3.6vw, 3.9rem)' : 'clamp(2.3rem, 1.2rem + 3.9vw, 4.4rem)', maxWidth: '15ch' }}>
            {t('site.merchants.title')}
          </Typography>
          <Typography sx={{ mt: 3, fontSize: { xs: '1.0625rem', md: '1.1875rem' }, color: tokens.inkMuted, maxWidth: 560 }}>{t('site.merchants.lead')}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 4 }}>
            <Button component={RouterLink} to={PARTNER_SIGNUP} variant="contained" size="large">
              {t('site.merchants.free.cta')}
            </Button>
            <Button component="a" href="#joining" variant="outlined" color="secondary" size="large">
              {t('site.merchants.seeHow')}
            </Button>
          </Stack>
        </Box>
        <Box sx={{ display: 'flex', justifyContent: { md: 'flex-end' }, minWidth: 0 }}>
          <FreeMonth headingId="free-month-title" />
        </Box>
      </Container>
    </Box>
  );
}

function ProblemAndSolution() {
  const { t } = useTranslation();
  const d = useDisplay();
  return (
    <Section tone="paper" labelledBy="m-problem-title">
      <Box sx={{ display: 'grid', gap: { xs: 6, md: 10 }, gridTemplateColumns: { md: 'minmax(0, 6fr) minmax(0, 5fr)' }, alignItems: 'center' }}>
        <Box>
          <Typography id="m-problem-title" variant="h2" sx={d.h2}>
            {t('site.merchants.problem.title')}
          </Typography>
          <Typography sx={{ mt: 2, fontSize: '1.0625rem', color: tokens.inkMuted, maxWidth: 560 }}>{t('site.merchants.problem.body')}</Typography>
          <Typography id="m-solution-title" variant="h2" sx={{ ...d.h2, mt: { xs: 6, md: 8 }, pt: { xs: 6, md: 8 }, borderTop: `1px solid ${tokens.line}` }}>
            {t('site.merchants.solution.title')}
          </Typography>
          <Typography sx={{ mt: 2, fontSize: '1.0625rem', color: tokens.inkMuted, maxWidth: 560 }}>{t('site.merchants.solution.body')}</Typography>
        </Box>
        <Box sx={{ maxWidth: { xs: 340, md: 400 }, mx: { xs: 'auto', md: 0 }, justifySelf: { md: 'end' }, width: '100%' }}>
          <Shot name="join" alt={t('site.merchants.solution.joinAlt')} />
        </Box>
      </Box>
    </Section>
  );
}

function Benefits() {
  const { t } = useTranslation();
  const items = [
    t('site.merchants.benefits.channel'),
    t('site.merchants.benefits.together'),
    t('site.merchants.benefits.variants'),
    t('site.merchants.benefits.dashboard'),
    t('site.merchants.benefits.interest'),
    t('site.merchants.benefits.connect'),
  ];
  return (
    <Section labelledBy="benefits-title">
      <Box sx={{ display: 'grid', gap: { xs: 1, md: 8 }, gridTemplateColumns: { md: 'minmax(0, 5fr) minmax(0, 7fr)' } }}>
        <SectionHead id="benefits-title" title={t('site.merchants.benefits.title')} />
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { sm: 'repeat(2, minmax(0, 1fr))' }, alignContent: 'start' }}>
          <SpotList items={items.slice(0, 3)} />
          <SpotList items={items.slice(3)} />
        </Box>
      </Box>
    </Section>
  );
}

function Joining() {
  const { t } = useTranslation();
  return (
    <Section id="joining" tone="paper" labelledBy="joining-title">
      <SectionHead id="joining-title" title={t('site.merchants.integration.title')} lead={t('site.merchants.integration.lead')} />
      <StepList
        columns={4}
        steps={[
          { title: t('site.merchants.integration.register'), body: t('site.merchants.integration.registerBody') },
          { title: t('site.merchants.integration.connect'), body: t('site.merchants.integration.connectBody') },
          { title: t('site.merchants.integration.review'), body: t('site.merchants.integration.reviewBody') },
          { title: t('site.merchants.integration.live'), body: t('site.merchants.integration.liveBody') },
        ]}
      />
    </Section>
  );
}

function Platforms() {
  const { t } = useTranslation();
  const d = useDisplay();
  const platforms = [
    { name: 'Shopify', lead: t('site.merchants.platforms.shopify'), items: [t('site.merchants.platforms.shopify1'), t('site.merchants.platforms.shopify2'), t('site.merchants.platforms.shopify3')] },
    { name: 'WooCommerce', lead: t('site.merchants.platforms.woo'), items: [t('site.merchants.platforms.woo1'), t('site.merchants.platforms.woo2'), t('site.merchants.platforms.woo3')] },
  ];
  return (
    <Section labelledBy="platforms-title">
      <SectionHead id="platforms-title" title={t('site.merchants.platforms.title')} />
      <Box sx={{ display: 'grid', gap: { xs: 2, md: 3 }, gridTemplateColumns: { md: 'repeat(2, minmax(0, 1fr))' } }}>
        {platforms.map((p) => (
          <Box key={p.name} sx={{ bgcolor: tokens.surface, border: `1px solid ${tokens.line}`, borderRadius: '12px', p: { xs: 3, md: 4 } }}>
            <Typography variant="h3" dir="ltr" sx={{ ...d.h3, fontSize: '1.75rem', textAlign: 'start', fontFamily: '"Quantico", sans-serif' }}>
              {p.name}
            </Typography>
            <Typography sx={{ mt: 1.5, mb: 3, color: tokens.inkMuted }}>{p.lead}</Typography>
            <SpotList dense items={p.items} />
          </Box>
        ))}
      </Box>
    </Section>
  );
}

function Dashboard() {
  const { t } = useTranslation();
  return (
    <Section tone="ink" labelledBy="dash-title">
      <Box sx={{ display: 'grid', gap: { xs: 4, md: 8 }, gridTemplateColumns: { md: 'minmax(0, 4fr) minmax(0, 8fr)' }, alignItems: 'start' }}>
        <Box sx={{ position: { md: 'sticky' }, top: { md: 104 } }}>
          <SectionHead id="dash-title" invert title={t('site.merchants.dashboard.title')} lead={t('site.merchants.dashboard.lead')} sx={{ mb: 4 }} />
          <SpotList
            invert
            dense
            items={[
              t('site.merchants.dashboard.status'),
              t('site.merchants.dashboard.checklist'),
              t('site.merchants.dashboard.counts'),
              t('site.merchants.dashboard.picks'),
              t('site.merchants.dashboard.privacy'),
            ]}
          />
        </Box>
        <Stack spacing={{ xs: 2, md: 3 }} sx={{ minWidth: 0 }}>
          <Shot name="dashboard" alt={t('site.merchants.dashboard.overviewAlt')} />
          <Shot name="group-detail" alt={t('site.merchants.dashboard.detailAlt')} />
        </Stack>
      </Box>
    </Section>
  );
}

function Faq() {
  const { t } = useTranslation();
  const keys = ['cost', 'checkout', 'offers', 'privacy', 'time', 'sales', 'platform'] as const;
  return (
    <Section labelledBy="m-faq-title">
      <FaqList id="m-faq-title" title={t('site.merchants.faq.title')} items={keys.map((k) => ({ q: t(`site.merchants.faq.${k}Q`), a: t(`site.merchants.faq.${k}A`) }))} />
    </Section>
  );
}

function Final() {
  const { t } = useTranslation();
  const d = useDisplay();
  return (
    <Section tone="paper" labelledBy="m-final-title">
      <Box sx={{ display: 'grid', gap: { xs: 4, md: 8 }, gridTemplateColumns: { md: 'minmax(0, 1fr) minmax(0, 1fr)' }, alignItems: 'center' }}>
        <Box>
          <Typography id="m-final-title" variant="h2" sx={{ ...d.hero, fontSize: d.rtl ? 'clamp(1.9rem, 1.2rem + 2.6vw, 3.25rem)' : 'clamp(2.1rem, 1.2rem + 3vw, 3.75rem)' }}>
            {t('site.merchants.final.title')}
          </Typography>
          <Typography sx={{ mt: 2, fontSize: '1.0625rem', color: tokens.inkMuted, maxWidth: 480 }}>{t('site.merchants.final.body')}</Typography>
        </Box>
        <Box sx={{ display: 'flex', justifyContent: { md: 'flex-end' } }}>
          <FreeMonth headingId="free-month-final" compact />
        </Box>
      </Box>
    </Section>
  );
}

export function MerchantsPage() {
  usePageMeta('merchants');
  return (
    <>
      <Hero />
      <ProblemAndSolution />
      <Benefits />
      <Joining />
      <Platforms />
      <Dashboard />
      <Faq />
      <Final />
    </>
  );
}
