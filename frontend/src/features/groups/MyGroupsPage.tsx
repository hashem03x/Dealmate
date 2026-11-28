import { Box, Chip, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { EmptyState, ErrorState, PageHeader } from '../../components/common';
import { cardGridSx, GroupCard, GroupCardSkeleton } from '../../components/GroupCard';
import { api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { Group, GroupStatus, Membership } from '../../types';

const ROLES = [
  { value: 'all', label: 'myGroups.roleAll' },
  { value: 'created', label: 'myGroups.created' },
  { value: 'joined', label: 'myGroups.joined' },
] as const;
type Role = (typeof ROLES)[number]['value'];

/** Active groups grouped by what is happening now, in lifecycle order. */
const PHASES: Array<{ key: 'phaseWaiting' | 'phaseFull' | 'phaseProcessing'; statuses: GroupStatus[] }> = [
  { key: 'phaseWaiting', statuses: ['OPEN'] },
  { key: 'phaseFull', statuses: ['FULL', 'REVALIDATING', 'AWAITING_PAYMENT', 'AWAITING_MERCHANT_CONFIRMATION'] },
  { key: 'phaseProcessing', statuses: ['PAID', 'PROCESSING', 'PARTIALLY_SHIPPED', 'SHIPPED', 'PARTIALLY_DELIVERED', 'REFUND_PENDING'] },
];

type MyGroup = Group & { membership: Membership };

function CardWithNext({ group }: { group: MyGroup }) {
  const { t } = useTranslation();
  return (
    <Stack spacing={1} sx={{ minWidth: 0 }}>
      <GroupCard group={group} />
      {group.status !== 'OPEN' && (
        <Typography variant="body2" color="text.secondary" sx={{ px: 0.5 }}>
          {t(`groupStatus.${group.status}.explain`)}
        </Typography>
      )}
    </Stack>
  );
}

export function MyGroupsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const ended = params.get('tab') === 'ended';
  const role = (ROLES.find((r) => r.value === params.get('role'))?.value ?? 'all') as Role;
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const q = useQuery({
    queryKey: ['my-groups', role, ended ? 'ended' : 'active'],
    queryFn: () => api<{ groups: MyGroup[] }>(`/me/groups?role=${role}&state=${ended ? 'ended' : 'active'}`).then((r) => r.groups),
  });

  const emptyKey = ended ? 'Ended' : role === 'created' ? 'Created' : role === 'joined' ? 'Joined' : 'Active';
  const groups = q.data ?? [];

  return (
    <>
      <PageHeader title={t('myGroups.title')} subtitle={t('myGroups.subtitle')} />
      <Tabs value={ended ? 'ended' : 'active'} onChange={(_, v) => set({ tab: v === 'active' ? null : v })} sx={{ mb: 2 }}>
        <Tab value="active" label={t('myGroups.active')} />
        <Tab value="ended" label={t('myGroups.ended')} />
      </Tabs>
      <Stack direction="row" spacing={1} sx={{ mb: 3, overflowX: 'auto', pb: 0.5 }} role="group" aria-label={t('myGroups.title')}>
        {ROLES.map((r) => (
          <Chip
            key={r.value}
            label={t(r.label)}
            onClick={() => set({ role: r.value === 'all' ? null : r.value })}
            color={role === r.value ? 'secondary' : 'default'}
            variant={role === r.value ? 'filled' : 'outlined'}
            aria-pressed={role === r.value}
          />
        ))}
      </Stack>

      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Box sx={cardGridSx}>
          {[0, 1, 2].map((i) => (
            <GroupCardSkeleton key={i} />
          ))}
        </Box>
      ) : groups.length === 0 ? (
        !q.isError && (
          <EmptyState
            title={t(`myGroups.empty${emptyKey}Title`)}
            body={t(`myGroups.empty${emptyKey}Body`)}
            action={!ended && role !== 'joined' ? { label: t('nav.startGroup'), to: '/start' } : { label: t('myGroups.discover'), to: '/' }}
          />
        )
      ) : ended ? (
        <Box sx={cardGridSx}>
          {groups.map((g) => (
            <CardWithNext key={g.id} group={g} />
          ))}
        </Box>
      ) : (
        <Stack spacing={5}>
          {PHASES.map((phase) => {
            const items = groups.filter((g) => phase.statuses.includes(g.status));
            if (!items.length) return null;
            return (
              <Box component="section" key={phase.key} aria-labelledby={`phase-${phase.key}`}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', mb: 1.5, pb: 1, borderBottom: `1px solid ${tokens.line}` }}>
                  <Typography id={`phase-${phase.key}`} variant="h4" component="h2">
                    {t(`myGroups.${phase.key}`)}
                  </Typography>
                  <Typography color="text.secondary" className="tnum">
                    ({items.length})
                  </Typography>
                </Stack>
                <Box sx={cardGridSx}>
                  {items.map((g) => (
                    <CardWithNext key={g.id} group={g} />
                  ))}
                </Box>
              </Box>
            );
          })}
        </Stack>
      )}
    </>
  );
}
