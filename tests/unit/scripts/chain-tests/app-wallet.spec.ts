import { Keyring } from '@polkadot/keyring';
import { TypeRegistry } from '@polkadot/types';
import { cryptoWaitReady, signatureVerify } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import { beforeAll, describe, expect, it } from 'vitest';

import { errorText } from '../../../../scripts/chain-tests/app/protocol';
import { createExtension, MAINNET_GENESIS, signPayload } from '../../../../scripts/chain-tests/app/wallet';

import type { SignerPayloadJSON } from '@polkadot/types/types';

const GENESIS = `0x${'11'.repeat(32)}`;
const payload = {
  address: '',
  blockHash: `0x${'22'.repeat(32)}`,
  blockNumber: '0x00000040',
  era: '0x0500',
  genesisHash: GENESIS,
  method: '0x0001',
  nonce: '0x00000003',
  signedExtensions: ['CheckGenesis', 'CheckMortality', 'CheckNonce'],
  specVersion: '0x0000008e',
  tip: '0x00',
  transactionVersion: '0x00000086',
  version: 4,
} as unknown as SignerPayloadJSON;

describe('development key wallet', () => {
  let pair: ReturnType<Keyring['addFromUri']>;
  beforeAll(async () => {
    await cryptoWaitReady();
    pair = new Keyring({ type: 'sr25519' }).addFromUri('//ChainTests//Spec');
  });

  it('signs exactly the payload that the app built', () => {
    const signature = signPayload(pair, payload, GENESIS);
    const registry = new TypeRegistry();
    registry.setSignedExtensions(payload.signedExtensions);
    const message = registry.createType('ExtrinsicPayload', payload, { version: 4 }).toU8a({ method: true });
    // One leading byte names the signature type.
    expect(signature.slice(0, 4)).toBe('0x01');
    expect(signatureVerify(message, `0x${signature.slice(4)}`, u8aToHex(pair.publicKey)).isValid).toBe(true);
  });

  it('refuses the public network and every other chain', () => {
    expect(() => signPayload(pair, { ...payload, genesisHash: MAINNET_GENESIS }, MAINNET_GENESIS)).toThrow('Refused');
    expect(() => signPayload(pair, payload, `0x${'33'.repeat(32)}`)).toThrow('Refused');
  });

  it('looks like an extension with one account', async () => {
    const extension = createExtension({ address: 'cn1', name: 'Test' }, async ({ nonce }) => nonce as `0x${string}`);
    const enabled = await extension.enable('Polkaswap');
    expect(await enabled.accounts.get()).toEqual([{ address: 'cn1', name: 'Test', type: 'sr25519' }]);
    expect(await enabled.signer.signPayload(payload)).toEqual({ id: 1, signature: '0x00000003' });
  });
});

describe('errors between the processes', () => {
  it('keeps the cause', () => {
    expect(errorText(new Error('outer', { cause: new Error('inner') }))).toBe('outer (inner)');
    expect(errorText('text')).toBe('text');
  });
});
