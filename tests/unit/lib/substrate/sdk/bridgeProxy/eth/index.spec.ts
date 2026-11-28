import { describe, expect, it, vi } from 'vitest';

vi.mock('@polkadot/ui-keyring', () => ({
  Keyring: class {
    public loadAll = vi.fn();

    public getAccounts = vi.fn(() => []);
  },
}));

import { EthBridgeApi } from '@/lib/substrate/sdk/bridgeProxy/eth';

/** Attaches a fake API object so the bridge methods run without a node connection. */
const createApi = (api: unknown) => {
  const bridge = new EthBridgeApi();
  bridge.setConnection({ api } as never);
  return bridge;
};

const u64 = (value: number) => ({ toNumber: () => value });

const delayOf = (value: unknown) =>
  createApi({ consts: { ethBridge: { outgoingApprovalDelayMs: value } } }).getOutgoingApprovalDelayMs();

/**
 * An API object that offers only `consts`: touching anything else (RPC, storage queries, `at`,
 * subscriptions) fails the test, so the getter is shown to need loaded metadata only.
 */
const createMetadataOnlyApi = (consts: unknown) => {
  const touched: string[] = [];
  const api = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (property === 'consts') return consts;
        touched.push(String(property));
        throw new Error(`unexpected API access: ${String(property)}`);
      },
    }
  );

  return { api, touched };
};

describe('EthBridgeApi.getOutgoingApprovalDelayMs', () => {
  it('returns the runtime constant in milliseconds from loaded metadata only', () => {
    const { api, touched } = createMetadataOnlyApi({ ethBridge: { outgoingApprovalDelayMs: u64(120_000) } });

    expect(createApi(api).getOutgoingApprovalDelayMs()).toBe(120_000);
    expect(touched).toEqual([]);
  });

  it('returns whatever positive value the loaded runtime has', () => {
    expect(delayOf(u64(1_500))).toBe(1_500);
  });

  it('returns 0 for runtimes without the delay', () => {
    expect(createApi({ consts: {} }).getOutgoingApprovalDelayMs()).toBe(0);
    expect(createApi({ consts: { ethBridge: {} } }).getOutgoingApprovalDelayMs()).toBe(0);
    expect(createApi({}).getOutgoingApprovalDelayMs()).toBe(0);
    expect(delayOf(u64(0))).toBe(0);
  });

  it('returns 0 before an API object is attached', () => {
    expect(new EthBridgeApi().getOutgoingApprovalDelayMs()).toBe(0);
    expect(createApi(undefined).getOutgoingApprovalDelayMs()).toBe(0);
  });

  it('returns 0 for a value that cannot be a delay', () => {
    expect(delayOf(u64(Number.NaN))).toBe(0);
    expect(delayOf(u64(-1))).toBe(0);
    expect(delayOf(u64(1_500.5))).toBe(0);
    expect(delayOf(u64(Number.POSITIVE_INFINITY))).toBe(0);
    expect(delayOf(u64(2 ** 53))).toBe(0);
    expect(delayOf({ toString: () => '120000' })).toBe(0);
  });

  it('returns 0 instead of throwing when the metadata cannot be read', () => {
    // A u64 above 2^53 makes Polkadot.js `toNumber()` throw.
    const tooLarge = {
      toNumber: () => {
        throw new Error('Number can only safely store up to 53 bits');
      },
    };
    const unreadableConsts = new Proxy(
      {},
      {
        get: () => {
          throw new Error('metadata not loaded');
        },
      }
    );

    expect(delayOf(tooLarge)).toBe(0);
    expect(createApi({ consts: unreadableConsts }).getOutgoingApprovalDelayMs()).toBe(0);
  });

  it('reads the API object that is attached at the time of the call', () => {
    const bridge = createApi({ consts: { ethBridge: { outgoingApprovalDelayMs: u64(120_000) } } });

    expect(bridge.getOutgoingApprovalDelayMs()).toBe(120_000);
    bridge.setConnection({ api: { consts: { ethBridge: {} } } } as never);
    expect(bridge.getOutgoingApprovalDelayMs()).toBe(0);
  });
});
