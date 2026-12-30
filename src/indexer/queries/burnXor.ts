import { requireEntitlements } from './capabilities';
import { FPNumber } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { hexToString, isHex, u8aToHex } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';
import { api } from '@/lib/soraneo-wallet/src/api';
import { getCurrentIndexer, type PolkaswapIndexer } from '@/lib/soraneo-wallet/src/services/indexer';
import { gql } from '@urql/core';
import { parseSoraNexusXorBurnRemark } from '@/utils/soraNexusAccount';
import { parseTonswapXorBurnRemark } from '@/features/misc/lib/tonswapBurn';
import { isExcludedXorBurnAddress } from '@/features/misc/lib/burnEligibility';

export { isExcludedXorBurnAddress } from '@/features/misc/lib/burnEligibility';

import type {
  CallArgs,
  ConnectionQueryResponse,
  HistoryElement,
  HistoryElementAssetBurn,
  HistoryElementBatchCall,
} from '@/lib/soraneo-wallet/src/services/indexer/types';

export type XorBurn = {
  receiptId?: string;
  blockHash?: string;
  eventIndex?: number;
  originalAddress?: string;
  claimOwner?: string;
  recoveryPolicyHash?: string;
  claimStatus?: 'reserved' | 'recipient-confirmation-required' | 'extinguished';
  address: string;
  amount: FPNumber;
  blockHeight: number;
  nexusRecipient?: string;
  campaign?: 'tonswap';
  extrinsicIndex?: number;
  txHash?: string;
};

type XorBurnEntity = {
  receiptId?: string;
  blockHash?: string;
  eventIndex?: number;
  originalAddress?: string;
  claimOwner?: string;
  recoveryPolicyHash?: string;
  claimStatus?: 'reserved' | 'recipient-confirmation-required' | 'extinguished';
  id?: string;
  address?: string;
  amount?: string;
  assetId?: string;
  blockHeight?: number | string;
  nexusRecipient?: string;
  campaign?: 'tonswap';
  extrinsicIndex?: number;
  txHash?: string;
};

type ApiEventRecord = {
  phase?: {
    isApplyExtrinsic?: boolean;
    asApplyExtrinsic?: { toNumber?: () => number; toString: () => string } | number;
  };
  event: {
    section: string;
    method: string;
    data: Array<{ toString: () => string; toJSON?: () => unknown; code?: { toString: () => string } }>;
  };
};

type SignedBlock = {
  block?: {
    extrinsics?: Array<{
      hash?: { toString: () => string };
      method?: SignedExtrinsicMethod;
    }>;
  };
};

type SignedExtrinsicMethod = {
  args?: unknown[];
  method?: string;
  section?: string;
};

type SignedExtrinsicCall = {
  args?: unknown[];
  method?: string;
  section?: string;
};

type BurnData = {
  data: HistoryElementAssetBurn;
  isCodecAmount: boolean;
};

type AssetIdLike = {
  toString?: () => string;
  toJSON?: () => unknown;
  code?: { toString: () => string };
};

type OnChainBurnEventData = {
  address: string;
  amount: string;
  extrinsicIndex: number | null;
};

type AccountOnChainBurnCache = {
  start: number;
  end: number;
  burns: XorBurn[];
  promise: Nullable<Promise<void>>;
};

type LegacyHintExtrinsic = {
  block?: number | string;
  extrinsic_index?: number | string;
  hash?: string;
  signer?: string;
  success?: number | boolean;
};

type ChainApiShape = {
  isConnected?: boolean;
  rpc?: {
    chain?: {
      getBlock?: unknown;
      getBlockHash?: unknown;
    };
  };
  query?: {
    system?: {
      events?: {
        at?: unknown;
      };
    };
  };
};

const SORA_XOR_BURN_START_BLOCK = 25_043_003;
const LEGACY_HINT_RPC_CONCURRENCY = 12;
const ON_CHAIN_SCAN_CHUNK_SIZE = 250;
const ON_CHAIN_SCAN_SYNC_BLOCK_LIMIT = ON_CHAIN_SCAN_CHUNK_SIZE;
const ACCOUNT_ON_CHAIN_SCAN_SYNC_BLOCK_LIMIT = 1_000;
const MIN_NORMALIZABLE_ADDRESS_LENGTH = 32;

const onChainBurnCache = {
  start: 0,
  end: 0,
  burns: [] as XorBurn[],
};
const accountOnChainBurnCaches: Record<string, AccountOnChainBurnCache> = {};

let onChainScanPromise: Nullable<Promise<void>> = null;

/**
 * Clears in-memory burn caches so isolated callers can force fresh indexer and RPC reads.
 */
export function clearBurnXorQueryCaches(): void {
  onChainBurnCache.start = 0;
  onChainBurnCache.end = 0;
  onChainBurnCache.burns = [];
  onChainScanPromise = null;

  for (const key of Object.keys(accountOnChainBurnCaches)) {
    delete accountOnChainBurnCaches[key];
  }
}

