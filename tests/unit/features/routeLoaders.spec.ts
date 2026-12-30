import { describe, expect, it, vi } from 'vitest';
import { PageNames } from '@/consts';

const loadAsyncImportWithRetryMock = vi.hoisted(() => vi.fn((loader: () => Promise<unknown>) => loader()));

vi.mock('@/shared/ui/async', () => ({
  loadAsyncImportWithRetry: loadAsyncImportWithRetryMock,
}));

vi.mock('@/features/bot-trading/pages/BotsPage.vue', () => ({ default: { name: 'BotsPage' } }));
vi.mock('@/features/store/pages/StorePage.vue', () => ({ default: { name: 'StorePage' } }));

vi.mock('@/features/bridge/pages/BridgeContainerPage.vue', () => ({ default: { name: 'BridgeContainerPage' } }));
vi.mock('@/features/bridge/pages/BridgePage.vue', () => ({ default: { name: 'BridgePage' } }));
vi.mock('@/features/bridge/pages/BridgeTransactionsHistoryPage.vue', () => ({
  default: { name: 'BridgeTransactionsHistoryPage' },
}));
vi.mock('@/features/bridge/pages/BridgeTransactionPage.vue', () => ({ default: { name: 'BridgeTransactionPage' } }));

vi.mock('@/features/dashboard/pages/AssetOwnerContainerPage.vue', () => ({
  default: { name: 'AssetOwnerContainerPage' },
}));
vi.mock('@/features/dashboard/pages/AssetOwnerPage.vue', () => ({ default: { name: 'AssetOwnerPage' } }));
vi.mock('@/features/dashboard/pages/AssetOwnerDetailsPage.vue', () => ({
  default: { name: 'AssetOwnerDetailsPage' },
}));

vi.mock('@/features/deposit/pages/DepositOptionsPage.vue', () => ({ default: { name: 'DepositOptionsPage' } }));
vi.mock('@/features/deposit/pages/DepositTxHistoryPage.vue', () => ({ default: { name: 'DepositTxHistoryPage' } }));
vi.mock('@/features/deposit/pages/CedeStorePage.vue', () => ({ default: { name: 'CedeStorePage' } }));

vi.mock('@/features/explore/pages/ExploreContainerPage.vue', () => ({ default: { name: 'ExploreContainerPage' } }));
vi.mock('@/features/explore/pages/ExploreTokensPage.vue', () => ({ default: { name: 'ExploreTokensPage' } }));
vi.mock('@/features/explore/pages/ExploreDemeterPage.vue', () => ({ default: { name: 'ExploreDemeterPage' } }));
vi.mock('@/features/explore/pages/ExplorePoolsPage.vue', () => ({ default: { name: 'ExplorePoolsPage' } }));
vi.mock('@/features/explore/pages/ExploreBooksPage.vue', () => ({ default: { name: 'ExploreBooksPage' } }));

vi.mock('@/features/misc/pages/StatsPage.vue', () => ({ default: { name: 'StatsPage' } }));
vi.mock('@/features/misc/pages/OrderBookPage.vue', () => ({ default: { name: 'OrderBookPage' } }));
vi.mock('@/features/misc/pages/BurnPage.vue', () => ({ default: { name: 'BurnPage' } }));
vi.mock('@/features/misc/pages/BuyXorPage.vue', () => ({ default: { name: 'BuyXorPage' } }));
vi.mock('@/features/misc/pages/GetTsPage.vue', () => ({ default: { name: 'GetTsPage' } }));
vi.mock('@/features/misc/pages/ForAgentsPage.vue', () => ({ default: { name: 'ForAgentsPage' } }));

vi.mock('@/features/polkamarkt/pages/PolkamarktPage.vue', () => ({ default: { name: 'PolkamarktPage' } }));

vi.mock('@/features/pool/pages/DemeterDataContainerPage.vue', () => ({
  default: { name: 'DemeterDataContainerPage' },
}));
vi.mock('@/features/pool/pages/PoolContainerPage.vue', () => ({ default: { name: 'PoolContainerPage' } }));
vi.mock('@/features/pool/pages/DemeterPoolPage.vue', () => ({ default: { name: 'DemeterPoolPage' } }));
vi.mock('@/features/pool/pages/AddLiquidityPage.vue', () => ({ default: { name: 'AddLiquidityPage' } }));

vi.mock('@/features/referrals/pages/ReferralBondingPage.vue', () => ({ default: { name: 'ReferralBondingPage' } }));

vi.mock('@/features/rewards/pages/RewardsTabsPage.vue', () => ({ default: { name: 'RewardsTabsPage' } }));
vi.mock('@/features/rewards/pages/PointSystemWrapperPage.vue', () => ({ default: { name: 'PointSystemWrapperPage' } }));
vi.mock('@/features/rewards/pages/RewardsPage.vue', () => ({ default: { name: 'RewardsPage' } }));
vi.mock('@/features/rewards/pages/ReferralProgramPage.vue', () => ({ default: { name: 'ReferralProgramPage' } }));

