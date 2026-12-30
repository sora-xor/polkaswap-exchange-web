import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';

import GetTsPlanPreview from '@/features/misc/components/burn/GetTsPlanPreview.vue';
import type { GetTsPlanPreviewResult } from '@/features/misc/lib/getTsPlanQuote';
import { Operation } from '@/lib/substrate/sdk/types';

const quote = vi.hoisted(() => vi.fn());
/** Give each test its own live fee and provider settings. */
function createSettings() {
  return reactive({
    nodeIsConnected: true,
    networkFees: { [Operation.Swap]: '1', [Operation.BurnWithRemark]: '2' },
    slippageTolerance: '1',
    moonpayApiKey: '',
  });
}
let settings: ReturnType<typeof createSettings>;
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/misc/lib/getTsPlanQuote', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestGetTsPlanPreview: quote,
}));
vi.mock('@/lib/soraneo-wallet/src/api', () => ({ api: {} }));
vi.mock('@/features/misc/lib/tonswapConversion', () => ({ requestTonswapConversionQuote: vi.fn() }));
vi.mock('@/indexer/queries/tonswapBurn', () => ({
  TONSWAP_MAINNET_GENESIS: 'mainnet',
  fetchTonswapBurnSnapshot: vi.fn(),
}));

const card = { source: 'card', amount: '100', purpose: 'xor' } as const;
const blocked = { state: 'blocked', feasible: false, reason: 'price-impact' } as const;
const ready = {
  state: 'ready',
  feasible: true,
  feeComponents: [],
  limitations: [],
  costCoverage: 'complete',
  estimatedTs: '50',
  burnableXor: '1',
};

/** Supply a matching quote for each edit and refresh unless the test overrides a field. */
function respondWith(fields: Partial<GetTsPlanPreviewResult> = {}) {
  quote.mockImplementation(async (request) => ({
    ...request,
    ...ready,
    costCoverage: request.source === 'ton' ? 'partial' : 'complete',
    expiresAt: Date.now() + 30_000,
    ...fields,
  }));
}

/** Render an amount and wait for the ordinary 650 ms debounce. */
async function preview(props: InstanceType<typeof GetTsPlanPreview>['$props'] = card) {
  const wrapper = mount(GetTsPlanPreview, { props });
  await vi.advanceTimersByTimeAsync(650);
  return wrapper;
}

