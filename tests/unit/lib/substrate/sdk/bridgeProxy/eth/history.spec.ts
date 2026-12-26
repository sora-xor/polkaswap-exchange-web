import { TypeRegistry } from '@polkadot/types/create';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, it } from 'vitest';

import { BridgeNetworkType } from '@/lib/substrate/sdk/bridgeProxy/consts';
import { EthBridgeApi } from '@/lib/substrate/sdk/bridgeProxy/eth';
import { Operation } from '@/lib/substrate/sdk/types';
import lookup from '@/lib/substrate/types/interfaces/lookup';

describe('Hashi request status decoders', () => {
  it.each([
    [null, null],
    ['Pending', 'Pending'],
    ['ApprovalsReady', 'ApprovalsReady'],
    ['Frozen', 'Frozen'],
    ['Done', 'Done'],
    [{ Failed: 'BadOrigin' }, 'Failed'],
    [{ Broken: ['Other', 'BadOrigin'] }, 'Broken'],
  ] as const)('reads %j through both direct and subscription APIs', async (value, expected) => {
    const registry = new TypeRegistry();
    const {
      EthBridgeRequestsRequestStatus,
      SpRuntimeDispatchError,
      SpRuntimeModuleError,
      SpRuntimeTokenError,
      SpArithmeticArithmeticError,
      SpRuntimeTransactionalError,
    } = lookup;
    registry.register({
      EthBridgeRequestsRequestStatus,
      SpRuntimeDispatchError,
      SpRuntimeModuleError,
      SpRuntimeTokenError,
      SpArithmeticArithmeticError,
      SpRuntimeTransactionalError,
    });
    const type = 'Option<EthBridgeRequestsRequestStatus>';
    const encoded = registry.createType(type, value).toU8a();
    const data = registry.createType(type, encoded);
    const api = new EthBridgeApi<void>();
    api.setConnection({
      api: {
        query: { ethBridge: { requestStatuses: async () => data } },
        rx: { query: { ethBridge: { requestStatuses: () => of(data) } } },
      },
    } as never);

    expect(await api.getRequestStatus('0xrequest')).toBe(expected);
    expect(await firstValueFrom(api.subscribeOnRequestStatus('0xrequest'))).toBe(expected);
  });
});

describe('Hashi network IDs in saved history', () => {
  it.each([1, 11155111])('reads a legacy string ID for Ethereum network %i without changing the saved proof', (id) => {
    const api = new EthBridgeApi<void>();
    const row = {
      id: 'saved',
      type: Operation.EthBridgeOutgoing,
      externalNetworkType: BridgeNetworkType.Eth,
      externalNetwork: String(id),
      txId: '0xsigned',
      hash: '0xrequest',
    };
    api.history = { saved: row };

    expect(api.getHistory('saved')).toEqual({ ...row, externalNetwork: id });
    expect(api.history.saved).toEqual({ ...row, externalNetwork: id });
    expect(row.externalNetwork).toBe(String(id));
  });

  it.each(['01', '1.0', '0x1', '56', ' 1', 'constructor'])('leaves unrecognized network %s alone', (id) => {
    const api = new EthBridgeApi<void>();
    const row = { type: Operation.EthBridgeIncoming, externalNetworkType: BridgeNetworkType.Eth, externalNetwork: id };
    api.history = { saved: row };
    expect(api.getHistory('saved')).toEqual(row);
  });
});
