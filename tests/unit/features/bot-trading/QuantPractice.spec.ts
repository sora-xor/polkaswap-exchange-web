import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageNames } from '@/consts/navigation';
import { PSWAP, VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import QuantPractice from '@/features/bot-trading/components/quant/QuantPractice.vue';
import { practiceComparison } from '@/features/bot-trading/quant-practice';
import { STUDIO_RECIPES } from '@/features/bot-trading/quant-studio';
import type { QuantDeployPayload } from '@/features/bot-trading/quant-deploy';
import type { QuantLoopResult, QuantMarket } from '@/features/bot-trading/quant-loop';
import type { ResearchFeeSnapshot } from '@/features/bot-trading/research-fees';
import type { BotAsset } from '@/features/bot-trading/types';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    language: { value: 'en' },
    t: (key: string, params: Record<string, unknown> = {}) =>
      key === 'bots.studio.units.xor' ? `${params.value} XOR` : [key, ...Object.values(params)].join(' '),
  }),
}));

const HOUR = 3_600_000;
const END = Date.UTC(2026, 11, 14, 12);
const NOW = END + 7 * 60_000;
const choices = [PSWAP, VAL];

/** Identical warm-up, then a brief dip in one pool and a longer dip in the other. */
function market(asset: BotAsset, pattern: number[]): QuantMarket {
  const prices = [...Array<number>(336 - pattern.length).fill(3), ...pattern];
  return {
    asset,
    timestamps: prices.map((_, index) => END - (prices.length - 1 - index) * HOUR),
    xorReserves: prices.map((price) => BigInt(price) * 30n * 10n ** 18n),
    tokenReserves: prices.map(() => 30n * 10n ** 18n),
    closeUnits: prices.map((price) => BigInt(price) * 10n ** 36n),
    closes: Float64Array.from(prices),
    medianXorDepth: 90,
  };
}
const pools = [market(PSWAP, [2, 3, 3, 4, 3]), market(VAL, [2, 2, 3, 4, 4, 3])];
const study: QuantLoopResult = {
  version: 1,
  testedAt: NOW,
  archive: {
    genesisHash: `0x${'ab'.repeat(32)}`,
    denominator: '100',
    generatedAt: NOW,
    startAt: pools[0].timestamps[0],
    endAt: END,
    hours: 336,
  },
  costs: { networkFeeXor: '0.01', swapFeePercent: '0.6', slippagePercent: '0.5' },
  counts: { candidates: 10, markets: 2, backtests: 20, killed: 20, robust: 0, deployable: 0 },
  markets: choices.map((asset) => ({
    asset,
    status: 'watch',
    medianXorDepth: 90,
    folds: [],
    walkForward: null,
    final: null,
  })),
  families: [],
};
const fees: ResearchFeeSnapshot = {
  genesisHash: study.archive.genesisHash,
  denominator: study.archive.denominator,
  assetInAddress: XOR.address,
  assetOutAddress: PSWAP.address,
  amountIn: '2',
  amountOut: '0.64',
  sellAmountIn: '0.64',
  sellAmountOut: '1.8',
  networkFeeXor: '0.01',
  networkFeeCodec: toCodec('0.01', 18),
  sellNetworkFeeXor: '0.02',
  sellNetworkFeeCodec: toCodec('0.02', 18),
  swapFeePercent: '0.6',
  sellSwapFeePercent: '0.7',
  priceImpactPercent: '2.2',
  sellPriceImpactPercent: '2.1',
  blockNumber: 100,
  blockHash: `0x${'cd'.repeat(32)}`,
  endpoint: 'wss://example.org',
  queriedAt: NOW - 1_000,
  finalizedAt: NOW - 7_000,
  expiresAt: NOW + 299_000,
  dexId: 0,
  route: [XOR.address, PSWAP.address],
  routeFees: [],
  sellDexId: 0,
  sellRoute: [PSWAP.address, XOR.address],
  sellRouteFees: [],
};
const quote = {
  ...fees,
  networkFeeXor: '0.05',
  networkFeeCodec: toCodec('0.05', 18),
  sellNetworkFeeXor: '0.06',
  sellNetworkFeeCodec: toCodec('0.06', 18),
  swapFeePercent: '0.8',
  sellSwapFeePercent: '0.9',
  blockNumber: 101,
  blockHash: `0x${'ef'.repeat(32)}`,
};

