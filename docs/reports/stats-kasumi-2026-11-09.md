# Pi canonical Stats storage cutover, 9 November 2026

Polkaswap Stats went live on Kasumi at **00:39:09 UTC** after the public listener advanced to block **28,295,826**. The final public acceptance observed reconciled checkpoints through **28,295,858**. [Public Stats](https://polkaswap.io/#/stats) · [Cutover receipt](stats-kasumi-2026-11-09/cutover.json)

## Release and database transfer

The indexer release uses commit `4f2fdb7d89b8f35f4a21e3046876509040cfd224` on `codex/pi-kasumi-production-20261109` and Kasumi master commit `e450e47ec3e5f29ca5eaefd19edb50237288d675`. The deployed overlay was assembled against the prior calendar release at indexer commit `4c604157bd68d1f5175d88f4ebaaf1de4a4b3ebe`. The Linux native module has SHA-256 `d0693e3136d627f9286e8312dc14cfad6fb6ab56c055150682f8a538c86cd36f`. [Transfer and runtime receipts](stats-kasumi-2026-11-09/verified-production-transfer.json)

The frozen RocksDB checkpoint was at block **28,295,575**, hash `0x285dfb18283c586a7212fbeeb5968f6d0ddeb8df07710ae49141d55e7fb99d8b`. The exporter streamed the default column family in physical key order. The source export, Kasumi import and separate scan of the reopened database each recorded **111,151,194 rows**, **29,436,692,052 logical key/value bytes** and state SHA-256 `25fa2bbf7b4ca671724094f778d8e4a6a4ab56c5e651d3d188c2dd6bcbad7151`. The reopened verification also checked 65 sampled keys with point reads and reverse seeks. The transfer receipt binds database ID `928d76efeca14250869ae22c31854c11` to the existing Stats recovery admission. [Transfer receipts](stats-kasumi-2026-11-09/verified-production-transfer.json) · [Checkpoint and allocation](stats-kasumi-2026-11-09/transfer-footprint.json)

| Allocated database bytes before shadow catch-up | Bytes |
| --- | ---: |
| RocksDB checkpoint | 20,332,560,384 |
| Kasumi import | 4,105,293,824 |
| Difference | 16,227,266,560 (79.81% smaller) |

The retained RocksDB rollback database and checkpoint still count toward host disk usage. [Footprint evidence](stats-kasumi-2026-11-09/transfer-footprint.json)

On Linux ARM64/ext4, four replays of 4,096 recorded finalized BLOCK documents through the indexer's Stats repository, with one fully durable upsert per document and chain RPC outside the timed path, measured **4,364 documents/s on Kasumi vs 3,657 on RocksDB** (19.3% faster). [Benchmark methodology](../../../kasumi/benchmarks/indexer-kv/RESULTS.md) · [Raw measurements](../../../kasumi/benchmarks/indexer-kv/results/live-application-linux.json.gz)

## Service layout

The approved OVH host is `141.94.30.127`. Nginx forwards public GraphQL to `pi-canonical-stats-live.service` on `127.0.0.1:4039`. The stopped private candidate used `pi-canonical-stats-kasumi-shadow.service` on `127.0.0.1:4040`. The writer runs as `pi-indexer`. The independent read-only hold service is `pi-canonical-hold.service` on `127.0.0.1:4010`.

| Artifact | Path on the approved OVH host |
| --- | --- |
| Original RocksDB writer database | `/srv/services/pi-stats-recovery-20261107/data/candidate` |
| Frozen source checkpoint | `/srv/services/pi-stats-recovery-20261107/kasumi-20261109/checkpoints/rocks-live-initial` |
| Kasumi writer database | `/srv/services/pi-stats-recovery-20261107/kasumi-20261109/data/live` |
| Staged indexer runtime | `/srv/services/pi-stats-recovery-20261107/kasumi-20261109/release` |
| Root-owned rollout receipts and helper | `/srv/services/pi-stats-recovery-20261107/kasumi-20261109/rollout` |
| Production unit override | `/etc/systemd/system/pi-canonical-stats-live.service.d/95-kasumi.conf` |
| Saved unit state | `/var/lib/pi-kasumi-cutover-20261109/state.json` |

## Promotion and public verification

At the handoff both writers served block 28,295,781. The production unit started its Kasumi process at 00:34 UTC. During cold catch-up the API reported Stats unavailable. Public Stats were ready with zero lag by 00:39:07 UTC. The protected systemd override survives a restart. The service ran as PID 655570, loaded the pinned native module and held 16 Kasumi descriptors with zero descriptors in the old writer directory. The stopped private writer released its database. At the production sample, Kasumi used **4,119,961,600 bytes**. The retained RocksDB writer used **20,368,433,152 bytes**. [Cutover and canonical RPC receipts](stats-kasumi-2026-11-09/cutover.json)

| Check | Result |
| --- | --- |
| Private writer | 14 reconciled checkpoints from 28,295,757 through 28,295,776. At receipt sealing both writers had advanced to 28,295,778. [Readiness](stats-kasumi-2026-11-09/private-readiness.json) |
| RocksDB and Kasumi query comparison | Full wallet responses agreed for four completed historical days and 18 newly indexed blocks, 28,295,578–28,295,595. [Comparison](stats-kasumi-2026-11-09/database-query-parity.json) |
| Public canonical checkpoint | The public hash for block 28,295,828 matched the live RPC finalized hash. [Receipt](stats-kasumi-2026-11-09/cutover.json) |
| Public readiness and query checks | 18 samples and 17 distinct reconciled checkpoints from 28,295,826 to 28,295,858. All 16 wallet Stats checks passed. All six restricted queries returned `STATS_ENTITLEMENTS_UNAVAILABLE`. [Public acceptance](stats-kasumi-2026-11-09/public-readiness.json) |
| Public browser | WebKit reached **Statistics - Polkaswap**. Volume, Fees, TVL and token supply rendered. All 25 daily-view and 31 monthly-view Volume and Fees bars had coverage. The annual view had 164 covered and 202 unavailable bars. Two GraphQL responses identified missing historical coverage. Browser and console errors were zero. [WebKit receipt](stats-kasumi-2026-11-09/public-browser.json) |
| Browser access | The public CORS preflight returned HTTP 204 and the GraphQL POST returned HTTP 200 for origin `https://polkaswap.io`. The frontend retained the 8 November IPFS root. |

The public acceptance ran for 209.47 seconds. The root-owned `rollout/public-verification.json` pins the public native and WebKit results. Its SHA-256 is `08cce125997a84c88199c4795288a687c686cc13ad3f4d491308cd003d97c8b2`.

The sealed rollout directory also retains the indexer and Kasumi source bundles. The indexer bundle requires base `4c604157` and has SHA-256 `197576071e9346f1a0c65de25c16547d0c0b8bc149b421651f51a2e3b095fe5e`. The Kasumi bundle requires base `86caa65b` and has SHA-256 `1031bd466c3a4d305e77299901c7c1bc6a5f3bd24d88c57511c953262da04dd6`.

## Rollback

Run the following on the approved OVH host to restore the original writer. The helper verifies the saved systemd baseline, restores the previous override, reloads systemd and opens the retained RocksDB database. It checks the public endpoint, canonical progress, CORS and entitlement denials. The frozen migration checkpoint remains separate from the original writer database.

```sh
sudo -n /usr/bin/python3 -I /srv/services/pi-stats-recovery-20261107/kasumi-20261109/rollout/cutover.py rollback
```
