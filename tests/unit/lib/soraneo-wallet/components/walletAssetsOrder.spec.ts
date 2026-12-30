import { describe, expect, it, vi } from 'vitest';

import { groupPinnedAssets, mergeVisibleAssetOrder } from '@/lib/soraneo-wallet/src/components/walletAssetsOrder';

describe('wallet asset row ordering', () => {
  it('checks each address once and preserves drag order within both groups', () => {
    const assets = Array.from({ length: 1000 }, (_, index) => ({ address: String(index) }));
    const pinned = assets.filter((_, index) => index % 4 === 0);
    const unpinned = assets.filter((_, index) => index % 4 !== 0);
    const addresses = new Set(pinned.map((asset) => asset.address).reverse());
    const check = vi.spyOn(addresses, 'has');

    expect(groupPinnedAssets(assets, addresses)).toEqual([...pinned, ...unpinned]);
    expect(check).toHaveBeenCalledTimes(assets.length);
    expect(assets[1]).toBe(unpinned[0]);
  });

  it('returns a separate draggable list even with no pins', () => {
    const assets = [{ address: 'xor' }, { address: 'val' }];
    const result = groupPinnedAssets(assets, new Set());
    expect(result).toEqual(assets);
    expect(result).not.toBe(assets);
  });

  it('preserves the remaining rows if a shortened drag update arrives', () => {
    const visible = ['val'];
    expect(mergeVisibleAssetOrder(['xor', 'hidden', 'btc'], visible, (id) => id !== 'hidden')).toEqual([
      'val',
      'hidden',
      'btc',
    ]);
    expect(visible).toEqual(['val']);
  });

  it('reorders visible assets without moving hidden filtered assets', () => {
    const hiddenBefore = { address: 'hidden-before', visible: false };
    const xor = { address: 'xor', visible: true };
    const val = { address: 'val', visible: true };
    const hiddenAfter = { address: 'hidden-after', visible: false };

    const result = mergeVisibleAssetOrder([hiddenBefore, xor, val, hiddenAfter], [val, xor], (asset) => asset.visible);

    expect(result).toEqual([hiddenBefore, val, xor, hiddenAfter]);
  });
});
