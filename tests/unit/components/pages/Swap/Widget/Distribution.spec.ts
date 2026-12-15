import { flushPromises, mount } from '@vue/test-utils';
import { computed, defineComponent, h, reactive, ref, shallowRef } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LiquiditySourceTypes } from '@/lib/substrate/liquidity-proxy/consts';
import { FPNumber } from '@/lib/substrate/math';

import distributionSource from '@/features/swap/components/widgets/Distribution.vue?raw';

import type { Distribution } from '@/lib/substrate/liquidity-proxy/types';
import type { AccountAsset } from '@/lib/substrate/sdk/assets/types';

const distributionRef = shallowRef<Omit<Distribution, 'fee'>[][]>([]);
const wallet = reactive({ fiatPriceObject: {} as Record<string, string> });
const tokenFromRef = ref<AccountAsset | null>(null);
const tokenToRef = ref<AccountAsset | null>(null);
const fromValueRef = ref('');
const toValueRef = ref('');
const assetsByAddressRef = ref<Record<string, AccountAsset>>({});

vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/features/swap/composables/useSwapAmounts', () => ({
  useSwapAmounts: () => ({
    tokenFrom: computed(() => tokenFromRef.value),
    tokenTo: computed(() => tokenToRef.value),
    fromValue: computed(() => fromValueRef.value),
    toValue: computed(() => toValueRef.value),
  }),
}));

vi.mock('@/features/swap/stores/useSwapStore', () => ({
  useSwapStore: () => ({
    get distribution() {
      return distributionRef.value;
    },
  }),
}));

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    assetDataByAddress: (address?: string) => (address ? (assetsByAddressRef.value[address] ?? null) : null),
  }),
}));

const BaseWidgetStub = defineComponent({
  name: 'BaseWidgetStub',
  setup(_, { attrs, slots }) {
    return () => h('div', { class: 'base-widget-stub', ...attrs }, slots.default?.());
  },
});

const ValueStatusWrapperStub = defineComponent({
  name: 'ValueStatusWrapperStub',
  setup(_, { attrs, slots }) {
    return () => h('div', { class: 'value-status-wrapper-stub', ...attrs }, slots.default?.());
  },
});

const mountWidget = async () => {
  const module = await import('@/features/swap/components/widgets/Distribution.vue');

  return mount(module.default, {
    global: {
      stubs: {
        BaseWidget: BaseWidgetStub,
        ValueStatusWrapper: ValueStatusWrapperStub,
        TokenLogo: true,
        FormattedAmount: {
          props: ['value'],
          template: '<span>{{ value }}<slot /></span>',
        },
      },
    },
  });
};

