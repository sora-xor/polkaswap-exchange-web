import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { describe, expect, it, vi } from 'vitest';

import { BaseApi } from '@/lib/substrate/sdk/BaseApi';
import { Operation } from '@/lib/substrate/sdk/types';

type BaseApiWithPrivateFeeFactory = {
  getEmptyExtrinsic(operation: Operation): unknown;
};

describe('BaseApi static network fee extrinsics', () => {
  it('publishes only the newest complete set even if an older quote resolves last', async () => {
    const api = new BaseApi();
    const older = Promise.withResolvers<{ partialFee: string }>();
    const newer = Promise.withResolvers<{ partialFee: string }>();
    const swap = vi
      .fn()
      .mockReturnValueOnce({ paymentInfo: () => older.promise })
      .mockReturnValueOnce({ paymentInfo: () => newer.promise });
    const transfer = vi.fn(() => ({ paymentInfo: async () => ({ partialFee: '310' }) }));
    api.setConnection({ api: { tx: { liquidityProxy: { swap }, assets: { transfer } } } } as never);

    const before = api.NetworkFee;
    const first = api.calcStaticNetworkFees();
    const second = api.calcStaticNetworkFees();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(api.NetworkFee.Transfer).toBe('0');
    newer.resolve({ partialFee: '300' });
    await second;
    expect(api.NetworkFee).toMatchObject({ Swap: '300', Transfer: '310' });
    older.resolve({ partialFee: '200' });
    await first;
    expect(api.NetworkFee).toMatchObject({ Swap: '300', Transfer: '310' });
    expect(before).toMatchObject({ Swap: '0', Transfer: '0' });
  });

  it('rejects publication after invalidation or replacement of the chain API', async () => {
    const api = new BaseApi();
    const swap = () => ({ paymentInfo: async () => ({ partialFee: '100' }) });
    api.setConnection({ api: { tx: { liquidityProxy: { swap } } } } as never);
    await api.calcStaticNetworkFees(() => false);
    expect(api.NetworkFee.Swap).toBe('0');
    const pending = api.calcStaticNetworkFees();
    api.setConnection({ api: { tx: {} } } as never);
    await pending;
    expect(api.NetworkFee.Swap).toBe('0');
  });

  it('distinguishes an unavailable payment quote from an explicit zero and retries it on the next run', async () => {
    const api = new BaseApi();
    const paymentInfo = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ partialFee: '42' });
    const swap = () => ({ paymentInfo: async () => ({ partialFee: '0' }) });
    api.setConnection({
      api: { tx: { liquidityProxy: { swap }, assets: { transfer: () => ({ paymentInfo }) } } },
    } as never);
    api.NetworkFee.Transfer = '500';
    await api.calcStaticNetworkFees();
    expect(api.NetworkFee.Transfer).toBeUndefined();
    expect(api.NetworkFee.Swap).toBe('0');
    expect(api.NetworkFee.EthBridgeIncoming).toBe('0');
    await api.calcStaticNetworkFees();
    expect(api.NetworkFee.Transfer).toBe('42');
  });

  it('does not publish placeholder zeros for unavailable asset management or referral operations', async () => {
    const api = new BaseApi();
    const mint = vi.fn(() => ({ paymentInfo: async () => ({ partialFee: '0' }) }));
    api.setConnection({ api: { tx: { assets: { mint } } } } as never);
    await api.calcStaticNetworkFees();
    expect(api.NetworkFee.Mint).toBe('0');
    expect(api.NetworkFee.RegisterAsset).toBeUndefined();
    expect(api.NetworkFee.Burn).toBeUndefined();
    expect(api.NetworkFee.ReferralReserveXor).toBeUndefined();
    expect(api.NetworkFee.ReferralUnreserveXor).toBeUndefined();
    expect(api.NetworkFee.ReferralSetInvitedUser).toBeUndefined();
    const setReferrer = vi.fn(() => ({ paymentInfo: async () => ({ partialFee: '15' }) }));
    api.setConnection({ api: { tx: { referrals: { setReferrer } } } } as never);
    await api.calcStaticNetworkFees();
    expect(api.NetworkFee.ReferralSetInvitedUser).toBe('15');
    expect(setReferrer).toHaveBeenCalledWith(expect.stringMatching(/^cnR/));
    expect(mint).toHaveBeenCalledWith(XOR.address, expect.stringMatching(/^cnR/), 0);
    expect(api.NetworkFee.Mint).toBeUndefined();
  });
  it('keeps unavailable staking operations out of a usable fee schedule', async () => {
    const api = new BaseApi();
    const swap = () => ({ paymentInfo: async () => ({ partialFee: '300' }) });
    const bondExtra = () => {
      throw new Error('unsupported call shape');
    };
    const unbond = () => ({ paymentInfo: async () => ({ partialFee: '0' }) });
    api.setConnection({ api: { tx: { liquidityProxy: { swap }, staking: { bondExtra, unbond } } } } as never);
    await api.calcStaticNetworkFees();
    expect(api.NetworkFee.Swap).toBe('300');
    expect(api.NetworkFee.StakingBondExtra).toBeUndefined();
    expect(api.NetworkFee.DemeterFarmingStakeToken).toBeUndefined();
    expect(api.NetworkFee.StakingUnbond).toBe('0');
    expect(api.NetworkFee.EthBridgeIncoming).toBe('0');
  });

  it('omits an unavailable staking withdrawal fee and accepts a quoted zero on retry', async () => {
    const api = new BaseApi();
    const withdrawUnbonded = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('unsupported call shape');
      })
      .mockReturnValue({ paymentInfo: async () => ({ partialFee: '0' }) });
    api.setConnection({ api: { tx: { staking: { withdrawUnbonded } } } } as never);

    await api.calcStaticNetworkFees();
    expect(api.NetworkFee.StakingWithdrawUnbonded).toBeUndefined();
    await api.calcStaticNetworkFees();
    expect(withdrawUnbonded).toHaveBeenCalledWith(0);
    expect(api.NetworkFee.StakingWithdrawUnbonded).toBe('0');
  });

  it('estimates burn-with-remark fees with a max-size Nexus remark payload', () => {
    const burnTx = { type: 'burn' };
    const remarkTx = { type: 'remark' };
    const batchTx = { type: 'batch' };

    const api = {
      tx: {
        assets: {
          burn: vi.fn(() => burnTx),
        },
        system: {
          remark: vi.fn((_payload: string) => remarkTx),
        },
        utility: {
          batchAll: vi.fn(() => batchTx),
        },
      },
    };

    const baseApi = new BaseApi();
    baseApi.setConnection({ api } as never);

    const extrinsic = (baseApi as unknown as BaseApiWithPrivateFeeFactory).getEmptyExtrinsic(Operation.BurnWithRemark);

    expect(extrinsic).toBe(batchTx);
    expect(api.tx.assets.burn).toHaveBeenCalledWith('', 0);
    expect(api.tx.utility.batchAll).toHaveBeenCalledWith([burnTx, remarkTx]);

    const [remarkPayload] = api.tx.system.remark.mock.calls[0];
    expect(typeof remarkPayload).toBe('string');
    expect(remarkPayload).toMatch(/^0x[0-9a-f]+$/);
    expect((remarkPayload.length - 2) / 2).toBe(439);
  });

  it('estimates Polkamarkt market creation fees with the atomic condition and market batch', () => {
    const conditionTx = { type: 'condition' };
    const marketTx = { type: 'market' };
    const batchTx = { type: 'batch' };

    const api = {
      tx: {
        polkamarkt: {
          createConditionWithDetails: vi.fn(() => conditionTx),
          createMarket: vi.fn(() => marketTx),
        },
        utility: {
          batchAll: vi.fn(() => batchTx),
        },
      },
    };

    const baseApi = new BaseApi();
    baseApi.setConnection({ api } as never);

    const extrinsic = (baseApi as unknown as BaseApiWithPrivateFeeFactory).getEmptyExtrinsic(
      Operation.PolkamarktCreateMarket
    );

    expect(extrinsic).toBe(batchTx);
    expect(api.tx.polkamarkt.createConditionWithDetails).toHaveBeenCalledWith(
      expect.objectContaining({
        question: expect.any(Array),
        oracle: expect.any(Array),
        resolutionSource: expect.any(Array),
      }),
      expect.objectContaining({ category: expect.any(Array), tags: [], metadataUri: [] })
    );
    expect(api.tx.polkamarkt.createMarket).toHaveBeenCalledWith(0, 7200);
    expect(api.tx.utility.batchAll).toHaveBeenCalledWith([conditionTx, marketTx]);
  });
});