const dataBeforePolkaswapIndexing: XorBurn[] = [
  // https://sora.subscan.io/extrinsic/0xa072a5c6c0d847cef807e57c303fd60fdde67d8e10b1c080de428ba15b78bdb6
  {
    address: 'cnV21a8zn14wUTuxUK6wy5Fmus8PXaGrsBUchz33MqavYqxHE',
    amount: FPNumber.fromCodecValue('2000000000000000000000000'),
    blockHeight: 14496081,
    txHash: '0xa072a5c6c0d847cef807e57c303fd60fdde67d8e10b1c080de428ba15b78bdb6',
  },
  // https://sora.subscan.io/extrinsic/0x2727e182d531ad890f9937beded0527d4a6d68018977b484658391fdd1e80880
  {
    address: 'cnXES5tPEMkhLmhG57v55aYW4x1DtqHFM9Ft8rBcLNyHHFVSm',
    amount: FPNumber.fromCodecValue('1000000000000000000000000'),
    blockHeight: 14488966,
    txHash: '0x2727e182d531ad890f9937beded0527d4a6d68018977b484658391fdd1e80880',
  },
  // https://sora.subscan.io/extrinsic/0xb90cb95d71bc43d7c4212b1aa7b97b199436e706cd6ff1a73a9cd81ed8842df9
  {
    address: 'cnTkiF9YpNT8uzwQvJFJHf7Vr3KtFppF2VGxE22C1MTMbHEmN',
    amount: FPNumber.fromCodecValue('25000000000000000000000000'),
    blockHeight: 14482098,
    txHash: '0xb90cb95d71bc43d7c4212b1aa7b97b199436e706cd6ff1a73a9cd81ed8842df9',
  },
  // https://sora.subscan.io/extrinsic/0x2db91f8192e84d38956f4335acc3e98a6085be5d3d1ec645e3588854ac6970a0
  {
    address: 'cnRdTJwjwpn67KgnWGcbBJpMipryNNos15NEFWV4sEfSnNnM6',
    amount: FPNumber.fromCodecValue('4000000000000000000000000'),
    blockHeight: 14473177,
    txHash: '0x2db91f8192e84d38956f4335acc3e98a6085be5d3d1ec645e3588854ac6970a0',
  },
  // https://sora.subscan.io/extrinsic/0x6290185892566e17fdc70e29ac0227819d67e9ac85da6981c2036724ffa15dcd
  {
    address: 'cnW4cSTA6CB3zDw2kLknDwZRqPPwPDdFURN2nhHVg8C2SnrNX',
    amount: FPNumber.fromCodecValue('1000000000000000000000000'),
    blockHeight: 14471099,
    txHash: '0x6290185892566e17fdc70e29ac0227819d67e9ac85da6981c2036724ffa15dcd',
  },
  // https://sora.subscan.io/extrinsic/0x580f85275b21e43a2923d4a0e3af9d92832bb8f63c2a9f0b2fa17dd9e97d1533
  {
    address: 'cnTmBrrR4CFs3GDA1DjWhAMsXXAJQJwUCkFtbsRsXhXJWTB3J',
    amount: FPNumber.fromCodecValue('1000000000000000000000000'),
    blockHeight: 14467209,
    txHash: '0x580f85275b21e43a2923d4a0e3af9d92832bb8f63c2a9f0b2fa17dd9e97d1533',
  },
  // https://sora.subscan.io/extrinsic/0x733da9635badd2692ff9c76b4ad761e7460fd88b72f04edb5f7e844dc6ce188e
  {
    address: 'cnTYLL7UNk9tak7gRZnZXxfor5UvMSEebBUsSLwwhyZvDdKWB',
    amount: FPNumber.fromCodecValue('1500000000000000000000000'),
    blockHeight: 14467173,
    txHash: '0x733da9635badd2692ff9c76b4ad761e7460fd88b72f04edb5f7e844dc6ce188e',
  },
  // https://sora.subscan.io/extrinsic/0xc51f24899e5d89765647bef5663a58db873bffbd4af26b9a6e39787e762bbeb7
  {
    address: 'cnVA8S2CNn2h4CjW2vTnqnSRqEL4P2ShvPWYA46TYEdTtao3S',
    amount: FPNumber.fromCodecValue('1000000000000000000000000'),
    blockHeight: 14467085,
    txHash: '0xc51f24899e5d89765647bef5663a58db873bffbd4af26b9a6e39787e762bbeb7',
  },
  // https://sora.subscan.io/extrinsic/0xa0fd341cbdb2c6de2873dd3edb2e59a5fbb3e6cdcd056a2f4f8f3ba4663cf68f
  {
    address: 'cnTdA96vs4okPqpfSaPwSCPunkEn6AYTLek6rBvP9LbXbinAh',
    amount: FPNumber.fromCodecValue('10000000000000000000000000'),
    blockHeight: 14466510,
    txHash: '0xa0fd341cbdb2c6de2873dd3edb2e59a5fbb3e6cdcd056a2f4f8f3ba4663cf68f',
  },
  // https://sora.subscan.io/extrinsic/0xf1caed8923c9412f682a0181073358c1d0559219831693d9bf37ef6c77f33b6c
  {
    address: 'cnV5d93J89p5kC4dRqF5WWtDNCk1XZ3HQo9dEhGUxBQnohxEB',
    amount: FPNumber.fromCodecValue('1500000000000000000000000'),
    blockHeight: 14465935,
    txHash: '0xf1caed8923c9412f682a0181073358c1d0559219831693d9bf37ef6c77f33b6c',
  },
  // https://sora.subscan.io/extrinsic/0xc3319a9bfd7ea92d19b2910d16df189f8cbd81aa7809e8febc2c10a376996ec9
  {
    address: 'cnV5d93J89p5kC4dRqF5WWtDNCk1XZ3HQo9dEhGUxBQnohxEB',
    amount: FPNumber.fromCodecValue('10000000000000000000000000'),
    blockHeight: 14464669,
    txHash: '0xc3319a9bfd7ea92d19b2910d16df189f8cbd81aa7809e8febc2c10a376996ec9',
  },
  // https://sora.subscan.io/extrinsic/0x626147716deb3059bfb4d0f3f564cb8d336e7d99dbf1d6a99125d852cb449046
  {
    address: 'cnTkiF9YpNT8uzwQvJFJHf7Vr3KtFppF2VGxE22C1MTMbHEmN',
    amount: FPNumber.fromCodecValue('1000000000000000000000000'),
    blockHeight: 14464111,
    txHash: '0x626147716deb3059bfb4d0f3f564cb8d336e7d99dbf1d6a99125d852cb449046',
  },
];

const graphqlString = (value: string): string => JSON.stringify(value);

