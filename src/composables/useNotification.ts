import { useNotificationActions } from './notificationActions';
import { useTranslation } from './useTranslation';

export type { AsyncFnWithoutArgs } from './notificationActions';

/** Show alerts and toasts using the current application locale. */
export function useNotification() {
  return useNotificationActions(useTranslation(), 'app');
}
