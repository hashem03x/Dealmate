import { faCheck, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Box, Button, Container, Link, Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink } from 'react-router';
import { tokens } from '../../theme/theme';
import { usePageMeta } from './seo';
import { BundleFigure, MiniRail, Section, SectionHead, Shot, StepList, StoreKinds, useDisplay } from './ui';

function Hero() {
  const { t } = useTranslation();
  const d = useDisplay();
  return (
    <Box component="section" aria-labelledby="home-title" sx={{ pt: { xs: 4, md: 9 }, pb: { xs: 7, md: 12 } }}>
      <Container maxWidth="lg" sx={{ display: 'grid', gap: { xs: 5, md: 6 }, gridTemplateColumns: { md: 'minmax(0, 7fr) minmax(0, 5fr)' }, alignItems: 'center' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography id="home-title" variant="h1" sx={{ ...d.hero, maxWidth: '11ch' }}>
            {t('site.home.title')}
          </Typography>
          <Typography sx={{ mt: 3, fontSize: { xs: '1.0625rem', md: '1.1875rem' }, color: tokens.inkMuted, maxWidth: 540 }}>{t('site.home.lead')}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 4 }}>
            <Button component={RouterLink} to="/discover" variant="contained" size="large">
              {t('site.home.explore')}
            </Button>
            <Button component={RouterLink} to="/how-it-works" variant="outlined" color="secondary" size="large">
              {t('site.home.how')}
            </Button>
          </Stack>
        </Box>
        <Box sx={{ display: 'flex', justifyContent: { md: 'flex-end' }, minWidth: 0 }}>
          <BundleFigure />
        </Box>
      </Container>
    </Box>
  );
}

/** The everyday problem, then DealMate's third option, drawn with the same spots as the product. */
function Problem() {
  const { t } = useTranslation();
  const d = useDisplay();
  const options = [
    { title: t('site.home.problem.buyAll'), body: t('site.home.problem.buyAllBody'), rail: ['mine', 'extra', 'extra'] as const, good: false },
    { title: t('site.home.problem.skip'), body: t('site.home.problem.skipBody'), rail: ['empty', 'empty', 'empty'] as const, good: false },
    { title: t('site.home.problem.share'), body: t('site.home.problem.shareBody'), rail: ['mine', 'other', 'other'] as const, good: true },
  ];
  return (
    <Section tone="paper" labelledBy="problem-title">
      <SectionHead id="problem-title" title={t('site.home.problem.title')} lead={t('site.home.problem.body')} />
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: { xs: 2, md: 3 }, gridTemplateColumns: { md: 'repeat(3, minmax(0, 1fr))' } }}>
        {options.map((o) => (
          <Box
            component="li"
            key={o.title}
            sx={{
              p: { xs: 2.5, md: 3 },
              borderRadius: '12px',
              border: `1px solid ${o.good ? tokens.teal : tokens.line}`,
              bgcolor: o.good ? tokens.tealTint : tokens.limestone,
            }}
          >
            <MiniRail kinds={[...o.rail]} />
            <Stack direction="row" spacing={1.25} sx={{ alignItems: 'baseline', mt: 2.5 }}>
              <FontAwesomeIcon icon={o.good ? faCheck : faXmark} style={{ color: o.good ? tokens.tealDark : tokens.inkSubtle, fontSize: 16, flexShrink: 0 }} />
              <Typography variant="h3" sx={{ ...d.h3, color: o.good ? tokens.tealDark : tokens.ink }}>
                {o.title}
              </Typography>
            </Stack>
            <Typography sx={{ mt: 1, color: o.good ? tokens.ink : tokens.inkMuted }}>{o.body}</Typography>
          </Box>
        ))}
      </Box>
    </Section>
  );
}

export function useSteps() {
  const { t } = useTranslation();
  return [
    { title: t('site.steps.find'), body: t('site.steps.findBody') },
    { title: t('site.steps.group'), body: t('site.steps.groupBody') },
    { title: t('site.steps.pick'), body: t('site.steps.pickBody') },
    { title: t('site.steps.fill'), body: t('site.steps.fillBody') },
    { title: t('site.steps.unlock'), body: t('site.steps.unlockBody') },
  ];
}

function HowItWorks() {
  const { t } = useTranslation();
  return (
    <Section id="how" labelledBy="how-title">
      <SectionHead id="how-title" title={t('site.home.steps.title')} lead={t('site.home.steps.lead')} />
      <StepList steps={useSteps()} columns={5} />
      <Link component={RouterLink} to="/how-it-works" sx={{ display: 'inline-block', mt: 5, fontWeight: 700, color: tokens.tealDark }}>
        {t('site.home.steps.more')}
      </Link>
    </Section>
  );
}

