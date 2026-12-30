# Smart viability program: ground rules

SORA v2 · XOR/DAI · Development research · 22 December 2026 UTC

Every agent working on this program reads this file first and follows it without exception. The orchestrator wrote it before any modelling or scoring started.

## 1. The holdout stays untouched

The protected holdout is the sealed v22 forward study (sealed until 2027-01-14T16:00Z). Known locations:

- the whole directory tree `output/smart-twenty-two/` (including `forward/`, `forward/pages/`, `frozen-source/` and `forward/final-holdout.json`);
- `docs/reports/bots-smart-v22-forward-manifest.json`;
- any file whose name contains `holdout`;
- any XOR/DAI market observation later than 2026-12-16T06:00:00Z, from any source.

Never open, list, stat, glob, hash, grep, copy, summarize, fingerprint, modify or evaluate any of these, including their names, sizes, timestamps and other metadata. In practice:

- Do not run `ls`, `find`, `du`, `stat`, `grep -r`, `rg` or globs over the repository root, over `output/`, or over `docs/reports/` as a whole. Scope every search to explicit safe locations: `scripts/bots`, `src/features/bot-trading`, `tests/unit/scripts/bots`, `tests/fixtures/bot-trading` (named files only), `docs/reports/smart-<name>` and named `docs/*.md` files.
- Do not read `docs/reports/smart-validation-v22/` or `docs/bots-super-smart-forward.md` unless your brief explicitly assigns the holdout-boundary task.
- Never run `scripts/bots/smart-validation-holdout.ts`. Never run the command-line entry points of `scripts/bots/super-smart-forward.ts` or `scripts/bots/super-smart-compare.ts`. Importing their pure helpers through the pinned development loader `cohortPanels()` (`scripts/bots/smart-cohort-panels.ts`) is the sanctioned path to the data.
- Before running any existing script, read its source and confirm which files it reads. If it could reach a protected location, do not run it. Report it instead.
- No network requests for market, chain, indexer or price data of any kind. The live market is now inside the holdout period. Web access is for literature and protocol documentation or source code only.
- Once `scripts/bots/smart-viability-guard.mjs` exists, run every simulation and analysis command with it preloaded. Final evidence must be generated under the guard.
- If you meet anything that might be holdout or post-cutoff data and is not on this list, stop touching it and report it to the orchestrator.

### Amendment, 22 December 2026: the list above was incomplete

The boundary review ([holdout-boundary.md](holdout-boundary.md)) is now the authoritative list and the guard enforces it. In addition to the locations above, these are protected:

- the whole `output/` tree (no development input lives there), including the sibling forward trials `output/smart-eleven/` to `output/smart-twenty-one/`, `output/smart-next/` and `output/xor-study/*/forward/`;
- `docs/reports/bots-smart-v<N>-forward-{manifest,initial,warmup}.json` for every trial, `docs/reports/bots-smart-v12-warmup-extension.json` and `bots-smart-v13-warmup-extension.json` (closes from 07:00Z to 11:00Z on 16 December), and all `docs/reports/bots-smart-v11-*` to `bots-smart-v22-*` result files.

Never run or import: `scripts/bots/smart-validation.ts`, `smart-validation-stability.ts`, `smart-idle-bound.ts`, `super-smart-capture.ts`, any `collect-execution-*`, `accumulation-*`, `goal-*`, `historical-*`, `run-causal-*`, `continue-causal-*` script or `extract-archive-history.mjs`; never run `smart-execution.ts` as a command (importing its pure helpers is safe). Never run the specs `smart-validation-holdout`, `smart-validation`, `smart-validation-stability`, `smart-idle-bound`, `smart-v12-windows`, `smart-v17-idle`, `smart-depth-sweep` or `smart-grants`, the whole `unit-scripts` Vitest project, or Vitest without a named spec. Never use `git show`, `git grep` or `git log -p` without a safe path.

From now on every node command runs with the guard preloaded:

```sh
node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/NAME.ts ARGS
NODE_OPTIONS="--import=$PWD/scripts/bots/smart-viability-guard.mjs" \
  node node_modules/vitest/vitest.mjs run --project unit-scripts tests/unit/scripts/bots/NAME.spec.ts
```

## 2. Development data only

Use only the two pinned development panels ending 2026-12-16T06:00Z (`cohortPanels()`; digests asserted in code) and the archived development replays and summaries in `docs/reports/smart-<name>/`. Inspect the loading code before executing any simulation.