vi.mock('@/features/staking/pages/StakingContainerPage.vue', () => ({ default: { name: 'StakingContainerPage' } }));
vi.mock('@/features/staking/pages/StakingPage.vue', () => ({ default: { name: 'StakingPage' } }));
vi.mock('@/features/staking/pages/SoraDataContainerPage.vue', () => ({ default: { name: 'SoraDataContainerPage' } }));
vi.mock('@/features/staking/pages/SoraOverviewPage.vue', () => ({ default: { name: 'SoraOverviewPage' } }));
vi.mock('@/features/staking/pages/SoraValidatorsTypePage.vue', () => ({
  default: { name: 'SoraValidatorsTypePage' },
}));
vi.mock('@/features/staking/pages/SoraSelectValidatorsPage.vue', () => ({
  default: { name: 'SoraSelectValidatorsPage' },
}));

vi.mock('@/features/swap/pages/SwapPage.vue', () => ({ default: { name: 'SwapPage' } }));

vi.mock('@/features/vault/pages/VaultsContainerPage.vue', () => ({ default: { name: 'VaultsContainerPage' } }));
vi.mock('@/features/vault/pages/VaultsPage.vue', () => ({ default: { name: 'VaultsPage' } }));
vi.mock('@/features/vault/pages/VaultDetailsPage.vue', () => ({ default: { name: 'VaultDetailsPage' } }));

vi.mock('@/features/wallet/pages/WalletPage.vue', () => ({ default: { name: 'WalletPage' } }));

import { botTradingRoutes } from '@/features/bot-trading/routes';
import { bridgeRoutes } from '@/features/bridge/routes';
import { dashboardRoutes } from '@/features/dashboard/routes';
import { depositRoutes } from '@/features/deposit/routes';
import { exploreRoutes } from '@/features/explore/routes';
import { miscRoutes } from '@/features/misc/routes';
import { polkamarktRoutes } from '@/features/polkamarkt/routes';
import { poolRoutes } from '@/features/pool/routes';
import { referralRoutes } from '@/features/referrals/routes';
import { rewardsRoutes } from '@/features/rewards/routes';
import { stakingRoutes } from '@/features/staking/routes';
import { storeRoutes } from '@/features/store/routes';
import { swapRoutes } from '@/features/swap/routes';
import { vaultRoutes } from '@/features/vault/routes';
import { walletRoutes } from '@/features/wallet/routes';

import type { RouteRecordRaw } from 'vue-router';

/** Verify the component and retry boundary for each lazy route independently. */
async function expectPage(route: RouteRecordRaw, name: string): Promise<void> {
  loadAsyncImportWithRetryMock.mockClear();
  const load = route.component as () => Promise<unknown>;
  expect(load).toBeTypeOf('function');
  await expect(load()).resolves.toMatchObject({ default: { name } });
  expect(loadAsyncImportWithRetryMock).toHaveBeenCalledTimes(1);
}

