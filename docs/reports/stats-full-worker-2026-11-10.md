# Paired Stats worker benchmark

The frozen #108a Stats application replayed finalized blocks 28,312,899–28,313,922 on Pi. Both storage engines started from the same 118,110,743 sorted rows. Each timed worker had an independent writable database and a private loopback server that served the previously captured chain responses. Kasumi used the deployed master revision e450e47e. [Source, application, and seed identities](stats-full-worker-2026-11-10/source-and-matched-seeds.json)

All 10 worker modules and 13 repository modules are byte-identical to the shared #110/#111 executable release, as are configuration and recovery code. The later API archive reader, resolver and schema changes were not benchmarked; timing and sampled GraphQL results remain scoped to frozen #108a. [Executable identity](stats-full-worker-2026-11-10/worker-code-identity.json)

This was a very low transaction-activity interval: 1,026 extrinsics across 1,024 blocks, with 1,022 blocks containing one extrinsic. The authenticated bodies contain one legacy-v4 signed extrinsic and 1,025 bare-v5 extrinsics. These measurements describe the full worker processing that corpus against a large database; they do not establish throughput under heavy transaction load. [Authenticated activity counts](stats-full-worker-2026-11-10/replay-activity.json)

| Order | RocksDB start to stop | Kasumi start to stop | RocksDB first fetch to final commit | Kasumi first fetch to final commit |
| --- | ---: | ---: | ---: | ---: |
| RocksDB then Kasumi | 289.366 s | 257.441 s | 259.935 s | 237.603 s |
| Kasumi then RocksDB | 299.052 s | 251.437 s | 269.275 s | 230.936 s |
| Both runs | 588.418 s | 508.878 s | 529.211 s | 468.539 s |

Kasumi took 13.52% less total time and 11.46% less time from first fetch through final commit. Allocated database storage after replay averaged 4,324,900,864 bytes for Kasumi and 20,948,453,376 bytes for RocksDB, a 79.35% reduction. [Per-arm timing and byte counts](stats-full-worker-2026-11-10/paired-workers.json)

All four runs consumed the same 19,499 unique RPC keys and answers and produced the same finalized headers, 1,024 BLOCK snapshots and GraphQL results. The stopped stores agreed on all 118,118,102 sorted rows after checking the permitted wall-clock fields and the reconciliation record’s generated UUID. The production status parser accepted the original worker status records. Independent Pi and MOF2 reads authenticated the canonical headers, ordered bodies, Events, Timestamp and execution code across the full interval. A separate readback verified all 13,347 data-bearing recorded RPCs against MOF2. [Finalized input](stats-full-worker-2026-11-10/finalized-input.json) · [Independent archive readback](stats-full-worker-2026-11-10/full-secondary-input.json)

The clocks measure the worker’s start through graceful stop and its first fetched block through the last acknowledged application write. The Kasumi WAL synchronizes each serial commit. The deployed RocksDB binding uses its default write options and does not request a per-transaction media sync. Both stopped databases passed complete native reopen and readback. Process setup, identity preflight, repository preparation, terminal GraphQL queries and full native rereads run outside those two clocks. The receipts separately record repeated header and node-health polling. These runs measure processing throughput on recorded inputs. Historical Points uses its own kernel, source admissibility and benchmark. [Points comparison](burn-points-2026-11-09/points-kasumi-worker-performance.md)

The first live-tail attempt yielded to the production campaign handoff during catch-up. It collected zero timed blocks. On independent reopen the RocksDB cursor was at 28,314,738 with its 1,410-row core ready. Kasumi had committed the next cursor, with its core reconciliation pending. The next measurement starts both engines from a verified copy of the ready checkpoint. [Interrupted attempt](stats-full-worker-2026-11-10/live-tail-first-interruption.json)

The replacement seeds independently reopened with the same 118,197,819 rows and full logical digest. The original stopped checkpoint remains unchanged. [Ready source verification](stats-full-worker-2026-11-10/live-tail-ready-source.json)

The second attempt paused before timing while the #111 deployment ran. It resumed correctly, but the accumulated heads made its live catch-up much slower than the original startup backfill. It was gracefully closed with zero timed blocks and no open database handles. Its copies remain retained; the third attempt uses the same sealed seeds and unchanged code, with a freshly observed startup head. [Second untimed attempt](stats-full-worker-2026-11-10/live-tail-second-interruption.json)
