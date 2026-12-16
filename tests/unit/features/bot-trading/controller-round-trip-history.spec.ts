import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import { createBotTradingController } from '@/features/bot-trading/controller';
import { applyPaperFill } from '@/features/bot-trading/engine';
import { createPlaygroundBot, PLAYGROUND_DEFAULT_SETTINGS } from '@/features/bot-trading/playground';
import type { BotDefinition, BotHistory } from '@/features/bot-trading/types';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';

vi.unmock('@polkadot/util-crypto');
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: { signer: null } }));
vi.mock('@/features/agent-trading', () => ({ installPolkaswapAgentApi: vi.fn() }));
vi.mock('@/features/bot-trading/live', () => ({ createBotLiveExecutor: vi.fn() }));
vi.mock('@/features/bot-trading/history', () => ({ fetchBotHistory: vi.fn() }));

const HOUR = 3_600_000;
const BOUNDARY = Date.UTC(2026, 11, 14, 12);
const xor = (amount: string) => toCodec(amount, XOR.decimals);
const dai = (amount: string) => toCodec(amount, DAI.decimals);
let controller: ReturnType<typeof createBotTradingController>;

beforeEach(() => Object.defineProperty(document, 'hidden', { configurable: true, value: false }));
afterEach(() => controller.dispose());

/** The last observation would signal a sale if its three-hour window were valid. */
function rising(offsets: number[]): BotHistory {
  return {
    candles: offsets.map((offset, i) => ({
      timestamp: BOUNDARY + offset * HOUR,
      close: i === offsets.length - 1 ? '3' : '2',
    })),
    missing: 1,
    denominationVerified: true,
  };
}

