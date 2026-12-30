import { expect, it, vi } from 'vitest';

import { useCopyAddress } from '@/lib/soraneo-wallet/src/composables/useCopyAddress';
import { mountSetup } from '@stubs/mountSetup';

vi.mock('@/util', () => ({ copyToClipboard: vi.fn(), delay: vi.fn() }));
vi.mock('@/lib/soraneo-wallet/src/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

it('exposes the wallet copied ref and only tracks mouseleave on HTML elements', async () => {
  const { state } = mountSetup({ setup: useCopyAddress }, {});
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const listen = vi.spyOn(icon, 'addEventListener');
  const iconClick = new MouseEvent('click');
  icon.dispatchEvent(iconClick);
  expect(state.wasAddressCopied.value).toBe(false);
  await state.handleCopyAddress('icon-address', iconClick);
  expect(state.wasAddressCopied.value).toBe(true);
  expect(listen).not.toHaveBeenCalled();

  const button = document.createElement('button');
  const buttonClick = new MouseEvent('click');
  button.dispatchEvent(buttonClick);
  await state.handleCopyAddress('button-address', buttonClick);
  button.dispatchEvent(new MouseEvent('mouseleave'));
  await Promise.resolve();
  expect(state.wasAddressCopied.value).toBe(false);
});
