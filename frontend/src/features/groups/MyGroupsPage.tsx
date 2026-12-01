import { Box, Chip, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { EmptyState, ErrorState, PageHeader } from '../../components/common';
import { cardGridSx, GroupCard, GroupCardSkeleton } from '../../components/GroupCard';
import { tDyn } from '../../i18n/errors';
import { api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { Group, GroupStatus, Membership } from '../../types';
import type { MyPrelaunchGroup } from '../prelaunch/prelaunch';
import { PrelaunchCard, PrelaunchNotice } from '../prelaunch/PrelaunchUi';

const ROLES = [
  { value: 'all', label: 'myGroups.roleAll' },
  { value: 'created', label: 'myGroups.created' },
  { value: 'joined', label: 'myGroups.joined' },
] as const;
type Role = (typeof ROLES)[number]['value'];

const KINDS = [
  { value: 'all', label: 'myGroups.kindAll' },
  { value: 'partner', label: 'myGroups.kindPartner' },
  { value: 'prelaunch', label: 'myGroups.kindPrelaunch' },
] as const;
type Kind = (typeof KINDS)[number]['value'];

type TabKey = 'active' | 'completed' | 'ended';

/** Active partner groups grouped by what is happening now, in lifecycle order. */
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

function PrelaunchWithNext({ group }: { group: MyPrelaunchGroup }) {
  const { t } = useTranslation();
  return (
    <Stack spacing={1} sx={{ minWidth: 0 }}>
      <PrelaunchCard group={group} />
      <Typography variant="body2" color="text.secondary" sx={{ px: 0.5 }}>
        {tDyn(t, `prelaunch.status.${group.status}.explain`, '')}
      </Typography>
    </Stack>
  );
}

function Section({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  return (
    <Box component="section" aria-labelledby={id}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', mb: 1.5, pb: 1, borderBottom: `1px solid ${tokens.line}` }}>
        <Typography id={id} variant="h4" component="h2">
          {title}
        </Typography>
        <Typography color="text.secondary" className="tnum">
          ({count})
        </Typography>
      </Stack>
      {children}
    </Box>
  );
}

export function MyGroupsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: TabKey = tabParam === 'completed' || tabParam === 'ended' ? tabParam : 'active';
  const role = (ROLES.find((r) => r.value === params.get('role'))?.value ?? 'all') as Role;
  const kind = (KINDS.find((k) => k.value === params.get('kind'))?.value ?? 'all') as Kind;
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const partnerState = tab === 'active' ? 'active' : 'ended';
  const prelaunchState = tab === 'ended' ? 'ended' : 'active';
  const partner = useQuery({
    queryKey: ['my-groups', role, partnerState],
    queryFn: () => api<{ groups: MyGroup[] }>(`/me/groups?role=${role}&state=${partnerState}`).then((r) => r.groups),
    enabled: kind !== 'prelaunch',
  });
  const prelaunch = useQuery({
    queryKey: ['my-groups', 'prelaunch', prelaunchState],
    queryFn: () => api<{ groups: MyPrelaunchGroup[] }>(`/me/prelaunch-groups?state=${prelaunchState}`).then((r) => r.groups),
    enabled: kind !== 'partner',
  });

  const partnerGroups = (kind === 'prelaunch' ? [] : (partner.data ?? [])).filter((g) =>
    tab === 'completed' ? g.status === 'COMPLETED' : tab === 'ended' ? g.status !== 'COMPLETED' : true,
  );
  const prelaunchGroups = (kind === 'partner' ? [] : (prelaunch.data ?? []))
    .filter((g) => (role === 'created' ? g.membership.role === 'CREATOR' : role === 'joined' ? g.membership.role === 'MEMBER' : true))
    .filter((g) => (tab === 'active' ? g.status === 'OPEN' : tab === 'completed' ? g.status !== 'OPEN' : true));

  const pending = (kind !== 'prelaunch' && partner.isPending) || (kind !== 'partner' && prelaunch.isPending);
  const failed = partner.isError ? partner : prelaunch.isError ? prelaunch : null;
  const empty = partnerGroups.length === 0 && prelaunchGroups.length === 0;
  const emptyKey = tab === 'ended' ? 'Ended' : tab === 'completed' ? 'Completed' : role === 'created' ? 'Created' : role === 'joined' ? 'Joined' : 'Active';

  return (
    <>
      <PageHeader title={t('myGroups.title')} subtitle={t('myGroups.subtitle')} />
      <Tabs value={tab} onChange={(_, v) => set({ tab: v === 'active' ? null : v })} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        <Tab value="active" label={t('myGroups.active')} />
        <Tab value="completed" label={t('myGroups.completedTab')} />
        <Tab value="ended" label={t('myGroups.endedTab')} />
      </Tabs>
      <Stack direction="row" spacing={1} sx={{ mb: 1.5, overflowX: 'auto', pb: 0.5 }} role="group" aria-label={t('myGroups.kindLabel')}>
        {KINDS.map((k) => (
          <Chip key={k.value} label={t(k.label)} onClick={() => set({ kind: k.value === 'all' ? null : k.value })} color={kind === k.value ? 'secondary' : 'default'} variant={kind === k.value ? 'filled' : 'outlined'} aria-pressed={kind === k.value} />
        ))}
      </Stack>
      <Stack direction="row" spacing={1} sx={{ mb: 3, overflowX: 'auto', pb: 0.5 }} role="group" aria-label={t('myGroups.title')}>
        {ROLES.map((r) => (
          <Chip key={r.value} size="small" label={t(r.label)} onClick={() => set({ role: r.value === 'all' ? null : r.value })} color={role === r.value ? 'secondary' : 'default'} variant={role === r.value ? 'filled' : 'outlined'} aria-pressed={role === r.value} />
        ))}
      </Stack>

      {failed && <ErrorState error={failed.error} onRetry={() => failed.refetch()} />}
      {pending ? (
        <Box sx={cardGridSx}>
          {[0, 1, 2].map((i) => (
            <GroupCardSkeleton key={i} />
          ))}
        </Box>
      ) : empty ? (
        !failed && (
          <EmptyState
            title={t(`myGroups.empty${emptyKey}Title`)}
            body={t(`myGroups.empty${emptyKey}Body`)}
            action={tab === 'active' && role !== 'joined' ? { label: t('nav.startGroup'), to: '/start' } : { label: t('myGroups.discover'), to: '/discover' }}
          />
        )
      ) : tab === 'active' ? (
        <Stack spacing={5}>
          {PHASES.map((phase) => {
            const items = partnerGroups.filter((g) => phase.statuses.includes(g.status));
            if (!items.length) return null;
            return (
              <Section key={phase.key} id={`phase-${phase.key}`} title={t(`myGroups.${phase.key}`)} count={items.length}>
                <Box sx={cardGridSx}>
                  {items.map((g) => (
                    <CardWithNext key={g.id} group={g} />
                  ))}
                </Box>
              </Section>
            );
          })}
          {prelaunchGroups.length > 0 && (
            <Section id="phase-prelaunch" title={t('myGroups.phasePrelaunch')} count={prelaunchGroups.length}>
              <Box sx={{ mb: 2 }}>
                <PrelaunchNotice compact />
              </Box>
              <Box sx={cardGridSx}>
                {prelaunchGroups.map((g) => (
                  <PrelaunchWithNext key={g.id} group={g} />
                ))}
              </Box>
            </Section>
          )}
        </Stack>
      ) : (
        <Stack spacing={3}>
          {prelaunchGroups.length > 0 && tab === 'completed' && <PrelaunchNotice compact />}
          <Box sx={cardGridSx}>
            {partnerGroups.map((g) => (
              <CardWithNext key={g.id} group={g} />
            ))}
            {prelaunchGroups.map((g) => (
              <PrelaunchWithNext key={g.id} group={g} />
            ))}
          </Box>
        </Stack>
      )}
    </>
  );
}
