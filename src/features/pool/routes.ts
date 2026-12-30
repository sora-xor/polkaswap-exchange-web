import { PageNames } from '@/consts/navigation';
import { PoolPageNames } from '@/features/pool/consts';
import { loadAsyncImportWithRetry } from '@/shared/ui/async';

import type { RouteRecordRaw } from 'vue-router';

/** Load the farming and staking subscriptions used by Pool and Explore. */
export const loadDemeterDataContainer = () =>
  loadAsyncImportWithRetry(() => import('./pages/DemeterDataContainerPage.vue'));

/** Load the liquidity subscriptions for the pool and Explore tables. */
export const loadPoolContainer = () => loadAsyncImportWithRetry(() => import('./pages/PoolContainerPage.vue'));

export const poolRoutes: RouteRecordRaw[] = [
  {
    path: '',
    component: loadDemeterDataContainer,
    children: [
      {
        path: '/pool',
        component: loadPoolContainer,
        children: [
          {
            path: '',
            name: PoolPageNames.Pool,
            component: () => loadAsyncImportWithRetry(() => import('./pages/DemeterPoolPage.vue')),
            props: { isFarmingPage: true },
          },
          {
            path: 'add/:first?/:second?',
            name: PageNames.AddLiquidity,
            component: () => loadAsyncImportWithRetry(() => import('./pages/AddLiquidityPage.vue')),
            meta: { requiresAuth: true },
          },
        ],
      },
    ],
  },
];