const getPolkaswapCompactXorBurnQuery = () => gql<ConnectionQueryResponse<XorBurnEntity>>`
  query XorBurnsQuery($after: Cursor = "", $first: Int = 100) {
    data: xorBurns(first: $first, after: $after, orderBy: [ID_ASC]) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          address
          amount
          assetId
          blockHeight
          nexusRecipient
          receiptId
          blockHash
          eventIndex
          originalAddress
          claimOwner
          recoveryPolicyHash
          claimStatus
          campaign
          extrinsicIndex
          txHash
        }
      }
    }
  }
`;

const getPolkaswapHistoryXorBurnQuery = (address?: string) => gql<ConnectionQueryResponse<HistoryElement>>`
  query XorBurnQuery($start: Int = 0, $end: Int = 0, $after: Cursor = "", $first: Int = 1000) {
    data: historyElements(
      first: $first
      after: $after
      filter: {
        and: [
          { blockHeight: { greaterThanOrEqualTo: $start } }
          { blockHeight: { lessThanOrEqualTo: $end } }
          ${address ? `{ address: { equalTo: ${graphqlString(address)} } }` : ''}
          { dataAssets: { contains: ["${XOR.address}"] } }
          {
            or: [
              {
                and: [
                  { module: { equalTo: "assets" } }
                  { method: { equalTo: "burn" } }
                ]
              }
              {
                and: [
                  { module: { equalTo: "utility" } }
                  { method: { equalTo: "batchAll" } }
                  { callNames: { contains: ["assets.burn"] } }
                ]
              }
              {
                and: [
                  { module: { equalTo: "utility" } }
                  { method: { equalTo: "batch" } }
                  { callNames: { contains: ["assets.burn"] } }
                ]
              }
            ]
          }
        ]
      }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          address
          data
          blockHeight
          module
          method
          calls {
            nodes {
              module
              method
              data
            }
          }
        }
      }
    }
  }
`;

const getCalls = (item: HistoryElement): HistoryElementBatchCall[] => {
  const calls = item.calls as HistoryElement['calls'] | { nodes?: HistoryElementBatchCall[] } | undefined;

  if (Array.isArray(calls)) return calls;
  return calls?.nodes ?? [];
};

const getCallDataArgs = (data: HistoryElementBatchCall['data']): CallArgs => {
  if (data && typeof data === 'object' && 'args' in data) {
    return data.args as CallArgs;
  }

  return data as CallArgs;
};

const getBurnData = (item: HistoryElement): Nullable<BurnData> => {
  if (item.module === 'assets' && item.method === 'burn') {
    return { data: item.data as HistoryElementAssetBurn, isCodecAmount: false };
  }

  const burnCall = getCalls(item).find((call) => call.module === 'assets' && call.method === 'burn');
  return burnCall ? { data: getCallDataArgs(burnCall.data) as HistoryElementAssetBurn, isCodecAmount: true } : null;
};

const getAssetIdString = (value: unknown): string => {
  if (!value) return '';
  if (typeof value === 'string') return value;

  const assetId = value as AssetIdLike;
  const code = assetId.code?.toString();

  if (code) return code;

  const json = assetId.toJSON?.();

  if (typeof json === 'string') return json;
  if (json && typeof json === 'object' && 'code' in json) return String((json as { code?: unknown }).code ?? '');

  const stringValue = assetId.toString?.() ?? '';

  try {
    const parsed = JSON.parse(stringValue) as { code?: unknown };
    if (parsed?.code) return String(parsed.code);
  } catch {
    // Non-JSON codec strings are already the canonical asset id.
  }

  return stringValue;
};

const getCallArgString = (args: CallArgs, key: string): string => {
  const value = args[key];
  const rawValue = Array.isArray(value) ? value[0] : value;

  return rawValue === undefined || rawValue === null ? '' : String(rawValue);
};

const decodeRemarkText = (value: unknown): string => {
  const rawValue =
    typeof value === 'string' ? value : ((value as { toString?: () => string } | undefined)?.toString?.() ?? '');

  if (!rawValue) return '';

  try {
    return isHex(rawValue) ? hexToString(rawValue) : rawValue;
  } catch {
    return rawValue;
  }
};

const getBurnAssetId = (data: HistoryElementAssetBurn): string => {
  return getAssetIdString(data.assetId ?? (data as HistoryElementAssetBurn & { asset_id?: string })?.asset_id);
};

const isXorBurnCall = (call: Nullable<HistoryElementBatchCall>): boolean => {
  if (!call || call.module !== 'assets' || call.method !== 'burn') return false;

  const data = getCallDataArgs(call.data) as HistoryElementAssetBurn;
  return getBurnAssetId(data) === XOR.address;
};

const getBatchAllNexusRecipient = (item: HistoryElement): string | undefined => {
  if (item.module !== 'utility' || item.method !== 'batchAll') return undefined;

  const calls = getCalls(item);
  const [burnCall, remarkCall] = calls;

  if (
    calls.length !== 2 ||
    !isXorBurnCall(burnCall) ||
    remarkCall?.module !== 'system' ||
    remarkCall.method !== 'remark'
  ) {
    return undefined;
  }

  const remarkArgs = getCallDataArgs(remarkCall.data);
  const remark = parseSoraNexusXorBurnRemark(decodeRemarkText(getCallArgString(remarkArgs, 'remark')));

  return remark?.recipient;
};

/** Recognizes the separate TS campaign only in the exact atomic two-call burn shape. */
const getBatchAllCampaign = (item: HistoryElement): 'tonswap' | undefined => {
  if (item.module !== 'utility' || item.method !== 'batchAll') return undefined;
  const calls = getCalls(item);
  const [burnCall, remarkCall] = calls;
  if (
    calls.length !== 2 ||
    !isXorBurnCall(burnCall) ||
    remarkCall?.module !== 'system' ||
    remarkCall.method !== 'remark'
  ) {
    return undefined;
  }
  const text = decodeRemarkText(getCallArgString(getCallDataArgs(remarkCall.data), 'remark'));
  return parseTonswapXorBurnRemark(text) ? 'tonswap' : undefined;
};