describe('Get TS amount-first preview UI', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    settings = createSettings();
    quote.mockReset();
    respondWith();
  });
  afterEach(() => vi.useRealTimers());

  it('automatically quotes after debounce without a manual quote or wallet action', async () => {
    const wrapper = mount(GetTsPlanPreview, { props: { source: 'xor', paymentAsset: 'XOR', amount: '1.002' } });
    expect(quote).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(650);
    await flushPromises();
    expect(quote).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('50');
    expect(wrapper.find('button').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(quote).toHaveBeenCalledTimes(2);
    wrapper.unmount();
    expect(quote.mock.calls[1][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('emits edits and immediately revokes stale evidence before a changed amount resolves', async () => {
    const wrapper = await preview({ source: 'sora', paymentAsset: 'DAI', amount: '10' });
    await wrapper.get('input').setValue('20');
    expect(wrapper.emitted('update:amount')?.at(-1)).toEqual(['20']);
    await wrapper.setProps({ amount: '20' });
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({ state: 'loading', amount: '20', feasible: null });
  });

  it('ignores late provider results and never starts a request for invalid amounts', async () => {
    const pending = Promise.withResolvers<unknown>();
    quote.mockReturnValueOnce(pending.promise);
    const wrapper = await preview({ source: 'card', amount: '100' });
    await wrapper.setProps({ amount: '0' });
    expect(quote.mock.calls[0][1].signal.aborted).toBe(true);
    pending.resolve({ ...ready, expiresAt: Date.now() + 30_000 });
    await flushPromises();
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({ state: 'blocked', reason: 'invalid-amount' });
    expect(quote).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, 0, NaN])('rejects an unusable expiry %s before publishing a ready quote', async (expiresAt) => {
    respondWith({ expiresAt });
    const wrapper = await preview();
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({
      state: 'unavailable',
      reason: 'expired',
      feasible: null,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('replaces a scheduled refresh with a single quote for the latest settings', async () => {
    const wrapper = await preview();
    settings.networkFees[Operation.Swap] = '7';
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({ state: 'loading', feasible: null });
    settings.slippageTolerance = '2';
    settings.moonpayApiKey = 'new';
    await vi.advanceTimersByTimeAsync(650);
    expect(quote).toHaveBeenCalledTimes(2);
    expect(quote.mock.calls[1][1]).toMatchObject({
      moonpayPublicKey: 'new',
      fees: { swapFeeCodec: '7', slippageTolerance: '2' },
    });
    expect(vi.getTimerCount()).toBe(1);
  });

  it('shows retry for unavailable evidence and does not invent a TS amount', async () => {
    respondWith({ state: 'unavailable', feasible: null, reason: 'campaign-unavailable', costCoverage: 'unavailable' });
    const wrapper = await preview({ source: 'xor', amount: '1' });
    expect(wrapper.text()).toContain('getTs.preview.reason.campaign-unavailable');
    expect(wrapper.find('.plan-preview__total').exists()).toBe(false);
    expect(wrapper.get('button').text()).toBe('getTs.preview.retry');
  });

  it('labels generic XOR estimates before gas without rendering TS or campaign evidence', async () => {
    respondWith({
      spendableXor: '1.002',
      estimatedTs: undefined,
      burnableXor: undefined,
      daiAmount: '10',
      paymentEthAmount: '0.003',
      costCoverage: 'partial',
    });
    const wrapper = await preview();
    expect(quote.mock.calls[0]?.[0]).toMatchObject({ purpose: 'xor' });
    expect(quote.mock.calls[0]?.[1].fees.burnFeeCodec).toBeUndefined();
    expect(wrapper.get('.plan-preview__total').text()).toContain('1.002 XOR');
    expect(wrapper.text()).toContain('getTs.preview.receiveXorBeforeGas');
    expect(wrapper.text()).toContain('buyXor.preview.cardEth');
    expect(wrapper.text()).toContain('buyXor.preview.notice');
    for (const key of ['claim', 'futureTs', 'checkpoint', 'burnable']) {
      expect(wrapper.text()).not.toContain(`getTs.preview.${key}`);
    }
  });

  it('keeps the gas exclusion visible while intermediate delivery and fees stay in closed details', async () => {
    respondWith({
      spendableXor: '3.141592653589793',
      costCoverage: 'partial',
      paymentEthAmount: '0.007',
      daiAmount: '20',
      daiIntent: '19.8',
      feeComponents: [{ stage: 'provider', amount: '2.99', symbol: 'USD', included: true }],
    });
    const wrapper = await preview({ ...card, amount: '25' });
    expect(wrapper.get('label').text()).toBe('getTs.preview.youPay');
    expect(wrapper.get('.plan-preview__input-note').text()).toBe('getTs.preview.cardFeesIncluded');
    const outcome = wrapper.get('.plan-preview__outcome');
    expect(outcome.text()).toContain('getTs.preview.receiveXorBeforeGas');
    expect(outcome.text()).toContain('3.141592 XOR');
    expect(outcome.text()).toContain('getTs.preview.remainingCosts');
    expect(outcome.text()).toContain('getTs.preview.ethereumGasSummary');
    expect(outcome.text()).not.toContain('buyXor.preview.cardEth');
    expect(outcome.text()).not.toContain('getTs.preview.dai');
    const details = wrapper.get('details');
    expect(details.attributes('open')).toBeUndefined();
    expect(details.text()).toContain('buyXor.preview.cardEth');
    expect(details.text()).toContain('getTs.preview.additionalGas');
    expect(details.text()).toContain('getTs.preview.dai');
    expect(details.text()).toContain('2.99 USD');
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({ spendableXor: '3.141592653589793' });
  });

  it('distinguishes TON gas from SORA-only costs without implying a funded TS claim', async () => {
    const wrapper = await preview({ source: 'ton', amount: '10' });
    expect(wrapper.get('.plan-preview__gas').text()).toContain('getTs.preview.tonGasSummary');
    expect(wrapper.get('.plan-preview__outcome').text()).toContain('getTs.preview.beforeGasTs');
    expect(wrapper.get('.plan-preview__outcome').text()).not.toContain('getTs.preview.burnable');
    expect(wrapper.get('details').text()).toContain('getTs.preview.burnable');
    expect(wrapper.get('.plan-preview__claim').text()).toBe('getTs.preview.claim');
    await wrapper.setProps({ source: 'sora', paymentAsset: 'DAI' });
    await vi.advanceTimersByTimeAsync(650);
    expect(wrapper.find('.plan-preview__gas').exists()).toBe(false);
    expect(wrapper.get('.plan-preview__outcome').text()).toContain('getTs.preview.futureTs');
  });

  it('revokes the previous preview when switching between XOR and TS purposes', async () => {
    const wrapper = await preview({ source: 'sora', paymentAsset: 'DAI', amount: '10', purpose: 'xor' });
    settings.networkFees[Operation.BurnWithRemark] = '3';
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({ state: 'ready', purpose: 'xor' });
    await wrapper.setProps({ purpose: 'ts' });
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({ state: 'loading', purpose: 'ts', feasible: null });
    await vi.advanceTimersByTimeAsync(650);
    expect(quote.mock.calls[1]?.[0]).toMatchObject({ purpose: 'ts' });
    expect(quote.mock.calls[1][1].fees.burnFeeCodec).toBe('3');
    settings.networkFees[Operation.BurnWithRemark] = '4';
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toMatchObject({ state: 'loading', feasible: null });
  });

  it('offers the provider minimum as an explicit edit without starting a purchase', async () => {
    respondWith({ state: 'blocked', feasible: false, reason: 'card-minimum', providerMinimumUsd: '20' });
    const wrapper = await preview({ ...card, amount: '3' });
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('update:amount')?.at(-1)).toEqual(['20']);
    expect(quote).toHaveBeenCalledTimes(1);
  });

  it('checks smaller budgets on request and only changes the amount after selection', async () => {
    quote.mockImplementation(async (request) => ({
      ...request,
      ...ready,
      ...(request.amount === '25' ? { spendableXor: '3', expiresAt: Date.now() + 30_000 } : blocked),
    }));
    const wrapper = await preview();
    await wrapper.get('button').trigger('click');
    await flushPromises();
    expect(quote.mock.calls.map(([request]) => request.amount)).toEqual(['100', '50', '25']);
    expect(wrapper.emitted('update:amount')).toBeUndefined();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'getTs.preview.useAmount')!
      .trigger('click');
    expect(wrapper.emitted('update:amount')?.at(-1)).toEqual(['25']);
  });

  it('discards an in-flight smaller amount suggestion when source input changes', async () => {
    const pending = Promise.withResolvers<unknown>();
    quote.mockResolvedValueOnce({ ...ready, ...blocked }).mockReturnValueOnce(pending.promise);
    const wrapper = await preview();
    await wrapper.get('button').trigger('click');
    await wrapper.setProps({ amount: '20' });
    expect(quote.mock.calls[1][1].signal.aborted).toBe(true);
    pending.resolve({ ...card, amount: '50', paymentAsset: 'USD', ...ready, expiresAt: Date.now() + 30_000 });
    await flushPromises();
    expect(wrapper.text()).not.toContain('getTs.preview.useAmount');
    expect(wrapper.emitted('update:amount')).toBeUndefined();
  });
});
