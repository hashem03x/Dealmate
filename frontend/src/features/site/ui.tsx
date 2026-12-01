import { faChevronDown } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Accordion, AccordionDetails, AccordionSummary, Box, Container, Stack, ThemeProvider, Typography, type SxProps, type Theme } from '@mui/material';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../i18n/LocaleProvider';
import { createAppTheme, tokens } from '../../theme/theme';

/**
 * Public website typography. Quantico carries every Latin glyph (headings, body, navigation, buttons).
 * Quantico has no Arabic, so Arabic falls through per glyph to Reem Kufi for headings (a geometric
 * Kufi whose square construction matches Quantico's) and Readex Pro for running text.
 */
export const SITE_FONTS = {
  body: '"Quantico", "Readex Pro", "Segoe UI", system-ui, -apple-system, sans-serif',
  display: '"Quantico", "Reem Kufi", "Readex Pro", "Segoe UI", system-ui, -apple-system, sans-serif',
};

export function SiteTheme({ children }: { children: ReactNode }) {
  const { dir } = useLocale();
  const theme = useMemo(() => createAppTheme(dir, SITE_FONTS), [dir]);
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
}

/** Large display sizes, tuned per script: Arabic needs more line height and a slightly smaller size. */
export function useDisplay() {
  const { dir } = useLocale();
  const rtl = dir === 'rtl';
  return {
    rtl,
    hero: {
      fontFamily: SITE_FONTS.display,
      fontWeight: 700,
      fontSize: rtl ? 'clamp(2.25rem, 1.3rem + 4vw, 4.25rem)' : 'clamp(2.6rem, 1.3rem + 4.8vw, 5.25rem)',
      lineHeight: rtl ? 1.3 : 1.02,
      letterSpacing: rtl ? 0 : '-0.015em',
    },
    h2: {
      fontFamily: SITE_FONTS.display,
      fontWeight: 700,
      fontSize: rtl ? 'clamp(1.6rem, 1.15rem + 1.6vw, 2.35rem)' : 'clamp(1.75rem, 1.2rem + 1.9vw, 2.7rem)',
      lineHeight: rtl ? 1.4 : 1.1,
      letterSpacing: rtl ? 0 : '-0.01em',
    },
    // Kufi is for display sizes only: small Arabic headings read better in Readex Pro (Latin stays Quantico).
    h3: {
      fontFamily: rtl ? SITE_FONTS.body : SITE_FONTS.display,
      fontWeight: 700,
      fontSize: '1.1875rem',
      lineHeight: rtl ? 1.5 : 1.25,
    },
  } as const;
}

type Tone = 'plain' | 'paper' | 'ink';
const TONES: Record<Tone, SxProps<Theme>> = {
  plain: {},
  paper: { bgcolor: tokens.surface, borderBlock: `1px solid ${tokens.line}` },
  ink: { bgcolor: tokens.ink, color: '#fff' },
};

export function Section({ id, tone = 'plain', labelledBy, children, sx }: { id?: string; tone?: Tone; labelledBy?: string; children: ReactNode; sx?: SxProps<Theme> }) {
  return (
    <Box component="section" id={id} aria-labelledby={labelledBy} sx={[{ py: { xs: 7, md: 12 }, scrollMarginTop: 72 }, TONES[tone], ...(Array.isArray(sx) ? sx : [sx])] as SxProps<Theme>}>
      <Container maxWidth="lg">{children}</Container>
    </Box>
  );
}

export function SectionHead({ id, title, lead, invert = false, sx }: { id: string; title: string; lead?: string; invert?: boolean; sx?: SxProps<Theme> }) {
  const d = useDisplay();
  return (
    <Box sx={[{ maxWidth: 720, mb: { xs: 4, md: 6 } }, ...(Array.isArray(sx) ? sx : [sx])] as SxProps<Theme>}>
      <Typography id={id} variant="h2" sx={{ ...d.h2, color: invert ? '#fff' : tokens.ink }}>
        {title}
      </Typography>
      {lead && <Typography sx={{ mt: 2, fontSize: '1.0625rem', color: invert ? 'rgba(255,255,255,.74)' : tokens.inkMuted, maxWidth: 620 }}>{lead}</Typography>}
    </Box>
  );
}

/* ------------------------------------------------------------------ spots: the brand's own motif */

type SpotKind = 'mine' | 'other' | 'extra' | 'empty' | 'held';

