/** Cutting the observer node off from the block producer and connecting it again, through its own RPC. */
import { poll, type Rpc } from './rpc';

const LINK_TIMEOUT_MS = 60_000;

/** Picks the loopback address with a peer id that another node can dial. */
export function dialAddress(addresses: readonly string[]): string {
  const address = addresses.find((entry) => /^\/ip4\/127\.0\.0\.1\/tcp\/\d+\/(ws\/)?p2p\/\w+$/.test(entry));
  if (!address) throw new Error(`The block producer has no loopback address: ${addresses.join(', ')}`);
  return address;
}

export async function peers(rpc: Rpc): Promise<number> {
  return (await rpc.send<{ peers: number }>('system_health', [])).peers;
}

/** The network link between the observer and the block producer. */
export interface Link {
  /** Disconnects the observer and waits until it has no peer. */
  cut(): Promise<void>;
  /** Connects it again and waits for the peer. */
  join(): Promise<void>;
}

export async function observerLink(producer: Rpc, observer: Rpc): Promise<Link> {
  const [peerId, addresses, own] = await Promise.all([
    producer.send<string>('system_localPeerId', []),
    producer.send<string[]>('system_localListenAddresses', []),
    observer.send<string>('system_localPeerId', []),
  ]);
  if (peerId === own) throw new Error('--endpoint and --observer are the same node');
  const address = dialAddress(addresses);
  const reach = async (wanted: (count: number) => boolean, what: string) => {
    const done = await poll(async () => (wanted(await peers(observer)) ? true : undefined), LINK_TIMEOUT_MS);
    if (!done) throw new Error(`The observer was not ${what} in time`);
  };
  return {
    async cut() {
      await observer.send('system_removeReservedPeer', [peerId]);
      await reach((count) => count === 0, 'cut off');
    },
    async join() {
      await observer.send('system_addReservedPeer', [address]);
      await reach((count) => count > 0, 'connected');
    },
  };
}
