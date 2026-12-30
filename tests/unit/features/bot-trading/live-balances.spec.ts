import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolkaswapAgentApi } from '@/features/agent-trading/types';
import { createBotLiveDependencies } from '@/features/bot-trading/live';
import type { BotStorage } from '@/features/bot-trading/storage';
import { executionBot } from './execution-fixtures';

const wallet = vi.hoisted(() => ({ assets: { getAccountAsset: vi.fn() } }));
// Override the concrete wallet module as allowed by tests/README.md; no wallet is constructed.
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: wallet, connection: {} }));

describe('the wallet balances that an order is checked against', () => {
  const failure = new Error('bots.errors.storage');
  beforeEach(() => {
    wallet.assets.getAccountAsset.mockReset();
    wallet.assets.getAccountAsset.mockImplementation(async (address: string) => ({
      balance: { transferable: `${address.length}00` },
    }));
  });

  /** One bot of the account that asks, and another that holds an asset of its own. */
  const setup = () => {
    const bot = { ...executionBot(), account: 'cn-account' };
    const other = structuredClone(bot);
    other.id = 'bot-2';
    other.portfolio.holdings = { '0xother': '1' };
    const listBots = vi.fn(async () => [bot, other]);
    const { balances } = createBotLiveDependencies({ listBots } as unknown as BotStorage, {} as PolkaswapAgentApi);
    const addresses = [...Object.keys(bot.portfolio.holdings), '0xother'];
    return {
      read: () => balances(bot),
      listBots,
      addresses,
      expected: Object.fromEntries(addresses.map((address) => [address, `${address.length}00`])),
    };
  };

  it('covers every asset that a bot of the account holds, also when the first ledger read fails', async () => {
    for (const failures of [0, 1]) {
      const h = setup();
      if (failures) h.listBots.mockRejectedValueOnce(failure);
      wallet.assets.getAccountAsset.mockClear();
      await expect(h.read()).resolves.toEqual(h.expected);
      expect(h.listBots).toHaveBeenCalledTimes(1 + failures);
      expect(wallet.assets.getAccountAsset.mock.calls.map(([address]) => address)).toEqual(h.addresses);
    }
  });

  it('gives no balances when the second ledger read fails as well', async () => {
    const h = setup();
    h.listBots.mockRejectedValueOnce(failure).mockRejectedValueOnce(new Error('second'));
    await expect(h.read()).rejects.toThrow('second');
    expect(h.listBots).toHaveBeenCalledTimes(2);
    expect(wallet.assets.getAccountAsset).not.toHaveBeenCalled();
  });

  it('gives no balances when the second ledger read never answers', async () => {
    vi.useFakeTimers();
    try {
      const h = setup();
      h.listBots.mockRejectedValueOnce(new Error('first')).mockReturnValueOnce(new Promise(() => undefined));
      const ended = vi.fn();
      void h.read().then(ended, (error: Error) => ended(error.message));
      await vi.advanceTimersByTimeAsync(9999);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(ended).toHaveBeenCalledExactlyOnceWith('bots.errors.storage');
      expect(wallet.assets.getAccountAsset).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves no timer behind after a second ledger read that answers', async () => {
    vi.useFakeTimers();
    try {
      const h = setup();
      h.listBots.mockRejectedValueOnce(failure);
      await expect(h.read()).resolves.toEqual(h.expected);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the wallet for each balance once and takes a failure as it is', async () => {
    const h = setup();
    wallet.assets.getAccountAsset.mockRejectedValueOnce(new Error('disconnected'));
    await expect(h.read()).rejects.toThrow('disconnected');
    expect(wallet.assets.getAccountAsset).toHaveBeenCalledTimes(h.addresses.length);
  });
});
