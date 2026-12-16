import { TypeRegistry } from '@polkadot/types/create';
import { describe, expect, it, vi } from 'vitest';

import { assetIdToTechAssetId } from '@/lib/substrate/sdk/poolXyk/account';

import type { ApiPromise } from '@polkadot/api';

// The pool helper runs at startup. Only the reference codec below needs the full registry.
vi.mock('@/lib/substrate/type-definitions', () => {
  throw new Error('Pool account derivation must not load the full chain registry');
});

const { types } = await vi.importActual<typeof import('@/lib/substrate/type-definitions')>(
  '@/lib/substrate/type-definitions'
);
const registry = new TypeRegistry();
registry.register(types);
const api = { createType: registry.createType.bind(registry) } as ApiPromise;

describe('pool technical asset IDs', () => {
  it('preserves the registry encoding of every predefined asset', () => {
    const symbols = registry.createType('PredefinedAssetId').defKeys;
    expect(symbols[0]).toBe('XOR');
    symbols.forEach((symbol, index) => {
      const assetId = `0x0200${index.toString(16).padStart(2, '0')}${'00'.repeat(29)}`;
      const expected = registry.createType('TechAssetId', { Wrapped: symbol });
      expect(assetIdToTechAssetId(api, assetId).toHex()).toBe(expected.toHex());
    });
  });

  it.each(['02ffff', '00ffff', '040000'])('preserves all bytes of escaped IDs beginning with %s', (prefix) => {
    const assetId = `0x${prefix}${'ab'.repeat(29)}`;
    const actual = assetIdToTechAssetId(api, assetId);
    expect(actual.isEscaped).toBe(true);
    expect(actual.asEscaped.toHex()).toBe(assetId);
  });
});
