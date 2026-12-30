import { shallowMount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';

import AmountTable from '@/features/rewards/components/rewards/AmountTable.vue';
import { KnownAssets, KnownSymbols } from '@/lib/substrate/sdk/assets/consts';
import { RewardType } from '@/lib/substrate/sdk/rewards/consts';

import type { RewardInfo } from '@/lib/substrate/sdk/rewards/types';
import type { RewardInfoGroup } from '@/types/rewards';

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, te: () => true }),
}));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({
    formatCodecNumber: (value: string) => `codec:${value}`,
    getFPNumberFromCodec: (value: string, decimals: number) => ({ toLocaleString: () => `${value}:${decimals}` }),
    getFiatAmountByCodecString: () => 'fiat-codec',
    getFiatAmountByString: () => 'fiat-string',
  }),
}));

const asset = KnownAssets.get(KnownSymbols.PSWAP);
const reward: RewardInfo = { type: [RewardType.Provision, 'LiquidityProvision'], asset, amount: '5' };
const group = (tag: string, amount = '5'): RewardInfoGroup => ({
  type: [RewardType.Crowdloan, tag],
  limit: [{ asset, amount }],
});

/** Render the actual input, keeping amount and tooltip props visible at the component boundary. */
function mountTable(props: Record<string, unknown>, footer = '') {
  return shallowMount(AmountTable, {
    props,
    slots: { default: footer },
    global: {
      stubs: {
        's-divider': true,
        FormattedAmountWithFiatValue: {
          name: 'FormattedAmountWithFiatValue',
          props: ['value', 'fiatValue', 'assetSymbol'],
          template: '<span class="amount">{{ value }} {{ assetSymbol }} {{ fiatValue }}<slot /></span>',
        },
        RewardsItemTooltip: {
          name: 'RewardsItemTooltip',
          props: ['value', 'asset'],
          template: '<span class="tooltip">{{ value }} {{ asset.symbol }}</span>',
        },
      },
    },
  });
}

describe('RewardsAmountTable', () => {
  it('shows one shared group total, the translated event and the nested reward amount', async () => {
    const wrapper = mountTable({
      items: [
        { ...group('A', '100'), total: { asset, amount: '200' }, rewards: [{ ...reward, amount: '50', total: '75' }] },
      ],
      isCodecString: true,
      modelValue: [],
    });
    expect(wrapper.get('.amount-table-item__amount').text()).toContain(`100:${asset.decimals} PSWAP fiat-codec`);
    expect(wrapper.get('.amount-table-subitem__title').text()).toContain('rewards.events.LiquidityProvision');
    expect(wrapper.get('.amount-table-subitem__row').text()).toContain('codec:50 PSWAP fiat-codec');
    expect(wrapper.findAll('.tooltip').map((el) => el.text())).toEqual(['200 PSWAP', '75 PSWAP']);
    await wrapper.get('input').setValue(true);
    expect(wrapper.emitted('update:modelValue')).toEqual([[['A']]]);
  });

  it('preserves separate token totals on a crowdloan row', () => {
    const val = KnownAssets.get(KnownSymbols.VAL);
    const wrapper = mountTable({
      items: [
        {
          ...group('A'),
          title: 'A',
          limit: [
            { asset, amount: '10', total: { asset, amount: '15' } },
            { asset: val, amount: '20', total: { asset: val, amount: '40' } },
          ],
        },
      ],
    });
    expect(wrapper.get('.amount-table-item__subtitle').text()).toBe('A');
    expect(wrapper.findAll('.tooltip').map((el) => el.text())).toEqual(['15 PSWAP', '40 VAL']);
  });

  it('keeps external amounts in natural units and lists only the events underneath', () => {
    const wrapper = mountTable({ items: [{ ...group('external'), rewards: [reward] }], simpleGroup: true });
    expect(wrapper.get('.amount').text()).toContain('5 PSWAP fiat-string');
    expect(wrapper.get('.amount-table-subitem__title').text()).toContain('rewards.events.LiquidityProvision');
    expect(wrapper.find('.amount-table-subitem__row').exists()).toBe(false);
  });

  it('ticks a single source with a boolean model and emits the new flag', async () => {
    const wrapper = mountTable({ items: [reward], modelValue: true, source: 'liquidity' });
    const input = wrapper.get<HTMLInputElement>('input');
    expect(wrapper.classes()).toContain('amount-table--liquidity');
    expect(input.element.checked).toBe(true);
    expect(wrapper.get('label').classes()).toContain('is-checked');
    await input.setValue(false);
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]]);
  });

  it('adds and removes tags for a list model', async () => {
    const wrapper = mountTable({ items: [group('tagA'), group('tagB')], modelValue: ['tagA'] });
    const inputs = wrapper.findAll<HTMLInputElement>('input');
    expect(inputs.map((input) => input.element.checked)).toEqual([true, false]);
    await inputs[1].setValue(true);
    await inputs[0].setValue(false);
    expect(wrapper.emitted('update:modelValue')).toEqual([[['tagA', 'tagB']], [[]]]);
  });

  it('does not tick the same tag twice', async () => {
    const wrapper = mountTable({ items: [group('tagA')], modelValue: ['tagA'] });
    await wrapper.get('input').trigger('change');
    expect(wrapper.emitted('update:modelValue')).toEqual([[['tagA']]]);
  });

  it.each([
    { kind: 'source', item: { ...reward, amount: '0' }, modelValue: true },
    { kind: 'group', item: group('tagA', '0'), modelValue: ['tagA'] },
  ])('disables a $kind with nothing to claim and never shows it as ticked', ({ item, modelValue }) => {
    const wrapper = mountTable({ items: [item], modelValue });
    const input = wrapper.get<HTMLInputElement>('input');
    expect(input.element.disabled).toBe(true);
    expect(input.element.checked).toBe(false);
    expect(wrapper.get('label').classes()).toContain('is-disabled');
  });

  it('has no accent class without a source', () => {
    const wrapper = mountTable({ items: [group('tagA')], modelValue: [] });
    expect(wrapper.classes().some((name) => name.startsWith('amount-table--'))).toBe(false);
  });

  it('renders no list when the table is hidden but still renders its slot', () => {
    const wrapper = mountTable(
      { items: [group('tagA')], modelValue: [], showTable: false },
      '<p class="footer">footer</p>'
    );
    expect(wrapper.find('input').exists()).toBe(false);
    expect(wrapper.find('.footer').exists()).toBe(true);
  });
});
