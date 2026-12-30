/**
 * The one replaced signer: a browser extension whose key is a development key of the private chain.
 *
 * The app finds it like any other extension, in `window.injectedWeb3`, and asks it to sign through the normal
 * `signPayload` call. The key stays in the test process; the app process only gets the signature back.
 */
import { TypeRegistry } from '@polkadot/types';

import type { KeyringPair } from '@polkadot/keyring/types';
import type { SignerPayloadJSON } from '@polkadot/types/types';

/** Extension name under which the app looks for the wallet. */
export const EXTENSION = 'polkadot-js';
/** Genesis of the public SORA network. Nothing in these tests may ever sign for it. */
export const MAINNET_GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';

export interface ExtensionAccount {
  address: string;
  name: string;
  type?: string;
}

/** The part of the injected extension interface that the app uses. */
export interface TestExtension {
  version: string;
  enable(origin: string): Promise<{
    accounts: {
      get(): Promise<ExtensionAccount[]>;
      subscribe(callback: (accounts: ExtensionAccount[]) => void): () => void;
    };
    signer: { signPayload(payload: SignerPayloadJSON): Promise<{ id: number; signature: `0x${string}` }> };
  }>;
}

/** App side: an extension with one account that forwards every signing request. */
export function createExtension(
  account: ExtensionAccount,
  sign: (payload: SignerPayloadJSON) => Promise<`0x${string}`>
): TestExtension {
  let requests = 0;
  const accounts: ExtensionAccount[] = [{ ...account, type: 'sr25519' }];
  return {
    version: '0.0.0-chain-test',
    enable: async () => ({
      accounts: {
        get: async () => accounts,
        subscribe: (callback) => {
          callback(accounts);
          return () => undefined;
        },
      },
      signer: { signPayload: async (payload) => ({ id: ++requests, signature: await sign(payload) }) },
    }),
  };
}

/** Test side: sign exactly the payload that the app built, for the given private chain only. */
export function signPayload(pair: KeyringPair, payload: SignerPayloadJSON, genesis: string): `0x${string}` {
  if (genesis === MAINNET_GENESIS || payload.genesisHash !== genesis)
    throw new Error(`Refused to sign for genesis ${payload.genesisHash}`);
  if (!pair.addressRaw.length || pair.isLocked) throw new Error('The development key is not available');
  const registry = new TypeRegistry();
  registry.setSignedExtensions(payload.signedExtensions);
  return registry.createType('ExtrinsicPayload', payload, { version: payload.version }).sign(pair).signature;
}
