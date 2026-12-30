import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SModal from '@/lib/soramitsu-ui/components/Modal/SModal.vue';
import { setExternalOverlayOpen } from '@/lib/soramitsu-ui/composables/externalOverlay';

import type { Options } from 'focus-trap';

// Vitest stubs the UI library and focus-trap. The real document listeners are what blocked the
// WalletConnect window, so this spec puts both back.
vi.unmock('tabbable');
vi.mock('@soramitsu-ui/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useFocusTrap: (await import('@/lib/soramitsu-ui/composables/focus-trap')).useFocusTrap,
}));
vi.mock('focus-trap', async () => {
  const { createFocusTrap } = await import('../../../../../../vendor/focus-trap/dist/focus-trap.esm.js');

  return {
    // JSDOM does not perform layout; retain all other real focusability checks.
    createFocusTrap: (element: HTMLElement, options: Options) =>
      createFocusTrap(element, { ...options, delayInitialFocus: false, tabbableOptions: { displayCheck: 'none' } }),
  };
});

const OVERLAY_ID = 'test-wallet-window';

describe('SModal under an external window', () => {
  let wrapper: VueWrapper;
  let externalButton: HTMLButtonElement;
  const onExternalClick = vi.fn();
  const onUpdateShow = vi.fn();

  const flush = async (): Promise<void> => {
    await nextTick();
    await nextTick();
  };

  const clickExternal = (): MouseEvent => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    externalButton.dispatchEvent(event);
    return event;
  };

  const pressEscape = (): void => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  };

  const openModal = async (): Promise<void> => {
    wrapper = mount(SModal, {
      attachTo: document.body,
      props: { show: false, 'onUpdate:show': onUpdateShow },
      slots: { default: '<button class="inside">Inside</button>' },
    });
    await wrapper.setProps({ show: true });
    await flush();
  };

  beforeEach(() => {
    externalButton = document.createElement('button');
    externalButton.addEventListener('click', onExternalClick);
    document.body.append(externalButton);
  });

  afterEach(() => {
    setExternalOverlayOpen(OVERLAY_ID, false);
    wrapper.unmount();
    externalButton.remove();
    vi.clearAllMocks();
  });

  it('lets clicks and focus reach the window, then traps them again once it closes', async () => {
    await openModal();

    expect(clickExternal().defaultPrevented).toBe(true);
    expect(onExternalClick).not.toHaveBeenCalled();
    externalButton.focus();
    expect(document.activeElement?.className).toBe('inside');

    setExternalOverlayOpen(OVERLAY_ID, true);
    expect(clickExternal().defaultPrevented).toBe(false);
    expect(onExternalClick).toHaveBeenCalledTimes(1);
    externalButton.focus();
    expect(document.activeElement).toBe(externalButton);

    setExternalOverlayOpen(OVERLAY_ID, false);
    expect(clickExternal().defaultPrevented).toBe(true);
    expect(onExternalClick).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.className).toBe('inside');
  });

  it('does not trap when it opens while the window is already on screen', async () => {
    setExternalOverlayOpen(OVERLAY_ID, true);
    await openModal();

    expect(clickExternal().defaultPrevented).toBe(false);
    expect(onExternalClick).toHaveBeenCalledTimes(1);
  });

  it('leaves Escape to the window, then closes on Escape again', async () => {
    await openModal();

    setExternalOverlayOpen(OVERLAY_ID, true);
    pressEscape();
    expect(onUpdateShow).not.toHaveBeenCalled();

    setExternalOverlayOpen(OVERLAY_ID, false);
    pressEscape();
    expect(onUpdateShow).toHaveBeenCalledWith(false);
  });
});
