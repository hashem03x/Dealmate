import { Box, Container, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { useLocale } from '../../../i18n/LocaleProvider';
import { tokens } from '../../../theme/theme';
import { usePageMeta } from '../seo';
import { SpotList, useDisplay } from '../ui';
import ar from './policy.ar';
import en from './policy.en';
import { pendingItems, type Block, type PolicyDoc } from './types';

const POLICIES: Record<'ar' | 'en', PolicyDoc> = { ar, en };

/** An undecided item: the same dashed saffron edge the site uses for an open spot. */
function Pending({ label, text }: { label: string; text: string }) {
  return (
    <Box sx={{ my: 2, px: 2, py: 1.5, borderRadius: '10px', border: `1.5px dashed ${tokens.saffron}`, bgcolor: tokens.saffronTint }}>
      <Typography component="span" variant="body2" sx={{ display: 'block', fontWeight: 700, color: tokens.ink, mb: 0.25 }}>
        {label}
      </Typography>
      <Typography component="span" variant="body2" sx={{ display: 'block', color: tokens.ink }}>
        {text}
      </Typography>
    </Box>
  );
}

const EMAIL = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/;

/** Email addresses in the text become mail links, kept left-to-right inside Arabic text. */
function withEmails(text: string) {
  return text.split(EMAIL).map((part, i) =>
    i % 2 ? (
      <Link key={i} href={`mailto:${part}`} dir="ltr" sx={{ fontWeight: 600, unicodeBidi: 'isolate' }}>
        {part}
      </Link>
    ) : (
      part
    ),
  );
}

function Blocks({ blocks, doc }: { blocks: Block[]; doc: PolicyDoc }) {
  const d = useDisplay();
  return (
    <>
      {blocks.map((b, i) => {
        if ('h' in b)
          return (
            <Typography key={i} variant="h3" sx={{ ...d.h3, fontSize: '1.0625rem', mt: i === 0 ? 0 : 3.5, mb: 1.5 }}>
              {b.h}
            </Typography>
          );
        if ('list' in b)
          return (
            <Box key={i} sx={{ my: 2 }}>
              <SpotList items={b.list} dense />
            </Box>
          );
        if ('pending' in b) return <Pending key={i} label={doc.pendingLabel} text={b.pending} />;
        return (
          <Typography key={i} sx={{ my: 2 }}>
            {withEmails(b.p)}
          </Typography>
        );
      })}
    </>
  );
}

export function PrivacyPage() {
  const { lang } = useLocale();
  const d = useDisplay();
  usePageMeta('privacy');
  const doc = POLICIES[lang === 'ar' ? 'ar' : 'en'];
  const draft = pendingItems(doc).length > 0;
  const date = doc.effectiveDate
    ? new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${doc.effectiveDate}T00:00:00`))
    : null;

  return (
    <Container maxWidth="lg" sx={{ pt: { xs: 4, md: 8 }, pb: { xs: 8, md: 12 } }}>
      <Box component="header" sx={{ maxWidth: 760, mb: { xs: 4, md: 6 } }}>
        <Typography variant="h1" sx={{ ...d.hero, fontSize: d.rtl ? 'clamp(2rem, 1.3rem + 2.4vw, 3rem)' : 'clamp(2.25rem, 1.4rem + 2.6vw, 3.4rem)' }}>
          {doc.title}
        </Typography>
        <Typography variant="body2" sx={{ mt: 2, color: tokens.inkMuted }}>
          {doc.effective}: {date ?? doc.pendingLabel}
        </Typography>
        <Typography sx={{ mt: 2.5, fontSize: { xs: '1.0625rem', md: '1.125rem' }, color: tokens.inkMuted }}>{doc.intro}</Typography>
        {draft && (
          <Box role="note" sx={{ mt: 3, p: 2.5, borderRadius: '12px', border: `1.5px dashed ${tokens.saffron}`, bgcolor: tokens.saffronTint }}>
            <Typography sx={{ fontWeight: 700 }}>{doc.draft.title}</Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {doc.draft.body}
            </Typography>
          </Box>
        )}
      </Box>

      <Box sx={{ display: 'grid', gap: { xs: 5, md: 8 }, gridTemplateColumns: { md: 'minmax(0, 3fr) minmax(0, 8fr)' }, alignItems: 'start' }}>
        <Box component="nav" aria-labelledby="privacy-contents" sx={{ position: { md: 'sticky' }, top: { md: 96 }, p: { xs: 2.5, md: 0 }, borderRadius: '12px', bgcolor: { xs: tokens.surface, md: 'transparent' }, border: { xs: `1px solid ${tokens.line}`, md: 'none' } }}>
          <Typography id="privacy-contents" sx={{ fontWeight: 700, mb: 1.5 }}>
            {doc.contents}
          </Typography>
          <Stack component="ol" spacing={1} sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {doc.sections.map((s, i) => (
              <li key={s.id}>
                <Box component={RouterLink} to={`#${s.id}`} sx={{ display: 'flex', gap: 1.25, color: tokens.inkMuted, textDecoration: 'none', fontSize: '0.9375rem', '&:hover': { color: tokens.ink, textDecoration: 'underline' } }}>
                  <Box component="span" aria-hidden sx={{ minWidth: '1.5em', color: tokens.inkSubtle, fontVariantNumeric: 'tabular-nums' }}>
                    {i + 1}.
                  </Box>
                  {s.title}
                </Box>
              </li>
            ))}
          </Stack>
        </Box>

        <Box component="article" sx={{ maxWidth: 760 }}>
          {doc.sections.map((s, i) => (
            <Box component="section" key={s.id} aria-labelledby={`${s.id}-title`} sx={{ pb: 4, mb: 4, borderBottom: i < doc.sections.length - 1 ? `1px solid ${tokens.line}` : 'none' }}>
              <Typography id={s.id} variant="h2" sx={{ ...d.h2, fontSize: d.rtl ? '1.5rem' : '1.625rem', mb: 2, scrollMarginTop: 96 }}>
                <Box component="span" id={`${s.id}-title`}>
                  <Box component="span" sx={{ color: tokens.teal }}>{i + 1}. </Box>
                  {s.title}
                </Box>
              </Typography>
              <Blocks blocks={s.blocks} doc={doc} />
            </Box>
          ))}
        </Box>
      </Box>
    </Container>
  );
}
