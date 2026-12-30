/** Offline inputs for the amount dialogs. Keep both pool composables and FPNumber calculations real. */
import { beforeEach, vi } from 'vitest';
import { reactive } from 'vue';

import { FPNumber } from '@/lib/substrate/math';
import { Operation } from '@/lib/substrate/sdk/types';

// The SDK stub omits the four Demeter operation keys.
vi.mock('@/lib/substrate/sdk', async () => ({
  ...(await import('@stubs/sora-sdk')),
  Operation: (await import('@/lib/substrate/sdk/types')).Operation,
}));

vi.mock('@/components/shared/Input/TokenInput.vue', () => ({
  default: {
    name: 'TokenInputStub',
    props: ['modelValue', 'balance', 'isMaxAvailable', 'title', 'token'],
    emits: ['update:modelValue', 'max'],
    template: '<div />',
  },
}));
vi.mock('@/modules/staking/demeter/components/DialogTitle.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', async () => ({
  default: (await import('@stubs/walletComponents')).dialogBaseStub,
}));
vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', async () => ({
  default: (await import('@stubs/walletComponents')).infoLineStub,
}));
vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, TranslationConsts: { APR: 'APR', ROI: 'ROI' } }),
}));

export const networkFees = reactive<Partial<Record<Operation, string>>>({});

beforeEach(() => {
  networkFees[Operation.DemeterFarmingStakeToken] = '3000000000';
  networkFees[Operation.DemeterFarmingUnstakeToken] = '4000000000';
  networkFees[Operation.DemeterFarmingDepositLiquidity] = '1000000000';
  networkFees[Operation.DemeterFarmingWithdrawLiquidity] = '2000000000';
});

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ networkFees, shouldBalanceBeHidden: false }),
}));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    xor: { address: 'xor', symbol: 'XOR', decimals: 18, balance: { transferable: '1000000000000000000' } },
  }),
}));
vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => ({ fiatPriceObject: { xor: '1000000000000000000' }, shouldBalanceBeHidden: false }),
}));

const poolAsset = {
  address: 'pool',
  name: 'Pool',
  symbol: 'LP',
  isMintable: true,
  decimals: 18,
  price: new FPNumber(2),
  balance: {
    free: '100000000000000000000',
    transferable: '100000000000000000000',
    total: '100000000000000000000',
    frozen: '0',
    reserved: '0',
    locked: '0',
    bonded: '0',
  },
};

const pair = { baseAsset: 'base', poolAsset: 'pool', rewardAsset: 'reward', isFarm: false };

export const dialogProps = {
  visible: true,
  baseAsset: { ...poolAsset, address: 'base', symbol: 'BASE' },
  poolAsset,
  rewardAsset: { ...poolAsset, address: 'reward', symbol: 'RWD', price: new FPNumber(3) },
  pool: {
    ...pair,
    isRemoved: false,
    isCore: false,
    multiplier: 1,
    depositFee: 0.2,
    totalTokensInPool: new FPNumber(112),
    rewards: FPNumber.ZERO,
    rewardsToBeDistributed: FPNumber.ZERO,
  },
  accountPool: { ...pair, pooledTokens: new FPNumber(50), rewards: FPNumber.ZERO },
  liquidity: {
    address: 'pair',
    firstAddress: 'base',
    secondAddress: 'pool',
    balance: '100000000000000000000',
    firstBalance: '50000000000000000000',
    secondBalance: '100000000000000000000',
    reserveA: '0',
    reserveB: '0',
    totalSupply: '0',
    poolShare: '0',
  },
};
