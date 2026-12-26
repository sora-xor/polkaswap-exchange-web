import { print } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const indexerRequestMock = vi.hoisted(() => vi.fn());
const readOnlyRuntime = vi.hoisted(() => vi.fn());

vi.mock('@/features/polkamarkt/services/runtimeMarkets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/polkamarkt/services/runtimeMarkets')>()),
  fetchReadOnlyRuntimePolkamarktMarkets: readOnlyRuntime,
}));

vi.mock('@/lib/soraneo-wallet/src/services/indexer', () => ({
  getCurrentIndexer: () => ({
    services: {
      explorer: {
        request: indexerRequestMock,
      },
    },
  }),
}));

import {
  calculateCloseBlockFromDate,
  calculateCloseBlockFromBlockInput,
  calculateMinimumCloseBlock,
  filterMarkets,
  formatApproximateCloseDate,
  formatDateTimeLocalInput,
  formatMarketProbability,
  getMarketDisplayStatus,
  groupHotMarketsByCategory,
  isActiveMarket,
  isClaimableMarketStatus,
  isFinalizedMarket,
  isMarketClosedByBlock,
  metadataByteLength,
  normalizeMarketCategory,
  normalizeMarketOracle,
  parseProbability,
  parseMarketProbability,
  rankHotPolkamarktMarkets,
  selectCardHistoryMarkets,
  validateMarketMetadata,
} from '@/features/polkamarkt/lib/markets';
import { getPricingCurvePosition, isDpmMarket, pricingCurveSharePrice } from '@/features/polkamarkt/lib/pricingCurve';
import {
  fetchPolkamarktMarketHistory,
  marketRuntimeId,
  parseMarketHistoryPoint,
} from '@/features/polkamarkt/services/marketHistory';
import { fetchPolkamarktMarkets, parseMarket } from '@/features/polkamarkt/services/markets';
import { mergePolkamarktMarkets, parseRuntimePolkamarktMarket } from '@/features/polkamarkt/services/runtimeMarkets';

import type { PolkamarktMarket } from '@/features/polkamarkt/types';

const baseMarket = (overrides: Partial<PolkamarktMarket> = {}): PolkamarktMarket => ({
  id: '1',
  chainId: 1,
  title: 'Will SORA ship Polkamarkt?',
  description: 'A native prediction market',
  category: 'Crypto',
  liquidity: 100,
  volume: 25,
  status: 'Open',
  ...overrides,
});