/** Start with a single DAI purchase and an executable reverse quote, all in memory. */
async function start(now = BOUNDARY + 1_000) {
  let saved = createPlaygroundBot(
    { ...PLAYGROUND_DEFAULT_SETTINGS, assetOutAddress: DAI.address, intervalBlocks: 1 },
    [XOR, DAI],
    now
  );
  saved.strategy = {
    ...saved.strategy,
    kind: 'rules',
    positionMode: 'round-trip',
    rules: {
      version: 1,
      entry: { operator: 'all', conditions: [{ kind: 'trend', window: 2, direction: 'below' }] },
      exit: { operator: 'all', conditions: [{ kind: 'breakout', window: 2, direction: 'above' }] },
    },
  };
  saved.policy.maxTradeCodec[DAI.address] = dai('4');
  saved.portfolio = applyPaperFill(saved, {
    inputAsset: XOR.address,
    inputCodec: xor('10'),
    outputAsset: DAI.address,
    outputCodec: dai('4'),
    feeAsset: XOR.address,
    feeCodec: xor('0.1'),
  });
  const status = { wallet: { connected: false }, node: { connected: true, genesisHash: 'genesis' } };
  const planSwap = vi.fn(async () => ({
    quote: {
      assetIn: DAI,
      assetOut: XOR,
      request: { side: 'input', slippageTolerance: '0.5' },
      amountIn: '4',
      amountInMeta: { codec: dai('4') },
      amountOut: '12',
      minMaxCodec: xor('11.94'),
      priceImpact: '0',
    },
    fees: [{ asset: XOR, amountCodec: xor('0.1'), source: 'static' }],
    expiresAt: now + 5_000,
    warnings: [],
  }));
  const history = vi.fn(async () => rising([-5, -2, -1, 0]));
  const market = vi.fn(async () => ({ timestamp: now, close: '3' }));
  const listBots = vi.fn(async () => [structuredClone(saved)]);
  const deps = {
    agent: { status: () => status, ready: async () => status, planSwap },
    storage: {
      listBots,
      saveBot: async (bot: BotDefinition) => {
        saved = structuredClone(bot);
      },
    },
    live: { stop: vi.fn(), dispose: vi.fn() },
    history,
    market,
    now: () => now,
    isExternal: () => false,
  };
  controller = createBotTradingController(deps as unknown as Parameters<typeof createBotTradingController>[0]);
  await controller.startBot(saved.id);
  return {
    history,
    market,
    listBots,
    planSwap,
    saved: () => saved,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('hourly pool history for round-trip paper rules', () => {
  it.each([
    { name: 'stale', offsets: [-3, -2, -1] },
    { name: 'gappy', offsets: [-3, -1, 0] },
    { name: 'short', offsets: [-1, 0] },
    { name: 'duplicated', offsets: [-1, -1, 0] },
    { name: 'future', offsets: [-1, 0, 1] },
  ])('waits on a $name tail and sells once when the required window recovers', async ({ offsets }) => {
    const h = await start();
    h.history.mockResolvedValueOnce(rising(offsets));
    await controller.tick(100);
    expect(h.saved().status).toBe('running');
    expect(h.saved().state.lastRuleObservationAt).toBeUndefined();
    expect(h.saved().portfolio.holdings[DAI.address]).toBe(dai('4'));
    h.advance(59_999);
    await controller.tick(110);
    expect(h.history).toHaveBeenCalledTimes(1);
    expect(h.market).toHaveBeenCalledTimes(1);
    expect(h.planSwap).not.toHaveBeenCalled();
    h.advance(1);
    await controller.tick(111);
    expect(h.history).toHaveBeenCalledTimes(2);
    expect(h.saved().state.lastRuleObservationAt).toBe(BOUNDARY);
    expect(h.saved().portfolio.holdings).toEqual({ [XOR.address]: xor('101.74'), [DAI.address]: '0' });
    h.advance(60_000);
    await controller.tick(121);
    expect(h.history).toHaveBeenCalledTimes(2);
    expect(h.planSwap).toHaveBeenCalledTimes(1);
  });

  it('does not reuse an incomplete chart read as the first trading window', async () => {
    const h = await start();
    h.history.mockResolvedValueOnce(rising([-3, -1, 0]));
    await controller.selectBot(h.saved().id);
    expect(h.planSwap).not.toHaveBeenCalled();
    await controller.tick();
    expect(h.history).toHaveBeenCalledTimes(2);
    expect(h.saved().state.lastRuleObservationAt).toBe(BOUNDARY);
    expect(h.planSwap).toHaveBeenCalledTimes(1);
  });

  it('rechecks the closed hour after awaiting persisted session state', async () => {
    const h = await start(BOUNDARY + HOUR - 1_000);
    h.history.mockImplementationOnce(async () => {
      h.listBots.mockImplementationOnce(async () => {
        h.advance(1_000);
        return [structuredClone(h.saved())];
      });
      return rising([-2, -1, 0]);
    });
    await controller.tick();
    expect(h.saved().state.lastRuleObservationAt).toBeUndefined();
    expect(h.planSwap).not.toHaveBeenCalled();
    h.history.mockResolvedValueOnce(rising([-1, 0, 1]));
    h.advance(59_000);
    await controller.tick();
    h.advance(1_000);
    await controller.tick();
    expect(h.saved().state.lastRuleObservationAt).toBe(BOUNDARY + HOUR);
    expect(h.planSwap).toHaveBeenCalledTimes(1);
  });

  it('keeps denomination failures fatal and discards the failed read before restart', async () => {
    const h = await start();
    h.history.mockResolvedValueOnce({ ...rising([-2, -1, 0]), denominationVerified: false });
    await controller.tick();
    expect(h.saved().status).toBe('attention');
    expect(controller.error.value).toBe('bots.errors.denomination');
    expect(h.planSwap).not.toHaveBeenCalled();
    await controller.startBot(h.saved().id);
    await controller.tick();
    expect(h.history).toHaveBeenCalledTimes(2);
    expect(h.planSwap).toHaveBeenCalledTimes(1);
  });
});