const parse = (item: HistoryElement): Nullable<XorBurn> => {
  const burn = getBurnData(item);
  const data = burn?.data;
  const assetId = data ? getBurnAssetId(data) : '';

  if (!burn || !data?.amount || assetId !== XOR.address) return null;

  return {
    address: item.address,
    amount: burn.isCodecAmount ? FPNumber.fromCodecValue(data.amount, XOR.decimals) : new FPNumber(data.amount),
    blockHeight: +item.blockHeight,
    nexusRecipient: getBatchAllNexusRecipient(item),
    campaign: getBatchAllCampaign(item),
    txHash: item.id,
  };
};

const parseCompactXorBurn = (item: XorBurnEntity): Nullable<XorBurn> => {
  if (!item.address || !item.amount || (item.assetId && item.assetId !== XOR.address)) return null;

  const blockHeight = Number(item.blockHeight);
  if (!Number.isFinite(blockHeight)) return null;

  if (
    item.recoveryPolicyHash &&
    (!/^0x[0-9a-f]{64}$/.test(item.recoveryPolicyHash) ||
      !item.blockHash ||
      !/^0x[0-9a-f]{64}$/.test(item.blockHash) ||
      !Number.isSafeInteger(item.eventIndex) ||
      Number(item.eventIndex) < 0 ||
      item.receiptId !== `${item.blockHash}:${item.eventIndex}` ||
      !item.claimOwner ||
      !['reserved', 'recipient-confirmation-required', 'extinguished'].includes(item.claimStatus ?? ''))
  ) {
    throw new Error('Invalid recovery burn ownership evidence');
  }
  return {
    receiptId: item.receiptId,
    blockHash: item.blockHash,
    eventIndex: item.eventIndex,
    originalAddress: item.originalAddress,
    claimOwner: item.claimOwner,
    recoveryPolicyHash: item.recoveryPolicyHash,
    claimStatus: item.claimStatus,
    address: item.address,
    amount: new FPNumber(item.amount),
    blockHeight,
    nexusRecipient: item.nexusRecipient,
    campaign: item.campaign === 'tonswap' ? 'tonswap' : undefined,
    extrinsicIndex: item.extrinsicIndex,
    txHash: item.txHash || item.id,
  };
};

const getChainApi = () => {
  try {
    return api.connection?.api ?? null;
  } catch {
    return null;
  }
};

const isChainApiReady = (chainApi: NonNullable<ReturnType<typeof getChainApi>>): boolean => {
  const candidate = chainApi as ChainApiShape;

  return (
    candidate.isConnected !== false &&
    typeof candidate.rpc?.chain?.getBlockHash === 'function' &&
    typeof candidate.rpc?.chain?.getBlock === 'function' &&
    typeof candidate.query?.system?.events?.at === 'function'
  );
};

const getBlockRange = (start: number, end: number): number[] => {
  if (end < start) return [];
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
};

const getReverseBlockRange = (start: number, end: number): number[] => {
  if (end < start) return [];
  return Array.from({ length: end - start + 1 }, (_, index) => end - index);
};

const normalizeAddress = (address: string): string => {
  if (address.length < MIN_NORMALIZABLE_ADDRESS_LENGTH) return address;

  try {
    const decoded = decodeAddress(address);
    return decoded.length === 32 ? u8aToHex(decoded) : address;
  } catch {
    return address;
  }
};

const isSameAddress = (left: string, right: string): boolean => {
  return left === right || normalizeAddress(left) === normalizeAddress(right);
};

const filterEligibleBurns = (items: XorBurn[]): XorBurn[] => {
  return items.filter((item) => !isExcludedXorBurnAddress(item.address));
};

const isBurnInRange = (item: XorBurn, start: number, end: number): boolean => {
  return item.blockHeight >= start && item.blockHeight <= end;
};

const isAccountBurn = (item: XorBurn, accountId?: string): boolean => {
  return !accountId || isSameAddress(item.claimOwner ?? item.address, accountId);
};

const getEventExtrinsicIndex = (eventRecord: ApiEventRecord): number | null => {
  const { phase } = eventRecord;
  if (!phase?.isApplyExtrinsic || phase.asApplyExtrinsic === undefined) return null;

  if (typeof phase.asApplyExtrinsic === 'number') return phase.asApplyExtrinsic;

  const value = phase.asApplyExtrinsic;
  const numericValue = typeof value.toNumber === 'function' ? value.toNumber() : Number(value.toString());
  return Number.isFinite(numericValue) ? numericValue : null;
};

const getBlockExtrinsicHashes = (signedBlock: SignedBlock): string[] => {
  return signedBlock.block?.extrinsics?.map((extrinsic) => extrinsic.hash?.toString() ?? '') ?? [];
};

const getIterableCalls = (value: unknown): SignedExtrinsicCall[] => {
  if (!value) return [];
  if (Array.isArray(value)) return value as SignedExtrinsicCall[];

  const calls: SignedExtrinsicCall[] = [];
  const forEach = (value as { forEach?: (callback: (call: SignedExtrinsicCall) => void) => void }).forEach;

  if (typeof forEach === 'function') {
    forEach.call(value, (call) => calls.push(call));
    return calls;
  }

  try {
    return Array.from(value as Iterable<SignedExtrinsicCall>);
  } catch {
    return [];
  }
};

const isSignedXorBurnCall = (call: Nullable<SignedExtrinsicCall>): boolean => {
  if (!call || call.section !== 'assets' || call.method !== 'burn') return false;

  return getAssetIdString(call.args?.[0]) === XOR.address;
};

const getSignedExtrinsicNexusRecipient = (method: Nullable<SignedExtrinsicMethod>): string | undefined => {
  if (!method || method.section !== 'utility' || method.method !== 'batchAll') return undefined;

  const calls = getIterableCalls(method.args?.[0]);
  const [burnCall, remarkCall] = calls;

  if (
    calls.length !== 2 ||
    !isSignedXorBurnCall(burnCall) ||
    remarkCall?.section !== 'system' ||
    remarkCall.method !== 'remark'
  ) {
    return undefined;
  }

  const remark = parseSoraNexusXorBurnRemark(decodeRemarkText(remarkCall.args?.[0]));

  return remark?.recipient;
};

