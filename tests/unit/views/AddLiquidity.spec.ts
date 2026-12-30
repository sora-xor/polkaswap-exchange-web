import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

import { PoolPageNames } from '@/modules/pool/consts';

const poolStoreMock = reactive({
  addLiquidityFirstToken: null as { address: string } | null,
  addLiquiditySecondToken: null as { address: string } | null,
  setAddLiquidityDataFromLiquidity: vi.fn(async () => undefined),
  resetAddLiquidityData: vi.fn(async () => undefined),
});
const pushMock = vi.fn(async () => undefined);
const parseCurrentRouteMock = vi.fn(() => false);
const updateRouteAfterSelectTokensMock = vi.fn();
const firstRouteAddress = ref('');
const secondRouteAddress = ref('');
const walletStoreMock = reactive({
  isLoggedIn: true,
});

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/shared/navigation/useSelectedTokensRoute', () => ({
  useSelectedTokensRoute: () => ({
    firstRouteAddress,
    secondRouteAddress,
    parseCurrentRoute: parseCurrentRouteMock,
    updateRouteAfterSelectTokens: updateRouteAfterSelectTokensMock,
  }),
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStoreMock,
}));

vi.mock('@/stores/pool', () => ({
  usePoolStore: () => poolStoreMock,
}));

vi.mock('vue-router', () => ({
  __esModule: true,
  useRouter: () => ({
    push: pushMock,
  }),
}));

const AddLiquidityView = (await import('@/features/pool/pages/AddLiquidityPage.vue')).default;

const mountView = (parentLoading = false) =>
  mount(AddLiquidityView, {
    props: { parentLoading },
    global: {
      stubs: {
        GenericPageHeader: {
          template: '<div class="generic-page-header-stub"><slot /></div>',
        },
        AddLiquidityForm: {
          template: '<div class="add-liquidity-form-stub"></div>',
        },
      },
      directives: {
        loading: () => undefined,
      },
    },
  });

describe('AddLiquidity view', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    poolStoreMock.addLiquidityFirstToken = null;
    poolStoreMock.addLiquiditySecondToken = null;
    firstRouteAddress.value = '';
    secondRouteAddress.value = '';
    parseCurrentRouteMock.mockReturnValue(false);
    walletStoreMock.isLoggedIn = true;
  });

  it('starts with an empty token pair when the current route is not valid', async () => {
    firstRouteAddress.value = '0xduplicate';
    secondRouteAddress.value = '0xduplicate';
    const wrapper = mountView();
    await nextTick();

    expect(parseCurrentRouteMock).toHaveBeenCalledTimes(1);
    expect(poolStoreMock.setAddLiquidityDataFromLiquidity).toHaveBeenCalledWith({
      firstAddress: '',
      secondAddress: '',
    });
    wrapper.unmount();
  });

  it('uses the selected route tokens when the current route is valid', async () => {
    firstRouteAddress.value = '0xfirst';
    secondRouteAddress.value = '0xsecond';
    parseCurrentRouteMock.mockReturnValue(true);

    const wrapper = mountView();
    await nextTick();

    expect(poolStoreMock.setAddLiquidityDataFromLiquidity).toHaveBeenCalledWith({
      firstAddress: '0xfirst',
      secondAddress: '0xsecond',
    });
    wrapper.unmount();
  });

  it('waits for the parent once and drops initialization when the page closes first', async () => {
    const abandoned = mountView(true);
    abandoned.unmount();
    const current = mountView(true);
    expect(parseCurrentRouteMock).not.toHaveBeenCalled();
    await current.setProps({ parentLoading: false });
    await current.setProps({ parentLoading: true });
    await current.setProps({ parentLoading: false });
    expect(parseCurrentRouteMock).toHaveBeenCalledTimes(1);
    expect(poolStoreMock.setAddLiquidityDataFromLiquidity).toHaveBeenCalledTimes(1);
    current.unmount();
  });

  it('writes the selected pair to the route after both tokens change', async () => {
    const wrapper = mountView();
    poolStoreMock.addLiquidityFirstToken = { address: '0xfirst' };
    poolStoreMock.addLiquiditySecondToken = { address: '0xsecond' };
    await nextTick();

    expect(updateRouteAfterSelectTokensMock).toHaveBeenCalledExactlyOnceWith(
      poolStoreMock.addLiquidityFirstToken,
      poolStoreMock.addLiquiditySecondToken
    );
    wrapper.unmount();
  });

  it('navigates back to the pool page after logout', async () => {
    const wrapper = mountView();

    walletStoreMock.isLoggedIn = false;
    await nextTick();

    expect(pushMock).toHaveBeenCalledExactlyOnceWith({ name: PoolPageNames.Pool });
    wrapper.unmount();
  });

  it('resets the add-liquidity state when leaving the view', async () => {
    const wrapper = mountView();

    wrapper.unmount();

    expect(poolStoreMock.resetAddLiquidityData).toHaveBeenCalledTimes(1);
  });
});
