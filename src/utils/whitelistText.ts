import { resolveVersionedStaticAssetUrl } from '@/utils/staticAssets';

const pending = new Map<string, Promise<string>>();

/** Share only a running download for this release. Wallet and Bots validate the text independently. */
export function fetchWhitelistText(path: string): Promise<string> {
  const url = resolveVersionedStaticAssetUrl(path);
  const active = pending.get(url);
  if (active) return active;

  const text = fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(15_000) })
    .then((response) => {
      if (!response.ok) throw new Error(`Whitelist request failed with status ${response.status}`);
      return response.text();
    })
    .finally(() => pending.delete(url));
  pending.set(url, text);
  return text;
}
