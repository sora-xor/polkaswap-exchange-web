import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FPNumber } from '@/lib/substrate/math';
import { SnapshotTypes } from '@/lib/soraneo-wallet/src/services/indexer/types';

vi.unmock('@/lib/substrate/sdk/assets/consts');

const fetchAllEntitiesMock = vi.hoisted(() => vi.fn());
const getCurrentIndexerMock = vi.hoisted(() => vi.fn());
const waitForSoraNetworkFromEnvMock = vi.hoisted(() => vi.fn());
const useSettingsStoreMock = vi.hoisted(() => vi.fn());
const CODEC_SCALE = 10n ** 18n;
const codecFromNatural = (value: bigint): string => (value * CODEC_SCALE).toString();

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: getCurrentIndexerMock,
}));

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => useSettingsStoreMock(),
}));

vi.mock('@/utils', () => ({
  waitForSoraNetworkFromEnv: waitForSoraNetworkFromEnvMock,
}));

describe('fetchAssetSupplyData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchAllEntitiesMock.mockResolvedValue([
      {
        timestamp: 1_700_000_000_000,
        value: new FPNumber(100),
        mint: new FPNumber(0),
        burn: new FPNumber(0),
      },
    ]);
    getCurrentIndexerMock.mockReturnValue({
      type: 'polkaswap',
      services: {
        explorer: {
          fetchAllEntities: fetchAllEntitiesMock,
        },
      },
    });
    waitForSoraNetworkFromEnvMock.mockResolvedValue('Dev');
    useSettingsStoreMock.mockReturnValue({ soraNetwork: 'Dev' });
  });

  it('uses the Pinia settings store before falling back to env resolution', async () => {
    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { VAL } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(VAL.address, Date.now(), Date.now() - 1_000, SnapshotTypes.DAY);

    expect(data).toEqual([
      {
        timestamp: 1_700_000_000_000,
        value: new FPNumber(100),
        mint: new FPNumber(0),
        burn: new FPNumber(0),
      },
    ]);
    expect(waitForSoraNetworkFromEnvMock).not.toHaveBeenCalled();
  });

  it('uses env resolution when the settings store is unavailable', async () => {
    useSettingsStoreMock.mockImplementation(() => {
      throw new Error('pinia unavailable');
    });
    waitForSoraNetworkFromEnvMock.mockResolvedValue('Prod');
    fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [
      parse({ timestamp: '1700000000', supply: '33449609377900000000000001', mint: '12', burn: '0' }),
    ]);

    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { VAL } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(VAL.address, Date.now(), Date.now() - 1_000, SnapshotTypes.DAY);

    expect(waitForSoraNetworkFromEnvMock).toHaveBeenCalledTimes(1);
    expect(data[0]?.value.toString()).toBe('0.000000000000000001');
    expect(data[0]?.mint.toString()).toBe('12');
  });

  it.each([
    [0, '123456789123456789', '123456789123456789'],
    [6, '1', '0.000001'],
    [18, '1', '0.000000000000000001'],
  ] as const)(
    'decodes %i-decimal supply and reads whole and fractional flows in display units',
    async (decimals, supply, expected) => {
      const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
      fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [
        parse({ timestamp: '1700000000', supply, mint: '120', burn: decimals ? '0.0024' : '5' }),
      ]);
      const [point] = await fetchAssetSupplyData('asset', 1700000000, 1699996400, SnapshotTypes.HOUR, decimals);
      expect(point.value.toString()).toBe(expected);
      expect(point.mint.toString()).toBe('120');
      expect(point.burn.toString()).toBe(decimals ? '0.0024' : '5');
    }
  );

  it('preserves observed zeros and rejects underflow when correcting circulating supply', async () => {
    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { PSWAP } = await import('@/lib/substrate/sdk/assets/consts');
    useSettingsStoreMock.mockReturnValue({ soraNetwork: 'Prod' });
    fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) =>
      ['6345014421619500000000000000', '1', '0'].map((supply, index) =>
        parse({ timestamp: 1700000000 - index, supply, mint: '0', burn: '0' })
      )
    );
    const data = await fetchAssetSupplyData(PSWAP.address, 1700000000, 1699996400, SnapshotTypes.HOUR);
    expect(data.map((row) => row.value.toString())).toEqual(['1', '0']);
  });

  it.each([-1, 1.5, 19, 256, NaN])('rejects unsupported token precision %s before querying', async (decimals) => {
    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    await expect(fetchAssetSupplyData('asset', 1700000000, 1699996400, SnapshotTypes.HOUR, decimals)).resolves.toEqual(
      []
    );
    expect(fetchAllEntitiesMock).not.toHaveBeenCalled();
  });

  it('keeps zero supply values returned by the indexer', async () => {
    fetchAllEntitiesMock.mockResolvedValue([
      {
        timestamp: 1_700_000_000_000,
        value: new FPNumber(0),
        mint: new FPNumber(12),
        burn: new FPNumber(3),
      },
      {
        timestamp: 1_699_996_400_000,
        value: new FPNumber(0),
        mint: new FPNumber(0),
        burn: new FPNumber(0),
      },
    ]);

    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { XOR } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(XOR.address, Date.now(), Date.now() - 1_000, SnapshotTypes.DAY);

    expect(data).toEqual([
      {
        timestamp: 1_700_000_000_000,
        value: new FPNumber(0),
        mint: new FPNumber(12),
        burn: new FPNumber(3),
      },
      {
        timestamp: 1_699_996_400_000,
        value: new FPNumber(0),
        mint: new FPNumber(0),
        burn: new FPNumber(0),
      },
    ]);
  });

  it('decodes corrected XOR supply snapshots without token-specific scaling', async () => {
    fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [
      parse({
        timestamp: '1700000000',
        supply: codecFromNatural(2_000_000_000n),
        mint: '0',
        burn: '0',
      }),
    ]);

    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { XOR } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(XOR.address, Date.now(), Date.now() - 1_000, SnapshotTypes.DAY);

    expect(data).toEqual([
      {
        timestamp: 1_700_000_000_000,
        value: new FPNumber(2_000_000_000),
        mint: new FPNumber(0),
        burn: new FPNumber(0),
      },
    ]);
  });

  it('does not apply legacy XOR division to indexer snapshot supplies', async () => {
    fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [
      parse({
        timestamp: '1700000000',
        supply: codecFromNatural(999_000n),
        mint: '0',
        burn: '0',
      }),
    ]);

    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { XOR } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(XOR.address, Date.now(), Date.now() - 1_000, SnapshotTypes.DAY);

    expect(data).toHaveLength(1);
    expect(data[0]?.timestamp).toBe(1_700_000_000_000);
    expect(data[0]?.value.toString()).toBe('999000');
    expect(data[0]?.mint.toString()).toBe('0');
    expect(data[0]?.burn.toString()).toBe('0');
  });

  it('decodes each XOR snapshot supply independently without delta rescaling', async () => {
    fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [
      parse({
        timestamp: '1700003600',
        supply: codecFromNatural(999_000n),
        mint: '0',
        burn: '0',
      }),
      parse({
        timestamp: '1700000000',
        supply: codecFromNatural(999_002n),
        mint: '0',
        burn: '2.8758563281',
      }),
    ]);

    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { XOR } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(XOR.address, Date.now(), Date.now() - 1_000, SnapshotTypes.DAY);

    expect(data).toHaveLength(2);
    expect(data[0]?.value.toString()).toBe('999000');
    expect(data[1]?.value.toString()).toBe('999002');
    expect(data[1]?.burn.toString()).toBe('2.8758563281');
  });

  it('does not rescale XOR burn buckets in the frontend', async () => {
    fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [
      parse({
        timestamp: '1780120812',
        supply: codecFromNatural(988_999n),
        mint: '0',
        burn: '900100.0942320589',
      }),
      parse({
        timestamp: '1780119312',
        supply: codecFromNatural(998_999n),
        mint: '0',
        burn: '0.0236330147',
      }),
      parse({
        timestamp: '1780119311',
        supply: codecFromNatural(999_000n),
        mint: '0',
        burn: '100000.1976598377',
      }),
    ]);

    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { XOR } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(XOR.address, Date.now(), Date.now() - 1_000, SnapshotTypes.DAY);

    expect(data).toHaveLength(3);
    expect(data[0]?.value.toString()).toBe('988999');
    expect(data[0]?.burn.toString()).toBe('900100.0942320589');
    expect(data[1]?.value.toString()).toBe('998999');
    expect(data[1]?.burn.toString()).toBe('0.0236330147');
    expect(data[2]?.burn.toString()).toBe('100000.1976598377');
  });

  it('skips close-only archive rows and unknown flows while preserving observed zeros', async () => {
    fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [
      parse({ timestamp: '1700000000', priceUSD: { close: '1' }, supply: null, mint: null, burn: null }),
      parse({ timestamp: '1700000000', supply: codecFromNatural(100n), mint: null, burn: '0' }),
      parse({ timestamp: '1700000000', supply: codecFromNatural(100n), mint: '0', burn: null }),
      parse({ timestamp: '1700000000', supply: '0', mint: '0', burn: '0' }),
    ]);
    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { XOR } = await import('@/lib/substrate/sdk/assets/consts');
    await expect(fetchAssetSupplyData(XOR.address, 1700000000, 1699996400, SnapshotTypes.HOUR)).resolves.toEqual([
      { timestamp: 1700000000000, value: new FPNumber(0), mint: new FPNumber(0), burn: new FPNumber(0) },
    ]);
  });

  it.each(['missing', 'invalid', 'negative', 'timestamp'])(
    'skips %s supply evidence instead of producing artificial zeros',
    async (fault) => {
      const raw: Record<string, unknown> = {
        timestamp: '1700000000',
        supply: codecFromNatural(100n),
        mint: '0',
        burn: '0',
      };
      if (fault === 'missing') delete raw.supply;
      if (fault === 'invalid') raw.mint = 'NaN';
      if (fault === 'negative') raw.burn = '-1';
      if (fault === 'timestamp') raw.timestamp = 'Infinity';
      fetchAllEntitiesMock.mockImplementationOnce(async (_query, _variables, parse) => [parse(raw)]);
      const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
      const { XOR } = await import('@/lib/substrate/sdk/assets/consts');
      await expect(fetchAssetSupplyData(XOR.address, 1700000000, 1699996400, SnapshotTypes.HOUR)).resolves.toEqual([]);
    }
  );

  it('distinguishes a failed page from a completed empty result', async () => {
    fetchAllEntitiesMock.mockResolvedValueOnce(null);
    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    await expect(fetchAssetSupplyData('asset', 1700000000, 1699996400, SnapshotTypes.HOUR)).rejects.toThrow();
  });

  it('returns an empty series when the indexer returns no supply snapshots', async () => {
    fetchAllEntitiesMock.mockResolvedValue([]);

    const { fetchAssetSupplyData } = await import('@/indexer/queries/asset/supply');
    const { XOR } = await import('@/lib/substrate/sdk/assets/consts');

    const data = await fetchAssetSupplyData(XOR.address, 1_700_000_000, 1_699_996_400, SnapshotTypes.DAY);

    expect(data).toEqual([]);
  });
});
