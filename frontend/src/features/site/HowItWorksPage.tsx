import { Box, Container, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { SpotRail } from '../../components/SpotRail';
import { tokens } from '../../theme/theme';
import { FinalCta, useSteps } from './LandingPage';
import { usePageMeta } from './seo';
import { FaqList, MiniRail, Section, SectionHead, Shot, StepList, StoreKinds, useDisplay } from './ui';

/** The app's own spot rail, explained: the same component customers see on every group page. */
function Legend() {
  const { t } = useTranslation();
  const d = useDisplay();
  const rows = [
    { kind: 'other' as const, title: t('site.how.legend.claimed'), body: t('site.how.legend.claimedBody') },
    { kind: 'held' as const, title: t('site.how.legend.held'), body: t('site.how.legend.heldBody') },
    { kind: 'empty' as const, title: t('site.how.legend.open'), body: t('site.how.legend.openBody') },
  ];
  return (
    <Section tone="paper" labelledBy="legend-title">
      <Box sx={{ display: 'grid', gap: { xs: 4, md: 8 }, gridTemplateColumns: { md: 'minmax(0, 5fr) minmax(0, 6fr)' }, alignItems: 'center' }}>
        <SectionHead id="legend-title" title={t('site.how.legend.title')} lead={t('site.how.legend.body')} sx={{ mb: 0 }} />
        <Box>
          <Box aria-label={t('site.how.legend.aria')} role="group" sx={{ p: { xs: 2.5, md: 3.5 }, borderRadius: '14px', border: `1px solid ${tokens.line}`, bgcolor: tokens.limestone }}>
            <SpotRail required={4} confirmed={2} reserved={1} size="lg" />
          </Box>
          <Box component="dl" sx={{ m: 0, mt: 3, display: 'grid', gap: 2.5, gridTemplateColumns: { sm: 'repeat(3, minmax(0, 1fr))' } }}>
            {rows.map((r) => (
              <Box key={r.title}>
                <Box sx={{ width: 40, mb: 1.25 }}>
                  <MiniRail kinds={[r.kind]} height={16} />
                </Box>
                <Typography component="dt" sx={{ ...d.h3, fontSize: '1rem' }}>
                  {r.title}
                </Typography>
                <Typography component="dd" variant="body2" sx={{ m: 0, mt: 0.5, color: tokens.inkMuted }}>
                  {r.body}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
    </Section>
  );
}

export function HowItWorksPage() {
  const { t } = useTranslation();
  const d = useDisplay();
  usePageMeta('how');
  const base = useSteps();
  const detail = [t('site.how.detail.find'), t('site.how.detail.group'), t('site.how.detail.pick'), t('site.how.detail.fill'), t('site.how.detail.unlock')];
  const steps = base.map((s, i) => ({ title: s.title, body: detail[i] }));

  return (
    <>
      <Box component="section" aria-labelledby="how-page-title" sx={{ pt: { xs: 4, md: 9 }, pb: { xs: 6, md: 10 } }}>
        <Container maxWidth="lg">
          <Typography id="how-page-title" variant="h1" sx={{ ...d.hero, fontSize: d.rtl ? 'clamp(2rem, 1.2rem + 3vw, 3.5rem)' : 'clamp(2.25rem, 1.2rem + 3.4vw, 4rem)', maxWidth: '16ch' }}>
            {t('site.how.title')}
          </Typography>
          <Typography sx={{ mt: 3, fontSize: { xs: '1.0625rem', md: '1.1875rem' }, color: tokens.inkMuted, maxWidth: 620 }}>{t('site.how.lead')}</Typography>
        </Container>
      </Box>

      <Section labelledBy="how-steps-title" sx={{ pt: 0 }}>
        <Typography id="how-steps-title" variant="h2" sx={{ position: 'absolute', width: '1px', height: '1px', m: '-1px', p: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0 }}>
          {t('site.home.steps.title')}
        </Typography>
        <Box sx={{ display: 'grid', gap: { xs: 5, md: 10 }, gridTemplateColumns: { md: 'minmax(0, 7fr) minmax(0, 4fr)' }, alignItems: 'start' }}>
          <StepList steps={steps} />
          <Box sx={{ position: { md: 'sticky' }, top: { md: 104 }, maxWidth: { xs: 320, md: 'none' }, mx: { xs: 'auto', md: 0 }, width: '100%' }}>
            <Shot name="join" alt={t('site.home.screens.joinAlt')} caption={t('site.home.screens.joinCaption')} />
          </Box>
        </Box>
      </Section>

      <Legend />

      <Section labelledBy="store-kinds">
        <StoreKinds />
      </Section>

      <Section tone="paper" labelledBy="how-faq-title">
        <FaqList
          id="how-faq-title"
          title={t('site.how.faq.title')}
          items={[
            { q: t('site.how.faq.costQ'), a: t('site.how.faq.costA') },
            { q: t('landing.faq1Q'), a: t('landing.faq1A') },
            { q: t('landing.faq2Q'), a: t('landing.faq2A') },
            { q: t('landing.faq3Q'), a: t('landing.faq3A') },
            { q: t('site.how.faq.privacyQ'), a: t('site.how.faq.privacyA') },
          ]}
        />
      </Section>

      <FinalCta title={t('site.how.cta')} primary={{ label: t('site.home.explore'), to: '/discover' }} secondary={{ label: t('site.home.final.secondary'), to: '/register' }} />
    </>
  );
}