/** A small row of spots, the same visual language as the logo and the app's spot rail. */
export function MiniRail({ kinds, height = 22, label }: { kinds: SpotKind[]; height?: number; label?: string }) {
  return (
    <Box role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} sx={{ display: 'grid', gridTemplateColumns: `repeat(${kinds.length}, minmax(0, 1fr))`, gap: '5px', maxWidth: 156 }}>
      {kinds.map((k, i) => (
        <Box
          key={i}
          sx={{
            height,
            borderRadius: '4px',
            ...(k === 'mine' && { bgcolor: tokens.teal, boxShadow: `0 0 0 2px ${tokens.surface}, 0 0 0 3.5px ${tokens.ink}` }),
            ...(k === 'other' && { bgcolor: tokens.teal }),
            ...(k === 'extra' && { bgcolor: tokens.lineStrong }),
            ...(k === 'empty' && { border: `1.5px dashed ${tokens.lineStrong}` }),
            ...(k === 'held' && { background: `repeating-linear-gradient(135deg, ${tokens.saffron} 0 5px, ${tokens.saffronTint} 5px 10px)` }),
          }}
        />
      ))}
    </Box>
  );
}

/** Bullet list whose markers are spots (claimed teal, or open/dashed for caveats). */
export function SpotList({ items, invert = false, open = false, dense = false }: { items: string[]; invert?: boolean; open?: boolean; dense?: boolean }) {
  return (
    <Stack component="ul" spacing={dense ? 1.25 : 1.75} sx={{ listStyle: 'none', m: 0, p: 0 }}>
      {items.map((text) => (
        <Stack component="li" key={text} direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
          <Box
            aria-hidden
            sx={{
              width: 7,
              height: 15,
              mt: '0.3em',
              flexShrink: 0,
              borderRadius: '2px',
              ...(open ? { border: `1.5px dashed ${invert ? tokens.saffron : tokens.inkSubtle}` } : { bgcolor: invert ? tokens.saffron : tokens.teal }),
            }}
          />
          <Typography sx={{ color: invert ? 'rgba(255,255,255,.86)' : tokens.ink }}>{text}</Typography>
        </Stack>
      ))}
    </Stack>
  );
}

