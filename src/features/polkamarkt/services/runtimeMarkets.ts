import { ApiPromise, WsProvider } from '@polkadot/api';

import type { PolkamarktMarket } from '../types';
import type { ApiPromise as ApiPromiseInstance } from '@polkadot/api';

type CodecLike = {
  isSome?: boolean;
  unwrap?: () => unknown;
  toHuman?: () => unknown;
  toJSON?: () => unknown;
  toString?: () => string;
};

type StorageKeyLike = {
  args?: unknown[];
};

type StorageQueryWithEntries = {
  entries: () => Promise<Array<[StorageKeyLike, unknown]>>;
};

type StorageQueryWithArgs = (...params: unknown[]) => Promise<unknown>;

type PolkamarktStorageApi = {
  markets?: StorageQueryWithEntries;
  conditions?: StorageQueryWithArgs;
  conditionDetails?: StorageQueryWithArgs;
  marketDpmCollateral?: StorageQueryWithArgs;
  marketVolume?: StorageQueryWithArgs;
  marketPositionTotals?: StorageQueryWithArgs;
  marketCreatorFees?: StorageQueryWithArgs;
  earlyResolutionReports?: StorageQueryWithArgs;
  early_resolution_reports?: StorageQueryWithArgs;
};

type PolkamarktRpcApi = {
  marketState?: (...params: unknown[]) => Promise<unknown>;
};

const READ_ONLY_RUNTIME_TIMEOUT_MS = 15_000;
const POLKAMARKT_COLLATERAL_DECIMALS = 18;
/** SORA's current DPM seed; used only when neither RPC state nor the runtime constant supplies it. */
const POLKAMARKT_DEFAULT_DPM_VIRTUAL_SHARES = 100n * 10n ** BigInt(POLKAMARKT_COLLATERAL_DECIMALS);
const POLKAMARKT_DEFAULT_ORACLE = 'SORA On-Chain Governance';
const MARKET_CATEGORIES: ReadonlyArray<PolkamarktMarket['category']> = [
  'Politics',
  'Geopolitics',
  'Elections',
  'Crypto',
  'Macro',
  'Finance',
  'Sports',
  'Technology',
  'AI',
  'Science',
  'Climate',
  'Health',
  'Business',
  'Entertainment',
  'Culture',
  'Legal',
  'Other',
];
const MARKET_CATEGORY_ALIASES: Record<string, PolkamarktMarket['category']> = {
  ecosystem: 'Crypto',
  governance: 'Politics',
  grants: 'Business',
  infrastructure: 'Technology',
  liquidity: 'Crypto',
  markets: 'Finance',
  operations: 'Business',
  partnerships: 'Business',
  protocol: 'Crypto',
  research: 'Science',
  security: 'Technology',
  tokenomics: 'Crypto',
  treasury: 'Finance',
};
const GOVERNANCE_ORACLE_ALIASES = new Set([
  'sora council',
  'sora technical committee',
  'sora council and technical committee',
  'sora governance',
  'sora on-chain governance',
]);

const parseString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : undefined;
};

const parseRuntimeNumber = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value).replace(/,/g, ''), 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
};

const normalizeRuntimeMarketCategory = (value: string): PolkamarktMarket['category'] | undefined => {
  const trimmed = value.trim();
  if ((MARKET_CATEGORIES as readonly string[]).includes(trimmed)) return trimmed as PolkamarktMarket['category'];
  return MARKET_CATEGORY_ALIASES[trimmed.toLowerCase()];
};

const normalizeRuntimeMarketOracle = (value?: string): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;

  const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ');
  return GOVERNANCE_ORACLE_ALIASES.has(normalized) ? POLKAMARKT_DEFAULT_ORACLE : trimmed;
};

const unwrapCodecOption = (value: unknown): unknown => {
  const codec = value as CodecLike | null | undefined;
  if (!codec) return null;

  if (typeof codec.isSome === 'boolean') {
    if (!codec.isSome) return null;
    return typeof codec.unwrap === 'function' ? codec.unwrap() : value;
  }

  return value;
};

