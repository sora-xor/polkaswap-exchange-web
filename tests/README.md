## Testing Conventions

### Running every local Vitest project

Run `node scripts/testing/run-vitest-suite.mjs` from the repository root for a
single pass over application, script and translation tests. It uses the pinned
Yarn release, discovers files from the normal Vitest config and runs each whole
file once. The runner keeps the usual test and hook deadlines, with retries
and Vitest result caching disabled. It deletes its private Node bytecode
directory after all active commands have exited, including on failure.

For full runs only, the file sequencer starts long replays early. The
[priority list](../scripts/testing/suite-order.mjs) identifies independent
replays that can run alongside journal writes or ordinary scripts. The
runner groups the longest studies together, spreads the trading UI fixtures
across commands and keeps each command to at most 200 files. Files in the
same priority band keep Vitest's relative order within each command.

By default the runner reserves at least half the CPU capacity for child processes, Vite
and the host, with a minimum of one Vitest worker. Some replay files start
several children in a single test. A worker count alone understates the
load. On hosts with fewer than 32 available cores the runner starts one
project command at a time and runs independent files in parallel within it.
These are the maximum fork counts on a 16-core host.

| Work | Vitest forks |
| --- | ---: |
| Capture clocks, deadline-sensitive subprocesses, large snapshots, Lifetime, Quant Round Trip, Studio refresh and the Google backup mapper | 1 |
| Chronological validators that apply Git patches in subprocesses | 1 |
| Goal journals, exports, runtime fixtures and the migration relay | 2 |
| Archive evaluators and their replay group | 2 |
| Studies that run multiple modes in parallel | 2 |
| Trading UI and causality replays, in separate commands | 4 |
| Ordinary tests and other studies | 6 |

On hosts with at least 32 available cores, up to two project commands can
share 16 forks. The runner can pair archive replays with trading tests
and ordinary scripts with application tests. Independent studies and
causality replays can use up to 12 and 16 forks respectively. Goal journal
and relay tests keep a separate two-worker queue even on these hosts.
Parallel output lines carry a batch number in brackets. The first failed
command stops new work and the runner drains any other active command.
The full runner sets `TSX_DISABLE_CACHE=1` in child processes. A new private
replay tree uses fresh paths, so writing those transforms to a shared disk
cache would also make many processes scan it at once. Each process still
transforms its TypeScript inputs. The run shares only a temporary Node
bytecode directory and removes it on exit. Nested esbuild processes default
to two Go scheduler threads each and honor an explicit `GOMAXPROCS` setting.

For comparisons with the 16-worker replay benchmark, use
`node scripts/testing/run-vitest-suite.mjs --benchmark` on a host with at
least 16 available cores. This opt-in schedule can occupy the whole machine.
It runs the grant and depth pools alongside the backup mapper after the serial
capture tests. With a full inventory it first drains the historical mixed
journal queue, then runs four chronological validators with eight application
workers. The wider group handles the Vue component tests together when they
fit in one command and the remaining files fit in the other batches. Smaller
benchmark queues use two validators at a time.
All 14 validators, including Anchor, Bid, Patience and Timing, use a private
copy of the validation sources, patch files and test drivers. The original
snapshot builder still restores and verifies the pinned application sources.
With a full inventory the three archive writers start alongside the private
fixtures and UI replay. Indexer and composable tests join the trading queue.
Requote can reuse a fixture slot while the writers finish, with Displacement
and Idle Timing ahead of the shorter studies. The longest studies use all 16 workers. Four application
workers finish during the shorter study batches, leaving the final eight replay
files to run five at a time with up to 15 child processes. The catalog
selection, validation selection and V3 export fixtures use the original ten
blocks per minute in benchmark runs. Both
schedules use identical test discovery, assertions, deadlines and isolation.

Use `yarn test:unit` for the single-worker workflow or to select a test
file. Large builds can still interfere with real subprocess and storage
deadlines. The two accumulation capture fixtures advance their simulated
wall and monotonic clocks on source events, so time spent syncing the
local test store does not change a synthetic receipt's age. They still
exercise late receipts, clock rollback, partial responses and sealed
files. Transport timers and the application's deadlines are unchanged.

The three archive evaluator protocols run in separate files so each owns its
transport spies, journal and cleanup. All three still write, sync and replay
their complete 1,440-valuation episodes. Select all versions with
`yarn test:unit --project unit-scripts goal-qualification-archive-evaluator`.
The journal can prepare both temporary files for a new mark together.
Publishing a valuation waits for the raw state and its directory sync.
Each replay reopens and verifies all evidence. Small raw receipts are read
up to four at a time and large metadata files are read individually. Journal
records and artifacts are also read up to four files at a time. The store
validates the record chain in order and checks every evidence reference,
including repeated uses of one artifact. Both stores wait for all active
reads to close before returning an error.

