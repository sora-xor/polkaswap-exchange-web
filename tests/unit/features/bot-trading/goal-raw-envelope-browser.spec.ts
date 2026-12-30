// @vitest-environment jsdom
/** The browser verifier must hash the exact view, even when the host also exposes Node. */
import { expect, it, vi } from 'vitest';
import { goalRawBytesSha256 } from '@/features/bot-trading/goal-raw-envelope';

vi.unmock('@polkadot/util-crypto');

it('uses the browser digest and rereads a mutable offset view on every call', () => {
  const input = new Uint8Array([99, 1, 2, 3, 88]);
  const view = input.subarray(1, 4);
  const before = goalRawBytesSha256(view);
  expect(before).toBe('039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
  input[4] = 77;
  expect(goalRawBytesSha256(view)).toBe(before);
  view[1] = 4;
  expect(goalRawBytesSha256(view)).toBe('913c718856e85ed1fe7ba4c253295d34f7e7777f2e36cc7db071235eef6dac14');
});