/** Reads campaign identity from signed extrinsic contents, never from recipient absence. */
const getBlockExtrinsicCampaigns = (signedBlock: SignedBlock): Array<'tonswap' | undefined> => {
  return (
    signedBlock.block?.extrinsics?.map(({ method }) => {
      if (method?.section !== 'utility' || method.method !== 'batchAll') return undefined;
      const calls = getIterableCalls(method.args?.[0]);
      const [burn, remark] = calls;
      if (
        calls.length !== 2 ||
        !isSignedXorBurnCall(burn) ||
        remark?.section !== 'system' ||
        remark.method !== 'remark'
      ) {
        return undefined;
      }
      return parseTonswapXorBurnRemark(decodeRemarkText(remark.args?.[0])) ? 'tonswap' : undefined;
    }) ?? []
  );
};

const getBlockExtrinsicNexusRecipients = (signedBlock: SignedBlock): Array<string | undefined> => {
  return signedBlock.block?.extrinsics?.map((extrinsic) => getSignedExtrinsicNexusRecipient(extrinsic.method)) ?? [];
};

const getXorBurnEventData = (eventRecord: ApiEventRecord): Nullable<OnChainBurnEventData> => {
  const { event } = eventRecord;
  if (event.section !== 'assets' || event.method.toLowerCase() !== 'burn') return null;

  const [first, second, third] = event.data;
  const [address, assetId, amount] =
    getAssetIdString(first) === XOR.address ? [second, first, third] : [first, second, third];

  if (!address || !assetId || !amount || getAssetIdString(assetId) !== XOR.address) return null;

  return {
    address: address.toString(),
    amount: amount.toString(),
    extrinsicIndex: getEventExtrinsicIndex(eventRecord),
  };
};

const parseOnChainBurnEvents = (
  blockHeight: number,
  events: ApiEventRecord[],
  txHashes: string[],
  nexusRecipients: Array<string | undefined>,
  campaigns: Array<'tonswap' | undefined>
): XorBurn[] => {
  return events.flatMap((eventRecord) => {
    const burn = getXorBurnEventData(eventRecord);
    if (!burn) return [];
    const extrinsicIndex = burn.extrinsicIndex;

    return [
      {
        address: burn.address,
        amount: FPNumber.fromCodecValue(burn.amount, XOR.decimals),
        blockHeight,
        nexusRecipient: extrinsicIndex === null ? undefined : nexusRecipients[extrinsicIndex],
        campaign: extrinsicIndex === null ? undefined : campaigns[extrinsicIndex],
        extrinsicIndex: extrinsicIndex ?? undefined,
        txHash: extrinsicIndex === null ? undefined : txHashes[extrinsicIndex],
      },
    ];
  });
};

const dedupeBurns = (items: XorBurn[]): XorBurn[] => {
  const seen = new Map<string, XorBurn>();
  const result: XorBurn[] = [];

  for (const item of items) {
    const key = item.receiptId ?? `${item.address}:${item.blockHeight}:${item.amount.toString()}:${item.txHash ?? ''}`;
    const existing = seen.get(key);

    if (existing) {
      existing.nexusRecipient ??= item.nexusRecipient;
      existing.campaign ??= item.campaign;
      existing.extrinsicIndex ??= item.extrinsicIndex;
      continue;
    }

    seen.set(key, item);
    result.push(item);
  }

  return result;
};

/**
 * Defers broad RPC scans so the UI can render indexer results first.
 */
const scheduleBackgroundScan = (callback: VoidFunction): void => {
  setTimeout(callback, 0);
};

