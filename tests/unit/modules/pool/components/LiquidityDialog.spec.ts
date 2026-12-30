import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import LiquidityDialog from '@/modules/pool/components/LiquidityDialog.vue';

const pool = { resetAddLiquidityData: vi.fn(), resetRemoveLiquidityData: vi.fn() };

vi.mock('@/stores/pool', () => ({ usePoolStore: () => pool }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/soraneo-wallet/src/components/DialogBase.vue', () => ({
  default: {
    name: 'DialogBase',
    emits: ['update:visible'],
    props: ['visible', 'title', 'tooltip'],
    template: '<div><slot /></div>',
  },
}));
vi.mock('@/modules/pool/components/AddLiquidity/Form.vue', () => ({
  default: { emits: ['back'], template: '<button @click="$emit(\'back\')">add</button>' },
}));
vi.mock('@/modules/pool/components/RemoveLiquidity/Form.vue', () => ({
  default: { emits: ['back'], template: '<button @click="$emit(\'back\')">remove</button>' },
}));

describe.each([
  ['add', 'pool.description', pool.resetAddLiquidityData, pool.resetRemoveLiquidityData],
  ['remove', 'removeLiquidity.description', pool.resetRemoveLiquidityData, pool.resetAddLiquidityData],
] as const)('%s liquidity dialog', (mode, tooltip, reset, otherReset) => {
  beforeEach(() => vi.clearAllMocks());

  it('renders the matching form and forwards its Back action', async () => {
    const wrapper = mount(LiquidityDialog, { props: { mode, visible: true } });
    expect(wrapper.getComponent({ name: 'DialogBase' }).props()).toMatchObject({
      title: mode + 'Liquidity.title',
      tooltip,
    });
    expect(wrapper.get('button').text()).toBe(mode);
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('close')).toEqual([[]]);
    expect(wrapper.emitted('update:visible')).toEqual([[false]]);
    expect(reset).toHaveBeenCalledOnce();
    expect(otherReset).not.toHaveBeenCalled();
  });

  it('resets only its own data when hidden by the parent', async () => {
    const wrapper = mount(LiquidityDialog, { props: { mode, visible: false } });
    await wrapper.setProps({ visible: true });
    expect(reset).not.toHaveBeenCalled();
    await wrapper.setProps({ visible: false });
    expect(reset).toHaveBeenCalledOnce();
    expect(otherReset).not.toHaveBeenCalled();
    expect(wrapper.emitted('close')).toBeUndefined();
  });
});