function Screens() {
  const { t } = useTranslation();
  return (
    <Section tone="paper" labelledBy="screens-title">
      <Box sx={{ display: 'grid', gap: { xs: 4, md: 8 }, gridTemplateColumns: { md: 'minmax(0, 4fr) minmax(0, 7fr)' }, alignItems: 'center' }}>
        <SectionHead id="screens-title" title={t('site.home.screens.title')} lead={t('site.home.screens.body')} sx={{ mb: 0 }} />
        <Box sx={{ display: 'grid', gap: { xs: 1.5, sm: 3 }, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', alignItems: 'start' }}>
          <Shot name="group" alt={t('site.home.screens.groupAlt')} caption={t('site.home.screens.groupCaption')} />
          <Shot name="join" alt={t('site.home.screens.joinAlt')} caption={t('site.home.screens.joinCaption')} sx={{ mt: { xs: 4, md: 8 } }} />
        </Box>
      </Box>
    </Section>
  );
}

function Why() {
  const { t } = useTranslation();
  const d = useDisplay();
  const items = [
    [t('site.home.why.need'), t('site.home.why.needBody')],
    [t('site.home.why.people'), t('site.home.why.peopleBody')],
    [t('site.home.why.choose'), t('site.home.why.chooseBody')],
    [t('site.home.why.discover'), t('site.home.why.discoverBody')],
    [t('site.home.why.share'), t('site.home.why.shareBody')],
  ];
  return (
    <Section labelledBy="why-title">
      <SectionHead id="why-title" title={t('site.home.why.title')} />
      <Box component="dl" sx={{ m: 0, display: 'grid', columnGap: 4, rowGap: { xs: 3, md: 4 }, gridTemplateColumns: { sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' } }}>
        {items.map(([title, body]) => (
          <Box key={title} sx={{ pt: 2, borderTop: `1px solid ${tokens.lineStrong}` }}>
            <Typography component="dt" sx={{ ...d.h3, fontSize: '1.0625rem' }}>
              {title}
            </Typography>
            <Typography component="dd" sx={{ m: 0, mt: 0.75, color: tokens.inkMuted }}>
              {body}
            </Typography>
          </Box>
        ))}
      </Box>
    </Section>
  );
}

function MerchantBand() {
  const { t } = useTranslation();
  const d = useDisplay();
  return (
    <Section tone="ink" labelledBy="home-merchants-title" sx={{ py: { xs: 6, md: 8 } }}>
      <Box sx={{ display: 'grid', gap: 3, gridTemplateColumns: { md: 'minmax(0, 1fr) auto' }, alignItems: 'center' }}>
        <Box sx={{ maxWidth: 640 }}>
          <Typography id="home-merchants-title" variant="h2" sx={{ ...d.h2, color: '#fff' }}>
            {t('site.home.merchants.title')}
          </Typography>
          <Typography sx={{ mt: 1.5, color: 'rgba(255,255,255,.78)' }}>{t('site.home.merchants.body')}</Typography>
        </Box>
        <Button component={RouterLink} to="/merchants" variant="contained" color="warning" size="large" sx={{ color: tokens.ink, fontWeight: 700, justifySelf: { md: 'end' } }}>
          {t('site.home.merchants.cta')}
        </Button>
      </Box>
    </Section>
  );
}

export function FinalCta({ title, primary, secondary }: { title: string; primary: { label: string; to: string }; secondary?: { label: string; to: string } }) {
  const d = useDisplay();
  return (
    <Section labelledBy="final-title" sx={{ py: { xs: 8, md: 14 } }}>
      <Box sx={{ display: 'grid', gap: { xs: 4, md: 6 }, gridTemplateColumns: { md: 'minmax(0, 1fr) auto' }, alignItems: 'end' }}>
        <Typography id="final-title" variant="h2" sx={{ ...d.hero, fontSize: d.rtl ? 'clamp(1.9rem, 1.2rem + 2.6vw, 3.25rem)' : 'clamp(2.1rem, 1.2rem + 3vw, 3.75rem)', maxWidth: '18ch' }}>
          {title}
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <Button component={RouterLink} to={primary.to} variant="contained" size="large">
            {primary.label}
          </Button>
          {secondary && (
            <Button component={RouterLink} to={secondary.to} variant="outlined" color="secondary" size="large">
              {secondary.label}
            </Button>
          )}
        </Stack>
      </Box>
    </Section>
  );
}

export function LandingPage() {
  const { t } = useTranslation();
  usePageMeta('home');
  return (
    <>
      <Hero />
      <Problem />
      <HowItWorks />
      <Screens />
      <Section labelledBy="store-kinds" sx={{ pb: 0, pt: { xs: 7, md: 12 } }}>
        <StoreKinds />
      </Section>
      <Why />
      <MerchantBand />
      <FinalCta title={t('site.home.final.title')} primary={{ label: t('site.home.final.cta'), to: '/discover' }} secondary={{ label: t('site.home.final.secondary'), to: '/register' }} />
    </>
  );
}