/** A genuine sequence: each marker is a rail that fills one more spot per step. */
export function StepList({ steps, columns = 1 }: { steps: Array<{ title: string; body: string; extra?: ReactNode }>; columns?: 1 | 4 | 5 }) {
  const d = useDisplay();
  return (
    <Box
      component="ol"
      sx={{
        listStyle: 'none',
        m: 0,
        p: 0,
        display: 'grid',
        gap: columns === 1 ? { xs: 4, md: 5 } : { xs: 4, md: 3 },
        gridTemplateColumns: columns === 1 ? '1fr' : { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: `repeat(${columns}, minmax(0, 1fr))` },
      }}
    >
      {steps.map((s, i) => (
        <Box component="li" key={s.title} sx={{ minWidth: 0, pt: 2.5, borderTop: `1px solid ${tokens.lineStrong}` }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', mb: 2 }}>
            <Typography component="span" className="tnum" sx={{ fontFamily: SITE_FONTS.display, fontWeight: 700, fontSize: '1.5rem', lineHeight: 1, color: tokens.tealDark, minWidth: '1.4ch' }}>
              {i + 1}
            </Typography>
            <Box sx={{ flex: 1, maxWidth: 120 }}>
              <MiniRail kinds={steps.map((_, j) => (j <= i ? 'other' : 'empty'))} height={8} />
            </Box>
          </Stack>
          <Typography variant="h3" sx={{ ...d.h3, mb: 1 }}>
            {s.title}
          </Typography>
          <Typography sx={{ color: tokens.inkMuted }}>{s.body}</Typography>
          {s.extra}
        </Box>
      ))}
    </Box>
  );
}

/* ------------------------------------------------------------------ hero illustration */

/**
 * The one orchestrated moment on the site: an offer's spots fill one by one, then the open spot
 * (saffron, dashed, like the logo's last bar) invites the visitor. Reduced motion shows the end state.
 */
export function BundleFigure() {
  const { t } = useTranslation();
  const people = [
    { name: t('site.bundle.salma'), pick: t('site.bundle.pickSalma') },
    { name: t('site.bundle.karim'), pick: t('site.bundle.pickKarim') },
  ];
  return (
    <Box
      role="figure"
      aria-label={t('site.bundle.aria')}
      sx={{
        bgcolor: tokens.surface,
        border: `1px solid ${tokens.line}`,
        borderRadius: '18px',
        p: { xs: 2.5, sm: 3.5 },
        width: '100%',
        maxWidth: 480,
        boxShadow: '0 1px 0 rgba(26,36,33,.04), 0 30px 60px -30px rgba(7,83,74,.35)',
        '@keyframes site-fill': { from: { transform: 'scaleY(0)' }, to: { transform: 'scaleY(1)' } },
        '@keyframes site-edge': { from: { borderColor: tokens.lineStrong }, to: { borderColor: tokens.teal } },
        '@keyframes site-in': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
        '@keyframes site-call': { '0%, 100%': { boxShadow: `0 0 0 0 rgba(233,162,59,0)` }, '50%': { boxShadow: `0 0 0 8px rgba(233,162,59,.18)` } },
      }}
    >
      <Stack aria-hidden direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
        <Typography variant="body2" sx={{ color: tokens.tealDark, fontWeight: 700 }}>
          {t('site.bundle.store')}
        </Typography>
        <Box component="span" sx={{ px: 1, py: 0.25, borderRadius: 999, bgcolor: tokens.saffronTint, color: tokens.saffronDark, fontSize: '0.75rem', fontWeight: 700 }}>
          {t('site.bundle.label')}
        </Box>
      </Stack>
      <Typography aria-hidden sx={{ fontFamily: SITE_FONTS.display, fontWeight: 700, fontSize: { xs: '1.25rem', sm: '1.5rem' }, lineHeight: 1.25, mb: 2.5 }}>
        {t('site.bundle.offer')}
      </Typography>
      <Box aria-hidden sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: { xs: 1, sm: 1.25 } }}>
        {people.map((p, i) => (
          <Box key={p.name} sx={{ position: 'relative', height: { xs: 132, sm: 176 }, borderRadius: '10px', border: `1.5px dashed ${tokens.lineStrong}`, overflow: 'hidden', animation: `site-edge .3s ${0.55 + i * 0.5}s both` }}>
            <Box sx={{ position: 'absolute', inset: -2, bgcolor: tokens.teal, transformOrigin: 'bottom', animation: `site-fill .6s ${0.35 + i * 0.5}s cubic-bezier(.2,.7,.2,1) both` }} />
            <Box sx={{ position: 'absolute', insetInline: 0, bottom: 0, p: { xs: 1.25, sm: 1.75 }, color: '#fff', animation: `site-in .4s ${0.75 + i * 0.5}s ease-out both` }}>
              <Typography sx={{ fontWeight: 700, lineHeight: 1.2 }}>{p.name}</Typography>
              <Typography variant="body2" sx={{ color: 'rgba(255,255,255,.8)' }}>
                {p.pick}
              </Typography>
            </Box>
          </Box>
        ))}
        <Box
          sx={{
            position: 'relative',
            height: { xs: 132, sm: 176 },
            borderRadius: '10px',
            border: `2px dashed ${tokens.saffron}`,
            bgcolor: 'rgba(251,240,220,.55)',
            animation: 'site-in .4s 1.5s ease-out both, site-call 1.6s 1.9s ease-in-out 2',
          }}
        >
          <Box sx={{ position: 'absolute', insetInline: 0, bottom: 0, p: { xs: 1.25, sm: 1.75 } }}>
            <Typography sx={{ fontWeight: 700, lineHeight: 1.2, color: tokens.saffronDark }}>{t('site.bundle.yourSpot')}</Typography>
            <Typography variant="body2" sx={{ color: tokens.saffronDark }}>
              {t('site.bundle.pickYou')}
            </Typography>
          </Box>
        </Box>
      </Box>
      <Stack aria-hidden direction="row" sx={{ justifyContent: 'space-between', mt: 2, pt: 2, borderTop: `1px solid ${tokens.line}`, gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ color: tokens.inkMuted }}>
          {t('site.bundle.status')}
        </Typography>
        <Typography variant="body2" className="tnum" sx={{ fontWeight: 700, color: tokens.tealDark }}>
          {t('site.bundle.each')}
        </Typography>
      </Stack>
    </Box>
  );
}

/* ------------------------------------------------------------------ real product screens */

const SHOTS = {
  group: { w: 640, h: 774 },
  join: { w: 640, h: 846 },
  dashboard: { w: 1400, h: 695 },
  'group-detail': { w: 1400, h: 557 },
} as const;

