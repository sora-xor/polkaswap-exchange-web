import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import type { SwapReview } from '@/features/swap/types/review';
import SIcon from '@/lib/soramitsu-ui/components/Icon/SIcon.vue';

vi.mock(
  '@/lib/soramitsu-ui/components/Icon/svgRegistry',
  () => import('@/lib/soramitsu-ui/components/Icon/glyphRegistry')
);

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params: Record<string, string>) =>
      key === 'firstPerSecond' ? `${params.first} per ${params.second}` : key,
  }),
}));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    formatStringValue: (value: string) => value,
    formatCodecNumber: (value: string) => value,
    getFiatAmountByCodecString: () => null,
    getFiatAmountByString: () => null,
  }),
}));
type Token = { symbol: string } | null;
const swapStore = reactive({
  tokenFrom: null as Token,
  tokenTo: null as Token,
  price: '100',
  priceReversed: '0.01',
  rewards: [],
  route: ['xor', 'val'],
  priceImpact: '0',
  minMaxReceived: '0',
});
vi.mock('@/features/swap/stores/useSwapStore', () => ({ useSwapStore: () => swapStore }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ networkFees: {} }) }));
vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({ assetDataByAddress: (address: string) => ({ symbol: address.toUpperCase() }) }),
}));
vi.mock('@/lib/soraneo-wallet/src/components/InfoLine.vue', () => ({
  default: {
    props: ['label', 'value'],
    template: '<div class="info-line" :data-label="label" :data-value="value"><slot /></div>',
  },
}));
import TransactionDetails from '@/features/swap/components/TransactionDetails.vue';

/** Render the expanded card with live or captured trade terms. */
const mountDetails = (review: SwapReview | null = null) =>
  mount(TransactionDetails, {
    props: { expanded: true, full: true, review },
    global: {
      components: { SIcon },
      stubs: {
        's-icon': false,
        TransactionDetails: { template: '<div><slot /></div>' },
        ValueStatusWrapper: true,
        FormattedAmount: true,
      },
    },
  });

describe('swap details', () => {
  beforeEach(() => {
    swapStore.tokenFrom = { symbol: 'XOR' };
    swapStore.tokenTo = null;
  });

  it('shows both rates only while both symbols are present and keeps fees visible', async () => {
    const wrapper = mountDetails();
    const rates = () => wrapper.findAll('[data-label*=" per "]').map((line) => line.attributes('data-label'));
    expect(wrapper.find('[data-label="networkFeeText"]').exists()).toBe(true);
    expect(rates()).toEqual([]);

    swapStore.tokenTo = { symbol: 'VAL' };
    await nextTick();
    expect(rates()).toEqual(['XOR per VAL', 'VAL per XOR']);

    swapStore.tokenFrom = null;
    await nextTick();
    expect(rates()).toEqual([]);

    swapStore.tokenFrom = { symbol: '  ' };
    await nextTick();
    expect(rates()).toEqual([]);
    expect(wrapper.find('[data-label="networkFeeText"]').exists()).toBe(true);
  });

  it('keeps a compact chevron between successive tokens in the quoted route', async () => {
    const wrapper = mountDetails();
    await flushPromises();

    const path = wrapper.get('.swap-route');
    expect(path.findAll('span, i').map((item) => item.text())).toEqual(['XOR', '', 'VAL']);
    const chevron = path.get('i').element;
    expect(chevron.style.fontSize).toBe('12px');
    expect(chevron.style.lineHeight).toBe('12px');
  });

  it('uses the captured forward and reciprocal prices rather than live quotes', async () => {
    const review = {
      tokenFrom: { symbol: 'XOR' },
      tokenTo: { symbol: 'VAL' },
      price: '6.25',
      priceReversed: '0.16',
      rewards: [],
      route: [],
      priceImpact: '-0.1',
      networkFee: '100',
      minMaxReceived: '1',
      liquidityProviderFee: '0',
    } as unknown as SwapReview;
    const wrapper = mountDetails(review);
    await flushPromises();
    const values = wrapper.findAll('.info-line').map((line) => line.attributes('data-value'));
    expect(values.slice(0, 2)).toEqual(['6.25', '0.16']);
  });
});
