import { afterEach, describe, expect, it, vi } from 'vitest';

import { useCopyAddress } from '@/composables/useCopyAddress';
import { useCopyAddress as useWalletCopyAddress } from '@/lib/soraneo-wallet/src/composables/useCopyAddress';
import { mountSetup } from '@stubs/mountSetup';

const { app, wallet } = vi.hoisted(() => {
  const host = () => ({
    t: vi.fn((key: string, params?: { value: string }) => (params ? `${key}:${params.value}` : key)),
    copyToClipboard: vi.fn(() => Promise.resolve()),
    delay: vi.fn(() => Promise.resolve()),
  });
  return { app: host(), wallet: host() };
});

vi.mock('@/utils', () => app);
vi.mock('@/util', () => wallet);
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => app }));
vi.mock('@/lib/soraneo-wallet/src/composables/useTranslation', () => ({ useTranslation: () => wallet }));

/** Dispatch a real click so the DOM supplies its target. */
function click(target?: EventTarget) {
  const event = new MouseEvent('click');
  vi.spyOn(event, 'stopImmediatePropagation');
  target?.dispatchEvent(event);
  return event;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe.each([
  { name: 'app', setup: useCopyAddress, host: app },
  { name: 'wallet', setup: useWalletCopyAddress, host: wallet },
])('$name useCopyAddress', ({ setup, host }) => {
  it('translates the tooltip before and after copying and resets on mouseleave', async () => {
    const { state } = mountSetup({ setup }, {});
    const button = document.createElement('button');
    const add = vi.spyOn(button, 'addEventListener');
    const remove = vi.spyOn(button, 'removeEventListener');
    const event = click(button);

    expect(state.copyTooltip()).toBe('assets.receive');
    expect(state.copyTooltip('XOR')).toBe('copyWithValue:XOR');
    await state.handleCopyAddress('xor-address', event);
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce();
    expect(host.copyToClipboard).toHaveBeenCalledExactlyOnceWith('xor-address');
    expect(add).toHaveBeenCalledWith('mouseleave', expect.any(Function));
    expect(host.delay).toHaveBeenCalledExactlyOnceWith(1000);
    expect(state.copyTooltip()).toBe('assets.copied');
    expect(state.copyTooltip('XOR')).toBe('copiedWithValue:XOR');
    expect(host.t).toHaveBeenCalledWith('copiedWithValue', { value: 'XOR' });

    button.dispatchEvent(new MouseEvent('mouseleave'));
    await Promise.resolve();
    expect(host.delay).toHaveBeenLastCalledWith(500);
    expect(remove).toHaveBeenCalledWith('mouseleave', add.mock.calls[0][1]);
    expect(state.copyTooltip()).toBe('assets.receive');
    expect(state.copyTooltip('XOR')).toBe('copyWithValue:XOR');
  });

  it('copies when the event target is missing', async () => {
    const { state } = mountSetup({ setup }, {});
    const event = click();
    await state.handleCopyAddress('val-address', event);
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce();
    expect(host.copyToClipboard).toHaveBeenCalledWith('val-address');
    expect(state.copyTooltip('VAL')).toBe('copiedWithValue:VAL');
  });

  it('copies without an event and unmounts cleanly without a target', async () => {
    const { state, unmount } = mountSetup({ setup }, {});
    await state.handleCopyAddress('no-event-address');
    expect(host.copyToClipboard).toHaveBeenCalledWith('no-event-address');
    expect(state.copyTooltip()).toBe('assets.copied');
    expect(unmount).not.toThrow();
  });

  it('detaches the previous target and ignores its delayed mouseleave after another copy', async () => {
    const { state } = mountSetup({ setup }, {});
    const first = document.createElement('button');
    const second = document.createElement('button');
    const add = vi.spyOn(first, 'addEventListener');
    const remove = vi.spyOn(first, 'removeEventListener');
    await state.handleCopyAddress('first', click(first));

    const leave = Promise.withResolvers<void>();
    host.delay.mockReturnValueOnce(leave.promise);
    first.dispatchEvent(new MouseEvent('mouseleave'));
    await state.handleCopyAddress('second', click(second));
    expect(remove).toHaveBeenCalledWith('mouseleave', add.mock.calls[0][1]);
    leave.resolve();
    await leave.promise;
    expect(state.copyTooltip()).toBe('assets.copied');
    second.dispatchEvent(new MouseEvent('mouseleave'));
    await Promise.resolve();
    expect(state.copyTooltip()).toBe('assets.receive');
  });

  it('detaches the active listener on unmount', async () => {
    const { state, unmount } = mountSetup({ setup }, {});
    const target = document.createElement('button');
    const add = vi.spyOn(target, 'addEventListener');
    const remove = vi.spyOn(target, 'removeEventListener');

    await state.handleCopyAddress('address', click(target));
    expect(add).toHaveBeenCalledWith('mouseleave', expect.any(Function));
    unmount();
    expect(remove).toHaveBeenCalledWith('mouseleave', add.mock.calls[0][1]);
  });
});

it('allows the app to track an SVG click target without a propagation handler', async () => {
  const { state } = mountSetup({ setup: useCopyAddress }, {});
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const event = new MouseEvent('click');
  target.dispatchEvent(event);
  Object.defineProperty(event, 'stopImmediatePropagation', { value: undefined });
  await state.handleCopyAddress('icon-address', event);
  expect(state.copyTooltip()).toBe('assets.copied');
  target.dispatchEvent(new MouseEvent('mouseleave'));
  await Promise.resolve();
  expect(state.copyTooltip()).toBe('assets.receive');
});