/** Keep the reserve objects stable, just as the study does while its evidence remains valid. */
function render(overrides: Partial<InstanceType<typeof QuantPractice>['$props']> = {}) {
  const wrapper = mount(QuantPractice, {
    props: {
      study,
      fees,
      active: PSWAP,
      choices,
      assets: [XOR, ...choices],
      busy: false,
      readMarket: (address: string) => pools.find((pool) => pool.asset.address === address) ?? null,
      loadFees: vi.fn(async () => quote),
      ...overrides,
    },
    global: { stubs: { RouterLink: RouterLinkStub } },
  });
  const get = (id: string) => wrapper.get(`[data-testid="practice-${id}"]`);
  const reviewed = () => wrapper.find('[data-testid="practice-review"]').exists();
  const click = async () => {
    await get('paper').trigger('click');
    await flushPromises();
  };
  return { wrapper, get, reviewed, click };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('QuantPractice', () => {
  it('only mounts a comparison when the study, active asset and verified market are available', async () => {
    const { wrapper, get } = render({ study: null, fees: null });
    expect(wrapper.find('table').exists()).toBe(false);
    await wrapper.setProps({ study, active: undefined });
    expect(wrapper.find('table').exists()).toBe(false);
    await wrapper.setProps({ active: PSWAP });
    expect(wrapper.findAll('tbody tr')).toHaveLength(STUDIO_RECIPES.length);
    expect(get('fees').attributes('title')).toBe('0.02 XOR');
    expect(wrapper.get('footer').text()).not.toContain('bots.research.liveFeeNote');
    await wrapper.setProps({ readMarket: () => null });
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('shows actual trades, signed results and separate fees, and edits the selected rule, market and size', async () => {
    const { wrapper, get } = render();
    expect(get('counts').text()).toBe('1 / 1');
    expect(get('net').text()).toMatch(/^-[\d.]+ XOR$/);
    expect(get('fees').text()).toBe('0.0300 / 2 XOR');
    expect(wrapper.get('meter').attributes('value')).toBe('0.03');
    expect(get('pool').text()).toMatch(/^0\.0[1-9]\d* XOR$/);
    expect(wrapper.get('tbody tr td:last-child').text()).toMatch(/^-[\d.]+%$/);
    await get('market').setValue(VAL.address);
    expect(wrapper.emitted('select')).toEqual([[VAL.address]]);
    await wrapper.setProps({ active: VAL });
    expect(get('counts').text()).toBe('2 / 2');
    expect(get('net').text()).toMatch(/^\+[\d.]+ XOR$/);
    expect(wrapper.get('tbody tr td:last-child').text()).toMatch(/^\+[\d.]+%$/);
    const before = get('pool').attributes('title');
    await get('amount').setValue('3');
    expect(get('pool').attributes('title')).not.toBe(before);
    await get('days').setValue('1');
    expect(get('detail').text()).toContain('Dec 13 Dec 14');
    await get('row-steady-dip').trigger('click');
    expect(get('row-steady-dip').attributes('aria-pressed')).toBe('true');
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toEqual({
      name: PageNames.Bots,
      params: { section: 'discover' },
      query: { studio: 'VAL~steady-dip~96_20_10_30~3' },
    });
    expect(wrapper.emitted('paper')).toBeUndefined();
  });

  it('shows a reversible pair, input-denominated sizes and a dated estimate from the selected pools', async () => {
    const { wrapper, get } = render();
    const selected = (id: string) => (get(id).element as HTMLSelectElement).selectedOptions[0].text;
    expect(get('input').element.closest('label')?.textContent).toContain('bots.lab.inputToken');
    expect(get('market').element.closest('label')?.textContent).toContain('bots.lab.outputToken');
    expect(get('reverse').attributes('aria-label')).toBe('bots.lab.reversePair');
    expect([selected('input'), selected('market'), selected('amount')]).toEqual(['XOR', 'PSWAP', '2 XOR']);
    expect(get('estimate').text()).toContain('bots.labAi.observations 168');
    expect(get('estimate').get('time').attributes('datetime')).toBe(new Date(END).toISOString());
    const first = get('estimate').get('strong').attributes('title');
    await get('amount').setValue('3');
    expect(get('estimate').get('strong').attributes('title')).not.toBe(first);
    await get('reverse').trigger('click');
    expect([selected('input'), selected('market'), selected('amount')]).toEqual(['PSWAP', 'XOR', '0.99 PSWAP']);
    expect(get('estimate').text()).toMatch(/0.99 PSWAP →.*XOR/);
    expect(get('capital').text()).toContain('3.3 PSWAP + 2 XOR');
    expect(get('net').text()).toContain('PSWAP');
    expect(wrapper.find('[data-testid="practice-edit"]').exists()).toBe(false);
    await get('market').setValue(VAL.address);
    await wrapper.setProps({ active: VAL });
    expect(get('estimate').text()).toMatch(/0.99 PSWAP → XOR →.*VAL/);
    expect(get('estimate').text()).toContain('bots.priceImpact');
    await get('days').setValue('14');
    expect(get('estimate').text()).toContain('bots.labAi.observations 336');
    expect(selected('amount')).toBe('0.99 PSWAP');
    await get('input').setValue(VAL.address);
    expect([selected('input'), selected('market')]).toEqual(['VAL', 'PSWAP']);
    await get('input').setValue(XOR.address);
    expect(selected('amount')).toBe('3 XOR');
    expect(wrapper.getComponent(RouterLinkStub).props('to')).toMatchObject({
      query: { studio: expect.stringMatching(/^PSWAP~/) },
    });
  });

  it('omits unknown or mismatched assets and withdraws stale results instead of silently changing the input', async () => {
    const { wrapper, get } = render({ assets: [XOR, PSWAP, { ...VAL, decimals: 6 }] });
    expect(
      get('input')
        .findAll('option')
        .map((option) => option.text())
    ).toEqual(['XOR', 'PSWAP']);
    await wrapper.setProps({ assets: [XOR, ...choices] });
    await get('input').setValue(VAL.address);
    expect(get('estimate').text()).toMatch(/VAL → XOR →.*PSWAP/);
    await wrapper.setProps({ readMarket: (id) => (id === PSWAP.address ? pools[0] : null) });
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.find('[data-testid="practice-paper"]').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe('bots.errors.history');
    await get('input').setValue(XOR.address);
    expect(wrapper.find('table').exists()).toBe(true);
  });

  it('clears the old paper review on input changes and saves the exact reviewed cross-token pair', async () => {
    const path = [VAL.address, XOR.address, PSWAP.address];
    const cross = {
      ...quote,
      assetInAddress: VAL.address,
      amountIn: '0.66',
      route: path,
      sellRoute: [...path].reverse(),
    };
    const loadFees = vi.fn(async () => cross).mockResolvedValueOnce(quote);
    const { wrapper, get, click, reviewed } = render({ loadFees });
    await click();
    expect(reviewed()).toBe(true);
    await get('input').setValue(VAL.address);
    expect(reviewed()).toBe(false);
    await click();
    expect(reviewed()).toBe(true);
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    const payload = wrapper.emitted<[QuantDeployPayload]>('paper')![0][0];
    expect(payload.bot).toMatchObject({
      status: 'idle',
      mode: 'paper',
      assetIn: { address: VAL.address },
      assetOut: { address: PSWAP.address },
      strategy: { amount: '0.66' },
    });
    expect(payload.research.feeObservation?.amountIn).toBe('0.66');
    expect(loadFees).toHaveBeenCalledTimes(2);
  });

  it('compares an idle rule against its unchanged starting assets including the XOR fee reserve', async () => {
    const flat = market(PSWAP, [3]);
    const source = market(VAL, [3]);
    source.tokenReserves[source.tokenReserves.length - 1] = 33n * 10n ** 18n;
    const { get } = render({ readMarket: (id) => (id === VAL.address ? source : flat) });
    await get('input').setValue(VAL.address);
    expect(get('counts').text()).toBe('0 / 0');
    expect(get('hold').text()).toBe('+1.56%');
    expect(get('detail').text()).toContain('bots.uxResults.holdingDefinition VAL');
  });

  it('shows no trades and zero costs for an inactive rule', () => {
    const flat = market(PSWAP, []);
    const { get } = render({ readMarket: () => flat });
    expect(get('counts').text()).toBe('0 / 0');
    expect(get('fees').attributes('title')).toBe('0 XOR');
    expect(get('pool').attributes('title')).toBe('0 XOR');
    expect(get('detail').text()).toContain('bots.decisionReview.noTrades');
  });

  it('shows both directions of the simulated trade history with UTC time and both fees', () => {
    const { get } = render();
    const fills = get('fills').findAll('li');
    expect(fills).toHaveLength(2);
    expect(fills[0].text()).toContain('bots.playground.tradeBuy');
    expect(fills[0].get('bdi').text()).toMatch(/XOR\s+→.*PSWAP/);
    expect(fills[1].text()).toContain('bots.playground.tradeSell');
    expect(fills[1].get('bdi').text()).toMatch(/PSWAP\s+→.*XOR/);
    for (const fill of fills) {
      expect(fill.get('time').text()).toContain('UTC');
      expect(fill.text()).toContain('bots.research.swapCosts');
      expect(fill.text()).toContain('bots.networkFees');
    }
  });

  it('sorts either direction without changing the selected strategy or its replay', async () => {
    const { wrapper, get } = render();
    await get('row-steady-dip').trigger('click');
    const detail = get('detail').text();
    const trades = () => wrapper.findAll('tbody tr td:first-of-type').map((cell) => Number(cell.text()));
    const initial = trades();
    expect(new Set(initial).size).toBeGreaterThan(1);
    await get('sort-trades').trigger('click');
    expect(trades()).toEqual([...initial].sort((a, b) => b - a));
    await get('sort-trades').trigger('click');
    expect(trades()).toEqual([...initial].sort((a, b) => a - b));
    for (const field of ['fees', 'drop', 'net']) {
      await get('sort-' + field).trigger('click');
      expect(get('row-steady-dip').attributes('aria-pressed')).toBe('true');
      expect(get('detail').text()).toBe(detail);
    }
  });

  it('reprices both sides for review and requires another click to save exactly that paper result', async () => {
    const loadFees = vi.fn(async () => quote);
    const { wrapper, get, click, reviewed } = render({ loadFees });
    await get('days').setValue('3');
    const originalNet = get('net').text();
    const originalPool = get('pool').text();
    await click();
    expect(loadFees).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'paper',
        status: 'idle',
        strategy: expect.objectContaining({ kind: 'rules', amount: '2' }),
      }),
      { slippagePercent: '0.5' }
    );
    expect(wrapper.emitted('paper')).toBeUndefined();
    expect(reviewed()).toBe(true);
    expect(get('paper').text()).toBe('bots.uxWorkspace.newPaperBot');
    expect(get('net').text()).not.toBe(originalNet);
    expect(get('pool').text()).not.toBe(originalPool);
    expect(get('fees').attributes('title')).toBe('0.11 XOR');
    expect(wrapper.get('footer').text()).toContain('bots.research.liveFeeNote 101');
    const expected = practiceComparison(pools[0], 3, 2, { ...quote, slippagePercent: '0.5' }).rows[0];
    expect(get('pool').attributes('title')).toBe(expected.swapFees + ' XOR');
    await click();
    expect(loadFees).toHaveBeenCalledTimes(1);
    expect(reviewed()).toBe(false);
    const saved = wrapper.emitted<[QuantDeployPayload]>('paper');
    expect(saved).toHaveLength(1);
    expect(saved![0][0]).toMatchObject({
      bot: {
        mode: 'paper',
        status: 'idle',
        assetOut: { address: PSWAP.address },
        strategy: { kind: 'rules', amount: '2', rules: expected.candidate.rules },
      },
      sessionDurationMs: 3 * 24 * HOUR,
      research: {
        validation: 'none',
        optimized: false,
        startAt: expected.startAt,
        endAt: END,
        returnPercent: expected.replay.returnPercent,
        drawdownPercent: expected.replay.drawdownPercent,
        trades: 2,
        feeObservation: { blockNumber: 101 },
      },
    });
    expect(wrapper.emitted('live')).toBeUndefined();
  });

  it('disables requests while busy, hides untrusted errors and rejects quotes for a different amount', async () => {
    const loadFees = vi
      .fn(async () => quote)
      .mockRejectedValueOnce(new Error('private transport detail'))
      .mockResolvedValueOnce({ ...quote, amountIn: '3' });
    const { wrapper, get, click, reviewed } = render({ loadFees, busy: true });
    expect(get('paper').attributes('disabled')).toBeDefined();
    await click();
    expect(loadFees).not.toHaveBeenCalled();
    await wrapper.setProps({ busy: false });
    await click();
    expect(wrapper.get('[role="alert"]').text()).toBe('bots.errors.quote');
    await click();
    expect(wrapper.get('[role="alert"]').text()).toBe('bots.errors.stale');
    expect(reviewed()).toBe(false);
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    expect(reviewed()).toBe(true);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it.each(['input', 'reverse', 'market', 'amount', 'days', 'recipe', 'study'])(
    'discards a late quote after a %s switch',
    async (change) => {
      const request = Promise.withResolvers<ResearchFeeSnapshot>();
      const { wrapper, get, reviewed } = render({ loadFees: () => request.promise });
      await get('paper').trigger('click');
      expect(get('paper').attributes('disabled')).toBeDefined();
      if (change === 'input') await get('input').setValue(VAL.address);
      if (change === 'reverse') await get('reverse').trigger('click');
      if (change === 'market') await wrapper.setProps({ active: VAL });
      if (change === 'study') await wrapper.setProps({ study: { ...study } });
      if (change === 'recipe') await get('row-trend').trigger('click');
      if (change === 'amount' || change === 'days') await get(change).setValue('1');
      request.resolve(quote);
      await flushPromises();
      expect(get('paper').attributes('disabled')).toBeUndefined();
      expect(reviewed()).toBe(false);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(wrapper.emitted('paper')).toBeUndefined();
    }
  );

  it('refuses a market that became stale while the quote was outstanding', async () => {
    const request = Promise.withResolvers<ResearchFeeSnapshot>();
    const readMarket = vi.fn<() => QuantMarket | null>(() => pools[0]);
    const { wrapper, get, reviewed } = render({ readMarket, loadFees: () => request.promise });
    await get('paper').trigger('click');
    readMarket.mockReturnValue(null);
    request.resolve(quote);
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe('bots.errors.stale');
    expect(reviewed()).toBe(false);
    expect(wrapper.emitted('paper')).toBeUndefined();
  });

  it('rejects saving after the close changes even when the quote has time remaining', async () => {
    const boundary = END + HOUR + 4 * 60_000;
    vi.setSystemTime(boundary - 1);
    const loadFees = async () => ({
      ...quote,
      queriedAt: boundary - 1_000,
      finalizedAt: boundary - 7_000,
      expiresAt: boundary + 299_000,
    });
    const { wrapper, click, reviewed } = render({ loadFees });
    await click();
    expect(reviewed()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await click();
    expect(wrapper.get('[role="alert"]').text()).toBe('bots.errors.stale');
    expect(reviewed()).toBe(false);
    expect(wrapper.emitted('paper')).toBeUndefined();
  });

  it('clears an expired review and reprices from scratch instead of saving it', async () => {
    const loadFees = vi.fn(async () => ({ ...quote, queriedAt: Date.now(), expiresAt: Date.now() + 10_000 }));
    const { wrapper, get, click, reviewed } = render({ loadFees });
    await click();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(reviewed()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(reviewed()).toBe(false);
    expect(get('fees').attributes('title')).toBe('0.03 XOR');
    await click();
    expect(loadFees).toHaveBeenCalledTimes(2);
    expect(reviewed()).toBe(true);
    await get('row-breakout').trigger('click');
    expect(reviewed()).toBe(false);
    expect(wrapper.emitted('paper')).toBeUndefined();
  });
});
