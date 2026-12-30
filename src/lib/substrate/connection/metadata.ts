import { u8aToHex } from '@polkadot/util';
import type { ApiOptions } from '@polkadot/api/types';
import type { WsProvider } from '@polkadot/rpc-provider';

const NODES = ['wss://ws.mof.sora.org', 'wss://mof2.sora.org'];
const KEY = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5-142';
const RUNTIME = '0xd601b781566850086b9341552bcde75b43902665a01fc94897da2adf3cac9a26';
const ASSET = '0x50a7bea5f13ca1f062d134a5fca3880391ca0895635eb73fe600af9482f1959c';

type Metadata = NonNullable<ApiOptions['metadata']>;
let warmup: Promise<Metadata[string] | undefined> | undefined;

/** Load only the pinned gzip payload. Its digest covers every byte before decompression. */
async function readMetadata(): Promise<Metadata[string] | undefined> {
  const response = await fetch(new URL('./sora-v2-142.bin', import.meta.url), {
    signal: AbortSignal.timeout(6000),
    credentials: 'omit',
  });
  if (!response.ok) return;
  const packed = await response.arrayBuffer();
  if (packed.byteLength !== 161375) return;
  const digest = await crypto.subtle.digest('SHA-256', packed);
  if (u8aToHex(new Uint8Array(digest)) !== ASSET) return;
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return u8aToHex(new Uint8Array(await new Response(stream).arrayBuffer()));
}

/** Race the static asset against the initial Bots handshake. Never await it in the connection path. */
export function warmStudyMetadata(): VoidFunction {
  if (typeof DecompressionStream === 'undefined' || !globalThis.crypto?.subtle) return () => {};
  const current = (warmup ??= readMetadata().catch(() => undefined));
  return () => {
    if (warmup === current) warmup = undefined;
  };
}

/**
 * Offer the SDK a genesis/spec keyed bundle only for a matching :code hash on this socket.
 * The SDK reads the map after its own genesis and version queries. A late or failed
 * verification leaves that lookup empty and the SDK fetches live metadata as usual.
 */
export function initialMetadata(
  endpoint: string,
  provider: Pick<WsProvider, 'on' | 'send'>,
  options: ApiOptions
): VoidFunction {
  const asset = warmup;
  if (!asset || options.metadata || !NODES.includes(endpoint)) return () => {};
  const metadata: Metadata = {};
  options.metadata = metadata;
  let active = true;
  const connected = provider.on('connected', () => {
    void Promise.all([provider.send<string>('state_getStorageHash', ['0x3a636f6465']), asset])
      .then(([hash, bytes]) => {
        if (active && hash === RUNTIME && bytes) metadata[KEY] = bytes;
      })
      .catch(() => undefined);
  });
  const disconnected = provider.on('disconnected', clear);

  /** Neither reconnects nor subsequent ApiPromise instances may inherit the first socket's proof. */
  function clear(): void {
    if (!active) return;
    active = false;
    delete metadata[KEY];
    connected();
    disconnected();
  }
  return clear;
}