describe('polkamarkt market helpers', () => {
  beforeEach(() => {
    indexerRequestMock.mockReset();
    readOnlyRuntime.mockReset().mockResolvedValue([]);
  });

  it('normalizes categories and aliases from indexed metadata', () => {
    expect(normalizeMarketCategory('Crypto')).toBe('Crypto');
    expect(normalizeMarketCategory('governance')).toBe('Politics');
    expect(normalizeMarketCategory('unknown')).toBeUndefined();
  });

  it('normalizes SORA governance oracle labels from indexed metadata', () => {
    expect(normalizeMarketOracle('SORA Council and Technical Committee')).toBe('SORA On-Chain Governance');
    expect(normalizeMarketOracle('SORA governance')).toBe('SORA On-Chain Governance');
    expect(normalizeMarketOracle('Maritime desk')).toBe('Maritime desk');
    expect(normalizeMarketOracle('')).toBeUndefined();
  });

  it('ranks, groups, and caps hot active markets deterministically', () => {
    const trendingMarket = baseMarket({
      id: '3',
      chainId: 3,
      category: 'AI',
      liquidity: 20,
      title: 'Will AI volume lead?',
      trending: true,
      volume: 50,
    });
    const volumeMarket = baseMarket({
      id: '2',
      chainId: 2,
      category: 'Crypto',
      liquidity: 200,
      title: 'Will crypto lead?',
      volume: 500,
    });
    const liquidMarket = baseMarket({
      id: '4',
      chainId: 4,
      category: 'Crypto',
      liquidity: 300,
      title: 'Will liquidity decide?',
      volume: 50,
    });
    const closedMarket = baseMarket({
      id: '5',
      chainId: 5,
      closeBlock: 99,
      liquidity: 1000,
      title: 'Closed high-volume market',
      volume: 1000,
    });
    const lockedMarket = baseMarket({
      id: '6',
      chainId: 6,
      earlyResolutionOutcome: 'YES',
      liquidity: 1000,
      title: 'Locked high-volume market',
      volume: 1000,
    });

    expect(
      rankHotPolkamarktMarkets([liquidMarket, closedMarket, volumeMarket, lockedMarket, trendingMarket], 100).map(
        (item) => item.id
      )
    ).toEqual(['3', '2', '4']);

    expect(groupHotMarketsByCategory([liquidMarket, volumeMarket, trendingMarket], 100)).toMatchObject([
      { category: 'AI', markets: [{ id: '3' }], totalVolume: 50 },
      { category: 'Crypto', markets: [{ id: '2' }, { id: '4' }], totalVolume: 550 },
    ]);

    expect(
      selectCardHistoryMarkets([liquidMarket, volumeMarket, trendingMarket], 100, 2).map((item) => item.id)
    ).toEqual(['3', '2']);
  });

  it('derives DPM curve demand from virtual and real share reserves', () => {
    const position = getPricingCurvePosition(
      baseMarket({
        mechanism: 'DynamicPariMutuel',
        virtualDepth: 100,
        realYesShares: 150,
        realNoShares: 50,
        dpmCollateral: 275,
      })
    );

    expect(isDpmMarket(baseMarket({ mechanism: 'DynamicPariMutuel' }))).toBe(true);
    expect(position.yesDemand).toBeCloseTo(62.5);
    expect(position.noDemand).toBeCloseTo(37.5);
    expect(position.yesQuote).toBeCloseTo(pricingCurveSharePrice(0.625));
    expect(position.noQuote).toBeCloseTo(pricingCurveSharePrice(0.375));
    expect(position.collateral).toBe(275);
  });

  it('prefers indexed DPM bps quotes over derived curve quotes', () => {
    const position = getPricingCurvePosition(
      baseMarket({
        mechanism: 'DynamicPariMutuel',
        probability: 60,
        impliedYesProbabilityBps: 6250,
        marginalYesPriceBps: 5100,
        marginalNoPriceBps: 4900,
      })
    );

    expect(position.yesDemand).toBeCloseTo(62.5);
    expect(position.yesQuote).toBe(0.51);
    expect(position.noQuote).toBe(0.49);
  });

  it('uses implied odds when only one side of the reserve pair is known', () => {
    const partial = baseMarket({ virtualDepth: 100, realNoShares: 45, impliedYesProbabilityBps: 6000 });
    expect(getPricingCurvePosition(partial)).toMatchObject({ yesDemand: 60, noDemand: 40 });
    expect(getPricingCurvePosition({ ...partial, impliedYesProbabilityBps: undefined }).yesDemand).toBeUndefined();
  });

  it('falls back safely for partial or non-DPM curve state', () => {
    expect(isDpmMarket(baseMarket({ mechanism: 'MigratedLegacy', virtualDepth: 100 }))).toBe(false);
    expect(getPricingCurvePosition(undefined)).toEqual({
      yesDemand: undefined,
      noDemand: undefined,
      yesQuote: undefined,
      noQuote: undefined,
      collateral: undefined,
    });

    const position = getPricingCurvePosition(baseMarket({ mechanism: 'DynamicPariMutuel', probability: 70 }));
    expect(position.yesDemand).toBe(70);
    expect(position.yesQuote).toBeCloseTo(pricingCurveSharePrice(0.7));
  });

  it('parses current and legacy market records safely', () => {
    expect(
      parseMarket({
        id: 'market-7',
        marketId: '7',
        conditionId: '4',
        title: 'Will SORA volume grow?',
        category: 'tokenomics',
        oracle: 'SORA Council and Technical Committee',
        closeBlock: '12,000',
        liquidityUSD: '1000',
        volumeUsd: '250',
        priceYes: '0.72',
      })
    ).toMatchObject({
      id: 'market-7',
      chainId: 7,
      conditionId: 4,
      category: 'Crypto',
      oracle: 'SORA On-Chain Governance',
      probability: 72,
      closeBlock: 12000,
    });

    expect(parseMarket({ id: 'bad' })).toBeNull();
  });

  it('parses runtime markets and merges chain-only markets after indexed data', async () => {
    const runtimeStorage = {
      conditions: vi.fn().mockResolvedValue({
        question: 'Will GPT 5.6 ship before the market deadline?',
        oracle: 'SORA Council and Technical Committee',
        resolutionSource: 'Weekly SORA governance resolution batch',
      }),
      conditionDetails: vi.fn().mockResolvedValue({ category: 'AI' }),
      marketDpmCollateral: vi.fn().mockResolvedValue('0'),
      marketPositionTotals: vi.fn().mockResolvedValue({ totalYesShares: '0', totalNoShares: '1000000000000000000' }),
      marketVolume: vi.fn().mockResolvedValue('0'),
      marketCreatorFees: vi.fn().mockResolvedValue('0'),
    };
    const runtimeMarket = await parseRuntimePolkamarktMarket(runtimeStorage, 1, {
      conditionId: 2,
      creator: 'cnCreator',
      closeBlock: '26,590,569',
      status: 'Open',
      mechanism: 'DynamicPariMutuel',
    });

    expect(runtimeMarket).toMatchObject({
      id: '1',
      chainId: 1,
      conditionId: 2,
      category: 'AI',
      oracle: 'SORA On-Chain Governance',
      title: 'Will GPT 5.6 ship before the market deadline?',
      closeBlock: 26590569,
      status: 'Open',
    });
    expect(runtimeMarket?.probability).toBe(49.75);

    const indexedMarket = baseMarket({ id: 'indexed-0', chainId: 0, volume: 5 });
    expect(mergePolkamarktMarkets([indexedMarket], [runtimeMarket as PolkamarktMarket])).toEqual([
      indexedMarket,
      runtimeMarket,
    ]);
    expect(
      mergePolkamarktMarkets([indexedMarket], [{ ...(runtimeMarket as PolkamarktMarket), chainId: 0, id: '0' }])
    ).toMatchObject([{ id: indexedMarket.id, chainId: 0, probability: 49.75 }]);
  });

  it('decodes pending early resolution reports from runtime storage', async () => {
    const runtimeStorage = {
      conditions: vi.fn().mockResolvedValue({
        question: 'Will GPT 5.6 ship before the market deadline?',
        oracle: 'SORA On-Chain Governance',
        resolutionSource: 'Weekly SORA governance resolution batch',
      }),
      conditionDetails: vi.fn().mockResolvedValue({ category: 'AI' }),
      marketDpmCollateral: vi.fn().mockResolvedValue('0'),
      marketPositionTotals: vi.fn().mockResolvedValue({ totalYesShares: '0', totalNoShares: '0' }),
      marketVolume: vi.fn().mockResolvedValue('0'),
      marketCreatorFees: vi.fn().mockResolvedValue('0'),
      earlyResolutionReports: vi.fn().mockResolvedValue({
        reporter: 'cnReporter',
        outcome: 'Yes',
        bond: '100000000000000000000',
        evidence: {
          uri: [104, 116, 116, 112, 115, 58, 47, 47, 111, 112, 101, 110, 97, 105, 46, 99, 111, 109],
          hash: [1, 2, 3],
          atBlock: '321',
        },
      }),
    };

    const runtimeMarket = await parseRuntimePolkamarktMarket(runtimeStorage, 2, {
      conditionId: 2,
      creator: 'cnCreator',
      closeBlock: '26,590,569',
      status: 'Locked',
      mechanism: 'DynamicPariMutuel',
    });

    expect(runtimeMarket).toMatchObject({
      earlyResolutionOutcome: 'YES',
      earlyResolutionReporter: 'cnReporter',
      earlyResolutionBond: 100,
      earlyResolutionEvidenceUri: 'https://openai.com',
      earlyResolutionEvidenceHash: '0x010203',
      earlyResolutionEvidenceBlock: 321,
    });
    expect(getMarketDisplayStatus(runtimeMarket as PolkamarktMarket, 100)).toBe('Early report locked');
    expect(isActiveMarket(runtimeMarket as PolkamarktMarket, 100)).toBe(false);
    expect(
      mergePolkamarktMarkets([baseMarket({ chainId: 2, status: 'Open' })], [runtimeMarket as PolkamarktMarket])
    ).toMatchObject([
      {
        chainId: 2,
        status: 'Locked',
        earlyResolutionOutcome: 'YES',
        earlyResolutionEvidenceUri: 'https://openai.com',
      },
    ]);
  });

  it('appends runtime markets when the indexer has not caught up', async () => {
    indexerRequestMock.mockResolvedValueOnce({
      markets: {
        edges: [
          {
            node: {
              id: 'indexed-0',
              marketId: 0,
              title: 'Indexed market',
              category: 'Crypto',
              liquidityUSD: '100',
              volumeUSD: '10',
              status: 'Open',
            },
          },
        ],
      },
    });

    const api = {
      query: {
        polkamarkt: {
          markets: {
            entries: vi.fn().mockResolvedValue([
              [
                { args: [1] },
                {
                  conditionId: 2,
                  creator: 'cnCreator',
                  closeBlock: 26590569,
                  status: 'Open',
                },
              ],
            ]),
          },
          conditions: vi.fn().mockResolvedValue({
            question: 'Will GPT 5.6 ship before the market deadline?',
            oracle: 'SORA On-Chain Governance',
            resolutionSource: 'Weekly SORA governance resolution batch',
          }),
          conditionDetails: vi.fn().mockResolvedValue({ category: 'AI' }),
          marketDpmCollateral: vi.fn().mockResolvedValue('0'),
          marketPositionTotals: vi.fn().mockResolvedValue({ totalYesShares: '0', totalNoShares: '0' }),
          marketVolume: vi.fn().mockResolvedValue('0'),
          marketCreatorFees: vi.fn().mockResolvedValue('0'),
        },
      },
    };

    await expect(fetchPolkamarktMarkets({ api: api as never })).resolves.toMatchObject([
      { chainId: 0, title: 'Indexed market' },
      { chainId: 1, title: 'Will GPT 5.6 ship before the market deadline?' },
    ]);
    expect(print(indexerRequestMock.mock.calls[0][0])).toContain('orderBy: [ID_DESC]');
  });

  it('keeps the legacy index fallback but never duplicates an authoritative empty runtime read', async () => {
    indexerRequestMock
      .mockResolvedValueOnce({ markets: { edges: [] } })
      .mockResolvedValueOnce({ markets: [baseMarket()] });
    const entries = vi.fn().mockResolvedValue([]);
    const api = { query: { polkamarkt: { markets: { entries } } } };
    await expect(fetchPolkamarktMarkets({ api: api as never, endpoint: 'wss://runtime-a' })).resolves.toMatchObject([
      { title: baseMarket().title },
    ]);
    expect(indexerRequestMock).toHaveBeenCalledTimes(2);
    expect(entries).toHaveBeenCalledOnce();
    expect(readOnlyRuntime).not.toHaveBeenCalled();
  });

  it('still finds unindexed markets if the shared runtime is missing or fails', async () => {
    const endpoint = 'wss://runtime-a';
    indexerRequestMock.mockResolvedValue({ markets: { edges: [] } });
    readOnlyRuntime.mockResolvedValue([baseMarket()]);
    const entries = vi.fn().mockRejectedValue(new Error('disconnected'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      for (const api of [null, { query: {} }, { query: { polkamarkt: { markets: { entries } } } }]) {
        await expect(fetchPolkamarktMarkets({ api: api as never, endpoint })).resolves.toEqual([baseMarket()]);
      }
      expect(readOnlyRuntime).toHaveBeenCalledTimes(3);
      expect(readOnlyRuntime).toHaveBeenCalledWith(endpoint, undefined);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not start another provider when a superseded indexer request finishes', async () => {
    const controller = new AbortController();
    const indexed = Promise.withResolvers<unknown>();
    indexerRequestMock.mockReturnValue(indexed.promise);
    const pending = fetchPolkamarktMarkets({ endpoint: 'wss://runtime-a', signal: controller.signal });
    controller.abort();
    indexed.resolve({ markets: { edges: [] } });
    await expect(pending).resolves.toEqual([]);
    expect(readOnlyRuntime).not.toHaveBeenCalled();
  });

  it('falls back to the legacy market query when the latest indexed schema is unavailable', async () => {
    indexerRequestMock
      .mockRejectedValueOnce(new Error('Cannot query field "dpmCollateral" on type "Market"'))
      .mockResolvedValueOnce({
        markets: {
          edges: [
            {
              node: {
                id: 'legacy-3',
                marketId: 3,
                title: 'Legacy indexed market',
                category: 'Crypto',
                liquidityUSD: '100',
                volumeUSD: '10',
                status: 'Open',
              },
            },
          ],
        },
      });

    await expect(fetchPolkamarktMarkets({ api: null })).resolves.toMatchObject([
      { chainId: 3, title: 'Legacy indexed market' },
    ]);
    expect(indexerRequestMock).toHaveBeenCalledTimes(2);
    expect(print(indexerRequestMock.mock.calls[1][0])).toContain('orderBy: [ID_DESC]');
  });

  it('filters active, finalized, search, category, and account-owned markets', () => {
    const markets = [
      baseMarket({ creator: 'cnAlice' }),
      baseMarket({
        id: '2',
        chainId: 2,
        category: 'Sports',
        status: 'Resolved',
        creator: 'cnBob',
        title: 'Sports result',
      }),
      baseMarket({ id: '3', chainId: 3, closeBlock: 100, creator: 'cnCarol', title: 'Closed by block' }),
      baseMarket({
        id: '4',
        chainId: 4,
        status: 'Open',
        title: 'Stale indexed early report',
        earlyResolutionOutcome: 'YES',
      }),
      baseMarket({
        id: '5',
        chainId: 5,
        status: 'Resolved',
        title: 'Settled result',
        earlyResolutionOutcome: 'YES',
      }),
    ];

    expect(isActiveMarket(markets[0])).toBe(true);
    expect(isActiveMarket(markets[1])).toBe(false);
    expect(isMarketClosedByBlock(markets[2], 100)).toBe(true);
    expect(isActiveMarket(markets[2], 101)).toBe(false);
    expect(isFinalizedMarket(markets[2], 101)).toBe(true);
    expect(getMarketDisplayStatus(markets[2], 101)).toBe('Closed');
    expect(getMarketDisplayStatus(markets[3], 101)).toBe('Early report locked');
    expect(isActiveMarket(markets[3], 101)).toBe(false);
    expect(getMarketDisplayStatus(markets[4], 101)).toBe('Resolved');
    expect(filterMarkets(markets, { status: 'active', currentBlock: 101 })).toEqual([markets[0]]);
    expect(filterMarkets(markets, { status: 'finalized', currentBlock: 101 })).toEqual([
      markets[1],
      markets[2],
      markets[4],
    ]);
    expect(filterMarkets(markets, { status: 'all', category: 'Sports' })).toEqual([markets[1]]);
    expect(filterMarkets(markets, { status: 'all', search: 'ship' })).toEqual([markets[0]]);
    expect(filterMarkets(markets, { status: 'all', search: 'closed', currentBlock: 101 })).toEqual([markets[2]]);
    expect(filterMarkets(markets, { status: 'all', search: 'early report', currentBlock: 101 })).toEqual([markets[3]]);
    expect(filterMarkets(markets, { status: 'all', account: 'cnalice', mineOnly: true })).toEqual([markets[0]]);
  });

  it('recognizes only resolved or cancelled markets as claimable', () => {
    expect(isClaimableMarketStatus('Resolved')).toBe(true);
    expect(isClaimableMarketStatus('cancelled')).toBe(true);
    expect(isClaimableMarketStatus('canceled')).toBe(true);
    expect(isClaimableMarketStatus('Open')).toBe(false);
    expect(isClaimableMarketStatus('Closed')).toBe(false);
  });

  it('validates metadata bytes and close block minimum duration', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-05-31T00:00:00Z'));

      expect(metadataByteLength('market')).toBe(6);
      expect(validateMarketMetadata('short', 'oracle', 'source')).toContain('questionTooShort');
      expect(validateMarketMetadata('Will this question be long enough for the pallet?', 'oracle', 'source')).toEqual(
        []
      );

      const deadline = new Date('2026-05-31T00:01:00Z');
      expect(calculateCloseBlockFromDate(100, deadline)).toBe(7300);
      expect(calculateMinimumCloseBlock(100)).toBe(7300);
      expect(calculateCloseBlockFromBlockInput(100, '200')).toBe(7300);
      expect(calculateCloseBlockFromBlockInput(100, '14,500')).toBe(14500);
    } finally {
      vi.useRealTimers();
    }
  });

  it('formats linked close-block dates for datetime-local controls', () => {
    expect(formatDateTimeLocalInput(new Date(2026, 4, 31, 12, 34, 56))).toBe('2026-05-31T12:34');
    expect(formatDateTimeLocalInput(new Date('invalid'))).toBe('');
  });

  it('formats approximate close-block dates with timezone and no second precision', () => {
    const date = new Date(2026, 4, 31, 12, 34, 56);
    const offsetMinutes = -date.getTimezoneOffset();
    const offsetSign = offsetMinutes >= 0 ? '+' : '-';
    const absoluteOffsetMinutes = Math.abs(offsetMinutes);
    const pad = (value: number): string => String(value).padStart(2, '0');
    const expectedOffset = `UTC${offsetSign}${pad(Math.floor(absoluteOffsetMinutes / 60))}:${pad(
      absoluteOffsetMinutes % 60
    )}`;

    expect(formatApproximateCloseDate(date)).toBe(
      `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(
        date.getMinutes()
      )} ${expectedOffset}`
    );
    expect(formatApproximateCloseDate(date)).not.toMatch(/\d{2}:\d{2}:\d{2}/);
    expect(formatApproximateCloseDate(new Date('invalid'))).toBe('');
  });

  it('uses explicit probability units and preserves sub-percent precision', () => {
    expect(parseProbability('0.51')).toBe(0.51);
    expect(parseProbability('0.51', 'price')).toBe(51);
    expect(parseProbability('5986', 'bps')).toBe(59.86);
    expect(parseProbability('1')).toBe(1);
    expect(parseProbability('1', 'price')).toBe(100);
    expect(parseProbability('0')).toBe(0);
    expect(parseProbability('51')).toBe(51);
    for (const invalid of ['bad', '', ' ', null, undefined, true, [], {}, NaN, Infinity, -1, 101]) {
      expect(parseProbability(invalid)).toBeUndefined();
    }
  });

  it('prefers implied odds and falls back only to valid fields in their declared units', () => {
    expect(parseMarketProbability({ impliedYesProbabilityBps: 5986, probability: 87, priceYes: 0.87 })).toBe(59.86);
    expect(parseMarketProbability({ impliedYesProbabilityBps: 0, probability: 80 })).toBe(0);
    expect(parseMarketProbability({ impliedYesProbabilityBps: 'bad', probability: '0.8', priceYes: 0.6 })).toBe(0.8);
    expect(parseMarketProbability({ impliedNoProbabilityBps: 5800 })).toBe(42);
    expect(parseMarketProbability({ probability: null, priceYes: '0.5986' })).toBeCloseTo(59.86);
    expect(parseMarketProbability({ probability: null, priceYes: null })).toBeUndefined();
    expect(parseMarket({ id: '42', title: 'BTC', probability: 87, impliedYesProbabilityBps: 5986 })?.probability).toBe(
      59.86
    );
    expect(parseMarket({ id: '43', title: 'Senate', probability: '41.83' })?.probability).toBe(41.83);
    expect(
      parseMarket({ id: '43', title: 'Senate', probability: '41.83', impliedYesProbabilityBps: 'bad' })
    ).toMatchObject({ probability: 41.83, impliedYesProbabilityBps: undefined });
    const invalidBps = parseMarket({ id: '42', title: 'BTC', probability: 60, impliedYesProbabilityBps: 12000 });
    expect(invalidBps).toMatchObject({ probability: 60, impliedYesProbabilityBps: undefined });
    expect(getPricingCurvePosition(invalidBps ?? undefined).yesDemand).toBe(60);
  });

  it.each([
    [59.86, '60%', '40%'],
    [41.83, '42%', '58%'],
    [50.5, '51%', '49%'],
    [0.8, '<1%', '>99%'],
    [1, '1%', '99%'],
    [0, '0%', '100%'],
    [undefined, '—', '—'],
  ] as const)('formats complementary odds for %s', (value, yes, no) => {
    expect(formatMarketProbability(value)).toBe(yes);
    expect(formatMarketProbability(value, true)).toBe(no);
  });

  it('parses indexed market history without synthesizing missing snapshots', async () => {
    expect(
      parseMarketHistoryPoint({
        id: 'market-7-BLOCK-10',
        marketId: '7',
        timestamp: '1780229164',
        blockHeight: '10',
        probability: '54',
        priceYes: '0.54',
        priceNo: '0.46',
        liquidityUSD: '250',
        volumeUsd: '30',
        status: 'Open',
      })
    ).toMatchObject({
      id: 'market-7-BLOCK-10',
      marketId: 7,
      blockHeight: 10,
      probability: 54,
      priceYes: 0.54,
      priceNo: 0.46,
      liquidityUSD: 250,
      volumeUSD: 30,
      status: 'Open',
    });

    expect(parseMarketHistoryPoint({ id: 'bad' })).toBeNull();
    expect(parseMarketHistoryPoint({ id: 'low', probability: '0.8', priceYes: '0.008' })?.probability).toBe(0.8);
    expect(parseMarketHistoryPoint({ id: 'one', probability: '1' })?.probability).toBe(1);
    expect(parseMarketHistoryPoint({ id: 'legacy', priceYes: '0.54' })?.probability).toBe(54);
    expect(marketRuntimeId(baseMarket({ id: '42', chainId: undefined }))).toBe(42);

    indexerRequestMock.mockResolvedValueOnce({
      marketSnapshots: {
        edges: [
          {
            node: {
              id: 'market-1-BLOCK-1',
              marketId: 1,
              timestamp: 1780229164,
              probability: 54,
              priceYes: 0.54,
              priceNo: 0.46,
            },
          },
        ],
      },
    });

    await expect(fetchPolkamarktMarketHistory(baseMarket())).resolves.toMatchObject([
      {
        id: 'market-1-BLOCK-1',
        marketId: 1,
        probability: 54,
      },
    ]);
    expect(indexerRequestMock).toHaveBeenCalledWith(expect.anything(), { marketId: 1, limit: 96 });

    indexerRequestMock.mockResolvedValueOnce({ marketSnapshots: { edges: [] } });
    await expect(fetchPolkamarktMarketHistory(baseMarket({ probability: 51 }))).resolves.toEqual([]);
  });

  it('loads the newest history window and returns it in chronological order', async () => {
    indexerRequestMock.mockResolvedValueOnce({
      marketSnapshots: {
        edges: [
          { node: { id: 'recent', timestamp: 20, probability: 59.86 } },
          { node: { id: 'previous', timestamp: 10, probability: 41.83 } },
        ],
      },
    });
    const history = await fetchPolkamarktMarketHistory(baseMarket(), 2);
    expect(history.map((point) => point.id)).toEqual(['previous', 'recent']);
    expect(print(indexerRequestMock.mock.calls[0][0])).toContain('orderBy: [TIMESTAMP_DESC]');
  });
});
