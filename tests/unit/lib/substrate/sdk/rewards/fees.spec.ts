import { describe, expect, it, vi } from 'vitest';

import { BaseApi } from '@/lib/substrate/sdk/BaseApi';
import { PSWAP } from '@/lib/substrate/sdk/assets/consts';
import { RewardsModule } from '@/lib/substrate/sdk/rewards';
import { RewardType } from '@/lib/substrate/sdk/rewards/consts';
import { Operation } from '@/lib/substrate/sdk/types';

import type { Api } from '@/lib/substrate/sdk/api';
import type { RewardInfo } from '@/lib/substrate/sdk/rewards/types';

const incentive: RewardInfo = { amount: '1', asset: PSWAP, type: [RewardType.Provision, 'provision'] };
const vested: RewardInfo = { amount: '1', asset: PSWAP, type: [RewardType.Strategic, 'vesting'] };

/** Use the SDK fee parser with only the local claim and payment methods stubbed. */
function setupQuote() {
  const paymentInfo = vi.fn<() => Promise<{ partialFee: string }>>();
  const tx = {
    pswapDistribution: { claimIncentive: () => ({ paymentInfo }) },
    vestedRewards: { claimRewards: () => ({ paymentInfo }) },
    rewards: { claim: () => ({ paymentInfo }) },
    utility: { batchAll: vi.fn(() => ({ paymentInfo })) },
  };
  const api = new BaseApi();
  api.setConnection({ api: { tx } } as never);
  const rewards = new RewardsModule(api as Api);
  return { api, rewards, paymentInfo, tx };
}

describe('rewards claim fees', () => {
  it('propagates a rejected batch estimate and accepts a reported zero', async () => {
    const { rewards, paymentInfo, tx } = setupQuote();
    paymentInfo.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ partialFee: '0' });
    await expect(rewards.getNetworkFee([incentive, vested])).rejects.toThrow('unavailable');
    expect(tx.utility.batchAll).toHaveBeenCalledWith([{ paymentInfo }, { paymentInfo }]);
    await expect(rewards.getNetworkFee([incentive, vested])).resolves.toBe('0');
  });

  it('checks a single claim when static fees are still defaults or missing', async () => {
    const { api, rewards, paymentInfo } = setupQuote();
    paymentInfo.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ partialFee: '9007199254740993' });
    await expect(rewards.getNetworkFee([incentive])).rejects.toThrow('offline');
    Reflect.deleteProperty(api.NetworkFee, Operation.ClaimLiquidityProvisionRewards);
    await expect(rewards.getNetworkFee([incentive])).resolves.toBe('9007199254740993');
    api.NetworkFee[Operation.ClaimLiquidityProvisionRewards] = '12';
    await expect(rewards.getNetworkFee([incentive])).resolves.toBe('12');
    expect(paymentInfo).toHaveBeenCalledTimes(2);
  });
});
