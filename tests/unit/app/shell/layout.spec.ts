import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import shellSource from '@/app/shell/AppShell.vue?raw';
import layoutSource from '@/app/shell/AppShellLayout.vue?raw';

const appClasses = ref(['app-main', 'app-main--swap']);
const effectiveDisclaimerVisibility = ref(true);
const libraryTheme = ref('dark');
const loading = ref(true);
const menuVisibility = ref(true);
const pageLoading = ref(true);
const routeParentLoading = ref(false);
const settings = reactive({
  appConnection: { status: { connected: true, node: { address: 'node-a' } } },
  soraNetwork: 'Test',
  blockNumber: 0,
  language: 'en',
  isInternetConnectionEnabled: true,
});
const route = reactive({
  name: 'Swap',
  path: '/swap',
  query: {} as Record<string, unknown>,
  hash: '',
  matched: [{ path: '/swap' }],
});

vi.mock('vue-router', () => ({ useRoute: () => route }));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => settings }));

const goTo = vi.fn();
const goToSwap = vi.fn();
const handleAppMenuClick = vi.fn();
const openProductDialog = vi.fn();
const toggleMenu = vi.fn();

vi.mock('@/app/shell/context', () => ({
  useAppShellContext: () => ({
    appClasses,
    effectiveDisclaimerVisibility,
    goTo,
    goToSwap,
    handleAppMenuClick,
    libraryTheme,
    loading,
    menuVisibility,
    openProductDialog,
    pageLoading,
    routeParentLoading,
    t: (key: string) => key,
    toggleMenu,
  }),
}));

vi.mock('@/shared/ui/async', () => {
  const { defineComponent } = require('vue') as typeof import('vue');

  return {
    createAsyncComponent: (loader: () => Promise<unknown>) => {
      const source = String(loader);
      if (source.includes('AppHeader')) {
        return defineComponent({
          name: 'AppHeaderStub',
          props: ['loading', 'checkout'],
          emits: ['toggle-menu'],
          template: '<button class="app-header-stub" @click="$emit(\'toggle-menu\')" />',
        });
      }
      if (source.includes('AppDisclaimer')) {
        return defineComponent({ name: 'AppDisclaimerStub', template: '<div class="app-disclaimer-stub" />' });
      }
      if (source.includes('AppFooter')) {
        return defineComponent({ name: 'AppFooterStub', template: '<div class="app-footer-stub" />' });
      }
      if (source.includes('AppLogoButton')) {
        return defineComponent({
          name: 'AppLogoButtonStub',
          props: ['theme'],
          emits: ['click'],
          template: '<button class="app-logo-button-stub" @click="$emit(\'click\')" />',
        });
      }
      if (source.includes('AppMenu')) {
        return defineComponent({
          name: 'AppMenuStub',
          props: ['visible', 'onSelect'],
          emits: ['open-product-dialog', 'click'],
          template: '<div class="app-menu-stub"><slot name="head" /></div>',
        });
      }
      return defineComponent({ name: 'AsyncComponentStub', template: '<div class="async-component-stub" />' });
    },
  };
});

vi.mock('@/components/App/Footer/AppFooter.vue', () => ({
  default: defineComponent({ name: 'AppFooterStub', template: '<div class="app-footer-stub" />' }),
}));
vi.mock('@/components/App/Header/AppDisclaimer.vue', () => ({
  default: defineComponent({ name: 'AppDisclaimerStub', template: '<div class="app-disclaimer-stub" />' }),
  __isTeleport: false,
  __isKeepAlive: false,
  name: 'AppDisclaimerStub',
}));
let AppShellLayout: (typeof import('@/app/shell/AppShellLayout.vue'))['default'];

