import { describe, expect, it } from 'vitest';
import { statsStatus } from '../../../../scripts/ops/stats-status.mjs';

const genesis = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';
const policy = '0x1f4e11427a9c0a61a4868af40c9e0bdf263bb44a9ee59886a537c52164f3cdbb';
const hash = '0x' + '3'.repeat(64);
const row = {
  startBlock: 81,
  throughBlock: 100,
  burnCount: 1,
  tonswapCount: 0,
  burnedXor: '0.000000000000000001',
  tonswapXor: '0',
};
function sample() {
  return {
    _health: {
      workerReady: true,
      workerLag: 0,
      latestIndexedAt: 3500,
      latestIndexedBlock: 100,
      latestIndexedBlockHash: hash,
    },
    indexerCapabilities: {
      genesisHash: genesis,
      policyHash: policy,
      indexedBlock: 100,
      indexedBlockHash: hash,
      statsReady: true,
      historyReady: true,
      entitlementsReady: false,
    },
    publicBurnActivity: { ...row },
    publicTonswapCampaignActivity: { ...row, startBlock: 10, throughBlock: 60 },
  };
}
function run(data = sample(), strict = false, endpoint = 'https://pi.soramitsu.io/graphql') {
  const request = async (url: string) =>
    url.endsWith('/env.json')
      ? Response.json(
          { POLKASWAP_INDEXER_ENDPOINT: endpoint },
          { headers: { 'x-ipfs-roots': 'bafybeiaq5wwx2qxywparlz5muqicb2jb62ondzbwi25macuan3qmvh7vaq,QmEntry' } }
        )
      : Response.json({ data }, { headers: { 'access-control-allow-origin': 'https://polkaswap.io' } });
  return statsStatus({ request, now: () => 3500000, requireEntitlements: strict });
}
describe('public Stats status', () => {
  it('distinguishes healthy Stats, incomplete Burn coverage and unavailable personal entitlements', async () => {
    const result = await run();
    expect(result).toMatchObject({ ok: true, interveningBlocks: 20, personalEntitlementsReady: false });
    expect(result.publishedRoot).toBe('bafybeiaq5wwx2qxywparlz5muqicb2jb62ondzbwi25macuan3qmvh7vaq');
    expect(result.recentBurn?.burnedXor).toBe('0.000000000000000001');
    expect((await run(sample(), true)).ok).toBe(false);
  });
  it('checks the published endpoint before consulting the indexer', async () => {
    await expect(run(sample(), false, 'https://other.invalid/graphql')).rejects.toThrow('endpoint');
  });
  it('rejects stale or contradictory data, including a tagged amount one base unit too large', async () => {
    const data = sample();
    data._health.latestIndexedAt -= 70;
    data.publicBurnActivity.tonswapXor = '0.000000000000000002';
    const result = await run(data);
    expect(result.ok).toBe(false);
    expect(result.recentBurn).toBeNull();
    expect(result.failures).toContain('Stats or history is not live');
  });
});