The calibration, sizing and unwind snapshot tests create nested disposable
trees. Their parent uses the same 460 Screen inputs as the unwind ledger,
so each nested copy retains the pinned sources without copying unrelated
study drivers. For nested replays, the first copy sees just the current spec and
the full script and driver directories. This staging directory stays alive
until all children exit. The eight nested calibration studies keep the complete
script tree and only their own tests and drivers. For the 14 sizing studies
and eight parallel retry studies, the fixture verifies the archived summary
digest before limiting nested script copies to the families used by the
pinned ledger. Each mode builds its own sizing or calibration tree and
runs its original driver. The filter tests retain the full script and driver
directories plus examples of both included and excluded specs.

The completed-study fixture shares read-only export bytes across forks.
Each fork has a private index, requests and edits. Opening a response copies
its body. Accessing `fork.content` makes the underlying files writable in
that fork only. The access-rejection test checks the exact rejection and
verifies the reader never requests the first completion record.

### Wallet runtime

- Mock the wallet runtime through `createWalletMock` from `@tests/stubs/createWalletMock` or by overriding the concrete wallet modules your suite imports.
- `createWalletMock` merges the shared wallet runtime stubs in `tests/stubs/walletRuntime` with required fallbacks such as translations, storages, and `WALLET_CONSTS`, so suites start from a consistent baseline without relying on deleted shim paths.
- Pass overrides for the specific pieces a suite needs, for example:

```ts
import { walletRuntimeFactory } from '@tests/stubs/createWalletMock';

vi.mock(
  '@tests/stubs/walletRuntime',
  walletRuntimeFactory({
    components: { DialogBase: DialogBaseStub },
    api: { kensetsu: { closeVault: vi.fn() } },
  })
);
```

- Reuse stubs exported from `tests/stubs/walletComponents.ts` (e.g., `tokenLogoStub`) instead of redefining local placeholders when possible.

### Offline runtime fixtures

Exact-runtime bot tests use the public, hash-pinned binaries and metadata in
[`fixtures/bots/runtime-artifacts`](fixtures/bots/runtime-artifacts/README.md) and
[`fixtures/bots/runtime-metadata`](fixtures/bots/runtime-metadata/README.md).
Resolve them through `runtime-artifacts.ts` or `runtime-metadata.ts`; tests must
not depend on ignored operator output or an absolute developer checkout path.
The fixture documentation records provenance and explains which inputs are
invented. These fixtures are test inputs, not application or deployment assets.

Reviewed historical source helpers live in
[`fixtures/bots/runtime-tools`](fixtures/bots/runtime-tools/README.md).
Tests provide fake transports and never invoke their collection entrypoints.
The cases proving operating-system network denial require macOS and
`/usr/bin/sandbox-exec`; the portable host and decoder cases run on every
platform. Missing fixture files are errors, not grounds for skipping tests.

`yarn test:unit` runs the application and script projects in separate processes.
The complete script suite includes long offline runtime replays; allow those
cases to finish without replacing their real runtime execution with mocks.

### Historical Smart studies

Run a single study with `yarn test:unit --project unit-scripts tests/unit/scripts/bots/smart-validation.spec.ts`.
The script project uses isolated Node forks so a study can change its working
directory without affecting other tests. [The study setup](unit/scripts/bots/fixtures/smart-study-setup.ts)
installs the research guard before loading the viability studies, including in
their child processes. It runs the earlier source checks and replay commands
from a disposable [Screen snapshot](../scripts/bots/smart-viability-snapshot.ts).
The app and Smart Pairs use the working tree. For the viability snapshot
tests a [private checkout](unit/scripts/bots/fixtures/smart-viability-checkout.ts)
links the complete working sources and archives but includes only the two
snapshot scripts and their spec. The actual builders still create independent
writable copies and check all 156 source pins. The fork restores its working
directory before deleting the fixture.

Ordinary studies and family validators retain their own family's specs and
the complete script and driver directories. This avoids copying other families'
specs into every disposable tree. Snapshot tests, chronological validators and
the two v22 manifest checks keep their separate inputs.

The Unwind ledger setup removes unrelated scripts and specs from its disposable
copy before the nested replays. Each of the three modes still launches a fresh
hash process and checks all 460 inputs. The comparison runs in its own copy.

For causality tests, the private tree keeps the study's spec and drivers along
with all required engine modules and patches. Subsequent mode snapshots avoid recopying
other suites. Lifetime runs the mechanics, cases 38 and 46, and second-round
reserve check against the same verified read-only tree. Each guarded process
owns its clock and ledger. With at least 12 available cores, each case also
splits into its two windows. The `--arm life414|life126 CASE` command writes
only to stdout. The combined rows must match the published causality file
byte for byte in protocol order and pass all individual decision checks.

Fee Cover and Last Chance keep their 360-second deadlines. Balance, Remainder,
Replacement, Resubmit, Retarget and Revisit keep their 240-second deadlines.
Each file runs up to three modes concurrently, capped at one quarter of the
available cores with a minimum of one. Each mode has a private calibration
snapshot, ledger and process.