const codecValue = (value: unknown, preferred: 'json' | 'human' = 'json'): unknown => {
  const unwrapped = unwrapCodecOption(value);
  if (unwrapped === null || unwrapped === undefined) return null;

  const codec = unwrapped as CodecLike;
  const primary = preferred === 'human' ? codec.toHuman : codec.toJSON;
  const secondary = preferred === 'human' ? codec.toJSON : codec.toHuman;

  if (typeof primary === 'function') return primary.call(unwrapped);
  if (typeof secondary === 'function') return secondary.call(unwrapped);

  return unwrapped;
};

const codecRecord = (value: unknown, preferred: 'json' | 'human' = 'json'): Record<string, unknown> => {
  const normalized = codecValue(value, preferred);
  return normalized && typeof normalized === 'object' && !Array.isArray(normalized)
    ? (normalized as Record<string, unknown>)
    : {};
};

const normalizedKey = (value: string): string => value.replace(/_/g, '').toLowerCase();

const recordValue = (record: Record<string, unknown>, ...keys: string[]): unknown => {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];

    const target = normalizedKey(key);
    const actualKey = Object.keys(record).find((candidate) => normalizedKey(candidate) === target);
    if (actualKey && record[actualKey] !== undefined && record[actualKey] !== null) return record[actualKey];
  }

  return undefined;
};

/** Reads unsigned chain amounts without converting their base units to floating point. */
const codecBigInt = (value: unknown): bigint | undefined => {
  const normalized = unwrapCodecOption(value);

  if (typeof normalized === 'bigint') return normalized >= 0n ? normalized : undefined;
  if (typeof normalized === 'number') {
    return Number.isSafeInteger(normalized) && normalized >= 0 ? BigInt(normalized) : undefined;
  }

  if (typeof normalized === 'string') {
    const text = normalized.replace(/,/g, '').trim();
    if (!text) return undefined;
    if (/^0x[0-9a-fA-F]+$/.test(text) || /^\d+$/.test(text)) return BigInt(text);
  }

  if (normalized && typeof normalized === 'object' && 'toString' in normalized) {
    return codecBigInt((normalized as { toString(): string }).toString());
  }

  return undefined;
};

const codecAmountToNumber = (value: unknown): number => {
  const amount = codecBigInt(value);
  if (!amount) return 0;

  const decimals = POLKAMARKT_COLLATERAL_DECIMALS;
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const fraction = amount % scale;

  if (!fraction) return Number(whole);

  const fractionText = fraction.toString().padStart(decimals, '0').replace(/0+$/, '');
  return Number(`${whole.toString()}.${fractionText}`);
};

const bpsToPercent = (value: unknown): number | undefined => {
  const bps = parseRuntimeNumber(value);
  return bps === undefined ? undefined : Math.max(0, Math.min(100, bps / 100));
};

/** Mirrors the runtime's virtual-share-inclusive ratios and integer basis-point floor. */
const dpmProbabilityBps = (
  virtualDepth: bigint,
  realYesShares?: bigint,
  realNoShares?: bigint
): { yes: number; no: number } | undefined => {
  if (realYesShares === undefined || realNoShares === undefined) return undefined;
  const qYes = virtualDepth + realYesShares;
  const qNo = virtualDepth + realNoShares;
  const total = qYes + qNo;
  if (total === 0n) return undefined;

  return {
    yes: Number((qYes * 10_000n) / total),
    no: Number((qNo * 10_000n) / total),
  };
};

const decodeHexText = (value: string): string => {
  const normalized = value.trim();
  if (!/^0x[0-9a-fA-F]*$/.test(normalized) || normalized.length <= 2) return normalized;

  const bytes = new Uint8Array(
    normalized
      .slice(2)
      .match(/.{1,2}/g)
      ?.map((byte) => Number.parseInt(byte, 16)) ?? []
  );

  return new TextDecoder().decode(bytes).split(String.fromCharCode(0)).join('').trim();
};