/**
 * Runs RPC reads with bounded parallelism so global verification is fast without flooding the node.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const result: R[] = [];
  let nextIndex = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      result[currentIndex] = await mapper(items[currentIndex] as T);
    }
  });

  await Promise.all(workers);

  return result;
}

async function scanOnChainRanges(
  ranges: Array<[number, number]>,
  chainApi: NonNullable<ReturnType<typeof getChainApi>>
): Promise<void> {
  for (const [rangeStart, rangeEnd] of ranges) {
    const blocks = getBlockRange(rangeStart, rangeEnd);

    for (let index = 0; index < blocks.length; index += ON_CHAIN_SCAN_CHUNK_SIZE) {
      const chunk = blocks.slice(index, index + ON_CHAIN_SCAN_CHUNK_SIZE);
      const blockHashes = await Promise.all(chunk.map((blockHeight) => chainApi.rpc.chain.getBlockHash(blockHeight)));
      const [eventsByBlock, signedBlocks] = await Promise.all([
        Promise.all(blockHashes.map((blockHash) => chainApi.query.system.events.at(blockHash))),
        Promise.all(blockHashes.map((blockHash) => chainApi.rpc.chain.getBlock(blockHash))),
      ]);
      const txHashesByBlock = (signedBlocks as SignedBlock[]).map(getBlockExtrinsicHashes);
      const nexusRecipientsByBlock = (signedBlocks as SignedBlock[]).map(getBlockExtrinsicNexusRecipients);
      const burns = eventsByBlock.flatMap((events, eventIndex) =>
        parseOnChainBurnEvents(
          chunk[eventIndex] ?? 0,
          events as unknown as ApiEventRecord[],
          txHashesByBlock[eventIndex] ?? [],
          nexusRecipientsByBlock[eventIndex] ?? [],
          getBlockExtrinsicCampaigns((signedBlocks as SignedBlock[])[eventIndex] ?? {})
        )
      );

      onChainBurnCache.burns.push(...burns);
    }

    onChainBurnCache.start = onChainBurnCache.start ? Math.min(onChainBurnCache.start, rangeStart) : rangeStart;
    onChainBurnCache.end = Math.max(onChainBurnCache.end, rangeEnd);
  }
}

function queueOnChainScan(
  ranges: Array<[number, number]>,
  chainApi: NonNullable<ReturnType<typeof getChainApi>>
): void {
  if (onChainScanPromise) return;

  onChainScanPromise = Promise.resolve();
  scheduleBackgroundScan(() => {
    onChainScanPromise = scanOnChainRanges(ranges, chainApi)
      .catch((error: unknown) => {
        console.error('Failed to scan XOR burn events from historical blocks:', error);
      })
      .finally(() => {
        onChainScanPromise = null;
      });
  });
}

const getAccountOnChainBurnCache = (accountId: string): AccountOnChainBurnCache => {
  const key = normalizeAddress(accountId);
  accountOnChainBurnCaches[key] ??= {
    start: 0,
    end: 0,
    burns: [],
    promise: null,
  };

  return accountOnChainBurnCaches[key];
};

async function fetchLegacyHintExtrinsics(_section: string, _method: string): Promise<LegacyHintExtrinsic[]> {
  return [];
}

async function fetchLegacyHintBurnCandidateExtrinsics(): Promise<LegacyHintExtrinsic[]> {
  const [batchAllItems, batchItems, burnItems] = await Promise.all([
    fetchLegacyHintExtrinsics('utility', 'batchAll'),
    fetchLegacyHintExtrinsics('utility', 'batch'),
    fetchLegacyHintExtrinsics('assets', 'burn'),
  ]);

  return [...batchAllItems, ...batchItems, ...burnItems];
}

async function fetchLegacyHintAccountXorBurns(
  start: number,
  end: number,
  accountId: string,
  chainApi: NonNullable<ReturnType<typeof getChainApi>>
): Promise<XorBurn[]> {
  const burnCandidateItems = await fetchLegacyHintBurnCandidateExtrinsics();
  const candidateKeys = new Set<string>();
  const candidates = burnCandidateItems.filter((item) => {
    const blockHeight = Number(item.block);
    const extrinsicIndex = Number(item.extrinsic_index);
    const candidateKey = `${item.hash ?? ''}:${blockHeight}:${extrinsicIndex}`;
    const matches =
      Number.isFinite(blockHeight) &&
      blockHeight >= start &&
      blockHeight <= end &&
      item.hash &&
      item.signer &&
      item.success !== false &&
      item.success !== 0 &&
      isSameAddress(item.signer, accountId) &&
      !candidateKeys.has(candidateKey);

    if (matches) candidateKeys.add(candidateKey);

    return matches;
  });
  const burns: XorBurn[] = [];

  for (const candidate of candidates) {
    const blockHeight = Number(candidate.block);
    const extrinsicIndex = Number(candidate.extrinsic_index);

    if (!Number.isFinite(blockHeight) || !Number.isFinite(extrinsicIndex) || !candidate.hash) continue;

    try {
      const blockHash = await chainApi.rpc.chain.getBlockHash(blockHeight);
      const [events, signedBlock] = await Promise.all([
        chainApi.query.system.events.at(blockHash),
        chainApi.rpc.chain.getBlock(blockHash),
      ]);
      const nexusRecipient = getBlockExtrinsicNexusRecipients(signedBlock as SignedBlock)[extrinsicIndex];

      for (const eventRecord of events as unknown as ApiEventRecord[]) {
        if (getEventExtrinsicIndex(eventRecord) !== extrinsicIndex) continue;

        const burn = getXorBurnEventData(eventRecord);

        if (burn && isSameAddress(burn.address, accountId)) {
          burns.push({
            address: burn.address,
            amount: FPNumber.fromCodecValue(burn.amount, XOR.decimals),
            blockHeight,
            nexusRecipient,
            campaign: getBlockExtrinsicCampaigns(signedBlock as SignedBlock)[extrinsicIndex],
            extrinsicIndex,
            txHash: candidate.hash,
          });
        }
      }
    } catch {
      // Legacy hints only narrow candidate transactions; direct RPC scanning continues below.
    }
  }

  return dedupeBurns(burns);
}

async function fetchLegacyHintGlobalXorBurns(
  start: number,
  end: number,
  chainApi: NonNullable<ReturnType<typeof getChainApi>>
): Promise<XorBurn[]> {
  const burnCandidateItems = await fetchLegacyHintBurnCandidateExtrinsics();
  const candidateKeys = new Set<string>();
  const candidates = burnCandidateItems.filter((item) => {
    const blockHeight = Number(item.block);
    const extrinsicIndex = Number(item.extrinsic_index);
    const candidateKey = `${item.hash ?? ''}:${blockHeight}:${extrinsicIndex}`;
    const matches =
      Number.isFinite(blockHeight) &&
      blockHeight >= start &&
      blockHeight <= end &&
      Number.isFinite(extrinsicIndex) &&
      !!item.hash &&
      item.success !== false &&
      item.success !== 0 &&
      !candidateKeys.has(candidateKey);

    if (matches) candidateKeys.add(candidateKey);

    return matches;
  });
  const candidatesByBlock = new Map<number, Map<number, string>>();

  for (const candidate of candidates) {
    const blockHeight = Number(candidate.block);
    const extrinsicIndex = Number(candidate.extrinsic_index);
    const txHash = String(candidate.hash ?? '');
    const extrinsicCandidates = candidatesByBlock.get(blockHeight) ?? new Map<number, string>();

    extrinsicCandidates.set(extrinsicIndex, txHash);
    candidatesByBlock.set(blockHeight, extrinsicCandidates);
  }

  const burnsByBlock = await mapWithConcurrency(
    Array.from(candidatesByBlock.entries()),
    LEGACY_HINT_RPC_CONCURRENCY,
    async ([blockHeight, extrinsicCandidates]) => {
      const blockBurns: XorBurn[] = [];

      try {
        const blockHash = await chainApi.rpc.chain.getBlockHash(blockHeight);
        const [events, signedBlock] = await Promise.all([
          chainApi.query.system.events.at(blockHash),
          chainApi.rpc.chain.getBlock(blockHash),
        ]);
        const nexusRecipients = getBlockExtrinsicNexusRecipients(signedBlock as SignedBlock);

        for (const eventRecord of events as unknown as ApiEventRecord[]) {
          const extrinsicIndex = getEventExtrinsicIndex(eventRecord);
          if (extrinsicIndex === null || !extrinsicCandidates.has(extrinsicIndex)) continue;

          const burn = getXorBurnEventData(eventRecord);

          if (burn) {
            blockBurns.push({
              address: burn.address,
              amount: FPNumber.fromCodecValue(burn.amount, XOR.decimals),
              blockHeight,
              nexusRecipient: nexusRecipients[extrinsicIndex],
              campaign: getBlockExtrinsicCampaigns(signedBlock as SignedBlock)[extrinsicIndex],
              extrinsicIndex,
              txHash: extrinsicCandidates.get(extrinsicIndex),
            });
          }
        }
      } catch {
        // Legacy hints only narrow candidate transactions; broad RPC scanning continues below.
      }

      return blockBurns;
    }
  );

  return dedupeBurns(burnsByBlock.flat());
}

async function scanAccountOnChainRange(
  rangeStart: number,
  rangeEnd: number,
  accountId: string,
  cache: AccountOnChainBurnCache,
  chainApi: NonNullable<ReturnType<typeof getChainApi>>
): Promise<void> {
  const blocks = getReverseBlockRange(rangeStart, rangeEnd);

  for (let index = 0; index < blocks.length; index += ON_CHAIN_SCAN_CHUNK_SIZE) {
    const chunk = blocks.slice(index, index + ON_CHAIN_SCAN_CHUNK_SIZE);
    const blockHashes = await Promise.all(chunk.map((blockHeight) => chainApi.rpc.chain.getBlockHash(blockHeight)));
    const eventsByBlock = await Promise.all(blockHashes.map((blockHash) => chainApi.query.system.events.at(blockHash)));
    const burnsWithHashLookup: Array<{
      blockHash: (typeof blockHashes)[number];
      blockHeight: number;
      burn: OnChainBurnEventData;
    }> = [];

    eventsByBlock.forEach((events, eventIndex) => {
      const blockHeight = chunk[eventIndex] ?? 0;
      const blockHash = blockHashes[eventIndex];

      for (const eventRecord of events as unknown as ApiEventRecord[]) {
        const burn = getXorBurnEventData(eventRecord);

        if (burn && isSameAddress(burn.address, accountId)) {
          burnsWithHashLookup.push({ blockHash, blockHeight, burn });
        }
      }
    });

    for (const { blockHash, blockHeight, burn } of burnsWithHashLookup) {
      const signedBlock = (await chainApi.rpc.chain.getBlock(blockHash)) as SignedBlock;
      const txHashes = getBlockExtrinsicHashes(signedBlock);
      const nexusRecipients = getBlockExtrinsicNexusRecipients(signedBlock);
      const extrinsicIndex = burn.extrinsicIndex;

      cache.burns.push({
        address: burn.address,
        amount: FPNumber.fromCodecValue(burn.amount, XOR.decimals),
        blockHeight,
        nexusRecipient: extrinsicIndex === null ? undefined : nexusRecipients[extrinsicIndex],
        campaign: extrinsicIndex === null ? undefined : getBlockExtrinsicCampaigns(signedBlock)[extrinsicIndex],
        extrinsicIndex: extrinsicIndex ?? undefined,
        txHash: extrinsicIndex === null ? undefined : txHashes[extrinsicIndex],
      });
    }

    const chunkStart = Math.min(...chunk);
    const chunkEnd = Math.max(...chunk);
    cache.start = cache.start ? Math.min(cache.start, chunkStart) : chunkStart;
    cache.end = Math.max(cache.end, chunkEnd);
  }
}

function queueAccountOnChainScan(
  rangeStart: number,
  rangeEnd: number,
  accountId: string,
  cache: AccountOnChainBurnCache,
  chainApi: NonNullable<ReturnType<typeof getChainApi>>
): void {
  if (cache.promise || rangeEnd < rangeStart) return;

  cache.promise = Promise.resolve();
  scheduleBackgroundScan(() => {
    cache.promise = scanAccountOnChainRange(rangeStart, rangeEnd, accountId, cache, chainApi)
      .catch((error: unknown) => {
        console.error(`Failed to scan XOR burn events for ${accountId}:`, error);
      })
      .finally(() => {
        cache.promise = null;
      });
  });
}

async function fetchAccountOnChainXorBurns(start: number, end: number, accountId: string): Promise<XorBurn[]> {
  const chainApi = getChainApi();
  const from = Math.max(start, SORA_XOR_BURN_START_BLOCK);

  if (!chainApi || end < from) return [];

  const cache = getAccountOnChainBurnCache(accountId);

  if (!isChainApiReady(chainApi)) {
    return cache.burns.filter(({ blockHeight }) => blockHeight >= from && blockHeight <= end);
  }

  const hintBurns = await fetchLegacyHintAccountXorBurns(from, end, accountId, chainApi);

  cache.burns = dedupeBurns([...cache.burns, ...hintBurns]);

  const missingRanges: Array<[number, number]> = [];

  if (!cache.start) {
    missingRanges.push([from, end]);
  } else {
    if (end > cache.end) {
      missingRanges.push([cache.end + 1, end]);
    }

    if (from < cache.start) {
      missingRanges.push([from, cache.start - 1]);
    }
  }

  for (const [rangeStart, rangeEnd] of missingRanges) {
    const blockCount = rangeEnd - rangeStart + 1;

    if (blockCount <= ACCOUNT_ON_CHAIN_SCAN_SYNC_BLOCK_LIMIT) {
      await scanAccountOnChainRange(rangeStart, rangeEnd, accountId, cache, chainApi);
      continue;
    }

    const syncStart = Math.max(rangeStart, rangeEnd - ACCOUNT_ON_CHAIN_SCAN_SYNC_BLOCK_LIMIT + 1);
    queueAccountOnChainScan(syncStart, rangeEnd, accountId, cache, chainApi);
  }

  return cache.burns.filter(({ blockHeight }) => blockHeight >= from && blockHeight <= end);
}

/**
 * Fetches SOLSWAP campaign XOR burns directly from chain events when the
 * public indexer has not indexed campaign blocks yet.
 */
