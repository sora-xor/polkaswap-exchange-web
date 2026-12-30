import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import { dialogProps } from './dialogFixtures';
import { FPNumber } from '@/lib/substrate/math';
import PoolCard from '@/modules/staking/demeter/components/PoolCard.vue';

import poolCardSource from '@/modules/staking/demeter/components/PoolCard.vue?raw';

describe('Demeter PoolCard source', () => {
  it('uses direct shared and local imports instead of the demeter registries', () => {
    expect(poolCardSource).not.toContain('lazyComponent(');
    expect(poolCardSource).not.toContain('demeterStakingLazyComponent(');
    expect(poolCardSource).not.toContain('Components.');
    expect(poolCardSource).not.toContain('DemeterStakingComponents.');
    expect(poolCardSource).not.toContain("from '@/router'");
    expect(poolCardSource).not.toContain("from '../../router'");
    expect(poolCardSource).toContain(
      "import CalculatorButton from '@/modules/staking/demeter/components/CalculatorButton.vue';"
    );
    expect(poolCardSource).toContain("import PoolInfo from '@/components/shared/PoolInfo.vue';");
  });
});

const isLoggedIn = ref(false);
const connectSoraWallet = vi.fn();
vi.mock('@/composables/useInternalConnect', () => ({ useInternalConnect: () => ({ connectSoraWallet, isLoggedIn }) }));

const { pool, poolAsset, rewardAsset, accountPool, liquidity } = dialogProps;
const payload = { baseAsset: 'base', poolAsset: 'pool', rewardAsset: 'reward' };

/** Exercise the real card, pool status and amount projections with offline balances. */
function mountCard() {
  return mount(PoolCard, {
    props: { pool, poolAsset, rewardAsset, showBalance: true, apr: '12%', tvl: '456' },
    global: {
      stubs: {
        SCard: { template: '<section><slot /></section>' },
        SButton: { template: '<button><slot /></button>' },
        SIcon: true,
      },
    },
  });
}

describe('Demeter PoolCard', () => {
  beforeEach(() => {
    isLoggedIn.value = false;
    connectSoraWallet.mockClear();
  });

  it('offers wallet connection, then staking, and hides deposits when the pool stops', async () => {
    const wrapper = mountCard();
    expect(wrapper.get('.action-button').text()).toBe('connectWalletText');
    await wrapper.get('.action-button').trigger('click');
    expect(connectSoraWallet).toHaveBeenCalledOnce();
    expect(wrapper.emitted('add')).toBeUndefined();
    isLoggedIn.value = true;
    await wrapper.setProps({
      poolAsset: { ...poolAsset, decimals: 6, balance: { ...poolAsset.balance, transferable: '1234567' } },
    });
    expect(wrapper.text()).toContain('demeterFarming.info.owned1.234567');
    expect(wrapper.get('.action-button').text()).toBe('demeterFarming.actions.start');
    await wrapper.get('.action-button').trigger('click');
    expect(wrapper.emitted('add')).toEqual([[payload]]);
    await wrapper.setProps({ poolAsset: null });
    expect(wrapper.get('.action-button').attributes('disabled')).toBeDefined();
    await wrapper.setProps({ pool: { ...pool, isRemoved: true } });
    expect(wrapper.find('.action-button').exists()).toBe(false);
    expect(wrapper.get('.demeter-pool-card-status-title').text()).toBe('demeterFarming.staking.stopped');
  });

  it('keeps farm share, rewards and the action payloads in sync with the pool', async () => {
    isLoggedIn.value = true;
    const wrapper = mountCard();
    await wrapper.setProps({
      liquidity,
      pool: { ...pool, isFarm: true },
      accountPool: { ...accountPool, isFarm: true, rewards: new FPNumber('2.5') },
    });
    expect(wrapper.find('.demeter-pool-card-status-icon.active').exists()).toBe(true);
    expect(wrapper.get('.action-button').text()).toBe('demeterFarming.actions.add');
    expect(wrapper.text()).toContain('demeterFarming.info.poolShare50%');
    expect(wrapper.text()).toContain('demeterFarming.info.earned2.5');
    const [claim, remove] = wrapper.findAll('.pool-info-buttons button');
    await claim.trigger('click');
    await remove.trigger('click');
    await wrapper.get('.calculator-button').trigger('click');
    for (const name of ['claim', 'remove', 'calculator']) expect(wrapper.emitted(name)).toEqual([[payload]]);
    await wrapper.setProps({ accountPool });
    expect(claim.attributes('disabled')).toBeDefined();
  });
});