const metadataText = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const decoded = decodeHexText(value);
  return decoded && !decoded.includes('\uFFFD') ? decoded : undefined;
};

const bytesValueToArray = (value: unknown): number[] => {
  const normalized = unwrapCodecOption(value);
  if (Array.isArray(normalized)) {
    return normalized.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item >= 0 && item <= 255);
  }
  if (normalized instanceof Uint8Array) {
    return Array.from(normalized);
  }
  if (typeof normalized === 'string') {
    const text = normalized.trim();
    if (/^0x[0-9a-fA-F]*$/.test(text)) {
      return (
        text
          .slice(2)
          .match(/.{1,2}/g)
          ?.map((byte) => Number.parseInt(byte, 16)) ?? []
      );
    }
    return Array.from(new TextEncoder().encode(text));
  }
  if (normalized && typeof normalized === 'object' && 'toString' in normalized) {
    return bytesValueToArray(String(normalized));
  }
  return [];
};

const bytesValueToText = (value: unknown): string | undefined => {
  const bytes = bytesValueToArray(value);
  if (!bytes.length) return undefined;
  const decoded = new TextDecoder().decode(new Uint8Array(bytes)).trim();
  return decoded && !decoded.includes('\uFFFD') ? decoded : undefined;
};

const bytesValueToHex = (value: unknown): string | undefined => {
  const bytes = bytesValueToArray(value);
  return bytes.length ? `0x${bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}` : undefined;
};

const runtimeOutcome = (value: unknown): 'YES' | 'NO' => (String(value ?? '').toLowerCase() === 'no' ? 'NO' : 'YES');

const parseEarlyResolutionReport = (
  value: unknown
): Pick<
  PolkamarktMarket,
  | 'earlyResolutionOutcome'
  | 'earlyResolutionReporter'
  | 'earlyResolutionBond'
  | 'earlyResolutionEvidenceUri'
  | 'earlyResolutionEvidenceHash'
  | 'earlyResolutionEvidenceBlock'
> | null => {
  const record = codecRecord(value);
  if (!Object.keys(record).length) return null;

  const evidenceValue = recordValue(record, 'evidence');
  const evidence =
    evidenceValue && typeof evidenceValue === 'object' && !Array.isArray(evidenceValue)
      ? (evidenceValue as Record<string, unknown>)
      : {};

  return {
    earlyResolutionOutcome: runtimeOutcome(recordValue(record, 'outcome')),
    earlyResolutionReporter: parseString(String(recordValue(record, 'reporter') ?? '')),
    earlyResolutionBond: codecAmountToNumber(recordValue(record, 'bond')),
    earlyResolutionEvidenceUri: bytesValueToText(recordValue(evidence, 'uri')),
    earlyResolutionEvidenceHash: bytesValueToHex(recordValue(evidence, 'hash')),
    earlyResolutionEvidenceBlock: parseRuntimeNumber(recordValue(evidence, 'atBlock', 'at_block')),
  };
};

const parseCategory = (value: unknown): PolkamarktMarket['category'] => {
  const category = parseString(value);
  return category ? (normalizeRuntimeMarketCategory(category) ?? 'Other') : 'Other';
};

const marketDescription = (oracle?: string, resolutionSource?: string): string => {
  const sentences = [
    oracle ? `Resolved by ${oracle.replace(/[.\s]+$/, '')}` : undefined,
    resolutionSource ? `Resolution source: ${resolutionSource.replace(/[.\s]+$/, '')}` : undefined,
  ].filter((sentence): sentence is string => Boolean(sentence));

  return sentences.length ? `${sentences.join('. ')}.` : 'Read from live SORA market storage.';
};

const storageKeyNumber = (key: StorageKeyLike): number | undefined => parseRuntimeNumber(key.args?.[0]);