describe('SwapDistributionWidget', () => {
  beforeEach(() => {
    wallet.fiatPriceObject = {};
    distributionRef.value = [];
    tokenFromRef.value = {
      address: 'xor',
      symbol: 'XOR',
      decimals: 18,
    } as AccountAsset;
    tokenToRef.value = {
      address: 'val',
      symbol: 'VAL',
      decimals: 18,
    } as AccountAsset;
    fromValueRef.value = '100';
    toValueRef.value = '50';
    assetsByAddressRef.value = {
      xor: {
        address: 'xor',
        symbol: 'XOR',
        decimals: 18,
      } as AccountAsset,
      val: {
        address: 'val',
        symbol: 'VAL',
        decimals: 18,
      } as AccountAsset,
    };
  });

  it('renders skeleton route rows when there is no distribution', async () => {
    const wrapper = await mountWidget();
    await flushPromises();

    expect(wrapper.find('ul.distribution').exists()).toBe(true);
    expect(wrapper.find('.distribution-path-source-name.el-skeleton__item').exists()).toBe(true);
    expect(wrapper.findAll('.el-skeleton__item').length).toBe(6);
    expect(wrapper.findAll('.distribution-path-source').length).toBe(1);
    expect(wrapper.text()).not.toContain('XYK Pool');
  });

  it('keeps the same observed list when a quote appears and clears', async () => {
    fromValueRef.value = '';
    toValueRef.value = '';
    const wrapper = await mountWidget();
    const list = wrapper.get('.distribution').element;

    distributionRef.value = [
      [
        {
          input: 'xor',
          output: 'val',
          income: FPNumber.ONE,
          outcome: FPNumber.TWO,
          market: LiquiditySourceTypes.XYKPool,
        },
      ],
    ];
    await flushPromises();
    expect(wrapper.text()).toContain('XYK Pool');
    expect(wrapper.get('.distribution').element).toBe(list);

    distributionRef.value = [];
    await flushPromises();
    expect(wrapper.find('.el-skeleton__item').exists()).toBe(true);
    expect(wrapper.get('.distribution').element).toBe(list);
  });

  it('labels the fiat value change of each source independently of the total trade impact', async () => {
    wallet.fiatPriceObject = { xor: FPNumber.ONE.codec, val: FPNumber.TWO.codec };
    distributionRef.value = [
      [
        {
          input: 'xor',
          output: 'val',
          income: new FPNumber('60'),
          outcome: new FPNumber('29.328'),
          market: LiquiditySourceTypes.XYKPool,
        },
        {
          input: 'xor',
          output: 'val',
          income: new FPNumber('40'),
          outcome: new FPNumber('20'),
          market: LiquiditySourceTypes.OrderBook,
        },
      ],
    ];

    const wrapper = await mountWidget();
    await flushPromises();

    const sourceNames = wrapper
      .findAll('.distribution-path-source-name')
      .map((item) => item.text().trim())
      .filter(Boolean);

    expect(wrapper.find('ul.distribution').exists()).toBe(true);
    expect(sourceNames).toEqual(['XYK Pool', 'Order Book']);
    const rows = wrapper.findAll('.distribution-path-source');
    expect(rows[0].text()).toContain('swap.fiatValueChange');
    expect(rows[0].get('.distribution-path-source-change').text()).toBe('-2.24%');
    expect(rows[1].get('.distribution-path-source-change').text()).toBe('0%');
    expect(wrapper.findAll('.distribution-path-source').length).toBe(2);
    expect(wrapper.find('.el-skeleton__item').exists()).toBe(false);
  });

  it('keeps the route but withdraws the percentage when a fiat price disappears', async () => {
    distributionRef.value = [
      [
        {
          input: 'xor',
          output: 'val',
          income: FPNumber.ONE,
          outcome: FPNumber.TWO,
          market: LiquiditySourceTypes.XYKPool,
        },
      ],
    ];
    wallet.fiatPriceObject = { xor: FPNumber.TWO.codec };
    const wrapper = await mountWidget();
    await flushPromises();

    const row = wrapper.get('.distribution-path-source');
    expect(row.text()).toContain('—');
    expect(row.text()).not.toContain('%');
    wallet.fiatPriceObject.val = new FPNumber('0.99').codec;
    await flushPromises();
    expect(row.text()).toContain('-1%');
    delete wallet.fiatPriceObject.xor;
    await flushPromises();
    expect(row.text()).toContain('XYK Pool');
    expect(row.text()).toContain('—');
    expect(row.text()).not.toContain('%');
  });

  it('compares tiny fiat amounts before rounding and preserves a quoted zero price', async () => {
    const amount = FPNumber.fromCodecValue('1');
    distributionRef.value = [
      [{ input: 'xor', output: 'val', income: amount, outcome: amount, market: LiquiditySourceTypes.XYKPool }],
    ];
    wallet.fiatPriceObject = { xor: '100', val: '98' };
    const wrapper = await mountWidget();
    await flushPromises();
    expect(wrapper.get('.distribution-path-source-change').text()).toBe('-2%');
    wallet.fiatPriceObject.val = '0';
    await flushPromises();
    expect(wrapper.get('.distribution-path-source-change').text()).toBe('-100%');
  });

  it('falls back to skeleton layout when route assets are missing', async () => {
    distributionRef.value = [
      [
        {
          input: 'missing',
          output: 'val',
          income: new FPNumber('60'),
          outcome: new FPNumber('30'),
          market: LiquiditySourceTypes.XYKPool,
        },
      ],
    ];

    const wrapper = await mountWidget();
    await flushPromises();

    expect(wrapper.findAll('.distribution-path-source').length).toBe(1);
    expect(wrapper.find('.el-skeleton__item').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('XYK Pool');
  });

  it('keeps the fallback route skeleton styling aligned with production', () => {
    expect(distributionSource).toMatch(
      /\.distribution \.el-skeleton__item\s*\{\s*background-color:\s*var\(--s-color-base-content-tertiary\);\s*display:\s*inline-flex;\s*flex-shrink:\s*0;\s*font-size:\s*0;\s*line-height:\s*0;/s
    );
    expect(distributionSource).toMatch(
      /&\.el-skeleton__rect\s*\{\s*border-radius:\s*var\(--s-border-radius-mini\);\s*min-width:\s*48px;\s*min-height:\s*16px;\s*\}/s
    );
    expect(distributionSource).toMatch(
      /&\.el-skeleton__circle\s*\{\s*width:\s*16px;\s*height:\s*16px;\s*line-height:\s*36px;\s*\}/s
    );
    expect(distributionSource).toMatch(
      /\.distribution \.distribution-path-source-name\.el-skeleton__item\s*\{\s*width:\s*64px;\s*\}/s
    );
  });
});
