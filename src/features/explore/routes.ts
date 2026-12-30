import { PageNames } from '@/consts/navigation';
import { loadDemeterDataContainer, loadPoolContainer } from '@/features/pool';
import { loadAsyncImportWithRetry } from '@/shared/ui/async';

import type { RouteRecordRaw } from 'vue-router';

export const exploreRoutes: RouteRecordRaw[] = [
  {
    path: '/explore',
    name: PageNames.ExploreContainer,
    component: () => loadAsyncImportWithRetry(() => import('./pages/ExploreContainerPage.vue')),
    redirect: { name: PageNames.ExploreTokens },
    children: [
      {
        path: 'tokens',
        name: PageNames.ExploreTokens,
        component: () => loadAsyncImportWithRetry(() => import('./pages/ExploreTokensPage.vue')),
      },
      {
        path: 'demeter',
        component: loadDemeterDataContainer,
        children: [
          {
            path: 'staking',
            name: PageNames.ExploreStaking,
            component: () => loadAsyncImportWithRetry(() => import('./pages/ExploreDemeterPage.vue')),
            props: { isFarmingPage: false },
          },
          {
            path: 'farming',
            name: PageNames.ExploreFarming,
            component: () => loadAsyncImportWithRetry(() => import('./pages/ExploreDemeterPage.vue')),
            props: { isFarmingPage: true },
          },
        ],
      },
      {
        path: 'pools',
        component: loadPoolContainer,
        children: [
          {
            path: '',
            name: PageNames.ExplorePools,
            component: () => loadAsyncImportWithRetry(() => import('./pages/ExplorePoolsPage.vue')),
          },
        ],
      },
      {
        path: 'books',
        name: PageNames.ExploreBooks,
        component: () => loadAsyncImportWithRetry(() => import('./pages/ExploreBooksPage.vue')),
      },
    ],
  },
];
