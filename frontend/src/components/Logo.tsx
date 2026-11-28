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
        <Typography component="span" sx={{ fontWeight: 700, fontSize: '1.2rem', letterSpacing: '-0.02em', color: tokens.ink }}>
          DealMate
        </Typography>
      )}
    </Stack>
  );
}
