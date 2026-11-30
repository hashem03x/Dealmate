import { Box, Button, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink } from 'react-router';
import { cardGridSx } from '../../components/GroupCard';
import { api } from '../../services/api';
import type { PrelaunchGroup } from './prelaunch';
import { PrelaunchBadge, PrelaunchCard } from './PrelaunchUi';

/** Discover: open Pre-Launch Groups (interest only), kept visually separate from partner deals. */
export function PrelaunchFeedSection() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['prelaunch', 'feed'], queryFn: () => api<{ groups: PrelaunchGroup[] }>('/prelaunch/groups?limit=6').then((r) => r.groups) });
  if (!q.data?.length) return null;
  return (
    <Box component="section" aria-labelledby="prelaunch-feed" sx={{ mt: 6 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between', mb: 2 }}>
        <Box>
          <PrelaunchBadge size="sm" />
          <Typography id="prelaunch-feed" variant="h3" component="h2" sx={{ mt: 1 }}>
            {t('prelaunch.feedTitle')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: 620 }}>
            {t('prelaunch.feedSubtitle')}
          </Typography>
        </Box>
        <Button component={RouterLink} to="/prelaunch/start" variant="outlined" color="secondary" sx={{ flexShrink: 0 }}>
          {t('prelaunch.startCta')}
        </Button>
      </Stack>
      <Box sx={cardGridSx}>
        {q.data.map((g) => (
          <PrelaunchCard key={g.id} group={g} />
        ))}
      </Box>
    </Box>
  );
}