/**
 * Parses one runtime Polkamarkt storage entry into the same market model the indexer returns.
 */
export async function parseRuntimePolkamarktMarket(
  storage: PolkamarktStorageApi,
  marketId: number,
  value: unknown,
  rpc?: PolkamarktRpcApi,
  dpmVirtualShares?: unknown
): Promise<PolkamarktMarket | null> {
  const market = codecRecord(value);
  const conditionId = parseRuntimeNumber(recordValue(market, 'conditionId', 'condition_id'));
  const conditionRecord =
    conditionId === undefined || !storage.conditions ? {} : codecRecord(await storage.conditions(conditionId), 'human');
  const detailsRecord =
    conditionId === undefined || !storage.conditionDetails
      ? {}
      : codecRecord(await storage.conditionDetails(conditionId), 'human');
  let stateRecord: Record<string, unknown> = {};
  if (rpc?.marketState) {
    try {
      stateRecord = codecRecord(await rpc.marketState(marketId));
    } catch {
      stateRecord = {};
    }
  }
  const totalsRecord = storage.marketPositionTotals ? codecRecord(await storage.marketPositionTotals(marketId)) : {};
  const volume = storage.marketVolume ? codecAmountToNumber(await storage.marketVolume(marketId)) : 0;
  const creatorFees = storage.marketCreatorFees
    ? codecAmountToNumber(await storage.marketCreatorFees(marketId))
    : undefined;
  const earlyReportQuery = storage.earlyResolutionReports ?? storage.early_resolution_reports;
  const earlyReport = earlyReportQuery ? parseEarlyResolutionReport(await earlyReportQuery(marketId)) : null;

  const title = metadataText(recordValue(conditionRecord, 'question'));
  if (!title) return null;

  const oracle = normalizeRuntimeMarketOracle(metadataText(recordValue(conditionRecord, 'oracle')));
  const resolutionSource = metadataText(recordValue(conditionRecord, 'resolutionSource', 'resolution_source'));
  const mechanism = parseString(recordValue(stateRecord, 'mechanism')) ?? parseString(recordValue(market, 'mechanism'));
  const realYesShares =
    codecBigInt(recordValue(stateRecord, 'realYesShares', 'real_yes_shares')) ??
    codecBigInt(recordValue(totalsRecord, 'totalYesShares', 'total_yes_shares'));
  const realNoShares =
    codecBigInt(recordValue(stateRecord, 'realNoShares', 'real_no_shares')) ??
    codecBigInt(recordValue(totalsRecord, 'totalNoShares', 'total_no_shares'));
  const virtualDepth =
    codecBigInt(recordValue(stateRecord, 'virtualDepth', 'virtual_depth')) ??
    (mechanism === 'DynamicPariMutuel'
      ? (codecBigInt(dpmVirtualShares) ?? POLKAMARKT_DEFAULT_DPM_VIRTUAL_SHARES)
      : undefined);
  const dpmCollateral =
    codecBigInt(recordValue(stateRecord, 'dpmCollateral', 'dpm_collateral')) ??
    (storage.marketDpmCollateral ? codecBigInt(await storage.marketDpmCollateral(marketId)) : undefined);
  const fallbackProbability =
    mechanism === 'DynamicPariMutuel' && virtualDepth !== undefined
      ? dpmProbabilityBps(virtualDepth, realYesShares, realNoShares)
      : undefined;
  const impliedYesProbabilityBps =
    parseRuntimeNumber(recordValue(stateRecord, 'impliedYesProbabilityBps')) ?? fallbackProbability?.yes;
  const impliedNoProbabilityBps =
    parseRuntimeNumber(recordValue(stateRecord, 'impliedNoProbabilityBps')) ?? fallbackProbability?.no;

  return {
    id: String(marketId),
    chainId: marketId,
    conditionId,
    creator: parseString(recordValue(market, 'creator')),
    title,
    category: parseCategory(recordValue(detailsRecord, 'category')),
    description: marketDescription(oracle, resolutionSource),
    oracle,
    resolutionSource,
    closeBlock: parseRuntimeNumber(recordValue(market, 'closeBlock', 'close_block')),
    liquidity: codecAmountToNumber(dpmCollateral),
    volume,
    probability: bpsToPercent(impliedYesProbabilityBps),
    trending: false,
    status: parseString(recordValue(market, 'status')),
    mechanism,
    virtualDepth: virtualDepth === undefined ? undefined : codecAmountToNumber(virtualDepth),
    dpmCollateral: dpmCollateral === undefined ? undefined : codecAmountToNumber(dpmCollateral),
    realYesShares: realYesShares === undefined ? undefined : codecAmountToNumber(realYesShares),
    realNoShares: realNoShares === undefined ? undefined : codecAmountToNumber(realNoShares),
    marginalYesPriceBps: parseRuntimeNumber(recordValue(stateRecord, 'marginalYesPriceBps')) ?? undefined,
    marginalNoPriceBps: parseRuntimeNumber(recordValue(stateRecord, 'marginalNoPriceBps')) ?? undefined,
    impliedYesProbabilityBps,
    impliedNoProbabilityBps,
    creatorFees,
    ...(earlyReport ?? {}),
  };
}

