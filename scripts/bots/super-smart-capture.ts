/** Read only the next completed XOR/DAI hours from the approved SORA v2 indexer. No wallet or signing. */
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { checkForward } from './super-smart-forward';

const endpoint = 'https://pi.soramitsu.io/graphql';
const query = `query ForwardPage($XOR: AssetSnapshotFilter!, $DAI: AssetSnapshotFilter!) {
  XOR: assetSnapshots(first: 100, filter: $XOR, orderBy: [TIMESTAMP_ASC]) {
    pageInfo { hasNextPage }
    edges { node { timestamp denominator closeEvidence } }
  }
  DAI: assetSnapshots(first: 100, filter: $DAI, orderBy: [TIMESTAMP_ASC]) {
    pageInfo { hasNextPage }
    edges { node { timestamp denominator closeEvidence } }
  }
}`;

/**
 * Resume an immutable chronological prefix. Check every byte and finalized proof before
 * linking a complete page into the evidence directory. Report coverage only, never returns.
 */
export async function captureForward(manifest: string, digest: string, directory: string) {
  mkdirSync(directory, { recursive: true });
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name, index) => {
      assert.equal(name, String(index + 1).padStart(4, '0') + '.json', 'Incomplete or unexpected page sequence');
      return join(directory, name);
    });
  let receipt = checkForward(manifest, digest, files);
  while (receipt.nextPageSeconds) {
    const timestamp = receipt.nextPageSeconds;
    const variables = Object.fromEntries(
      [XOR, DAI].map(({ symbol, address }) => [
        symbol,
        {
          assetId: { equalTo: address },
          type: { equalTo: 'HOUR' },
          timestamp,
        },
      ])
    );
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ query, variables }),
    });
    assert(
      response.ok && response.headers.get('content-type')?.includes('application/json'),
      'Pi snapshot unavailable'
    );
    const stage = mkdtempSync(join(directory, '.pending-'));
    try {
      const tmp = join(stage, 'page');
      writeFileSync(tmp, new Uint8Array(await response.arrayBuffer()), { flag: 'wx' });
      const next = checkForward(manifest, digest, [...files, tmp]);
      const expected = (timestamp.lessThanOrEqualTo + 1 - timestamp.greaterThanOrEqualTo) / 3600;
      assert.equal(receipt.missingHours - next.missingHours, expected, 'Incomplete finalized page');
      assert.deepEqual(next.sources.slice(0, -1), receipt.sources, 'Existing capture changed');
      const file = join(directory, String(files.length + 1).padStart(4, '0') + '.json');
      linkSync(tmp, file);
      files.push(file);
      receipt = next;
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }
  return receipt;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [manifest, digest, directory, ...extra] = process.argv.slice(2);
  assert(manifest && digest && directory && !extra.length, 'Expected MANIFEST HASH PAGES_DIRECTORY');
  captureForward(manifest, digest, directory).then((receipt) => console.log(JSON.stringify(receipt, null, 2)));
}
