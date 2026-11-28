import { Box, Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { tokens } from '../theme/theme';

interface Props {
  required: number;
  confirmed: number;
  reserved: number;
  /** Units belonging to the viewer (drawn with a ring). Counted within `confirmed`. */
  mine?: number;
  size?: 'sm' | 'md' | 'lg';
  showLegend?: boolean;
}

const HEIGHT = { sm: 14, md: 22, lg: 34 };
const GAP = { sm: 4, md: 6, lg: 8 };

/**
 * The bundle drawn as physical spots — like seats on a microbus that leaves when it's full.
 * Claimed = solid teal, on hold = striped saffron, open = dashed outline.
 * Large bundles collapse into a proportional bar so the rail stays legible.
 */
export function SpotRail({ required, confirmed, reserved, mine = 0, size = 'md', showLegend = false }: Props) {
  const open = Math.max(0, required - confirmed - reserved);
  const { t } = useTranslation();
  const label = t('rail.aria', { confirmed, required, reserved, open });
  const h = HEIGHT[size];

  const spots =
    required <= 12 ? (
      <Box role="img" aria-label={label} sx={{ display: 'grid', gridTemplateColumns: `repeat(${required}, minmax(0, 1fr))`, gap: `${GAP[size]}px`, maxWidth: size === 'lg' ? 560 : undefined }}>
        {Array.from({ length: required }, (_, i) => {
          const kind = i < confirmed ? 'claimed' : i < confirmed + reserved ? 'held' : 'open';
          return <Spot key={i} kind={kind} mine={kind === 'claimed' && i < mine} height={h} />;
        })}
      </Box>
    ) : (
      <Box role="img" aria-label={label} sx={{ display: 'flex', height: h, borderRadius: `${tokens.radius.sm}px`, overflow: 'hidden', border: `1.5px dashed ${tokens.lineStrong}` }}>
        <Box sx={{ width: `${(confirmed / required) * 100}%`, bgcolor: tokens.teal }} />
        <Box sx={{ width: `${(reserved / required) * 100}%`, background: stripes }} />
      </Box>
    );

  return (
    <Stack spacing={showLegend ? 1.25 : 0}>
      {spots}
      {showLegend && (
        <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Legend kind="claimed" text={t('rail.claimed', { count: confirmed })} />
          {reserved > 0 && <Legend kind="held" text={t('rail.onHold', { count: reserved })} />}
          <Legend kind="open" text={t('rail.open', { spots: t('common.spots', { count: open }) })} />
        </Stack>
      )}
    </Stack>
  );
}

const stripes = `repeating-linear-gradient(135deg, ${tokens.saffron} 0 5px, ${tokens.saffronTint} 5px 10px)`;

function Spot({ kind, mine, height }: { kind: 'claimed' | 'held' | 'open'; mine: boolean; height: number }) {
  return (
    <Box
      sx={{
        height,
        borderRadius: `${tokens.radius.sm}px`,
        transition: 'background-color .3s ease',
        ...(kind === 'claimed' && { bgcolor: tokens.teal }),
        ...(kind === 'held' && { background: stripes }),
        ...(kind === 'open' && { border: `1.5px dashed ${tokens.lineStrong}`, bgcolor: 'transparent' }),
        ...(mine && { boxShadow: `0 0 0 2px ${tokens.surface}, 0 0 0 4px ${tokens.ink}` }),
      }}
    />
  );
}

function Legend({ kind, text }: { kind: 'claimed' | 'held' | 'open'; text: string }) {
  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
      <Box sx={{ width: 14, height: 10 }}>
        <Spot kind={kind} mine={false} height={10} />
      </Box>
      <Typography variant="body2" color="text.secondary" className="tnum">
        {text}
      </Typography>
    </Stack>
  );
}
