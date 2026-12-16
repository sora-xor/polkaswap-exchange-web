import { flushPromises, mount } from '@vue/test-utils';
import { computed, ref } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loginState = ref(false);
const connectSpy = vi.fn();
const pushMock = vi.fn(async () => undefined);

vi.mock('@/composables/useTranslation', () => ({
  __esModule: true,
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/composables/useLoading', () => {
  const loading = ref(false);
  return {
    __esModule: true,
    useLoading: () => ({
      loading,
    }),
  };
});

vi.mock('@/composables/useInternalConnect', () => ({
  __esModule: true,
  useInternalConnect: () => ({
    connectSoraWallet: connectSpy,
    isLoggedIn: computed(() => loginState.value),
  }),
}));

vi.mock('vue-router', () => ({
  __esModule: true,
  useRouter: () => ({
    push: pushMock,
  }),
}));

vi.mock('@/shared/ui/async', () => ({
  __esModule: true,
  createAsyncComponent: () => ({
    name: 'AsyncComponentStub',
    template: '<div class="async-component-stub"><slot /><slot name="title" /></div>',
  }),
}));

const DepositTxHistoryPage = (await import('@/features/deposit/pages/DepositTxHistoryPage.vue')).default;

const buildWrapper = () =>
  mount(DepositTxHistoryPage, {
    global: {
      stubs: {
        MoonpayHistory: {
          name: 'MoonpayHistoryStub',
          template: '<div class="moonpay-history-stub" />',
        },
        MoonpayConfirmation: { template: '<div class="confirmation" />' },
        MoonpayNotification: { template: '<div class="notification" />' },
        's-button': {
          name: 'SButtonStub',
          template: '<button class="s-button" @click="$emit(\'click\')"><slot /></button>',
        },
        SButton: {
          name: 'SButtonStub',
          template: '<button class="s-button" @click="$emit(\'click\')"><slot /></button>',
        },
        'generic-page-header': {
          name: 'GenericPageHeaderStub',
          emits: ['back'],
          template: '<header class="header-stub" @click="$emit(\'back\')"><slot /></header>',
        },
        GenericPageHeader: {
          name: 'GenericPageHeaderStub',
          emits: ['back'],
          template: '<header class="header-stub" @click="$emit(\'back\')"><slot /></header>',
        },
      },
      directives: {
        loading: () => undefined,
      },
    },
  });

describe('DepositTxHistory.vue', () => {
  beforeEach(() => {
    loginState.value = false;
    connectSpy.mockClear();
    pushMock.mockClear();
  });

  it('offers wallet connection when the user is logged out', async () => {
    const wrapper = buildWrapper();

    await flushPromises();

    expect(wrapper.text()).toContain('connectWalletText');
    expect(wrapper.find('.moonpay-history-stub').exists()).toBe(false);

    await (wrapper.vm as any).connectSoraWallet();
    expect(connectSpy).toHaveBeenCalledTimes(1);
  });

  it('mounts both confirmation and error dialogs on the authenticated history route', async () => {
    loginState.value = true;
    const wrapper = buildWrapper();
    await flushPromises();
    expect(wrapper.find('.moonpay-history-stub').exists()).toBe(true);
    expect(wrapper.find('.confirmation').exists()).toBe(true);
    expect(wrapper.find('.notification').exists()).toBe(true);
  });

  it('navigates back to deposit options via header back action', async () => {
    loginState.value = true;
    const wrapper = buildWrapper();

    await flushPromises();

    await (wrapper.vm as any).navigateToDepositOptions();
    expect(pushMock).toHaveBeenCalledWith({ name: 'DepositOptions' });
  });

  it('renders the moonpay history tab by default', () => {
    const wrapper = buildWrapper();

    expect((wrapper.vm as any).currentTab).toBe('MoonpayHistory');
  });
});
