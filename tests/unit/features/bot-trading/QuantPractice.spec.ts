import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageNames } from '@/consts/navigation';
import { DAI, PSWAP, VAL, XOR } from '@/lib/substrate/sdk/assets/consts';
import { toCodec } from '@/features/bot-trading/amounts';
import QuantEquity from '@/features/bot-trading/components/quant/QuantEquity.vue';
import QuantPractice from '@/features/bot-trading/components/quant/QuantPractice.vue';
import * as practice from '@/features/bot-trading/quant-practice';
import { practiceComparison } from '@/features/bot-trading/quant-practice';
import { decodeStudioLink, defaultStudioState, studioCandidate } from '@/features/bot-trading/quant-studio';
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
function market(asset: BotAsset, pattern: number[], hours = 336, reserve = 30n): QuantMarket {
  const prices = [...Array<number>(hours - pattern.length).fill(3), ...pattern];
  return {
    asset,
    timestamps: prices.map((_, index) => END - (prices.length - 1 - index) * HOUR),
    xorReserves: prices.map((price) => BigInt(price) * reserve * 10n ** 18n),
    tokenReserves: prices.map(() => reserve * 10n ** 18n),
    closeUnits: prices.map((price) => BigInt(price) * 10n ** 36n),
    closes: Float64Array.from(prices),
    medianXorDepth: Number(3n * reserve),
  };
}
/** A sustained discount after a two-price range gives Smart enough history to enter. */
function smartDip(reserve = 30n): QuantMarket {
  const higher = Array.from({ length: 144 }, (_, i) => (i % 2 ? 4 : 5));
  return market(DAI, [...higher, ...Array<number>(360).fill(3)], 1008, reserve);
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
    expect(wrapper.findAll('tbody tr')).toHaveLength(11);
    expect(get('fees').attributes('title')).toBe('0.02 XOR');
    expect(wrapper.get('footer').text()).not.toContain('bots.research.liveFeeNote');
    await wrapper.setProps({ readMarket: () => null });
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it('plots the Smart replay against the same DAI closes and keeps only technical limits folded', async () => {
    const dai = market(DAI, [4, 5, 6], 1008);
    const { wrapper, get } = render({ active: DAI, choices: [DAI], assets: [XOR, DAI], readMarket: () => dai });
    const chart = wrapper.getComponent(QuantEquity);
    expect(chart.props('points')[0]).toMatchObject({ timestamp: END - 335 * HOUR, price: '3' });
    expect(chart.props('points').at(-1)).toMatchObject({ timestamp: END, price: '6' });
    expect(chart.props('capital')).toBe(chart.props('points')[0].value);
    expect(get('equity').text()).toContain('bots.quant.priceChange DAI +100.0%');
    expect(get('smart-overview').text()).toContain('bots.studio.recipes.super-smart-flex.idea');
    expect(get('risk').text()).toContain('bots.smartLaunch.risk bots.smartLaunch.depthRisk');
    for (const id of ['equity', 'bids-confirmed', 'risk', 'net', 'paper']) {
      expect(get(id).element.closest('details')).toBeNull();
    }
    expect(get('limits').element).toHaveProperty('open', false);
    expect(get('limits').get('summary').text()).toContain('bots.tradingLimits');
    await get('days').setValue('1');
    expect(chart.props('points')[0].timestamp).toBe(END - 23 * HOUR);
    await get('compare').trigger('click');
    expect(wrapper.findComponent(QuantEquity).exists()).toBe(false);
    expect(get('risk').element.closest('details')).toBeNull();
    await get('limits').get('summary').trigger('click');
    expect(get('limits').element).toHaveProperty('open', true);
    await get('row-recovery-range').trigger('click');
    expect(get('limits').element).toHaveProperty('open', false);
    expect(get('limits').text()).toContain('bots.studio.recoveryTarget');
    expect(wrapper.find('[data-testid="practice-risk"]').exists()).toBe(false);
    await get('reverse').trigger('click');
    expect(wrapper.find('[data-testid="practice-limits"]').exists()).toBe(false);
    expect(wrapper.emitted('paper')).toBeUndefined();
  });

  it('withholds the portfolio chart if a replay mark has no matching hourly close', () => {
    const dai = smartDip();
    const result = practiceComparison(dai, 14, 2, study.costs, false, 'super-smart-flex');
    result.rows[0].replay.equity[1].timestamp += 60_000;
    const mock = vi.spyOn(practice, 'practiceComparison').mockReturnValue(result);
    try {
      const { wrapper } = render({ active: DAI, choices: [DAI], assets: [XOR, DAI], readMarket: () => dai });
      expect(wrapper.findComponent(QuantEquity).exists()).toBe(false);
      expect(wrapper.find('[data-testid="practice-smart-overview"]').exists()).toBe(true);
      wrapper.unmount();
    } finally {
      mock.mockRestore();
    }
  });

  it('keeps the XOR round trip through Studio and fee review, falling back on reversal and restoring it on return', async () => {
    const dai = market(DAI, [2, 2, 2, 2, 2]);
    const loadFees = vi.fn(async () => ({
      ...quote,
      assetOutAddress: DAI.address,
      route: [XOR.address, DAI.address],
      sellRoute: [DAI.address, XOR.address],
    }));
    const { wrapper, get, click, reviewed } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees,
    });
    expect(wrapper.findAll('tbody tr')).toHaveLength(0);
    expect(get('smart').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[data-testid="practice-super-smart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="practice-super-smart-flex"]').exists()).toBe(false);
    expect(get('smart').text()).toBe('bots.studio.recipes.super-smart-flex.name');
    expect(get('limits').text()).toContain('bots.studio.smartTarget');
    expect(get('limits').text()).toContain('bots.studio.smartTwentyTwoTarget');
    expect(get('limits').text()).not.toContain('bots.studio.orbitRecoveryTarget');
    const smartNet = get('net').text();
    await get('compare').trigger('click');
    expect(get('net').text()).toBe(smartNet);
    expect(wrapper.findAll('tbody tr')).toHaveLength(35);
    expect(wrapper.find('[data-testid="practice-row-smart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="practice-row-super-smart"]').exists()).toBe(false);
    expect(get('row-super-smart-flex').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.smartTarget');
    expect(get('limits').text()).toContain('bots.studio.smartTwentyTwoTarget');
    expect(get('limits').text()).not.toContain('bots.studio.orbitRecoveryTarget');
    const smartLink = wrapper.getComponent(RouterLinkStub).props('to');
    expect(decodeStudioLink(typeof smartLink === 'string' ? smartLink : smartLink.query.studio)).toEqual({
      market: 'DAI',
      state: defaultStudioState('super-smart-flex'),
    });
    await get('row-recovery-range').trigger('click');
    expect(get('row-recovery-range').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.recoveryTarget');
    await get('row-recovery-swing').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.recoveryTarget');
    await get('row-quiet-range').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.reboundTarget');
    await get('row-quiet-swing').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.reboundTarget');
    await get('row-rebound-range').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.reboundTarget');
    await get('row-rebound-swing').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.reboundTarget');
    await get('row-momentum-range').trigger('click');
    expect(get('row-momentum-range').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.momentumTarget');
    await get('row-momentum-swing').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.momentumTarget');
    await get('row-reserve-range').trigger('click');
    expect(get('row-reserve-range').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.reserveTarget');
    expect(get('sale-minimum').attributes('title')).toBe('2.23 XOR');
    await get('row-reserve-swing').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.reserveTarget');
    await get('row-session-pulse').trigger('click');
    expect(get('row-session-pulse').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.sessionTarget');
    expect(get('detail').text()).toContain('bots.studio.sessionMinimum');
    expect(get('sale-minimum').attributes('title')).toBe('2.27 XOR');
    await get('row-swing-premium').trigger('click');
    expect(get('row-swing-premium').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.swingPremiumTarget');
    expect(get('sale-minimum').attributes('title')).toBe('2.19 XOR');
    await get('row-swing-return').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.swingReturnTarget');
    expect(get('sale-minimum').attributes('title')).toBe('2.07 XOR');
    await get('row-active-range').trigger('click');
    expect(get('row-active-range').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.activeRangeTarget');
    await get('row-range-switch').trigger('click');
    expect(get('limits').text()).toContain('bots.studio.rangeSwitchTarget');
    expect(get('sale-minimum').attributes('title')).toBe('2.23 XOR');
    expect(get('days').element).toHaveProperty('value', '7');
    await get('row-two-way').trigger('click');
    expect(get('row-two-way').attributes('aria-pressed')).toBe('true');
    expect(get('sort-net').text()).toContain('XOR');
    const gain = wrapper.get('tbody tr.chosen td:last-child bdi');
    expect(gain.text()).toBe('0.0000');
    expect(gain.attributes('title')).toBe('0.00%');
    expect(get('limits').text()).toContain('bots.studio.quoteTarget');
    expect(get('detail').text()).not.toContain('bots.studio.costGuard');
    expect(get('skips').text()).toBe('0');
    expect(get('sale-minimum').attributes('title')).toBe('2.13 XOR');
    await get('row-daily').trigger('click');
    expect(get('detail').text()).toContain('bots.studio.lotCost');
    expect(wrapper.find('[data-testid="practice-earlier"]').exists()).toBe(false);
    await get('days').setValue('1');
    expect(get('earlier').findAll('dd')).toHaveLength(6);
    expect(get('outcomes').text()).toContain('bots.simpleResults.vsHolding 0 / 0');
    await get('days').setValue('7');
    await get('row-exhaustion').trigger('click');
    expect(get('detail').text()).not.toContain('bots.studio.lotCost');
    expect(get('row-exhaustion').attributes('aria-pressed')).toBe('true');
    expect(get('counts').text()).toBe('1 / 0');
    expect(get('open').text()).toMatch(/bots.studio.positionOpen .* DAI/);
    expect(get('hold').text()).toBe('0.00%');
    const initialCost = get('cost').text();
    await click();
    expect(reviewed()).toBe(true);
    expect(get('cost').text()).not.toBe(initialCost);
    await get('row-turn').trigger('click');
    expect(reviewed()).toBe(false);
    expect(get('detail').text()).toContain('bots.studio.costGuard');
    expect(get('detail').text()).toContain('XOR → DAI → XOR');
    const link = wrapper.getComponent(RouterLinkStub).props('to');
    expect(decodeStudioLink(typeof link === 'string' ? link : link.query.studio)).toEqual({
      market: 'DAI',
      state: defaultStudioState('turn'),
    });
    await get('reverse').trigger('click');
    expect(wrapper.findAll('tbody tr')).toHaveLength(11);
    expect(get('row-dip').attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[data-testid="practice-cost"]').exists()).toBe(false);
    await get('reverse').trigger('click');
    expect(get('row-turn').attributes('aria-pressed')).toBe('true');
    await get('row-patient').trigger('click');
    await click();
    expect(reviewed()).toBe(true);
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    const payload = wrapper.emitted<[QuantDeployPayload]>('paper')![0][0];
    expect(payload.bot).toMatchObject({
      status: 'idle',
      mode: 'paper',
      strategy: {
        positionMode: 'round-trip',
        exitFloor: 'lot-cost',
        rules: studioCandidate(defaultStudioState('patient')).rules,
        amount: '2',
      },
    });
    expect(payload.research).toMatchObject({ validation: 'none', optimized: false, valuationAsset: 'input' });
  });

  it('opens a warmed XOR/DAI comparison on 14 days, keeps explicit choices and saves the reviewed range policy', async () => {
    const dai = market(DAI, [2, 2, 2], 1008);
    const { wrapper, get, click, reviewed } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees: vi.fn(async () => ({
        ...quote,
        assetOutAddress: DAI.address,
        route: [XOR.address, DAI.address],
        sellRoute: [DAI.address, XOR.address],
      })),
    });
    expect(get('days').element).toHaveProperty('value', '14');
    expect(get('smart').attributes('aria-pressed')).toBe('true');
    await get('reverse').trigger('click');
    expect(wrapper.find('[data-testid="practice-smart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="practice-super-smart"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="practice-row-smart"]').exists()).toBe(false);
    expect(get('row-dip').attributes('aria-pressed')).toBe('true');
    await get('reverse').trigger('click');
    expect(get('smart').attributes('aria-pressed')).toBe('true');
    await get('compare').trigger('click');
    expect(get('row-super-smart-flex').attributes('aria-pressed')).toBe('true');
    await get('row-active-range').trigger('click');
    expect(get('row-active-range').attributes('aria-pressed')).toBe('true');
    expect(get('xor').attributes('title')).toBe('7.99 XOR');
    expect(get('mark').text()).toContain('bots.playground.chartTitle');
    expect(get('detail').text()).not.toContain('bots.quant.test.growth');
    await get('days').setValue('3');
    await get('reverse').trigger('click');
    await get('reverse').trigger('click');
    expect(get('days').element).toHaveProperty('value', '3');
    await click();
    expect(reviewed()).toBe(true);
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    expect(wrapper.emitted<[QuantDeployPayload]>('paper')![0][0].bot).toMatchObject({
      mode: 'paper',
      status: 'idle',
      strategy: { exitFloor: 'quote-target', quotePolicy: 'active-range', positionMode: 'round-trip' },
    });
  });

  it('lets a user switch back to Smart from a manual comparison with a fresh review', async () => {
    const dai = market(DAI, Array<number>(121).fill(2), 1008);
    const { wrapper, get, click, reviewed } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees: vi.fn(async () => ({
        ...quote,
        assetOutAddress: DAI.address,
        route: [XOR.address, DAI.address],
        sellRoute: [DAI.address, XOR.address],
      })),
    });
    expect(get('bids-recovery-range').text()).toBe('0');
    expect(get('bids-recovery-swing').text()).toBe('0');
    expect(get('bids-confirmed').text()).toBe('0');
    expect(wrapper.find('[data-testid="practice-smart-bid"]').exists()).toBe(false);
    const original = get('net').text();
    await get('compare').trigger('click');
    await get('row-recovery-swing').trigger('click');
    await click();
    expect(reviewed()).toBe(true);
    await get('smart').trigger('click');
    expect(reviewed()).toBe(false);
    expect(get('net').text()).toBe(original);
    expect(wrapper.find('table').exists()).toBe(false);
    expect(get('days').element).toHaveProperty('value', '14');
    expect(get('amount').element).toHaveProperty('value', '2');
    expect(wrapper.emitted('paper')).toBeUndefined();
  });

  it('shows the same Smart replay in both views and restores it after a reversal', async () => {
    const dai = smartDip();
    const all = practiceComparison(dai, 14, 2, study.costs).rows;
    const single = practiceComparison(dai, 14, 2, study.costs, false, 'super-smart-flex').rows;
    expect(single).toEqual([all[0]]);
    expect(single[0].initialValue).toBe('10');
    const { wrapper, get } = render({ active: DAI, choices: [DAI], assets: [XOR, DAI], readMarket: () => dai });
    expect(wrapper.find('table').exists()).toBe(false);
    expect(get('smart').attributes('aria-pressed')).toBe('true');
    expect(get('compare').attributes('aria-pressed')).toBe('false');
    expect(
      get('limits')
        .findAll('p')
        .map((p) => p.text())
    ).toEqual([
      'bots.studio.smartTwentyTwoSales',
      'bots.studio.smartTwentyTwoTarget',
      'bots.studio.smartTenLiquidity',
      'bots.studio.smartElevenRisk',
      'bots.studio.smartTimingTarget',
      'bots.studio.smartTwelveRisk',
      'bots.studio.superSmartTarget',
      'bots.studio.smartTarget',
    ]);
    expect(get('bids-recovery-range').text()).toBe('1');
    expect(get('equity').findAll('.equity-fill.buy')).toHaveLength(1);
    // The first close already includes the buy, its fees and the estimated cost of selling.
    const chart = wrapper.getComponent(QuantEquity);
    expect(chart.props('capital')).toBe('10');
    expect(chart.props('points')[0].value).not.toBe('10');
    expect(get('net').text()).toBe('-0.0822 XOR');
    expect(get('lot-net').text()).toContain(get('net').text());
    expect(get('equity').text()).toContain('bots.studio.recipes.super-smart-flex.name -0.8%');
    expect(get('smart-bid').text()).toContain('bots.studio.recipes.recovery-range.name');
    const link = wrapper.getComponent(RouterLinkStub).props('to');
    expect(decodeStudioLink(typeof link === 'string' ? link : link.query.studio)).toEqual({
      market: 'DAI',
      state: defaultStudioState('super-smart-flex'),
    });
    const net = get('net').text();
    await get('reverse').trigger('click');
    expect(wrapper.find('[data-testid="practice-super-smart"]').exists()).toBe(false);
    expect(get('row-dip').attributes('aria-pressed')).toBe('true');
    await get('reverse').trigger('click');
    expect(get('smart').attributes('aria-pressed')).toBe('true');
    await get('compare').trigger('click');
    expect(get('row-super-smart-flex').attributes('aria-pressed')).toBe('true');
    expect(get('limits').text()).toContain('bots.studio.superSmartTarget');
    expect(get('net').text()).toBe(net);
    await get('row-quiet-range').trigger('click');
    await get('smart').trigger('click');
    expect(get('net').text()).toBe(net);
    expect(wrapper.find('table').exists()).toBe(false);
  });

  it.each(['quoted', 'blocked'] as const)(
    'discloses how much of an open position is valued when a half sale is %s',
    (status) => {
      const dai = market(DAI, Array<number>(121).fill(2), 1008);
      const result = practiceComparison(dai, 14, 2, study.costs, false, 'super-smart-flex');
      const row = result.rows[0];
      row.openAmount = '7.000000000000000001';
      row.replay.equity.at(-1)!.liquidation = {
        status,
        heldDaiCodec: toCodec(row.openAmount, 18),
        quotedDaiCodec: toCodec('3.5', 18),
        netXorCodec: toCodec('1.1', 18),
        creditedXorCodec: status === 'blocked' ? '0' : toCodec('1.1', 18),
      };
      const mock = vi.spyOn(practice, 'practiceComparison').mockReturnValue(result);
      try {
        const { wrapper, get } = render({ active: DAI, choices: [DAI], assets: [XOR, DAI], readMarket: () => dai });
        expect(get('open').text()).toBe(
          status === 'blocked'
            ? 'bots.studio.positionUnpriced 7.000000 DAI'
            : 'bots.studio.positionPartial 7.000000000000000001 DAI 3.5'
        );
        wrapper.unmount();
      } finally {
        mock.mockRestore();
      }
    }
  );

  it('shows the base order, reviews the dynamic maximum and invalidates the quote on switching', async () => {
    const dai = smartDip();
    const loadFees = vi.fn(async () => ({
      ...quote,
      amountIn: '3',
      assetOutAddress: DAI.address,
      route: [XOR.address, DAI.address],
      sellRoute: [DAI.address, XOR.address],
    }));
    const { wrapper, get, click, reviewed } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees,
    });
    await get('smart').trigger('click');
    expect(get('dynamic-range').text()).toBe('bots.studio.dynamicRange 2 3');
    expect(get('estimate').text()).toContain('2 XOR');
    expect(get('limits').text()).toContain('bots.studio.smartTwentyTwoTarget');
    expect(get('limits').text()).not.toContain('bots.studio.smartNineTarget');
    expect(get('limits').text()).not.toContain('bots.studio.smartNineOpeningTarget');
    expect(get('limits').text()).toContain('bots.studio.smartTwentyTwoSales');
    expect(get('limits').text()).not.toContain('bots.studio.orbitRisk');
    expect(get('size-range').text()).toContain('1.125000 XOR');
    await click();
    expect(reviewed()).toBe(true);
    await get('compare').trigger('click');
    await get('row-quiet-range').trigger('click');
    expect(reviewed()).toBe(false);
    await get('smart').trigger('click');
    await click();
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    const payload = wrapper.emitted<[QuantDeployPayload]>('paper')![0][0];
    expect(payload.bot.strategy).toMatchObject({ quotePolicy: 'smart-v22', amount: '3' });
    expect(payload.bot.policy.maxTradeCodec[XOR.address]).toBe(toCodec('3', 18));
    expect(payload.settings.tradePercent).toBe(30);
  });

  it.each([
    [18n, '1.000000 XOR'],
    [30n, '1.125000 XOR'],
  ] as const)('displays only filled sizes with %s DAI in the pool', async (depth, expected) => {
    const dai = smartDip(depth);
    const { get } = render({ active: DAI, choices: [DAI], assets: [XOR, DAI], readMarket: () => dai });
    await get('smart').trigger('click');
    expect(get('dynamic-range').text()).toBe('bots.studio.dynamicRange 2 3');
    expect(get('size-range').text()).toContain(expected);
    expect(get('size-range').text()).not.toContain('–');
  });

  it.each([
    [5, '1.000000 XOR'],
    [6, '1.000000 XOR'],
  ] as const)(
    'shows a smaller order after repeated drops from %i to 2 without lowering the reviewed maximum',
    async (high, expected) => {
      const volatile = Array.from({ length: 12 }, () => [2, 2, high, high]).flat();
      const dai = market(DAI, [...Array<number>(160).fill(high), ...volatile, ...Array<number>(336).fill(2)], 1008);
      const { get } = render({
        active: DAI,
        choices: [DAI],
        assets: [XOR, DAI],
        readMarket: () => dai,
      });
      await get('smart').trigger('click');
      expect(get('dynamic-range').text()).toBe('bots.studio.dynamicRange 2 3');
      expect(get('size-range').text()).toContain(expected);
    }
  );

  it('shows unsold Guarded DAI at zero credit when a thin exit blocks the whole lot', async () => {
    const dai = smartDip();
    // Remove liquidity before settlement without changing the price.
    dai.xorReserves.fill(3n * 10n ** 18n, -36);
    dai.tokenReserves.fill(10n ** 18n, -36);
    const { get } = render({ active: DAI, choices: [DAI], assets: [XOR, DAI], readMarket: () => dai });
    await get('smart').trigger('click');
    expect(get('counts').text()).toBe('1 / 0');
    expect(get('open').text()).toMatch(/bots.studio.positionUnpriced .* DAI/);
    await get('balance-mode').trigger('click');
    expect(get('mark').text()).toContain(get('held').text());
  });

  it('withdraws stale Smart fee responses after switching away and back before a quote returns', async () => {
    const dai = market(DAI, [2, 2, 3], 1008);
    const fees = {
      ...quote,
      amountIn: '3',
      assetOutAddress: DAI.address,
      route: [XOR.address, DAI.address],
      sellRoute: [DAI.address, XOR.address],
    };
    const first = Promise.withResolvers<ResearchFeeSnapshot>();
    const loadFees = vi.fn(async () => fees).mockReturnValueOnce(first.promise);
    const { wrapper, get, click, reviewed } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees,
    });
    await click();
    await get('compare').trigger('click');
    await get('row-quiet-range').trigger('click');
    await get('smart').trigger('click');
    first.resolve(fees);
    await flushPromises();
    expect(reviewed()).toBe(false);
    await click();
    expect(reviewed()).toBe(true);
    await get('compare').trigger('click');
    await get('row-quiet-range').trigger('click');
    expect(reviewed()).toBe(false);
    await get('smart').trigger('click');
    await click();
    expect(reviewed()).toBe(true);
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    expect(loadFees).toHaveBeenCalledTimes(3);
    expect(wrapper.emitted<[QuantDeployPayload]>('paper')![0][0]).toMatchObject({
      sessionDurationMs: 14 * 86_400_000,
      bot: { mode: 'paper', status: 'idle', strategy: { quotePolicy: 'smart-v22', amount: '3' } },
    });
  });

  it('hands off the Smart default only after a fresh pair quote and an explicit second click', async () => {
    const dai = market(DAI, [2, 2, 3], 1008);
    const { wrapper, click, reviewed } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees: vi.fn(async () => ({
        ...quote,
        amountIn: '3',
        assetOutAddress: DAI.address,
        route: [XOR.address, DAI.address],
        sellRoute: [DAI.address, XOR.address],
      })),
    });
    await click();
    expect(reviewed()).toBe(true);
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    expect(wrapper.emitted<[QuantDeployPayload]>('paper')![0][0]).toMatchObject({
      sessionDurationMs: 14 * 86_400_000,
      bot: {
        mode: 'paper',
        status: 'idle',
        assetIn: { address: XOR.address },
        assetOut: { address: DAI.address },
        strategy: {
          positionMode: 'round-trip',
          exitFloor: 'quote-target',
          quotePolicy: 'smart-v22',
          amount: '3',
        },
      },
    });
  });

  it.each([
    'recovery-range',
    'recovery-swing',
    'quiet-range',
    'quiet-swing',
    'rebound-range',
    'rebound-swing',
    'momentum-range',
    'momentum-swing',
    'reserve-range',
    'reserve-swing',
    'session-pulse',
    'session-swing',
  ] as const)('shows a realized loss and saves %s with the deadline intact', async (id) => {
    // This drop hits the Recovery guard in the final five days, and Quiet range needs more than a day.
    const hours = id.startsWith('recovery-') ? 121 : id === 'quiet-range' ? 25 : 24;
    const dai = market(DAI, Array<number>(hours).fill(2), 1008);
    const { wrapper, get, click } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees: vi.fn(async () => ({
        ...quote,
        assetOutAddress: DAI.address,
        route: [XOR.address, DAI.address],
        sellRoute: [DAI.address, XOR.address],
      })),
    });
    await get('compare').trigger('click');
    await get('row-' + id).trigger('click');
    expect(get('counts').text()).toBe('1 / 1');
    expect(get('lot-net').classes()).toContain('loss');
    expect(get('lot-net').text()).toContain(get('net').text());
    expect(get('lot-net').attributes('title')).toMatch(/^-/);
    await click();
    await click();
    const payload = wrapper.emitted<[QuantDeployPayload]>('paper')![0][0];
    expect(payload.sessionDurationMs).toBe(14 * 86_400_000);
    expect(payload.bot).toMatchObject({ mode: 'paper', status: 'idle', strategy: { quotePolicy: id } });
  });

  it.each(['swing-premium', 'swing-return'] as const)(
    'ranks held XOR separately and saves %s unchanged',
    async (id) => {
      const dai = market(DAI, [2, 2, 2], 1008);
      const { wrapper, get, click, reviewed } = render({
        active: DAI,
        choices: [DAI],
        assets: [XOR, DAI],
        readMarket: () => dai,
        loadFees: vi.fn(async () => ({
          ...quote,
          assetOutAddress: DAI.address,
          route: [XOR.address, DAI.address],
          sellRoute: [DAI.address, XOR.address],
        })),
      });
      await get('compare').trigger('click');
      await get('row-' + id).trigger('click');
      expect(get('value-mode').attributes('aria-pressed')).toBe('true');
      const net = get('net').text();
      await get('balance-mode').trigger('click');
      expect(get('held').text()).toContain('7.9900');
      expect(get('net').text()).toBe(net);
      expect(get('open').text()).toContain('DAI');
      expect(wrapper.get('tbody tr.chosen td:last-child bdi').attributes('title')).toBe('7.99 XOR');
      await get('sort-net').trigger('click');
      const balances = wrapper
        .findAll('tbody tr td:last-child bdi')
        .map((cell) => BigInt(toCodec(cell.attributes('title')!.replace(/ XOR$/, ''), 18)));
      expect(balances[0]).toBe(10n ** 19n);
      expect(balances.every((amount, i) => i === 0 || balances[i - 1] >= amount)).toBe(true);
      await get('reverse').trigger('click');
      expect(wrapper.find('[data-testid="practice-balance-mode"]').exists()).toBe(false);
      await get('reverse').trigger('click');
      await get('compare').trigger('click');
      await get('row-' + id).trigger('click');
      await click();
      expect(reviewed()).toBe(true);
      const repriced = get('net').text();
      expect(repriced).not.toBe(net);
      await get('value-mode').trigger('click');
      expect(get('net').text()).toBe(repriced);
      expect(reviewed()).toBe(true);
      await click();
      const payload = wrapper.emitted<[QuantDeployPayload]>('paper')![0][0];
      expect(payload.sessionDurationMs).toBe(14 * 86_400_000);
      expect(payload.bot.strategy.quotePolicy).toBe(id);
    }
  );

  it('reviews and saves a quiet quote strategy using the directional impact and fee evidence', async () => {
    const dai = market(DAI, [2, 3, 3]);
    const { wrapper, get, click, reviewed } = render({
      active: DAI,
      choices: [DAI],
      assets: [XOR, DAI],
      readMarket: () => dai,
      loadFees: vi.fn(async () => ({
        ...quote,
        assetOutAddress: DAI.address,
        route: [XOR.address, DAI.address],
        sellRoute: [DAI.address, XOR.address],
        sellPriceImpactPercent: '3.000000000000000001',
      })),
    });
    await get('compare').trigger('click');
    await get('row-rebound-target').trigger('click');
    expect(get('skips').text()).toBe('1');
    expect(get('counts').text()).toBe('0 / 0');
    await click();
    expect(reviewed()).toBe(true);
    expect(wrapper.emitted('paper')).toBeUndefined();
    await click();
    const payload = wrapper.emitted<[QuantDeployPayload]>('paper')![0][0];
    expect(payload.bot).toMatchObject({
      mode: 'paper',
      status: 'idle',
      strategy: { positionMode: 'round-trip', exitFloor: 'quote-target', amount: '2' },
      policy: { maxPriceImpactPercent: '5' },
    });
    expect(payload.research.trades).toBe(0);
  });

  it('shows actual trades, signed results and separate fees, and edits the selected rule, market and size', async () => {
    const { wrapper, get } = render();
    expect(get('counts').text()).toBe('1 / 1');
    expect(get('net').text()).toMatch(/^-[\d.]+ XOR$/);
    expect(get('fees').text()).toBe('0.0300 / 2 XOR');
    expect(wrapper.get('meter').attributes('value')).toBe('0.03');
    expect(get('pool').text()).toMatch(/^0\.0[1-9]\d* XOR$/);
    expect(wrapper.get('tbody tr td:last-child bdi').text()).toMatch(/^-[\d.]+%$/);
    expect(wrapper.get('tbody tr td:last-child small').text()).toBe('bots.studio.openLot');
    await get('market').setValue(VAL.address);
    expect(wrapper.emitted('select')).toEqual([[VAL.address]]);
    await wrapper.setProps({ active: VAL });
    expect(get('counts').text()).toBe('2 / 2');
    expect(get('net').text()).toMatch(/^\+[\d.]+ XOR$/);
    expect(wrapper.get('tbody tr td:last-child bdi').text()).toMatch(/^\+[\d.]+%$/);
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
    expect(get('net').text()).toBe('+0.0667 VAL');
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