beforeEach(async () => {
  appClasses.value = ['app-main', 'app-main--swap'];
  effectiveDisclaimerVisibility.value = true;
  libraryTheme.value = 'dark';
  loading.value = true;
  menuVisibility.value = true;
  pageLoading.value = true;
  routeParentLoading.value = false;
  route.name = 'Swap';
  route.path = '/swap';
  route.query = {};
  route.hash = '';
  route.matched = [{ path: '/swap' }];
  settings.blockNumber = 0;
  settings.appConnection.status.connected = true;
  settings.appConnection.status.node.address = 'node-a';
  settings.soraNetwork = 'Test';
  settings.isInternetConnectionEnabled = true;
  goTo.mockClear();
  goToSwap.mockClear();
  handleAppMenuClick.mockClear();
  openProductDialog.mockClear();
  toggleMenu.mockClear();

  AppShellLayout = (await import('@/app/shell/AppShellLayout.vue')).default;
});

afterEach(() => vi.restoreAllMocks());

/** Exercise the real media-query listener and the shell's persistent scroll and route elements. */
function mountNavigation() {
  const preference = Object.assign(new EventTarget(), { matches: true });
  const fallback = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === '(prefers-reduced-motion: no-preference)' ? (preference as MediaQueryList) : fallback(query)
  );
  const setScrollTop = vi.fn();
  const wrapper = mount(AppShellLayout, {
    global: {
      stubs: {
        'router-view': { template: '<div><input /><div data-route-panel /></div>' },
        's-scrollbar': { methods: { setScrollTop }, template: '<div><slot /></div>' },
      },
    },
  });
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel, playState: 'running' }));
  const animatePanel = vi.fn(() => ({ cancel, playState: 'running' }));
  Object.assign(wrapper.get('.app-content').element, { animate });
  Object.assign(wrapper.get('[data-route-panel]').element, { animate: animatePanel });
  return { wrapper, animate, animatePanel, cancel, setScrollTop, preference };
}

