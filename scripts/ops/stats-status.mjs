/** Check the production endpoint selected by the published app; never query a wallet or infer personal balances. */
import { pathToFileURL } from 'node:url';

const site = 'https://polkaswap.io';
const endpoint = 'https://pi.soramitsu.io/graphql';
const genesis = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
const policy = '0x1f4e11427a9c0a61a4868af40c9e0bdf263bb44a9ee59886a537c52164f3cdbb';
const burnFields = 'startBlock throughBlock burnCount burnedXor tonswapCount tonswapXor';
const query = `{ _health { workerReady workerLag latestIndexedAt latestIndexedBlock latestIndexedBlockHash }
  indexerCapabilities { genesisHash policyHash indexedBlock indexedBlockHash statsReady historyReady entitlementsReady }
  publicBurnActivity { ${burnFields} }
  publicTonswapCampaignActivity { ${burnFields} } }`;
const natural = (value) => Number.isSafeInteger(value) && value >= 0;
const hash = (value) => typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value) && !/^0x0+$/.test(value);

/** Require canonical, nonnegative XOR amounts; use integer base units to compare the tagged subset. */
function units(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^(0|[1-9]\d*)(\.\d{1,18})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'));
}

/** An unavailable or contradictory interval never becomes a zero count. */
function interval(row) {
  if (
    !row ||
    ![row.startBlock, row.throughBlock, row.burnCount, row.tonswapCount].every(natural) ||
    row.throughBlock < row.startBlock ||
    row.tonswapCount > row.burnCount
  )
    return null;
  const all = units(row.burnedXor),
    tagged = units(row.tonswapXor);
  if (
    all === null ||
    tagged === null ||
    tagged > all ||
    (row.burnCount === 0 && all > 0n) ||
    (row.tonswapCount === 0 && tagged > 0n)
  )
    return null;
  return {
    startBlock: row.startBlock,
    throughBlock: row.throughBlock,
    burnCount: row.burnCount,
    burnedXor: row.burnedXor,
    tonswapCount: row.tonswapCount,
    tonswapXor: row.tonswapXor,
  };
}

/** Read CORS and fresh capabilities exactly where the production website points; do not follow redirects or fall back. */
export async function statsStatus({ request = fetch, now = () => Date.now(), requireEntitlements = false } = {}) {
  const config = await request(site + '/env.json', { redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (!config.ok || (await config.json()).POLKASWAP_INDEXER_ENDPOINT !== endpoint)
    throw Error('Published Stats endpoint unavailable or changed');
  const publishedRoot = config.headers.get('x-ipfs-roots')?.split(',')[0]?.trim();
  if (!publishedRoot || !/^bafy[a-z2-7]{55}$/.test(publishedRoot))
    throw Error('Published configuration did not identify its IPFS root');
  const api = await request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: site },
    body: JSON.stringify({ query }),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!api.ok || ![site, '*'].includes(api.headers.get('access-control-allow-origin')))
    throw Error('Stats API is unavailable to the published website');
  const response = await api.json();
  if (response.errors?.length || !response.data) throw Error('Stats API rejected the public coverage query');
  const { _health: h, indexerCapabilities: c } = response.data;
  if (!h || !c || c.genesisHash !== genesis || c.policyHash !== policy)
    throw Error('Production recovery identity does not match');
  const failures = [],
    age = Math.floor(now() / 1_000) - h.latestIndexedAt;
  if (
    !natural(h.latestIndexedBlock) ||
    h.latestIndexedBlock !== c.indexedBlock ||
    !hash(h.latestIndexedBlockHash) ||
    h.latestIndexedBlockHash !== c.indexedBlockHash
  )
    failures.push('inconsistent finalized head');
  if (
    !natural(h.latestIndexedAt) ||
    age < 0 ||
    age > 60 ||
    h.workerReady !== true ||
    !natural(h.workerLag) ||
    h.workerLag > 2 ||
    c.statsReady !== true ||
    c.historyReady !== true
  )
    failures.push('Stats or history is not live');
  const recent = interval(response.data.publicBurnActivity),
    campaign = interval(response.data.publicTonswapCampaignActivity);
  if (!recent || recent.throughBlock !== c.indexedBlock) failures.push('recent Burn coverage is missing or behind');
  if (!campaign || (recent && campaign.throughBlock >= recent.startBlock))
    failures.push('historical Burn coverage is missing or overlaps the recent interval');
  if (typeof c.entitlementsReady !== 'boolean' || (requireEntitlements && c.entitlementsReady !== true))
    failures.push('personal entitlements are not certified');
  return {
    ok: !failures.length,
    endpoint,
    publishedRoot,
    checkedAt: new Date(now()).toISOString(),
    indexedBlock: c.indexedBlock,
    lagBlocks: h.workerLag,
    headAgeSeconds: age,
    statsReady: c.statsReady,
    historyReady: c.historyReady,
    personalEntitlementsReady: c.entitlementsReady,
    recentBurn: recent,
    historicalCampaign: campaign,
    interveningBlocks:
      recent && campaign && campaign.throughBlock < recent.startBlock
        ? recent.startBlock - campaign.throughBlock - 1
        : null,
    failures,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.slice(2).some((arg) => arg !== '--require-entitlements'))
      throw Error('Usage: yarn stats:status [--require-entitlements]');
    const result = await statsStatus({ requireEntitlements: process.argv.includes('--require-entitlements') });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