async function fetchOnChainXorBurns(start: number, end: number): Promise<XorBurn[]> {
  const chainApi = getChainApi();
  const from = Math.max(start, SORA_XOR_BURN_START_BLOCK);

  if (!chainApi || end < from) return [];
  if (!isChainApiReady(chainApi)) {
    return onChainBurnCache.burns.filter(({ blockHeight }) => blockHeight >= from && blockHeight <= end);
  }

  const hintBurns = await fetchLegacyHintGlobalXorBurns(from, end, chainApi);

  onChainBurnCache.burns = dedupeBurns([...onChainBurnCache.burns, ...hintBurns]);

  const missingRanges: Array<[number, number]> = [];

  if (!onChainBurnCache.start) {
    missingRanges.push([from, end]);
  } else {
    if (from < onChainBurnCache.start) {
      missingRanges.push([from, onChainBurnCache.start - 1]);
    }

    if (end > onChainBurnCache.end) {
      missingRanges.push([onChainBurnCache.end + 1, end]);
    }
  }

  const missingBlockCount = missingRanges.reduce((total, [rangeStart, rangeEnd]) => {
    return total + Math.max(rangeEnd - rangeStart + 1, 0);
  }, 0);

  try {
    if (missingBlockCount > ON_CHAIN_SCAN_SYNC_BLOCK_LIMIT) {
      const recentRanges = missingRanges
        .map(([rangeStart, rangeEnd]): [number, number] => [
          Math.max(rangeStart, rangeEnd - ON_CHAIN_SCAN_SYNC_BLOCK_LIMIT + 1),
          rangeEnd,
        ])
        .filter(([rangeStart, rangeEnd]) => rangeStart <= rangeEnd);

      queueOnChainScan(recentRanges, chainApi);
    } else if (missingRanges.length) {
      await scanOnChainRanges(missingRanges, chainApi);
    }
  } catch {
    return onChainBurnCache.burns.filter(({ blockHeight }) => blockHeight >= from && blockHeight <= end);
  }

  return onChainBurnCache.burns.filter(({ blockHeight }) => blockHeight >= from && blockHeight <= end);
}

