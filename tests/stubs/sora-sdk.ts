import { FPNumber } from '@/lib/substrate/math';
import { vi } from 'vitest';
export { WithConnectionApi, WithKeyring } from '@/lib/substrate/sdk/apiAccount';

type StorageValue = string;

const normalizeValue = (value: unknown): StorageValue => {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '[object Object]';
    }
  }
  return String(value);
};

/** In-memory SDK storage shared by name, with the same prefixed keys returned by all(). */
export class Storage<Key = string> {
  private static namespaces = new Map<string, Map<string, StorageValue>>();
  private store: Map<string, StorageValue>;

  constructor(private name = 'sora') {
    this.store = Storage.namespaces.get(name) ?? new Map<string, StorageValue>();
    Storage.namespaces.set(name, this.store);
  }

  private makeKey(key: Key): string {
    return `${this.name}:${String(key)}`;
  }

  get(key: Key): StorageValue {
    return this.store.get(this.makeKey(key)) ?? '';
  }

  set(key: Key, value: unknown): void {
    this.store.set(this.makeKey(key), normalizeValue(value));
  }

  remove(key: Key): void {
    this.store.delete(this.makeKey(key));
  }

  all(): Array<[string, StorageValue]> {
    return Array.from(this.store.entries());
  }

  clear(): void {
    this.store.clear();
  }
}

export class AccountStorage<Key = string> extends Storage<Key> {
  constructor(identity: string) {
    if (!identity) {
      throw new Error('AccountStorage: identity is required');
    }

    super(`account:${identity}`);
  }
}

export { FPNumber };
export const api = {
  setStorage: () => undefined,
  shouldPairBeLocked: false as boolean,
};
export const connection = {} as Record<string, unknown>;
export const Operation = {
  Swap: 'Swap',
  AddLiquidity: 'AddLiquidity',
  CreatePair: 'CreatePair',
  CreateVault: 'CreateVault',
  CloseVault: 'CloseVault',
  DepositCollateral: 'DepositCollateral',
  SwapAndSend: 'SwapAndSend',
  Transfer: 'Transfer',
  VestedTransfer: 'VestedTransfer',
  XorlessTransfer: 'XorlessTransfer',
  XorEvmTransfer: 'XorEvmTransfer',
  SwapTransferBatch: 'SwapTransferBatch',
  Mint: 'Mint',
  Burn: 'Burn',
  BurnWithRemark: 'BurnWithRemark',
  BatchAll: 'BatchAll',
  EthBridgeOutgoing: 'EthBridgeOutgoing',
  EthBridgeIncoming: 'EthBridgeIncoming',
  EvmOutgoing: 'EvmOutgoing',
  EvmIncoming: 'EvmIncoming',
  SubstrateOutgoing: 'SubstrateOutgoing',
  SubstrateIncoming: 'SubstrateIncoming',
  BorrowVaultDebt: 'BorrowVaultDebt',
  RepayVaultDebt: 'RepayVaultDebt',
  PolkamarktReportEarlyResolution: 'PolkamarktReportEarlyResolution',
  RegisterAsset: 'RegisterAsset',
};
export const TransactionStatus = {
  Finalized: 'Finalized',
  Pending: 'Pending',
  Failed: 'Failed',
  InBlock: 'InBlock',
  Error: 'Error',
};
export const KUSD = { address: '0xKUSD' } as Record<string, string>;
export const KGOLD = { address: '0xKGOLD' } as Record<string, string>;
export const KXOR = { address: '0xKXOR' } as Record<string, string>;
export const isEthOperation = () => false;
export const isEvmOperation = (operation: string) => [Operation.EvmIncoming, Operation.EvmOutgoing].includes(operation);
export const isSubstrateOperation = () => false;
export type IBridgeTransaction = any;

export const axiosInstance = {
  defaults: {
    headers: { common: {} as Record<string, string> },
    timeout: 0,
    baseURL: '',
  },
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
};
