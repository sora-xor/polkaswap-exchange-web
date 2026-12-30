import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';

import { loadDemeterDataContainer, loadPoolContainer } from '@/features/pool';

const farming = {
  subscribeOnPools: vi.fn(),
  subscribeOnTokens: vi.fn(),
  subscribeOnAccountPools: vi.fn(),
  unsubscribeUpdates: vi.fn(),
};
const staking = { getValidatorsInfo: vi.fn(), getStakingInfo: vi.fn() };
const pool = {
  subscribeOnAccountLiquidityList: vi.fn(),
  subscribeOnAccountLiquidityUpdates: vi.fn(),
  subscribeOnAccountLockedLiquidity: vi.fn(),
  subscribeOnPoolsApy: vi.fn(),
  unsubscribeAccountLiquidityListAndUpdates: vi.fn(),
};

vi.mock('@/stores/demeterFarming', () => ({ useDemeterFarmingStore: () => farming }));
vi.mock('@/stores/staking', () => ({ useStakingStore: () => staking }));
vi.mock('@/stores/pool', () => ({ usePoolStore: () => pool }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ isWalletLoaded: true, nodeIsConnected: true }) }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ isLoggedIn: true }) }));
vi.mock('@/lib/soraneo-wallet/src/util', () => ({ delay: vi.fn() }));

const Page = defineComponent({
  props: { parentLoading: Boolean },
  emits: ['refresh'],
  setup(props, { emit }) {
    return () => h('button', { disabled: props.parentLoading, onClick: () => emit('refresh') });
  },
});

describe('Pool and Explore subscription containers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    {
      name: 'Demeter',
      component: loadDemeterDataContainer,
      stores: [farming, staking],
      reset: farming.unsubscribeUpdates,
    },
    {
      name: 'Pool',
      component: loadPoolContainer,
      stores: [pool],
      reset: pool.unsubscribeAccountLiquidityListAndUpdates,
    },
  ])(
    'forwards loading and attributes and cleans up $name subscriptions on exit',
    async ({ component, stores, reset }) => {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component, children: [{ path: '', component: Page }] },
          { path: '/next', component: Page },
        ],
      });
      await router.push('/');
      const onRefresh = vi.fn();
      const query = ref('first');
      const wrapper = mount(
        { render: () => h(RouterView, { onRefresh, 'data-query': query.value }) },
        { global: { plugins: [router] } }
      );

      await nextTick();
      expect(wrapper.get('button').element.disabled).toBe(true);
      await flushPromises();
      expect(wrapper.get('button').element.disabled).toBe(false);
      expect(wrapper.get('button').attributes('data-query')).toBe('first');
      query.value = 'second';
      await nextTick();
      expect(wrapper.get('button').attributes('data-query')).toBe('second');
      await wrapper.get('button').trigger('click');
      expect(onRefresh).toHaveBeenCalledTimes(1);

      expect(reset).not.toHaveBeenCalled();
      await router.push('/next');
      wrapper.unmount();
      for (const store of stores) {
        for (const action of Object.values(store)) expect(action).toHaveBeenCalledTimes(1);
      }
    }
  );
});