/**
 * Reads Polkamarkt markets directly from the connected SORA runtime.
 */
export async function fetchRuntimePolkamarktMarkets(api?: ApiPromiseInstance | null): Promise<PolkamarktMarket[]> {
  if (!api) return [];
  const storage = api?.query?.polkamarkt as unknown as PolkamarktStorageApi | undefined;
  // Custom RPCs are optional and absent from the standard Polkadot RPC declaration.
  const rpc = (api.rpc as typeof api.rpc & { polkamarkt?: PolkamarktRpcApi })?.polkamarkt;
  const dpmVirtualShares = api?.consts?.polkamarkt?.dpmVirtualShares;
  if (!storage?.markets?.entries) throw new Error('Polkamarkt runtime storage is unavailable.');

  const entries = await storage.markets.entries();
  const parsed = await Promise.all(
    entries.map(([key, value]) => {
      const marketId = storageKeyNumber(key);
      return marketId === undefined
        ? Promise.resolve(null)
        : parseRuntimePolkamarktMarket(storage, marketId, value, rpc, dpmVirtualShares);
    })
  );

  return parsed.filter((market): market is PolkamarktMarket => Boolean(market));
}

/**
 * Bound both setup and storage reads on a temporary SORA connection. Retain the API from construction
 * so even a node switch during initialization releases it. Never disconnect the app's shared API.
 */
export async function fetchReadOnlyRuntimePolkamarktMarkets(
  endpoint?: string,
  signal?: AbortSignal
): Promise<PolkamarktMarket[]> {
  if (!endpoint || signal?.aborted) return [];

  const provider = new WsProvider(endpoint);
  let api: ApiPromiseInstance | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  const stopped = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error('Polkamarkt runtime request cancelled.'));
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(
      () => reject(new Error('Timed out loading runtime Polkamarkt markets.')),
      READ_ONLY_RUNTIME_TIMEOUT_MS
    );
  });

  try {
    api = new ApiPromise({ provider, noInitWarn: true });
    await Promise.race([api.isReadyOrError, stopped]);
    return await Promise.race([fetchRuntimePolkamarktMarkets(api), stopped]);
  } finally {
    clearTimeout(timer);
    if (cancel) signal?.removeEventListener('abort', cancel);
    await api?.disconnect().catch(() => undefined);
    await provider.disconnect().catch(() => undefined);
  }
}

const marketRuntimeKey = (market: PolkamarktMarket): string | undefined =>
  market.chainId === undefined ? undefined : String(market.chainId);

