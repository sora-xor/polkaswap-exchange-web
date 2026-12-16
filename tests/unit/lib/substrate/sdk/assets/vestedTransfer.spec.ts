import { encodeAddress } from '@polkadot/util-crypto/address';
import { describe, expect, it, vi } from 'vitest';

import { AssetsModule } from '@/lib/substrate/sdk/assets';
import { DAY_IN_BLOCKS } from '@/lib/substrate/sdk/assets/consts';

import type { Api } from '@/lib/substrate/sdk/api';
import type { UnlockPeriodDays } from '@/lib/substrate/sdk/assets/types';

const asset = { address: '0xasset', symbol: 'TOK', name: 'Token', decimals: 18, isMintable: false };
const recipient = encodeAddress(new Uint8Array(32).fill(2), 69);

/** Capture the schedules built for fee estimation and submission without connecting to a node. */
function setup() {
  const vestedTransfer = vi.fn();
  const root = {
    account: { pair: { address: encodeAddress(new Uint8Array(32).fill(1), 42) } },
    api: { tx: { vestedRewards: { vestedTransfer } } },
    getTransactionFee: vi.fn(async () => '100000000000000000'),
    submitExtrinsic: vi.fn(async () => undefined),
  };
  return { assets: new AssetsModule(root as unknown as Api), vestedTransfer, root };
}

describe('AssetsModule vested transfers', () => {
  it.each([
    { decimals: 0, amount: '1000', percent: 2.9, perPeriod: '29', periodCount: 35, remainderAmount: '14' },
    {
      decimals: 18,
      amount: '1',
      percent: 1.1,
      perPeriod: '11000000000000000',
      periodCount: 91,
      remainderAmount: '10000000000000000',
    },
    { decimals: 6, amount: '12.000001', percent: 40, perPeriod: '4800000', periodCount: 3, remainderAmount: '2400001' },
    { decimals: 6, amount: '0.000001', percent: 100, perPeriod: '1', periodCount: 1, remainderAmount: '0' },
  ])(
    'quotes and submits $percent% of $amount at $decimals decimals',
    async ({ decimals, amount, percent, ...expected }) => {
      const { assets, vestedTransfer } = setup();
      const token = { ...asset, decimals };
      const schedule = {
        LinearVestingSchedule: { assetId: token.address, start: 123, period: DAY_IN_BLOCKS * 7, ...expected },
      };

      await assets.getVestedTransferFee(token, amount, 123, percent, 7);
      await assets.vestedTransfer(token, recipient, amount, 123, percent, 7);

      expect(vestedTransfer.mock.calls).toEqual([
        ['', schedule],
        [recipient, schedule],
      ]);
    }
  );

  it.each([0, -1, 101, NaN, Infinity, 50])('rejects an invalid one-unit schedule at percentage %s', async (percent) => {
    const { assets, vestedTransfer } = setup();
    const amount = '0.000000000000000001';
    await expect(assets.getVestedTransferFee(asset, amount, 123, percent, 1)).rejects.toThrow();
    expect(() => assets.vestedTransfer(asset, recipient, amount, 123, percent, 1)).toThrow();
    expect(vestedTransfer).not.toHaveBeenCalled();
  });

  it('rejects a schedule whose last unlock would exceed the block number range', async () => {
    const { assets, vestedTransfer } = setup();
    await expect(assets.getVestedTransferFee(asset, '10000', 123, 0.01, 90)).rejects.toThrow();
    expect(vestedTransfer).not.toHaveBeenCalled();
  });

  it('uses exactly the same recipient, future start and schedule for a strict fee quote and signing', async () => {
    const { assets, vestedTransfer, root } = setup();
    root.getTransactionFee.mockResolvedValue('0');
    const fee = await assets.getVestedTransferFee(asset, '1', 42500000, 10, 7, recipient);
    await assets.vestedTransfer(asset, recipient, '1', 42500000, 10, 7);
    expect(vestedTransfer.mock.calls[0][0]).toBe(recipient);
    expect(vestedTransfer.mock.calls[0][1].LinearVestingSchedule.start).toBe(42500000);
    expect(vestedTransfer.mock.calls[0]).toEqual(vestedTransfer.mock.calls[1]);
    expect(root.getTransactionFee).toHaveBeenCalledWith(undefined, { strict: true });
    expect(fee.toCodecString()).toBe('0');
  });

  it('does not turn failed fee reads into zero-fee quotes', async () => {
    const { assets, root } = setup();
    root.getTransactionFee.mockRejectedValue(new Error('Fee unavailable'));
    await expect(assets.getVestedTransferFee(asset, '1', 123, 20, 1, recipient)).rejects.toThrow('Fee unavailable');
    expect(root.submitExtrinsic).not.toHaveBeenCalled();
  });

  it('still permits intentional self-locking and preserves indivisible units at the final valid start', async () => {
    const { assets, root, vestedTransfer } = setup();
    const to = root.account.pair.address;
    const start = 0xffffffff - DAY_IN_BLOCKS;
    await assets.vestedTransfer({ ...asset, decimals: 0 }, to, '1', start, 100, 1);
    expect(vestedTransfer.mock.calls[0][1].LinearVestingSchedule).toEqual({
      assetId: asset.address,
      start,
      period: DAY_IN_BLOCKS,
      periodCount: 1,
      perPeriod: '1',
      remainderAmount: '0',
    });
    expect(() => assets.vestedTransfer(asset, to, '1', start + 1, 100, 1)).toThrow();
  });

  it.each([
    { amount: '10.0000001' },
    { amount: '1,5' },
    { amount: '340282366920938463463374607431768.211456' },
    { period: 0.5 },
    { period: 8 },
    { to: '' },
    { to: 'cnInvalid' },
  ])('rejects invalid vested arguments for quote and signing %j', async (overrides) => {
    const { assets, vestedTransfer } = setup();
    const token = { ...asset, decimals: 6 };
    const { amount, period, to } = { amount: '10', period: 7, to: recipient, ...overrides };
    await expect(assets.getVestedTransferFee(token, amount, 123, 50, period as UnlockPeriodDays, to)).rejects.toThrow();
    expect(() => assets.vestedTransfer(token, to, amount, 123, 50, period as UnlockPeriodDays)).toThrow();
    expect(vestedTransfer).not.toHaveBeenCalled();
  });
});
