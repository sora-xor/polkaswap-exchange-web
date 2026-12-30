# Pi indexer upgrade to Kasumi 8eef9cd0

On December 28, 2026, Pi switched its production writer and GraphQL API to [Kasumi
`8eef9cd0`](https://github.com/soramitsu/kasumi/commit/8eef9cd0db6f66895a22be7da7a390edb0e13abe) on the
existing live database. GitHub still reported this commit as remote HEAD after the switch.

## Release identity

Polkaswap selected `https://pi.soramitsu.io/graphql` in its public `env.json`. The production service on the
approved OVH host is `pi-canonical-stats-live.service`. Its API and worker use one embedded Kasumi database.
This release changes the native Node module. It preserves all 307 files in the application inventory from
`ff45aeb518c5ce2abc57b1cdbc8f6b68d3a1feb8`, the existing dependencies, canonical recovery admission, strict
commit durability, background merges and 64 MiB read cache. There was no frontend build, IPFS publication or
CDN change.

| Item | Identity |
| --- | --- |
| Kasumi remote HEAD on master | `8eef9cd0db6f66895a22be7da7a390edb0e13abe` |
| Node runtime | Linux x86-64, Node.js 24.22.2 |
| Prior module SHA-256 | `1f2bc965523a40b183060083d52a3e25441d7cc428c12ed5f311382255da3d43` |
| New module SHA-256 | `c40f045a202e5ea586d6a37e1e834602066a8e0bcbc804825c164f504220aace` |
| Runtime inventory SHA-256 | `cf88b8b44c77376596be9a94196653d7998f2de3ba3eaa8177488352aeb6d427` |
| Controller inventory SHA-256 | `96b3a801e03dc1778281825ff7d3abe5f363af6d404376f29638d3bbfacac339` |
| Systemd override | `zz-121-kasumi-head.conf` |
| Override SHA-256 | `c73f22a23cb0c98e9a91ef08fd158c21313ad54d3bfda4854b53b08db94a7f9b` |
| Live database ID | `928d76efeca14250869ae22c31854c11` |

From a clean export of the pinned commit, the build used Rust 1.97.1 and `cargo zigbuild --locked --release
--target x86_64-unknown-linux-gnu.2.36 -p kasumi-live-node`. The build used the default features. The prior
deployment already used background merges. This release did not benchmark throughput.

## Preparation and capacity

The existing startup guard requires at least 101 GiB free. With about 20 GiB available, it refused a private
trial that used a capped temporary filesystem for mutable data and read-only mounts for the two largest
immutable files. The trial never served traffic. Its unit and mounts were removed. The permanent writer
remained on the previous release. The guard stayed in force.

The owner approved clearing inactive Harunori compiler outputs and retiring five old Pi rehearsal databases
after a verified local backup. The cleanup preserved the three final Harunori binaries by hash. The database
inventory covered the November 10 incoming bridge canaries, November 20 bridge preview and December 12
bridge pressure rehearsals. Active storage, recovery evidence, rollback copies and the independent read-only
hold on port 4010 are separate from these rehearsals.

Before removal, the operator reconstructed all 52 files from 40 unique backup objects on the Mac, verified
each SHA-256 digest and opened all five copies with Kasumi in read-only mode. Pi then repeated the checksum,
service, lock, inode and open-handle checks. The backup and restored files remain on the operator's Mac in
the private backup directory `pi-kasumi-rehearsals-20261227-8eef9cd0`. The SHA-256 of `inventory.json` is
`ce44f688dffbf5edaa31327d447b5e537759a3b2ff56dce169a264039d622811`.

The two cleanup steps reclaimed 69,450,522,624 and 54,549,598,208 bytes respectively, about 115.5 GiB in
total. No other existing data directories were retired.

## Tests

- All 35 upstream live and replay Node tests passed in an isolated Linux service on the target Node version.
  A separate 885-commit test alternated the previous and candidate modules across checkpoints and
  write-ahead log reopens.
- The indexer's Kasumi storage and Polkamarkt worker suites passed all 24 tests against a local build of the
  same Kasumi source.
- Nine release preparation tests and ten full rehearsal and activation tests passed locally. They cover
  immutable inventory enforcement, process and mount identity, capacity, listener counters and rollback.

## Rehearsal and traffic handoff

All times are UTC. On December 27 at 23:57 the original public service reported block 28,898,000 with zero
lag. The controller pinned generation 2,567,576, copied 13 immutable runs and a 13,775-byte WAL prefix into
a separate directory and checked the database ID, device and distinct inodes. The private service ran on
loopback port 4040 with 115,555,848,192 bytes free at its launch check.

The first process check ran before Node had mapped the addon. A two-minute probe also expired during the
initial analytics load. The same process then passed the unchanged executable mapping, database, mount and
full readiness checks. On December 28 at 00:05 both services matched the local SORA v2 archive at finalized
block 28,898,077, including the hash and timestamp. The comparison included 50 markets, historical counters,
24 hourly and seven daily flow and TVL buckets, 24 hourly creation buckets, contiguous block queries, and
both public Burn intervals.

The daily New Accounts projection was already failing on the old service. Both listeners returned
`GRAPHQL_EXECUTION_MEMORY_LIMIT_EXCEEDED` for the daily `NetworkChartCreationFlows` operation. The
comparison records this as a failure. The 64 MiB execution limit remains unchanged.

The operator confirmed the remote HEAD again before activation at 00:06. The controller paused campaign
admission, acquired its lock, rechecked both writers against block 28,898,082 and verified the temporary
nginx route by counting successful GraphQL requests. An external check through the published site
configuration reached block 28,898,085 with zero lag while the permanent worker was restarting. The
permanent service started at 00:06:46 and mapped the new module.

## Production verification

The permanent service passed its first readiness check at block 28,898,121 and advanced to 28,898,123 with
zero lag against the archive. At 00:10 the public probes reached the original port 4039 at block 28,898,124.
Its successful POST counter rose from 109 to 111. The controller restored normal routing, removed the
temporary rule and resumed the admission timer. Nginx configuration tests passed with existing warnings
about the variables hash size and the open file limit for the test process.

- After handoff the public market check returned 50 markets, 48 DPM markets, one active market and six
  resolved markets. The archive verified the block hash and timestamp at heights 28,898,127 and 28,898,128.
- The published site at IPFS root `bafybeid4y7kkxe3yawepgsqh334tmdygs52uj64wwp7ia5qjyf63uwfelq` continued
  selecting Pi. The cross-origin preflight returned HTTP 204 and allowed the Polkaswap origin, POST and
  Content-Type.
- The external chart comparison reached block 28,898,131 and 2,839,656 indexed blocks. The only query
  failure was the same daily New Accounts memory limit seen before activation. The July 22 historical
  counters remained 143 transactions, eight incoming bridge transactions and zero outgoing.
- At 00:11 the operator removed the stopped temporary service, its separate database at inode `89657021` and
  the test scratch files. Both temporary ports were clear. The public archive check passed again at block
  28,898,134. The live process at PID `1434482` used the new executable mapping and the original database at
  inode `69732827`, with zero automatic restarts. The hold service on port 4010 and campaign timer were
  active. The controller's dry run reported the same campaign through 28,191,816. The filesystem had
  139,174,633,472 bytes available.
- At 00:12:08 the external `node scripts/ops/stats-status.mjs` check passed at block 28,898,137 with zero
  lag. Stats and history were ready. The historical campaign covered 77 burns through block 28,191,816. The
  recent interval began at 28,191,817 and covered 31 burns through the indexed head. Current views and
  personal entitlements remained uncertified.

## Evidence and rollback

On the approved Pi host, the following paths are relative to `/srv/services/pi-stats-recovery-20261107`.

- `pi-kasumi-20261227-8eef9cd0/` holds the active application, native module and pinned runtime inventory.
  Its `full-rehearsal/` directory retains snapshot and routing receipts, API comparisons, and activation and
  cleanup logs.
- `pi-kasumi-kit-20261227-8eef9cd0/` holds the operator scripts, the storage retirement log, the initial
  rehearsal log and the successful follow-up readiness log. The SHA-256 of `full.sha256` is
  `7e3045015468010f7657ab8c8a4c9a40f4fdc1095eac59a96c932cf87f428dd6`.
- The installed campaign controller recognizes both the old and new runtime inventories. Its campaign
  selection and evidence requirements remain unchanged.
- The previous application is `pi-telemetry-20261226/release`. Its addon remains at
  `pi-latency-20261226/tools/kasumi-live.node`. The live store remains `kasumi-20261109/data/live`.

For a rollback while this is the top layer, first verify both runtime inventories, the database identity,
the absence of a fence or pending campaign and the predecessor's ability to open a fresh private copy. Use
the established temporary routing procedure with a verified writer. Pause the admission timer and hold the
controller lock during the switch. Check the installed override against its digest above, remove only
`zz-121-kasumi-head.conf` and reload systemd. Verify the complete prior runtime including
`zz-120-pi-telemetry.conf` before restarting the permanent service on the current live store. Check the
mapped addon, database handles, canonical head and advancing checkpoints. Restore normal routing and verify
that public requests reach the permanent service. Remove the temporary rule and resume the timer before
retiring the private copy. Never rewind the database or start the pre-recovery writer.
