import { defineStore } from 'pinia';

import { useErrorMappings } from '@/stores/notification/errorMappings';

export type { ErrorMapping } from '@/stores/notification/errorMappings';

/** Preserve the wallet plugin's separate Pinia state and public store ID. */
export const useNotificationStore = defineStore('wallet-notification', () => useErrorMappings('wallet'));