/** A real DealMate screenshot in the active language, lazy-loaded at its intrinsic size (no layout shift). */
export function Shot({ name, alt, caption, sx }: { name: keyof typeof SHOTS; alt: string; caption?: string; sx?: SxProps<Theme> }) {
  const { lang } = useLocale();
  const { w, h } = SHOTS[name];
  const phone = w < 1000;
  return (
    <Box component="figure" sx={[{ m: 0, minWidth: 0 }, ...(Array.isArray(sx) ? sx : [sx])] as SxProps<Theme>}>
      <Box
        sx={{
          borderRadius: phone ? '22px' : '14px',
          border: `1px solid ${tokens.lineStrong}`,
          bgcolor: tokens.limestone,
          overflow: 'hidden',
          boxShadow: '0 28px 56px -32px rgba(26,36,33,.4)',
          ...(phone && { p: { xs: '5px', sm: '7px' }, bgcolor: tokens.ink, borderColor: tokens.ink }),
        }}
      >
        <Box
          component="img"
          src={`/site/${name}-${lang}.webp`}
          alt={alt}
          width={w}
          height={h}
          loading="lazy"
          decoding="async"
          sx={{ display: 'block', width: '100%', height: 'auto', borderRadius: phone ? { xs: '17px', sm: '16px' } : 0 }}
        />
      </Box>
      {caption && (
        <Typography component="figcaption" variant="body2" sx={{ mt: 1.5, color: tokens.inkMuted }}>
          {caption}
        </Typography>
      )}
    </Box>
  );
}

/* ------------------------------------------------------------------ questions */

export function FaqList({ id, title, items }: { id: string; title: string; items: Array<{ q: string; a: string }> }) {
  const d = useDisplay();
  return (
    <Box sx={{ display: 'grid', gap: { xs: 3, md: 6 }, gridTemplateColumns: { md: 'minmax(0, 1fr) minmax(0, 2fr)' } }}>
      <Typography id={id} variant="h2" sx={d.h2}>
        {title}
      </Typography>
      <Box sx={{ borderTop: `1px solid ${tokens.lineStrong}` }}>
        {items.map(({ q, a }) => (
          <Accordion key={q} disableGutters elevation={0} sx={{ bgcolor: 'transparent', borderBottom: `1px solid ${tokens.lineStrong}`, borderRadius: '0 !important', '&::before': { display: 'none' } }}>
            <AccordionSummary expandIcon={<FontAwesomeIcon icon={faChevronDown} style={{ fontSize: 14, color: tokens.ink }} />} sx={{ px: 0, minHeight: 64 }}>
              <Typography sx={{ fontWeight: 700, pr: 2 }}>{q}</Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ px: 0, pt: 0, pb: 3 }}>
              <Typography sx={{ color: tokens.inkMuted, maxWidth: 640 }}>{a}</Typography>
            </AccordionDetails>
          </Accordion>
        ))}
      </Box>
    </Box>
  );
}

/* ------------------------------------------------------------------ partner vs pre-launch */

/** States plainly what each kind of group can and can't do (checkout isn't open; Pre-Launch never orders). */
export function StoreKinds() {
  const { t } = useTranslation();
  const d = useDisplay();
  return (
    <>
      <SectionHead id="store-kinds" title={t('site.stores.title')} lead={t('site.stores.lead')} />
      <Box sx={{ display: 'grid', gap: { xs: 2, md: 3 }, gridTemplateColumns: { md: 'repeat(2, minmax(0, 1fr))' } }}>
        <Box sx={{ bgcolor: tokens.surface, border: `1px solid ${tokens.line}`, borderTop: `4px solid ${tokens.teal}`, borderRadius: '12px', p: { xs: 3, md: 4 } }}>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Typography variant="h3" sx={d.h3}>
              {t('site.stores.partner')}
            </Typography>
            <MiniRail kinds={['other', 'other', 'other']} height={14} />
          </Stack>
          <Typography sx={{ color: tokens.inkMuted, mb: 3 }}>{t('site.stores.partnerBody')}</Typography>
          <SpotList items={[t('site.stores.partner1'), t('site.stores.partner2')]} />
          <Box sx={{ mt: 2.5, p: 2, borderRadius: '8px', bgcolor: tokens.saffronTint, color: tokens.saffronDark }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {t('site.stores.partner3')}
            </Typography>
          </Box>
        </Box>
        <Box sx={{ border: `1.5px dashed ${tokens.inkSubtle}`, borderRadius: '12px', p: { xs: 3, md: 4 } }}>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Typography variant="h3" sx={d.h3}>
              {t('site.stores.prelaunch')}
            </Typography>
            <MiniRail kinds={['empty', 'empty', 'empty']} height={14} />
          </Stack>
          <Typography sx={{ color: tokens.inkMuted, mb: 3 }}>{t('site.stores.prelaunchBody')}</Typography>
          <SpotList open items={[t('site.stores.prelaunch1'), t('site.stores.prelaunch2'), t('site.stores.prelaunch3')]} />
        </Box>
      </Box>
    </>
  );
}
