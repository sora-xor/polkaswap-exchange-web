/** Decode public mnemonic fixtures in order, independently of the mapper and its mocked Drive boundary. */
import { Keyring } from '@polkadot/keyring';
import { cryptoWaitReady } from '@polkadot/util-crypto';

import type { KeyringPair$Json } from '@polkadot/keyring/types';

if (!process.send) throw new Error('Backup fixture decoder requires a parent');
const send = process.send.bind(process);
const keyring = new Keyring({ type: 'sr25519' });
const addresses: string[] = [];

const ready = cryptoWaitReady();
process.on(
  'message',
  async ({ json, password, count }: { json: KeyringPair$Json; password: string; count: number }) => {
    if (!(await ready)) throw new Error('Could not initialize backup fixture decoder');
    const recovered = keyring.createFromJson(json);
    try {
      recovered.decodePkcs8(password);
      addresses.push(recovered.address);
    } finally {
      recovered.lock();
    }
    if (addresses.length === count) send(addresses);
  }
);