## 3. Nothing live

No live trades, wallet connections, signing, production defaults, deployments or releases. Do not change anything under `src/` without the orchestrator's explicit approval.

## 4. Preserve the checkout

The checkout holds about 1,800 untracked files and many modified files from earlier research and from other sessions working at the same time.

- Never run `git add`, `commit`, `stash`, `checkout`, `restore`, `reset`, `clean`, `worktree` or any other command that changes the index or working tree.
- Never modify, move or delete an existing file. Create new files only, under the prefix assigned in your brief. If an existing file seems to need a change, report it.
- Sealed experiments, manifests (`protocol.sha256`, `evidence.sha256`) and archived ledgers (`replay.ndjson.gz`, `summary.json`) are immutable.
- Do not read key or credential files anywhere (for example `sora-key.txt`, `indexer-creds.txt`, `*.key`, `*secret*`, `.env*`).

## 5. Research discipline

The development history has been reused for dozens of experiments. Treat it as heavily explored.

- Freeze each hypothesis, model form and decision rule in a `protocol.md` in your report directory **before** scoring it, and bind it with a `protocol.sha256`. Later changes are appended as dated amendments, never silent edits.
- Design from mechanism and mathematics, not from the outcomes of known dates. Never tune to a known historical date or failure (for example the July 12 start or the July 22 quote hour).
- No large parameter sweeps and no picking the best historical result. Structural sensitivity grids are allowed when every cell is reported and none is selected as a policy.
- Log every experiment, including rejected and exploratory ones, in `experiments.md` in your report directory: what was tried, when, what was frozen, the result, the verdict.
- Evaluate causally and walk-forward. Training labels must mature before the decision that uses them. Purge overlapping windows. A decision may never see future prices, realized execution delays, future queue activity, terminal valuations or whether a group would otherwise have stayed idle.
- The unit of evidence is a distinct calendar start (14 disjoint 14-day starts, ten approved), not a wallet, seed, schedule or overlapping window. Report leave-one-start-out and adjacent-pair deletion. Report by start, regime, delay, liquidity model and group size.
- Report counts with denominators. Keep realized spendable XOR separate from marked inventory. Never count unsold or pending inventory as a realized profitable trade. Totals across repeated simulated wallets are not one user's return.
- The existing reference (one early entry, `docs/reports/smart-second-entry`) stays the comparator. A rejected experiment never becomes the baseline. The existing predeclared gates are not weakened after seeing results.
- Keep hypothetical execution improvements (lower fees, batching, different sizes) strictly separate from what is available today. Never silently assume lower fees.
- Make no claim of predictive validation from the development panels.

## 6. Engineering

- Follow the repository `AGENTS.md` (testing, documentation, security and coding conventions).
- Node 26 (`node` on PATH is v26). Yarn is not on PATH: use `node .yarn/releases/yarn-4.18.1.cjs <command>`. Scripts run as `node --import tsx scripts/bots/<name>.ts` from the repository root.
- Token amounts use exact integer base units (BigInt, 18 decimals) or the approved `FPNumber` helpers. No raw JavaScript floating point in token accounting. Floats are acceptable only for statistics (probabilities, scores), kept visibly apart from balances.
- Every new function has unit tests under `tests/unit/scripts/bots/` named after its module, including independent mathematical cross-checks and adversarial edge cases. On this macOS filesystem names differing only by case collide.
- Run the focused Vitest suites, ESLint and Prettier on your new files, and the focused TypeScript comparison used by recent reports (the project baseline has 370 pre-existing diagnostics; add none).
- No new dependencies.
- The machine is shared and heavily loaded (load average 60–80 on 16 cores from unrelated work). Respect the process cap in your brief, run long jobs in the background and poll them, use generous timeouts, and rerun a timed-out test in isolation before calling it a failure. Never stop a process you did not start.
- Temporary files go under `/private/tmp/claude-501/s/938188815404/scratchpad/<your-agent-name>/`. Durable evidence goes in your assigned report directory. Remove temporary replay trees you create.

## 7. Reporting back

Your final message goes to the orchestrator. Keep it under about 700 words: what you did, the key numbers with denominators, the files you created, what failed or stayed unverified, the risks, and a one-line statement of whether you touched anything protected (the expected answer is no).