describe('feature route loaders', () => {
  it('loads the bridge feature route components through the async import helper', async () => {
    const [bridgeRoot] = bridgeRoutes;
    const [bridgeIndex, bridgeHistory, bridgeTransaction] = bridgeRoot.children ?? [];

    await expectPage(bridgeRoot, 'BridgeContainerPage');
    await expectPage(bridgeIndex, 'BridgePage');
    await expectPage(bridgeHistory, 'BridgeTransactionsHistoryPage');
    await expectPage(bridgeTransaction, 'BridgeTransactionPage');
    expect(bridgeHistory.meta).toEqual({ requiresAuth: true });
    expect(bridgeTransaction.meta).toEqual({ requiresAuth: true });
  });

  it('loads the dashboard, deposit, and wallet route components through the async import helper', async () => {
    const [dashboardOwner, dashboardRedirect] = dashboardRoutes;
    const [dashboardIndex, dashboardDetails] = dashboardOwner.children ?? [];
    const [depositOptions, depositHistory, cedeStore] = depositRoutes;
    const [walletRoute] = walletRoutes;

    await expectPage(dashboardOwner, 'AssetOwnerContainerPage');
    await expectPage(dashboardIndex, 'AssetOwnerPage');
    await expectPage(dashboardDetails, 'AssetOwnerDetailsPage');
    expect(dashboardRedirect.redirect).toBe('/wallet');
    expect(dashboardDetails.meta).toEqual({ requiresAuth: true });

    await expectPage(depositOptions, 'DepositOptionsPage');
    await expectPage(depositHistory, 'DepositTxHistoryPage');
    await expectPage(cedeStore, 'CedeStorePage');
    expect(depositHistory.meta).toEqual({ requiresAuth: true });

    await expectPage(walletRoute, 'WalletPage');
  });

  it('loads the explore and misc route components through the async import helper', async () => {
    const [exploreRoot] = exploreRoutes;
    const [exploreTokens, exploreDemeterRoot, explorePoolsRoot, exploreBooks] = exploreRoot.children ?? [];
    const [exploreStaking, exploreFarming] = exploreDemeterRoot.children ?? [];
    const [explorePoolsIndex] = explorePoolsRoot.children ?? [];
    const [statsRoute, orderBookRoute, burnRoute, buyXorRoute, getTsRoute, forAgentsRoute, catchAllRoute] = miscRoutes;

    await expectPage(exploreRoot, 'ExploreContainerPage');
    await expectPage(exploreTokens, 'ExploreTokensPage');
    await expectPage(exploreDemeterRoot, 'DemeterDataContainerPage');
    await expectPage(exploreStaking, 'ExploreDemeterPage');
    await expectPage(exploreFarming, 'ExploreDemeterPage');
    await expectPage(explorePoolsRoot, 'PoolContainerPage');
    await expectPage(explorePoolsIndex, 'ExplorePoolsPage');
    await expectPage(exploreBooks, 'ExploreBooksPage');
    expect(exploreRoot.redirect).toEqual({ name: PageNames.ExploreTokens });
    expect(exploreStaking.props).toEqual({ isFarmingPage: false });
    expect(exploreFarming.props).toEqual({ isFarmingPage: true });

    await expectPage(statsRoute, 'StatsPage');
    await expectPage(orderBookRoute, 'OrderBookPage');
    await expectPage(burnRoute, 'BurnPage');
    await expectPage(buyXorRoute, 'BuyXorPage');
    expect(buyXorRoute.name).toBe(PageNames.BuyXor);
    await expectPage(getTsRoute, 'GetTsPage');
    expect(getTsRoute.name).toBe(PageNames.GetTs);
    await expectPage(forAgentsRoute, 'ForAgentsPage');
    expect(catchAllRoute.redirect).toBe('/swap');
  });

  it.each([
    { route: botTradingRoutes[0], page: 'BotsPage', name: PageNames.Bots },
    { route: storeRoutes[0], page: 'StorePage', name: PageNames.Store },
    { route: polkamarktRoutes[0], page: 'PolkamarktPage', name: PageNames.Polkamarkt },
  ])('loads $page through the async import helper', async ({ route, page, name }) => {
    await expectPage(route, page);
    expect(route.name).toBe(name);
  });

  it('loads the pool, referral, rewards, and swap route components through the async import helper', async () => {
    const [poolRoot] = poolRoutes;
    const [poolContainerRoute] = poolRoot.children ?? [];
    const [poolIndex, addLiquidity] = poolContainerRoute.children ?? [];
    const [referralBonding, referralUnbonding] = referralRoutes;
    const [rewardsRoot] = rewardsRoutes;
    const [pointsRoute, rewardsRoute, referralProgramRoute] = rewardsRoot.children ?? [];
    const [, swapRoute] = swapRoutes;

    await expectPage(poolRoot, 'DemeterDataContainerPage');
    await expectPage(poolContainerRoute, 'PoolContainerPage');
    await expectPage(poolIndex, 'DemeterPoolPage');
    await expectPage(addLiquidity, 'AddLiquidityPage');
    expect(poolIndex.props).toEqual({ isFarmingPage: true });
    expect(addLiquidity.meta).toEqual({ requiresAuth: true });

    await expectPage(referralBonding, 'ReferralBondingPage');
    await expectPage(referralUnbonding, 'ReferralBondingPage');
    expect(referralBonding.meta).toEqual({ requiresAuth: true });
    expect(referralUnbonding.meta).toEqual({ requiresAuth: true });

    await expectPage(rewardsRoot, 'RewardsTabsPage');
    await expectPage(pointsRoute, 'PointSystemWrapperPage');
    await expectPage(rewardsRoute, 'RewardsPage');
    await expectPage(referralProgramRoute, 'ReferralProgramPage');
    expect(referralProgramRoute.meta).toEqual({ isInvitationRoute: true });

    expect(swapRoutes[0]?.redirect).toBe('/swap');
    await expectPage(swapRoute, 'SwapPage');
  });

  it('loads the staking and vault route components through the async import helper', async () => {
    const [stakingRoot, soraRoot] = stakingRoutes;
    const [stakingList] = stakingRoot.children ?? [];
    const [soraOverview, soraValidatorsType, soraSelectValidators] = soraRoot.children ?? [];
    const [vaultRoot] = vaultRoutes;
    const [vaultIndex, vaultDetails] = vaultRoot.children ?? [];

    await expectPage(stakingRoot, 'StakingContainerPage');
    await expectPage(stakingList, 'StakingPage');
    await expectPage(soraRoot, 'SoraDataContainerPage');
    await expectPage(soraOverview, 'SoraOverviewPage');
    await expectPage(soraValidatorsType, 'SoraValidatorsTypePage');
    await expectPage(soraSelectValidators, 'SoraSelectValidatorsPage');
    expect(stakingRoot.redirect).toEqual({ name: 'Staking' });
    expect(stakingList.props).toEqual({ isFarmingPage: false });

    await expectPage(vaultRoot, 'VaultsContainerPage');
    await expectPage(vaultIndex, 'VaultsPage');
    await expectPage(vaultDetails, 'VaultDetailsPage');
    expect(vaultDetails.meta).toEqual({ requiresAuth: true });
  });
});
