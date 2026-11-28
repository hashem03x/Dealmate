import { Box, Button, ButtonBase, Skeleton, Stack, Typography } from '@mui/material';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Bdi, EmptyState, ErrorState, PageHeader } from '../../components/common';
import type { NotificationPage } from '../../hooks/useNotifications';
import { useFormat } from '../../i18n/format';
import { api } from '../../services/api';
import { tokens } from '../../theme/theme';
import type { AppNotification } from '../../types';
import { notificationText } from './notificationText';

export function NotificationsPage() {
  const { t } = useTranslation();
  const f = useFormat();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useInfiniteQuery({
    queryKey: ['notifications', 'list'],
    queryFn: ({ pageParam }) => api<NotificationPage>(`/notifications?limit=20${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  const markAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const open = useMutation({
    mutationFn: (n: AppNotification) => (n.read ? Promise.resolve(null) : api(`/notifications/${n.id}/read`, { method: 'POST' })),
    onSettled: (_d, _e, n) => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      // Only same-app paths are followed.
      if (n.link?.startsWith('/')) navigate(n.link);
    },
  });
  const items = q.data?.pages.flatMap((p) => p.notifications) ?? [];
  const unread = q.data?.pages[0]?.unreadCount ?? 0;

  return (
    <Box sx={{ maxWidth: 720 }}>
      <PageHeader
        title={t('notifications.title')}
        subtitle={t('notifications.subtitle')}
        action={
          unread > 0 && (
            <Button color="secondary" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
              {t('notifications.markAll')}
            </Button>
          )
        }
      />
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.isPending ? (
        <Stack spacing={1}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} variant="rounded" height={72} />
          ))}
        </Stack>
      ) : items.length === 0 ? (
        !q.isError && <EmptyState title={t('notifications.emptyTitle')} body={t('notifications.emptyBody')} />
      ) : (
        <Stack sx={{ bgcolor: 'background.paper', border: `1px solid ${tokens.line}`, borderRadius: `${tokens.radius.lg}px`, overflow: 'hidden' }} divider={<Box sx={{ borderTop: `1px solid ${tokens.line}` }} />}>
          {items.map((n) => {
            const text = notificationText(t, f.lang, n);
            return (
              <ButtonBase key={n.id} onClick={() => open.mutate(n)} sx={{ display: 'flex', justifyContent: 'flex-start', alignItems: 'flex-start', gap: 1.5, textAlign: 'start', p: 2, bgcolor: n.read ? 'transparent' : '#F6FAF8', '&:hover': { bgcolor: '#EEF3F0' } }}>
                <Box sx={{ width: 8, height: 8, mt: 1, borderRadius: '50%', flexShrink: 0, bgcolor: n.read ? 'transparent' : tokens.saffron }} aria-hidden />
                <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                  <Typography sx={{ fontWeight: n.read ? 500 : 600 }}>
                    <Bdi>{text.title}</Bdi>
                    {!n.read && (
                      <Box component="span" sx={{ position: 'absolute', left: -9999 }}>
                        {' '}
                        {t('notifications.unread')}
                      </Box>
                    )}
                  </Typography>
                  {text.body && (
                    <Typography variant="body2" color="text.secondary">
                      <Bdi>{text.body}</Bdi>
                    </Typography>
                  )}
                </Box>
                <Typography variant="caption" sx={{ flexShrink: 0 }}>
                  {f.ago(n.createdAt)}
                </Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      )}
      {q.hasNextPage && (
        <Button sx={{ mt: 2 }} variant="outlined" color="secondary" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {t('notifications.showOlder')}
        </Button>
      )}
    </Box>
  );
}
