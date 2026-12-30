import { defineStore } from 'pinia';

import { useErrorMappings } from './errorMappings';

export type { ErrorMapping } from './errorMappings';

/** The app's notification mappings are independent of the wallet plugin's store. */
export const useNotificationStore = defineStore('notification', () => useErrorMappings('app'));

export type NotificationStore = ReturnType<typeof useNotificationStore>;
