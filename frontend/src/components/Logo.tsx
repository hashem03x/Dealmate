import { Box, Stack, Typography } from '@mui/material';
import { tokens } from '../theme/theme';

/** Wordmark: three spots, the last one still open. */
export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Stack direction="row" spacing={1} aria-label="DealMate" sx={{ alignItems: 'center' }}>
      <Stack direction="row" spacing="3px" aria-hidden>
        <Box sx={{ width: 8, height: 18, borderRadius: '3px', bgcolor: tokens.teal }} />
        <Box sx={{ width: 8, height: 18, borderRadius: '3px', bgcolor: tokens.teal }} />
        <Box sx={{ width: 8, height: 18, borderRadius: '3px', border: `1.5px dashed ${tokens.saffron}` }} />
      </Stack>
      {!compact && (
        // The wordmark keeps its own typeface wherever it appears (the public site's theme uses Quantico).
        <Typography component="span" sx={{ fontFamily: '"Readex Pro", "Segoe UI", system-ui, sans-serif', fontWeight: 700, fontSize: '1.2rem', letterSpacing: '-0.02em', color: tokens.ink }}>
          DealMate
        </Typography>
      )}
    </Stack>
  );
}
