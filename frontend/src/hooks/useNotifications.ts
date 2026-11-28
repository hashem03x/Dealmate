import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useAuth } from '../features/auth/AuthContext';
import { api } from '../services/api';
import { getSocket } from '../services/socket';
import type { AppNotification } from '../types';

export interface NotificationPage {
  notifications: AppNotification[];
  nextCursor: string | null;
  unreadCount: number;
}

/** Unread count for the badge. Socket events invalidate; polling every minute is the fallback. */
export function useUnreadCount() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api<NotificationPage>('/notifications?limit=1'),
    enabled: Boolean(user),
    refetchInterval: 60_000,
  });

  useEffect(() => {
    if (!user) return;
    const s = getSocket();
    const onNew = () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      // Most notifications reflect a state change somewhere; refresh personal views.
      qc.invalidateQueries({ queryKey: ['my-groups'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['group'] });
    };
    const onReconnect = () => qc.invalidateQueries();
    s.on('notification:new', onNew);
    s.io.on('reconnect', onReconnect);
    return () => {
      s.off('notification:new', onNew);
      s.io.off('reconnect', onReconnect);
    };
  }, [user, qc]);

  return q.data?.unreadCount ?? 0;
}
