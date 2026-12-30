import { useNotificationActions } from '@/composables/notificationActions';

import { useWalletTranslation } from './useWalletTranslation';

export type { AsyncFnWithoutArgs } from '@/composables/notificationActions';

/** Expose wallet translation helpers alongside the shared alert and toast actions. */
export function useNotification() {
  const translation = useWalletTranslation();
  return { ...translation, ...useNotificationActions(translation, 'wallet') };
}