describe('AppShellLayout', () => {
  it('keeps the Explore tab track clear of the desktop menu and delays only the route mask', () => {
    expect(shellSource).toContain(".app-main[class*='app-main--explore/']");
    expect(layoutSource).toMatch(
      /prefers-reduced-motion: no-preference[\s\S]*\.app-body-scrollbar > \.app-loading-overlay\s*{\s*animation: route-loading [^;]*120ms backwards;/
    );
  });

  it('keeps the search field and scroll position on edits, and only moves the results between sibling tabs', async () => {
    const { wrapper, animate, animatePanel, cancel, setScrollTop } = mountNavigation();
    route.path = '/swap/XOR/PSWAP';
    await nextTick();
    expect(animate).not.toHaveBeenCalled();
    expect(setScrollTop).not.toHaveBeenCalled();

    route.matched = [{ path: '/explore' }];
    route.name = 'Explore/Tokens';
    await nextTick();
    expect(animate).toHaveBeenCalledOnce();
    expect(setScrollTop).toHaveBeenCalledWith(0);
    const input = wrapper.get('input');
    await input.setValue('XOR');
    route.query = { search: 'XOR' };
    await nextTick();
    expect(cancel).not.toHaveBeenCalled();
    expect(setScrollTop).toHaveBeenCalledOnce();
    expect(animatePanel).not.toHaveBeenCalled();

    route.name = 'Explore/Pools';
    await nextTick();
    expect(cancel).toHaveBeenCalledOnce();
    expect(animatePanel).toHaveBeenCalledOnce();
    expect(animate).toHaveBeenCalledOnce();
    expect(wrapper.get('input').element).toBe(input.element);
    expect(input.element.value).toBe('XOR');
    wrapper.unmount();
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('cancels motion when the preference changes and skips checkout and exchange surfaces', async () => {
    const { wrapper, preference, animate, animatePanel, cancel, setScrollTop } = mountNavigation();
    route.name = 'Bots';
    route.path = '/bots';
    route.matched = [{ path: '/bots' }];
    await nextTick();
    expect(animate).toHaveBeenCalledWith([{ opacity: 0.32 }, { opacity: 1 }], expect.any(Object));
    preference.dispatchEvent(Object.assign(new Event('change'), { matches: false }));
    await nextTick();
    expect(cancel).toHaveBeenCalledOnce();
    route.path = '/bots/lab';
    await nextTick();
    expect(setScrollTop).toHaveBeenCalledTimes(2);
    preference.dispatchEvent(Object.assign(new Event('change'), { matches: true }));
    await nextTick();
    route.name = 'GetTs';
    route.path = '/get-ts';
    await nextTick();
    route.name = 'Bridge';
    route.path = '/bridge';
    await nextTick();
    expect(animate).toHaveBeenCalledOnce();
    expect(animatePanel).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('leaves anchor navigation intact and supports browsers without Web Animations', async () => {
    const { wrapper, setScrollTop } = mountNavigation();
    Object.assign(wrapper.get('.app-content').element, { animate: undefined });
    route.name = 'Store';
    route.matched = [{ path: '/store' }];
    route.hash = '#products';
    await nextTick();
    expect(setScrollTop).not.toHaveBeenCalled();
    expect(wrapper.find('input').exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps the disclaimer outside the wallet loading area without remounting the wallet', async () => {
    route.name = 'Wallet';
    route.path = '/wallet';
    appClasses.value = ['app-main', 'app-main--wallet'];
    const wrapper = mount(AppShellLayout, {
      global: {
        stubs: {
          'router-view': { template: '<div class="wallet-page" />' },
          's-scrollbar': { template: '<div><slot /></div>' },
        },
      },
    });
    await vi.dynamicImportSettled();
    const wallet = wrapper.get('.app-body-scrollbar .wallet-page').element;
    expect(wrapper.find('.app-body > .app-disclaimer-stub + .app-body-scrollbar').exists()).toBe(true);

    pageLoading.value = false;
    effectiveDisclaimerVisibility.value = false;
    await nextTick();
    expect(wrapper.find('.app-disclaimer-stub').exists()).toBe(false);
    expect(wrapper.get('.wallet-page').element).toBe(wallet);
    wrapper.unmount();
  });

  it('shares the active node trace between exchange routes and resets it on source changes or checkout', async () => {
    const wrapper = mount(AppShellLayout, {
      global: { stubs: { 'router-view': true, 's-scrollbar': true } },
    });
    const dots = () => wrapper.findAll('.block-wave__point').length;
    expect(dots()).toBe(0);
    settings.blockNumber = 100;
    await nextTick();
    expect(dots()).toBe(1);
    route.name = 'Bridge';
    route.path = '/bridge';
    await nextTick();
    expect(dots()).toBe(1);

    for (const change of [
      () => (settings.appConnection.status.node.address = 'node-b'),
      () => (settings.soraNetwork = 'Dev'),
      () => (settings.appConnection.status.connected = false),
      () => (settings.isInternetConnectionEnabled = false),
      () => (route.query = { campaign: 'tonswap', getTs: '1' }),
    ]) {
      change();
      await nextTick();
      expect(dots()).toBe(0);
      settings.appConnection.status.connected = true;
      settings.isInternetConnectionEnabled = true;
      route.query = {};
      settings.blockNumber++;
      await nextTick();
      expect(dots()).toBe(1);
    }
    wrapper.unmount();
  });

  it('renders shell state from the app shell context', async () => {
    const wrapper = mount(AppShellLayout, {
      global: {
        stubs: {
          'router-view': defineComponent({
            name: 'RouterViewStub',
            props: ['parentLoading'],
            template: '<div class="router-view-stub" />',
          }),
          's-scrollbar': defineComponent({
            name: 'SScrollbarStub',
            template: '<div class="s-scrollbar-stub"><slot /></div>',
          }),
        },
      },
    });

    await vi.dynamicImportSettled();
    await nextTick();

    expect(wrapper.findComponent({ name: 'AppHeaderStub' }).props('loading')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppMenuStub' }).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppMenuStub' }).props('onSelect')).toBe(goTo);
    expect(wrapper.findComponent({ name: 'AppLogoButtonStub' }).props('theme')).toBe('dark');
    expect(wrapper.findComponent({ name: 'RouterViewStub' }).props('parentLoading')).toBe(false);
    expect(wrapper.findComponent({ name: 'AppDisclaimerStub' }).exists()).toBe(true);
    expect(wrapper.find('.app-main--swap').exists()).toBe(true);
    const backdrop = wrapper.get('.exchange-backdrop');
    expect(backdrop.attributes('aria-hidden')).toBe('true');
    route.path = '/swap/XOR/PSWAP';
    await nextTick();
    expect(wrapper.get('.exchange-backdrop').element).toBe(backdrop.element);
    route.name = 'Bridge';
    route.path = '/bridge';
    await nextTick();
    expect(wrapper.get('.exchange-backdrop').element).toBe(backdrop.element);
    route.name = 'BridgeTransaction';
    route.path = '/bridge/transaction';
    await nextTick();
    expect(wrapper.find('.exchange-backdrop').exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'AppHeaderStub' }).props('checkout')).toBe(false);
    expect(wrapper.findComponent({ name: 'AppFooterStub' }).exists()).toBe(true);
    expect(wrapper.find('.app-main--checkout').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    { path: '/get-ts', query: {} },
    { path: '/bridge', query: { campaign: 'tonswap', getTs: '1' } },
    { path: '/bridge/transaction/123', query: { campaign: 'tonswap', getTs: '1' } },
  ])('keeps the routed content while hiding global navigation during checkout at $path', async (target) => {
    route.name = target.path === '/get-ts' ? 'GetTs' : target.path === '/bridge' ? 'Bridge' : 'BridgeTransaction';
    route.path = target.path;
    route.query = target.query;
    const wrapper = mount(AppShellLayout, {
      global: {
        stubs: {
          'router-view': defineComponent({
            name: 'RouterViewStub',
            props: ['parentLoading'],
            template: '<div class="router-view-stub" />',
          }),
          's-scrollbar': defineComponent({
            name: 'SScrollbarStub',
            template: '<div class="s-scrollbar-stub"><slot /></div>',
          }),
        },
      },
    });
    await vi.dynamicImportSettled();
    await nextTick();

    expect(wrapper.findComponent({ name: 'AppHeaderStub' }).props('checkout')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppMenuStub' }).exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'AppFooterStub' }).exists()).toBe(false);
    expect(wrapper.find('.app-main--checkout').exists()).toBe(true);
    expect(wrapper.find('.exchange-backdrop').exists()).toBe(false);
    expect(wrapper.findComponent({ name: 'RouterViewStub' }).props('parentLoading')).toBe(false);
    expect(wrapper.findComponent({ name: 'AppDisclaimerStub' }).exists()).toBe(true);

    // Changing only the route must restore the regular shell without a remount.
    route.name = 'Bridge';
    route.path = '/bridge';
    route.query = { campaign: 'tonswap' };
    await nextTick();
    expect(wrapper.findComponent({ name: 'AppHeaderStub' }).props('checkout')).toBe(false);
    expect(wrapper.findComponent({ name: 'AppMenuStub' }).props('visible')).toBe(true);
    expect(wrapper.findComponent({ name: 'AppFooterStub' }).exists()).toBe(true);
    expect(wrapper.find('.app-main--checkout').exists()).toBe(false);
    expect(wrapper.find('.exchange-backdrop').exists()).toBe(true);
    wrapper.unmount();
  });

  it('routes layout interactions back through the shell context', async () => {
    const wrapper = mount(AppShellLayout, {
      global: {
        stubs: {
          'router-view': defineComponent({
            name: 'RouterViewStub',
            props: ['parentLoading'],
            template: '<div class="router-view-stub" />',
          }),
          's-scrollbar': defineComponent({
            name: 'SScrollbarStub',
            template: '<div class="s-scrollbar-stub"><slot /></div>',
          }),
        },
      },
    });

    await wrapper.findComponent({ name: 'AppHeaderStub' }).trigger('click');
    await wrapper.findComponent({ name: 'AppMenuStub' }).vm.$emit('open-product-dialog', 'soraMobile');
    await wrapper.findComponent({ name: 'AppMenuStub' }).vm.$emit('click', new Event('click'));
    await wrapper.findComponent({ name: 'AppLogoButtonStub' }).trigger('click');

    expect(toggleMenu).toHaveBeenCalledTimes(1);
    expect(openProductDialog).toHaveBeenCalledWith('soraMobile');
    expect(handleAppMenuClick).toHaveBeenCalledTimes(1);
    expect(goToSwap).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});