const earlyReportPatch = (
  market: PolkamarktMarket
): Pick<
  PolkamarktMarket,
  | 'earlyResolutionOutcome'
  | 'earlyResolutionReporter'
  | 'earlyResolutionBond'
  | 'earlyResolutionEvidenceUri'
  | 'earlyResolutionEvidenceHash'
  | 'earlyResolutionEvidenceBlock'
  | 'status'
> => ({
  earlyResolutionOutcome: market.earlyResolutionOutcome,
  earlyResolutionReporter: market.earlyResolutionReporter,
  earlyResolutionBond: market.earlyResolutionBond,
  earlyResolutionEvidenceUri: market.earlyResolutionEvidenceUri,
  earlyResolutionEvidenceHash: market.earlyResolutionEvidenceHash,
  earlyResolutionEvidenceBlock: market.earlyResolutionEvidenceBlock,
  status: market.earlyResolutionOutcome ? market.status : undefined,
});

/**
 * Refreshes indexed quotes from chain state while preserving indexed identity and descriptive metadata.
 * Quote snapshots replace stale basis-point fields together; absent runtime quotes retain indexed prices.
 * Markets that are not indexed yet are appended from runtime storage.
 */
export function mergePolkamarktMarkets(
  indexedMarkets: PolkamarktMarket[],
  runtimeMarkets: PolkamarktMarket[]
): PolkamarktMarket[] {
  if (!runtimeMarkets.length) return indexedMarkets;

  const runtimeById = new Map<string, PolkamarktMarket>();
  runtimeMarkets.forEach((market) => {
    const runtimeKey = marketRuntimeKey(market);
    if (runtimeKey) runtimeById.set(runtimeKey, market);
  });
  const enrichedIndexedMarkets = indexedMarkets.map((market) => {
    const runtimeMarket = runtimeById.get(marketRuntimeKey(market) ?? '');
    if (!runtimeMarket) return market;

    const probability = bpsToPercent(runtimeMarket.impliedYesProbabilityBps) ?? runtimeMarket.probability;
    const quotePatch: Partial<PolkamarktMarket> =
      probability === undefined
        ? {}
        : {
            probability,
            virtualDepth: runtimeMarket.virtualDepth,
            dpmCollateral: runtimeMarket.dpmCollateral,
            realYesShares: runtimeMarket.realYesShares,
            realNoShares: runtimeMarket.realNoShares,
            marginalYesPriceBps: runtimeMarket.marginalYesPriceBps,
            marginalNoPriceBps: runtimeMarket.marginalNoPriceBps,
            impliedYesProbabilityBps: runtimeMarket.impliedYesProbabilityBps,
            impliedNoProbabilityBps: runtimeMarket.impliedNoProbabilityBps,
          };

    return {
      ...market,
      closeBlock: runtimeMarket.closeBlock ?? market.closeBlock,
      liquidity: runtimeMarket.liquidity,
      volume: runtimeMarket.volume,
      status: runtimeMarket.status ?? market.status,
      mechanism: runtimeMarket.mechanism ?? market.mechanism,
      creatorFees: runtimeMarket.creatorFees ?? market.creatorFees,
      ...quotePatch,
      ...(runtimeMarket.earlyResolutionOutcome ? earlyReportPatch(runtimeMarket) : {}),
    };
  });
  const indexedRuntimeIds = new Set(indexedMarkets.map(marketRuntimeKey).filter((id): id is string => Boolean(id)));
  const indexedIds = new Set(indexedMarkets.map((market) => market.id));
  const runtimeOnlyMarkets = runtimeMarkets.filter((market) => {
    const runtimeKey = marketRuntimeKey(market);
    return (runtimeKey === undefined || !indexedRuntimeIds.has(runtimeKey)) && !indexedIds.has(market.id);
  });

  return [...enrichedIndexedMarkets, ...runtimeOnlyMarkets].sort((left, right) => {
    if (left.volume !== right.volume) return right.volume - left.volume;
    return (right.chainId ?? -1) - (left.chainId ?? -1);
  });
}
