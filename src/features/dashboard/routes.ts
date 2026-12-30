import { loadAsyncImportWithRetry } from '@/shared/ui/async';
import { DashboardPageNames } from './consts';

import type { RouteRecordRaw } from 'vue-router';

export const dashboardRoutes: RouteRecordRaw[] = [
  {
    path: '/dashboard/owner',
    component: () => loadAsyncImportWithRetry(() => import('./pages/AssetOwnerContainerPage.vue')),
    children: [
      {
        path: '',
        name: DashboardPageNames.AssetOwner,
        component: () => loadAsyncImportWithRetry(() => import('./pages/AssetOwnerPage.vue')),
      },
      {
        path: ':asset',
        name: DashboardPageNames.AssetOwnerDetails,
        component: () => loadAsyncImportWithRetry(() => import('./pages/AssetOwnerDetailsPage.vue')),
        meta: {
          requiresAuth: true,
        },
      },
    ],
  },
  {
    path: '/dashboard',
    redirect: '/wallet',
  },
];
