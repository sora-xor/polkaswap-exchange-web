import { flushPromises, mount } from '@vue/test-utils';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Theme } from '@/consts/theme';

vi.mock('@/lib/substrate/sdk', async () => {
  const actual = await vi.importActual<typeof import('@/lib/substrate/sdk')>('@/lib/substrate/sdk');
  const storageState = new Map<string, Record<string, string>>();

  class StorageStub {
    private namespace: string;

    constructor(namespace = 'default') {
      this.namespace = namespace;
      if (!storageState.has(this.namespace)) {
        storageState.set(this.namespace, {});
      }
    }

    get = vi.fn((key: string) => storageState.get(this.namespace)?.[key] ?? null);
    set = vi.fn((key: string, value: string) => {
      const bucket = storageState.get(this.namespace);
      if (bucket) {
        bucket[key] = value;
      }
    });
    remove = vi.fn((key: string) => {
      const bucket = storageState.get(this.namespace);
      if (bucket && key in bucket) {
        delete bucket[key];
      }
    });
  }

  const defaultFilters = JSON.stringify({ option: null, verifiedOnly: false, zeroBalance: false });

  storageState.set('default', { filters: defaultFilters });
  storageState.set('wallet', { filters: defaultFilters });
  storageState.set('dexSettings', {});
  storageState.set('runtime', {});

  return {
    ...actual,
    Storage: StorageStub,
  };
});

const renderSendWidgetMock = vi.fn();
const pushMock = vi.fn(async () => undefined);

vi.mock('@cedelabs/widgets-universal', () => ({
  renderSendWidget: renderSendWidgetMock,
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

const walletStorageStub = vi.hoisted(() => ({
  get: vi.fn((key: string) =>
    key === 'filters' ? JSON.stringify({ option: null, verifiedOnly: false, zeroBalance: false }) : null
  ),
  set: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@tests/stubs/walletRuntime', async () => {
  const { createWalletMock } = await import('@tests/stubs/createWalletMock');
  const wallet = createWalletMock();
  // This view reads serialized filters from both named exports and the default wallet.
  const stores = { storage: walletStorageStub, settingsStorage: walletStorageStub };
  return { ...wallet, ...stores, default: { ...wallet.default, ...stores } };
});

vi.mock('@/lib/soraneo-wallet/src/util/storage', () => ({
  __esModule: true,
  storage: walletStorageStub,
  runtimeStorage: walletStorageStub,
  settingsStorage: walletStorageStub,
}));

vi.mock('@/stores/wallet', () => ({
  __esModule: true,
  useWalletStore: () => ({
    address: 'cn123',
  }),
}));

vi.mock('@/stores/settings', () => ({
  __esModule: true,
  useSettingsStore: () => ({
    libraryTheme: Theme.LIGHT,
  }),
}));

vi.mock('@/utils/storage', () => ({
  __esModule: true,
  default: walletStorageStub,
  storage: walletStorageStub,
  settingsStorage: walletStorageStub,
  runtimeStorage: walletStorageStub,
  layoutsStorage: walletStorageStub,
  calculateStorageUsagePercentage: vi.fn(() => 0),
  clearLocalStorage: vi.fn(),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    TranslationConsts: {
      CedeStore: 'Cede Store',
    },
  }),
}));

const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

// Load the SDK-backed view once after installing its mocks, before timing individual mounts.
const { default: CedeStoreView } = await import('@/features/deposit/pages/CedeStorePage.vue');

const mountComponent = (attachTo?: HTMLElement) => {
  return mount(CedeStoreView, {
    attachTo,
    props: {
      parentLoading: false,
    },
    global: {
      stubs: {
        'generic-page-header': {
          template: '<header class="generic-header"><slot name="title" /></header>',
        },
        GenericPageHeader: {
          template: '<header class="generic-header"><slot name="title" /></header>',
        },
      },
      directives: {
        loading: () => undefined,
      },
    },
  });
};

describe('CedeStore view', () => {
  beforeEach(() => {
    renderSendWidgetMock.mockClear();
    pushMock.mockClear();
  });

  it('renders header title using translation const', () => {
    const wrapper = mountComponent();

    expect(wrapper.find('.generic-header').text()).toBe('Cede Store');
  }, 20_000);

  it('initializes Cede widget with wallet address and theme defaults', async () => {
    mountComponent();
    await flushPromises();

    expect(renderSendWidgetMock).toHaveBeenCalledWith('#cede-widget', {
      config: {
        tokenSymbol: 'XOR',
        network: 'sora',
        address: 'cn123',
        lockNetwork: true,
      },
      theme: expect.objectContaining({
        mode: Theme.LIGHT,
        logoTheme: Theme.LIGHT,
        width: '100%',
      }),
    });
  }, 20_000);

  it('allows the vendor shadow layout to shrink below the default 330px minimum', async () => {
    const parent = document.createElement('div');
    const layout = document.createElement('div');
    layout.id = 'cede-layout';
    layout.style.minWidth = '330px';
    renderSendWidgetMock.mockImplementationOnce((selector: string) => {
      const host = parent.querySelector(selector)?.appendChild(document.createElement('div'));
      host?.attachShadow({ mode: 'open' }).appendChild(layout);
    });

    const wrapper = mountComponent(parent);
    await flushPromises();

    expect(parseFloat(layout.style.minWidth)).toBe(0);
    wrapper.unmount();
  }, 20_000);

  it('navigates back to deposit options through the feature router', async () => {
    const wrapper = mountComponent();

    await (wrapper.vm as unknown as { goToDepositOptions: () => Promise<void> }).goToDepositOptions();

    expect(pushMock).toHaveBeenCalledWith({ name: 'DepositOptions' });
  }, 20_000);
});

afterAll(() => {
  warnSpy.mockRestore();
});