Use `yarn test:unit --project unit-scripts smart-retry-replay-evidence` to
verify the historical protocol and evidence manifests. The original launchers
are in each report's `sources/` directory, including the Lifetime driver from
before window selection. Other entries are checked at their original paths.
The Smart viability program inventory also tracks the current Lifetime driver
and spec alongside the archived originals.

The same check verifies the original Arrival validation spec in its report's
`sources/` directory and compares every test case with the live spec. The
launcher passes the complete synthetic ledger JSON to the CLI through
file-backed stdin to avoid blocking on a large synchronous pipe.

The Retry and Expiry validation specs retain their original launchers in
the same way. Use `yarn test:unit --project unit-scripts smart-retry-replay-evidence`
for archive-aware verification of both manifests. The historical README
commands assume the original launcher is still at its former path.
Valid ledgers, omitted comparators, mismatched pairs and duplicate dates
still use the CLI with file-backed stdin and the original 12-second child
deadline. The changed-control loop applies the patches once in
a private directory, checks the resulting module against the CLI's pinned
digest, then runs it with independent ledgers for every comparator.
The benchmark also sends every altered ledger through the original CLI
with its 12-second deadline and requires the same comparator rejection.

Keep the original digests. When a pinned bot file changes, save the original
bytes under `docs/reports/smart-viability/sources/<name>.ts.txt` and verify them
against `docs/reports/smart-unwind/screen/summary.json`. The additional seven
copies come from `6a1450766`. The v22 validation test also reads the original
package and lockfile from `cfbdba53a` under `docs/reports/smart-validation-v22/`.
Those two files are test data only. The test never installs old dependencies.
The archived `goal-raw-envelope.ts` retains the original Screen implementation.
The current Node reader uses the built-in SHA-256 implementation on a new copy
of the supplied bytes for each read. The browser keeps the Polkadot implementation.

### Reproducing the prospect report

Run `yarn test:unit --project unit-scripts tests/unit/scripts/bots/smart-prospect-report.spec.ts`
to regenerate the complete report in memory and compare every byte with the published summary.
On machines with at least four available cores, the parent calculates the study design and
three guarded child processes simulate false gains, false dismissals and lost starts. A seed belongs to
one study. The synchronous path runs the same calculations in publication order.

The [archived source](../docs/reports/smart-prospect/sources/) retains the three implementations
from the fourth independent audit. The equivalence spec checks their original digests and compares
the optimized calculations with direct evidence and binomial formulas. The working program manifest
lists both versions. The audit manifests and the expected summary stay unchanged.

### Offline target replay

Repeated estimates can share the verified source and target metadata layouts for the same runtime
profile or owned catalog entry. Each replay still validates fresh receipts, executes its own worker,
checks the complete estimate and disposes the worker. The legacy pool decoder binds a new block
identity on every quote. Run the `goal-target-runtime-replay` and `goal-target-bundle-quote` specs
to exercise those checks.

The two specs use a separate synchronous oracle to prepare expected values.
Within each file identical verified synthetic states, assets and amounts can
share an oracle calculation. Every caller receives a new deep copy. The
validation episode prepares the same verified metadata and synthetic transport
as training, then runs the original episode with the boundary-issued selection.
The training specs generate their full artifacts independently.

### Smart grant comparisons

The grant, depth sweep and forward specs use a pool of Node processes scoped to each file.
Setup imports the real study modules. Each test sends its original commands to
idle workers and receives the results in input order. A worker handles one
cohort at a time. Each depth worker prepares both policies' launch reviews
once for its assigned cohort. The 14% and 49% simulations use those same
approved starts and cumulative close prices. Each simulation computes its
own ledgers and outcomes at all 117 starts. A command for a different
cohort gets fresh reviews, including for a policy shared by adjacent pairs.
Standalone CLI invocations always start fresh.

For the forward study, `forwardGrantExits` runs the direct sale and six
reduced depths for the candidate at the 336-hour close. A regression test
compares all seven results to the corresponding rows in the complete
historical study. The full grant tests continue to exercise every policy,
quote time and stress. A failed replay process stays failed within its
test. After cleanup, the next test can start a fresh pool without repeating
any command from the previous case.

The exhaustive round-trip tests use the same [replay process helper](setup/replay-process.ts)
with contiguous ranges of start times. Advanced Node serialization preserves
integer amounts. Each process accepts one command at a time and a failed
process cannot return results to a later test. Tests of specific presets use
the single-recipe Practice API with the full historical windows. Tests of
the comparison table and the best historical result still run the full
recipe list.

### Wallet backup round trips

The DOM-free mapper spec runs in Node to keep the text encoder and keyring in
the same realm. It checks the public development phrase against a fixed SS58
address before testing recovery. A local Node process
decrypts each JSON export while the mapper creates the next one. The same test
checks every exported address and every identity recovered by the real keyring
under one deadline. Each decoded pair is locked after reading its address.

The Smart v7–v9 fee studies prepare the 201 exact network fees and each
market's cumulative close prices once. Every combination of delay, fee,
policy and horizon still runs its own ledger. The qualification fixture
builds every block callback and minute valuation, carrying forward the
preceding block's hash and reusing the fixed reserve strings.
