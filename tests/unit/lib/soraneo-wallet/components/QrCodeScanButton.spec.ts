import { flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import QrCodeScanButton from '@/lib/soraneo-wallet/src/components/QrCode/QrCodeScanButton.vue';
import qrCodeScanButtonSource from '@/lib/soraneo-wallet/src/components/QrCode/QrCodeScanButton.vue?raw';
import SButton from '@/lib/soramitsu-ui/components/Button/SButton.vue';
import SDropdown from '@/lib/soramitsu-ui/components/Select/SDropdown.vue';
import SDropdownItem from '@/lib/soramitsu-ui/components/Select/SDropdownItem.vue';

const scanner = vi.hoisted(() => ({
  checkMediaDevicesAllowance: vi.fn(),
  listVideoInputDevices: vi.fn(),
  decodeFromVideoDevice: vi.fn(),
  decodeFromImageUrl: vi.fn(),
}));

vi.mock('@zxing/browser', () => ({
  BrowserQRCodeReader: class {
    static listVideoInputDevices = scanner.listVideoInputDevices;
    decodeFromVideoDevice = scanner.decodeFromVideoDevice;
    decodeFromImageUrl = scanner.decodeFromImageUrl;
  },
}));

const wallet = reactive({ address: 'owner' });
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => wallet }));
vi.mock('@/lib/soraneo-wallet/src/composables/useCameraPermission', () => ({
  useCameraPermission: () => ({
    permissionDialogVisibility: ref(false),
    checkMediaDevicesAllowance: scanner.checkMediaDevicesAllowance,
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  translationUtils: () => ({
    t: (key: string) => key,
    tc: (key: string) => key,
    te: () => true,
    getDayjsLocale: () => 'en',
    formatDate: () => '',
  }),
}));

vi.mock('@/composables/useNotification', () => ({
  useNotification: () => ({
    getErrorMessage: () => '',
    showAppAlert: vi.fn(),
    showAppNotification: vi.fn(),
    withAppNotification: vi.fn(),
    withAppAlert: vi.fn(),
  }),
}));

vi.mock('@/stores/notification', () => ({
  useNotificationStore: () => ({
    defaultErrorTranslationKey: '',
    errorMappings: [],
    setDefaultErrorTranslationKey: vi.fn(),
    replaceErrorMappings: vi.fn(),
  }),
}));

describe('QrCodeScanButton', () => {
  const createWrapper = () =>
    mount(QrCodeScanButton, {
      global: {
        stubs: {
          SButton: { template: '<button><slot /></button>' },
          SDropdown: {
            template: `<div class="scan" @click.stop="$emit('select', 'stream')"><slot name="menu" /></div>`,
          },
          SDropdownItem: { template: '<div><slot /></div>' },
          SSelect: { template: `<button class="switch" @click="$emit('update:modelValue', 'second')" />` },
          SOption: { template: '<div><slot /></div>' },
          SIcon: { template: '<i />' },
          DialogBase: {
            props: ['visible'],
            template: `<div v-if="visible"><button class="close" @click="$emit('update:visible', false)" /><slot /><slot name="footer" /></div>`,
          },
          NotificationEnablingPage: { template: '<div><slot /></div>' },
        },
      },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    wallet.address = 'owner';
    scanner.checkMediaDevicesAllowance.mockResolvedValue(true);
    scanner.listVideoInputDevices.mockResolvedValue([{ deviceId: 'first' }, { deviceId: 'second' }]);
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Let permission and device enumeration complete without waiting for camera initialization. */
  async function openScanner() {
    const wrapper = createWrapper();
    await wrapper.get('.scan').trigger('click');
    await flushPromises();
    return wrapper;
  }

  it('disposes late camera controls and ignores results after the user closes the dialog', async () => {
    const pending = Promise.withResolvers<{ stop: VoidFunction }>();
    const stop = vi.fn();
    scanner.decodeFromVideoDevice.mockReturnValueOnce(pending.promise);
    const wrapper = await openScanner();
    const result = scanner.decodeFromVideoDevice.mock.calls[0][2];
    await wrapper.get('.close').trigger('click');
    pending.resolve({ stop });
    await flushPromises();
    result({ getText: () => 'cancelled' });
    expect(wrapper.emitted('change')).toBeUndefined();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('keeps a new camera running if the first camera resolves late and accepts only one result', async () => {
    const pending = Promise.withResolvers<{ stop: VoidFunction }>();
    const first = vi.fn();
    const second = vi.fn();
    scanner.decodeFromVideoDevice.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ stop: second });
    const wrapper = await openScanner();
    await wrapper.get('.switch').trigger('click');
    await flushPromises();
    pending.resolve({ stop: first });
    await flushPromises();
    const [oldCamera, newCamera] = scanner.decodeFromVideoDevice.mock.calls;
    oldCamera[2]({ getText: () => 'old' });
    newCamera[2]({ getText: () => 'current' });
    newCamera[2]({ getText: () => 'duplicate' });
    expect(wrapper.emitted('change')).toEqual([['current']]);
    expect(oldCamera[1]).not.toBe(newCamera[1]);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('stops an active camera on unmount', async () => {
    const stop = vi.fn();
    scanner.decodeFromVideoDevice.mockResolvedValueOnce({ stop });
    const wrapper = await openScanner();
    wrapper.unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stops a camera whose first result arrives before its controls', async () => {
    const stop = vi.fn();
    scanner.decodeFromVideoDevice.mockImplementationOnce(async (_id, _video, result) => {
      result({ getText: () => 'current' });
      return { stop };
    });
    const wrapper = await openScanner();
    expect(wrapper.emitted('change')).toEqual([['current']]);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('does not open a camera requested under the previous wallet', async () => {
    const pending = Promise.withResolvers<boolean>();
    scanner.checkMediaDevicesAllowance.mockReturnValueOnce(pending.promise);
    const wrapper = await openScanner();
    wallet.address = 'next';
    pending.resolve(true);
    await flushPromises();
    expect(wrapper.find('.close').exists()).toBe(false);
    expect(scanner.decodeFromVideoDevice).not.toHaveBeenCalled();
  });

  it('ignores a cancelled file chooser instead of reporting an invalid QR code', async () => {
    const wrapper = createWrapper();
    await wrapper.get('input[type=file]').trigger('change');
    await flushPromises();
    expect(wrapper.emitted('change')).toBeUndefined();
  });

  it('discards a QR image decoded for the previous account', async () => {
    const pending = Promise.withResolvers<{ getText: () => string }>();
    scanner.decodeFromImageUrl.mockReturnValueOnce(pending.promise);
    vi.stubGlobal(
      'FileReader',
      class extends EventTarget {
        result = 'image';
        readAsDataURL() {
          this.dispatchEvent(new Event('load'));
        }
      }
    );
    const wrapper = createWrapper();
    const input = wrapper.get('input[type=file]');
    const files = Object.create(FileList.prototype, { 0: { value: new File(['test'], 'test.png') } });
    Object.defineProperty(input.element, 'files', { value: files });
    await input.trigger('change');
    expect(scanner.decodeFromImageUrl).toHaveBeenCalledWith('image');
    wallet.address = 'next';
    pending.resolve({ getText: () => 'old' });
    await flushPromises();
    expect(wrapper.emitted('change')).toBeUndefined();
  });

  it('keeps the wallet QR action button on the shared production button contract', () => {
    expect(qrCodeScanButtonSource).not.toContain('.qr-code-button.el-button');
  });

  it('passes camera devices through the current select options contract', () => {
    expect(qrCodeScanButtonSource).toContain(':options="mediaDeviceOptions"');
    expect(qrCodeScanButtonSource).not.toContain('<s-option');
  });

  it('names the icon-only scan/upload action', () => {
    expect(qrCodeScanButtonSource).toContain(':aria-label="t(\'code.upload\')"');
  });

  it('settles failed or aborted QR file reads', () => {
    expect(qrCodeScanButtonSource).toContain("fileReader.addEventListener('error', () => resolve(null))");
    expect(qrCodeScanButtonSource).toContain("fileReader.addEventListener('abort', () => resolve(null))");
  });

  /** Exercise the native trigger and the actual teleported source menu together. */
  function mountSourceMenu(trigger?: string) {
    return mount(QrCodeScanButton, {
      attachTo: document.body,
      slots: trigger ? { trigger } : {},
      global: {
        components: {
          SButton,
          SDropdown,
          SDropdownItem,
        },
        stubs: {
          's-button': false,
          's-popover-panel': false,
          SIcon: { template: '<i />' },
          SSelect: { template: '<div><slot /></div>' },
          SOption: { template: '<div><slot /></div>' },
          DialogBase: { template: '<div><slot /><slot name="footer" /></div>' },
          NotificationEnablingPage: { template: '<div><slot /></div>' },
        },
      },
    });
  }

  it('opens the QR menu from a single icon click and restores trigger focus on Escape', async () => {
    const wrapper = mountSourceMenu();
    const trigger = wrapper.get('button.qr-code-button');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    await trigger.get('i').trigger('click');
    await nextTick();

    const items = document.querySelectorAll('.qr-code-dropdown__menu [role="menuitem"]');
    expect(Array.from(items, (item) => item.textContent?.trim())).toEqual(['code.import', 'code.scan']);
    expect(document.activeElement).toBe(items[0]);
    expect(trigger.attributes('aria-expanded')).toBe('true');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(document.querySelector('.qr-code-dropdown__menu')).toBeNull();
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger.element);
  });

  it('opens from a custom caption and selects the file source only once', async () => {
    const wrapper = mountSourceMenu(
      '<template #trigger="{ expanded }"><button aria-haspopup="menu" :aria-expanded="expanded"><span>Scan</span></button></template>'
    );
    const fileClick = vi.spyOn(wrapper.get<HTMLInputElement>('input[type=file]').element, 'click');
    const trigger = wrapper.get('button');
    await trigger.get('span').trigger('click');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    document.querySelector<HTMLElement>('.qr-code-dropdown__item')!.click();
    await nextTick();
    expect(fileClick).toHaveBeenCalledTimes(1);
    expect(scanner.checkMediaDevicesAllowance).not.toHaveBeenCalled();
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(document.querySelector('.qr-code-dropdown__menu')).toBeNull();
  });

  it('activates only the camera source with the keyboard', async () => {
    scanner.checkMediaDevicesAllowance.mockResolvedValueOnce(false);
    const wrapper = mountSourceMenu();
    await wrapper.get('.qr-code-button').trigger('click');
    const camera = document.querySelectorAll<HTMLElement>('.qr-code-dropdown__item')[1];
    camera.focus();
    camera.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await nextTick();
    expect(scanner.checkMediaDevicesAllowance).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.qr-code-dropdown__menu')).toBeNull();
  });

  it('keeps the pointer and selection rules on the QR menu rows', () => {
    const itemStyle = qrCodeScanButtonSource.match(/&__item\.el-dropdown-menu__item\s*\{([^}]*)/u)?.[1];
    expect(itemStyle).toContain('cursor: pointer;');
    expect(itemStyle).toContain('-webkit-user-select: none;');
    expect(itemStyle).toContain('user-select: none;');
  });
});
