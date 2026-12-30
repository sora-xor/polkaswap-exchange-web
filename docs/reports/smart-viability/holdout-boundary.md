# Holdout boundary

SORA v2 · XOR/DAI · Written 22 December 2026 from source code and prose only. No protected file was opened, listed, counted or hashed. [Corrected](#corrections-after-independent-verification) the same day and on 23 December.

> **The deny-list in `ground-rules.md` is incomplete.** It names the v22 study only. Eleven sibling forward trials (v11 to v21) capture the same future hours in their own directories, five post-cutoff closes sit in two ordinary report files, and an ordinary-looking script (`smart-validation.ts`) reads the protected v22 manifest. The guard described below blocks all of them for our own node code. It stops mistakes, not intent.

## What the holdout is

The sealed v22 study scores 672 hourly closes from **2026-12-17T17:00Z to 2027-01-14T16:00Z** (`END` and `FIRST` in `scripts/bots/smart-validation-holdout.ts:28-29`), as two disjoint 14-day grants. Its pages also contain 502 earlier warmup closes, some of them after our cutoff. `docs/bots-super-smart-forward.md` adds two rules that reach beyond v22:

- line 50: keep the whole interval reserved and do not inspect returns for any overlapping trial before the final comparison;
- line 534: earlier trials may be scored only after the overlapping v22 holdout has been evaluated.

The earlier trials start scoring sooner. For v11 the scored interval begins at 2026-12-16T11:00Z, for v12 at 12:00Z.

Our program is stricter: every XOR/DAI observation after **2026-12-16T06:00:00Z** is off limits, scored or not.

## Protected locations

| Location                                                                                                                                                                                | Why                                                               | In ground rules   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------- |
| `output/smart-twenty-two/`                                                                                                                                                              | v22 capture pages, frozen source, final result                    | yes               |
| `docs/reports/bots-smart-v22-forward-manifest.json`                                                                                                                                     | v22 manifest                                                      | yes               |
| Any name containing `holdout`                                                                                                                                                           | v22 result and guard script                                       | yes               |
| `output/smart-eleven/`, `-twelve/`, `-thirteen/`, `-fourteen/`, `-fifteen/`, `-sixteen/`, `-seventeen/`, `-eighteen/`, `-nineteen/`, `output/smart-twenty/`, `output/smart-twenty-one/` | Sibling forward trials with overlapping hours in `forward/pages/` | **no**            |
| `output/xor-study/{guarded,curve,orbit}/forward/`, `output/smart-next/`                                                                                                                 | Earlier forward trials, resumable to later hours                  | **no**            |
| `docs/reports/bots-smart-v<N>-forward-{manifest,initial,warmup}.json`                                                                                                                   | Manifests and capture receipts of every trial                     | v22 manifest only |
| `docs/reports/bots-smart-v12-warmup-extension.json`, `bots-smart-v13-warmup-extension.json`                                                                                             | XOR/DAI closes from 07:00Z to 11:00Z on 16 December               | **no**            |
| `docs/reports/bots-smart-v11-*` to `bots-smart-v22-*` (CSV and Markdown)                                                                                                                | Results of the older studies, partly computed through 11:00Z      | **no**            |
| `docs/reports/smart-validation-v22/`, `docs/bots-super-smart-forward.md`                                                                                                                | Adjacent study and capture instructions                           | restricted        |
| Live sources: `https://pi.soramitsu.io/graphql`, `wss://ws.mof.sora.org`, `wss://mof2.sora.org`, any price site                                                                         | The current market is inside the holdout interval                 | yes               |

No development input lives under `output/`, so the guard denies that whole tree. It also applies the name rules anywhere on disk, which covers other checkouts, archives and snapshots of the same files.

`docs/reports/bots-xor-dai-super-smart-orbit-forward.json` is safe despite its name. It is a pinned development input for 14:00Z on 15 December and `cohortPanels()` needs it.

## Unsafe scripts and commands

Never run these. The guard refuses them, except where noted.

| Script or command                                                                                                                                                                                                | Reason                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `scripts/bots/smart-validation-holdout.ts`                                                                                                                                                                       | Reads and scores the holdout                                                                                |
| `scripts/bots/super-smart-capture.ts`                                                                                                                                                                            | Downloads new closes from the live indexer                                                                  |
| `scripts/bots/super-smart-forward.ts` as a command (`freeze*`, `check`, `score`)                                                                                                                                 | Creates, checks or scores forward trials                                                                    |
| `scripts/bots/smart-validation.ts`                                                                                                                                                                               | Hashes and parses the protected v22 manifest (`validateInputs`, line 39)                                    |
| `scripts/bots/smart-validation-stability.ts`                                                                                                                                                                     | Reads `bots-smart-v22-sweep.csv`                                                                            |
| `scripts/bots/smart-execution.ts` as a command                                                                                                                                                                   | Reads `docs/reports/smart-validation-v22/`. Importing its pure helpers is safe and most study modules do so |
| `scripts/bots/smart-idle-bound.ts`                                                                                                                                                                               | Imports the closes through 11:00Z at module load                                                            |
| Specs `smart-validation-holdout`, `smart-validation`, `smart-validation-stability`, `smart-idle-bound`, `smart-v12-windows`, `smart-v17-idle`, `smart-depth-sweep`, `smart-grants` in `tests/unit/scripts/bots/` | Import the modules or read the files above                                                                  |
| `scripts/bots/collect-execution-*.ts`, `accumulation-*`, `goal-*`, `historical-*`, `run-causal-*`, `continue-causal-*`, `extract-archive-history.mjs`                                                            | Network collectors and archives outside this program                                                        |
| The whole `unit-scripts` Vitest project, or any run without a named spec                                                                                                                                         | Includes the unsafe specs                                                                                   |
| `git show`, `git grep`, `git log -p` without a safe path                                                                                                                                                         | The object store can hold protected files. The guard sees only the command line                             |

`super-smart-compare.ts` as a command only replays development data through 06:00Z, but it prints superseded comparisons. The ground rules exclude it and nothing here needs it.

All other `scripts/bots/smart-*.ts` modules were searched, together with their import closure, for the protected names and for network calls. None matched. A few libraries mention `holdout` harmlessly: `smart-unwind-snapshot.ts` uses the word to skip such files when it copies a snapshot.

## The guard

**It stops mistakes, not intent.** `scripts/bots/smart-viability-guard.mjs` checks the paths that our own node code opens. Code that wants to get around it can. Usage and limits are at the top of the file.

```sh
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/NAME.ts ARGS

NODE_OPTIONS="--import=$PWD/scripts/bots/smart-viability-guard.mjs" \
  node node_modules/vitest/vitest.mjs run --project unit-scripts tests/unit/scripts/bots/NAME.spec.ts
```

`scripts/bots/smart-viability-guard.sb` is an optional second layer enforced by the macOS kernel. It also covers Python, git, shells and native add-ons, which a JavaScript guard cannot see. **It protects contents, not names.** Use both for final evidence:

```sh
sandbox-exec -D REPO="$PWD" -f scripts/bots/smart-viability-guard.sb \
  node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/NAME.ts ARGS
```

In a shell search the profile keeps the contents of protected files unreadable. A listing of `docs/reports` still shows their names, sizes and times. **Name the files you need and never list or search that folder, or one above it, as a whole**, with or without the profile. That is the likeliest mistake. The guard refuses it only for the commands in the table.

| Route to a protected file                                                                                                                                                    | Guard     | Guard and profile                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------ |
| `node:fs`, imports, links, case variants, child `node` processes, workers                                                                                                    | refused   | refused                              |
| `process.binding` for files and processes, `node:sqlite`, `node:wasi`, `node:ffi`, `process.execve`                                                                          | refused   | refused                              |
| `Worker` or `ChildProcess` reached through a prototype or constructor                                                                                                        | refused   | refused                              |
| Command started from node that names the path, or has a wildcard that would match it                                                                                         | refused   | refused                              |
| `grep -r`, `find`, `tar -c`, `cp -R`, `ditto`, `ls -R`, `rm -r`, `diff -r`, `zip -r`, `chmod -R` or `rg` over a parent folder, started from node                             | refused   | refused                              |
| The same search when the command line does not show it: in a script file, by git or Python, by `rg` without a path, with a folder from a variable, or inside a quoted `$(…)` | **read**  | contents refused, **names shown**    |
| `cd docs/reports && cat bots*`, started from node                                                                                                                            | **read**  | contents refused, **names shown**    |
| Shell text started from node that replaces `NODE_OPTIONS`                                                                                                                    | refused   | refused                              |
| `env NODE_OPTIONS= node`, `env -u NODE_OPTIONS node` or `env -i node`, started from node without a shell                                                                     | **read**  | contents refused                     |
| `node --env-file=PATH`, started from node                                                                                                                                    | **read**  | contents refused                     |
| `NODE_OPTIONS` replaced in a script file, or a path built from a variable or inside Python, git or an add-on                                                                 | **read**  | contents refused                     |
| Command typed in a terminal                                                                                                                                                  | not seen  | refused, if started with the profile |
| Hard link made earlier                                                                                                                                                       | **read**  | **read**                             |
| Names, sizes and times in a shell listing, and names from `readdir` with the encoding `hex`, `base64` or `base64url`                                                         | **shown** | **shown**                            |
| Second checkout: names covered by a rule (`holdout`, `frozen-source`, forward records, v11+ records)                                                                         | refused   | refused                              |
| Second checkout: `smart-validation-v22/`, the forward document, `output/smart-eleven` to `twenty-one`                                                                        | refused   | **read** by other programs           |
| Second checkout: anything else under `output/`                                                                                                                               | **read**  | **read**                             |

**Shell commands leave no access log.** `SMART_GUARD_LOG` lists what guarded node processes opened. A clean log therefore does not prove that nothing else was read. For commands started outside node, the only record is what each agent reports.

The guard also refuses this page, because of its name. To format it, pass the text on standard input.

The guard cannot recognise post-cutoff data by content. Assert the last timestamp of anything you load.

## Checked access

Both runs used the guard with `SMART_GUARD_LOG`. The logs contain no protected path.

### `cohortPanels()`

177 grants with 117 approved, 14 primary starts with 10 approved. The last hourly close and the last quarter-hour pool observation are both **2026-12-16T06:00:00.000Z**. The first close, used as prior history, is 2026-03-01T03:00Z. Data files opened:

- `public/bot-history/sora-mainnet-hourly-2026-03-01.json`
- `docs/reports/bots-smart-2026-12-16-hourly.json`
- `docs/reports/bots-smart-{depth,timing,six,eight,nine,ten}-hour.json`
- `docs/reports/bots-xor-dai-super-smart-guarded-hour.json`
- `docs/reports/bots-xor-dai-super-smart-orbit-forward.json`
- `docs/reports/smart-execution/summary.json`
- `tests/fixtures/bot-trading/`: `mainnetFees20260914`, `xorDaiExtension20260920`, `xorDaiExtension20261215`, `xorDaiHourly20261214`, `xorDaiNextHour20261215`, `xorDaiQuarterHourly20261215`, `xorDaiQuarterHourly20261216`, `xorDaiRebound20261215`, `xorDaiRecovery20261215`, `xorDaiSmart20261215`, `xorDaiSmart20261216`, `xorDaiSmart{Forward,Timing,Six,Eight,Nine,Ten}20261216`, `xorDaiSuper20261215`, `xorDaiSuper{Edge,Events,Next,Pulse,Risk,Size}20261215` (all `.json`)

Besides data it opened `tsconfig.json`, five modules in `scripts/bots`, 26 application modules under `src/` and dependencies in `node_modules`.

### `smart-affordable-report.ts docs/reports/smart-affordable/replay.ndjson.gz`

The output is byte-identical to the archived `docs/reports/smart-affordable/summary.json`. It took 18 seconds. Beyond the files above it opened:

- `docs/reports/smart-affordable/`: `replay.ndjson.gz`, `protocol.md`, `protocol.sha256`
- `docs/reports/smart-{cycle,dual-margin,first-group}/`: `replay.ndjson.gz`, `protocol.md`, `protocol.sha256`
- `docs/reports/smart-{second-entry,wallet-earnings}/`: `replay.ndjson.gz`, `evidence.sha256` and, for `second-entry`, `protocol.sha256`
- `docs/reports/smart-requote/protocol.sha256`
- `scripts/bots/smart-{affordable-study,cycle-study,firstgroup-ledger,firstgroup-study}.patch`
- `package.json`

## Corrections after independent verification

22 December 2026, finding 10 of [verification.md](verification.md). The verifier's attempts on stand-in folders are in `verification/attack-guard.txt`, `attack-kernel.txt`, `attack-two-layers.txt` and `attack-builtins-two-layers.txt`.

| Place                       | Before                                                                             | Now                                                                                                                                       | Reason                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The guard, first line       | It "checks every path before node touches it"                                      | It checks the paths our own node code opens, and stops mistakes, not intent                                                               | Internal bindings, two built-in modules and two prototypes went around it                     |
| The guard, former line 77   | The profile "works for shell searches too"                                         | It protects contents. A listing still shows names, sizes and times                                                                        | Shown in `attack-kernel.txt`                                                                  |
| The guard                   | No list of limits                                                                  | Table of routes, and the note that shell commands leave no log                                                                            | A clean log was easy to over-read                                                             |
| Top of the page             | The guard "blocks all of them"                                                     | It blocks them for our own node code                                                                                                      | Same                                                                                          |
| `smart-viability-guard.mjs` | `process.binding`, `node:sqlite`, `node:wasi` and the original classes were usable | Refused, with `node:ffi`, `process.execve`, matching wildcards, shell text passed as an argument and commands that replace `NODE_OPTIONS` | Cheap to close                                                                                |
| `smart-viability-guard.sb`  | Header named only what it adds                                                     | Header also names its limits. The rules did not change                                                                                    | Same                                                                                          |
| Guard spec                  | 11 tests. One failed inside the kernel profile, because it starts the profile      | 15 tests. That one is skipped inside the profile. Two tests pin the documented limits                                                     | The verifier counted three failures there. I could reproduce one, and made a second case safe |

SHA-256 of the guard before: `d373bcc2fd4c10a1bcead59d56176d56e5275a66f93b3e1f98a5795e660cd0d9`. Results archived before this change were made with that version. The change only adds refusals, so those results stand.

### Second pass, 23 December 2026

Findings 28 and 32 of [verification.md](verification.md). The verifier's attempts are in `verification/attack-second-pass.txt`.

| Place                                 | Before                                                                                  | Now                                                                                                           | Reason                                                                                                                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table of routes                       | No row for a search over a parent folder                                                | Two rows: refused when the command line shows it, otherwise read                                              | Finding 28. It is the likeliest mistake, and the guard let it through                                                                                                              |
| `smart-viability-guard.mjs`           | Started `grep -r`, `find`, `tar -c`, `cp -R` and similar programs over any folder       | Refuses them over a folder that has protected entries below it. `rsync` was already refused as a network tool | Same. Everything else about the guard is unchanged                                                                                                                                 |
| Table, `NODE_OPTIONS` row             | "Command started from node that replaces `NODE_OPTIONS` in its text": refused           | Refused in shell text. `env NODE_OPTIONS= node` without a shell is **read**                                   | Tested on a stand-in: the file was read with `NODE_OPTIONS=`, `-u NODE_OPTIONS` and `-i`. The behaviour stays, the row was wrong                                                   |
| Table, two more rows and one extended | Not listed                                                                              | `cd` followed by a wildcard, `node --env-file=PATH`, and names from `readdir` in other encodings              | Same finding. Documented, not closed                                                                                                                                               |
| Header of the guard                   | Same gaps                                                                               | Same corrections                                                                                              | It must agree with this page                                                                                                                                                       |
| Guard spec                            | 15 tests. Two failed when the caller had set `SMART_GUARD_LOG`                          | 18 tests, independent of the caller's log. They pass with and without it, and in the profile with one skipped | Finding 32. A guard around the spec passes its own log on to every child, so clearing the variable was not enough. This explains the two failures that I could not reproduce above |
| Guard spec, one older case            | Asked a shell to list the real `docs/reports` with a wildcard and relied on the refusal | The same words behind `false &&`, so nothing is listed even if the guard is broken                            | No test may depend on the guard to stay away from a real protected folder                                                                                                          |

The new refusals are tested with fake programs that print a word and read nothing. A first draft of that check used real search programs, one of them over `/`. The permission system blocked it before it ran.

SHA-256 of the guard before this change: `983da84d602f0e6b5a7ddd56391f87109aa962ff6e81e88cd21296c95396cd24`. It only adds refusals, so results made with either earlier version stand.
