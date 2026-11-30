import type { TFunction } from 'i18next';
import { formatDateTime, formatMoney } from '../../i18n/format';
import type { Lang } from '../../i18n';
import type { AppNotification } from '../../types';
import { tDyn } from '../../i18n/errors';

/**
 * Renders a notification in the reader's current language from its type + structured params.
 * Notifications created before params existed fall back to the stored English title/body.
 */
export function notificationText(t: TFunction, lang: Lang, n: AppNotification): { title: string; body: string | null } {
  const p = n.params ?? {};
  const titleKey = `n.${n.type}.title`;
  if (!Object.keys(p).length || !tDyn(t, titleKey, '')) return { title: n.title, body: n.body };

  const values: Record<string, unknown> = { ...p };
  if (typeof p.quantity === 'number') values.items = t('common.items', { count: p.quantity });
  if (typeof p.remaining === 'number') values.items = t('common.items', { count: p.remaining });
  if (typeof p.deadline === 'string') values.deadline = formatDateTime(p.deadline, lang);
  const prelaunch = n.type.startsWith('PRELAUNCH_');
  if (typeof p.reason === 'string') values.reason = prelaunch ? tDyn(t, `prelaunch.blocked.${p.reason}`, t('prelaunch.blocked.default')) : tDyn(t, `reason.${p.reason}`, t('reason.default'));
  if (typeof p.status === 'string') values.status = prelaunch ? tDyn(t, `prelaunch.status.${p.status}.label`, p.status) : tDyn(t, `paymentStatus.${p.status}`, p.status);
  if (typeof p.amount === 'number' && typeof p.currency === 'string') values.amount = formatMoney(p.amount, p.currency, lang);

  let body = tDyn(t, `n.${n.type}.body`, n.body ?? '', values);
  if (n.type === 'SHIPMENT_DISPATCHED' && (p.carrier || p.trackingNumber)) {
    body = [body, p.carrier, p.trackingNumber].filter(Boolean).join(' — ');
  }
  return { title: tDyn(t, titleKey, n.title, values), body };
}