export async function fetchData(
  start: number,
  end: number,
  accountId?: string,
  indexer?: PolkaswapIndexer
): Promise<XorBurn[]> {
  const session = await requireEntitlements(indexer ?? getCurrentIndexer());
  if (accountId && isExcludedXorBurnAddress(accountId)) return [];

  const variables = { start, end };
  const polkaswapIndexer = session.indexer;
  const explorer = polkaswapIndexer?.services?.explorer;
  let compactItems: Nullable<Array<Nullable<XorBurn>>> = [];
  let compactAvailable = false;

  try {
    compactItems = (await explorer?.fetchAllEntities(getPolkaswapCompactXorBurnQuery(), {}, parseCompactXorBurn)) ?? [];
    compactAvailable = Boolean(explorer);
  } catch {
    compactItems = [];
  }

  const parsedCompactItems = (compactItems ?? [])
    .filter((item): item is XorBurn => !!item)
    .filter((item) => isBurnInRange(item, start, end) && isAccountBurn(item, accountId));

  // Recovery ownership cannot be reconstructed from legacy call history or an
  // unconfigured RPC fallback. A missing mapped snapshot must fail closed.
  if (session.capabilities.mode === 'full-recovery') {
    if (!compactAvailable || (compactItems ?? []).some((item) => item && !item.receiptId)) {
      throw new Error('Canonical recovery burn snapshot is unavailable');
    }
    const policies = new Set(
      (compactItems ?? []).flatMap((item) => (item?.recoveryPolicyHash ? [item.recoveryPolicyHash] : []))
    );
    if (
      policies.size !== 1 ||
      !policies.has(session.capabilities.policyHash ?? '') ||
      (compactItems ?? []).some((item) => item && !item.recoveryPolicyHash)
    ) {
      throw new Error('Recovery burn snapshot policy is missing or inconsistent');
    }
    await requireEntitlements(polkaswapIndexer);
    return filterEligibleBurns(dedupeBurns(parsedCompactItems));
  }

  let historyItems: Nullable<Array<Nullable<XorBurn>>> = [];

  if (!parsedCompactItems.length) {
    try {
      historyItems =
        (await explorer?.fetchAllEntities(getPolkaswapHistoryXorBurnQuery(accountId), variables, parse)) ?? [];
    } catch {
      historyItems = [];
    }
  }

  const parsedHistoryItems = (historyItems ?? [])
    .filter((item): item is XorBurn => !!item)
    .filter((item) => isBurnInRange(item, start, end) && isAccountBurn(item, accountId));
  const parsedItems = parsedCompactItems.length ? parsedCompactItems : parsedHistoryItems;
  const initData = accountId
    ? dataBeforePolkaswapIndexing.filter((item) => item.address === accountId)
    : dataBeforePolkaswapIndexing;
  const onChainItems = parsedItems.length
    ? []
    : accountId
      ? await fetchAccountOnChainXorBurns(start, end, accountId)
      : await fetchOnChainXorBurns(start, end);
  const filteredOnChainItems = accountId
    ? onChainItems.filter((item) => isSameAddress(item.address, accountId))
    : onChainItems;

  await requireEntitlements(polkaswapIndexer);
  return filterEligibleBurns(dedupeBurns([...parsedItems, ...filteredOnChainItems, ...initData]));
}
