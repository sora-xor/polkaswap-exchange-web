# Smart forward studies for SORA v2 XOR/DAI

The new launch study compares Smart v20, v21 and v22 on the same future hourly pool observations. Each trial has its own source, manifest and observations. Their test periods can overlap and share market events. A freeze or a partial capture provides **no evidence of future performance**. Freezing, checking and scoring run offline. The separate capture command reads the approved public Pi endpoint. Neither command uses a wallet or submits trades.

| Frozen trial                        | Compared policies |
| ----------------------------------- | ----------------- |
| [v22](#resume-the-frozen-v22-study) | v20, v21 and v22  |
| [v21](#resume-the-frozen-v21-study) | v19, v20 and v21  |
| [v20](#resume-the-frozen-v20-study) | v18, v19 and v20  |
| [v19](#resume-the-frozen-v19-study) | v17, v18 and v19  |
| [v18](#resume-the-frozen-v18-study) | v16, v17 and v18  |
| [v17](#resume-the-frozen-v17-study) | v15, v16 and v17  |
| [v16](#resume-the-frozen-v16-study) | v14, v15 and v16  |
| [v15](#resume-the-frozen-v15-study) | v13, v14 and v15  |
| [v14](#resume-the-frozen-v14-study) | v12, v13 and v14  |
| [v13](#resume-the-frozen-v13-study) | v11, v12 and v13  |
| [v12](#resume-the-frozen-v12-study) | v10, v11 and v12  |
| [v11](#resume-the-frozen-v11-study) | v9, v10 and v11   |

## Resume the frozen v22 study

Use the [December 17 v22 manifest](reports/bots-smart-v22-forward-manifest.json) and [initial receipt](reports/bots-smart-v22-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v22-2026-12-18.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v22_source="$repo/output/smart-twenty-two/frozen-source"
v22_study="$repo/output/smart-twenty-two/forward"
v22_digest=deaf5be29fdd61a534c090a11f10100c21e1789e3b4ee3b4ef0617f3cf9b6942
run_v22_study() (
  cd "$v22_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v22_study check "$v22_study/manifest.json" "$v22_digest" "$v22_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v22-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v22_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v22_study/manifest.json" "$v22_digest" "$v22_study/pages")
run_v22_study check "$v22_study/manifest.json" "$v22_digest" "$v22_study"/pages/*.json
```

Keep the whole interval reserved for the [v22 validation study](reports/smart-validation-v22/README.md). Do not inspect returns for any overlapping trial before the final comparison. After the last close on January 14, 2027 at 16:00 UTC, save a complete receipt and follow [the evidence review](#score-once-after-review). Verify 502 warmup hours, all 672 scored closes, zero missing hours and the original six page hashes.

```sh
run_v22_study check "$v22_study/manifest.json" "$v22_digest" "$v22_study"/pages/*.json > "$v22_study/complete-receipt.json"
```

Set `v22_evidence` to the independently reviewed final `evidenceSha256` and run the [v22 scoring guard](../scripts/bots/smart-validation-holdout.ts) from the project root. It checks the stored source, uses the frozen evaluator and writes `final-holdout.json` once. Retain its printed SHA-256 with the evidence. The two full 14-day grants are the primary comparison. Each first week is part of its full grant.

```sh
node --import tsx scripts/bots/smart-validation-holdout.ts \
  --receipt "$v22_study/complete-receipt.json" --evidence-sha256 "$v22_evidence"
```

## Resume the frozen v21 study

Use the [December 17 v21 manifest](reports/bots-smart-v21-forward-manifest.json) and [initial receipt](reports/bots-smart-v21-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v21-2026-12-17.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v21_source="$repo/output/smart-twenty-one/frozen-source"
v21_study="$repo/output/smart-twenty-one/forward"
v21_digest=9ddb36efef7d3d5548d533ff1a892e16309ad9270b87fb88d95557682ac6fca7
run_v21_study() (
  cd "$v21_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v21_study check "$v21_study/manifest.json" "$v21_digest" "$v21_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v21-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v21_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v21_study/manifest.json" "$v21_digest" "$v21_study/pages")
run_v21_study check "$v21_study/manifest.json" "$v21_digest" "$v21_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v21_evidence` to the accepted final digest for this trial.

```sh
run_v21_study score "$v21_study/manifest.json" "$v21_digest" "$v21_evidence" "$v21_study"/pages/*.json > "$v21_study/report.json"
```

## Resume the frozen v20 study

Use the [December 17 v20 manifest](reports/bots-smart-v20-forward-manifest.json) and [initial receipt](reports/bots-smart-v20-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v20-2026-12-17.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v20_source="$repo/output/smart-twenty/frozen-source"
v20_study="$repo/output/smart-twenty/forward"
v20_digest=4438f68a94b894cb4ca5500b6a646087f86ca92dcc07697b7fa892f38a9ca82b
run_v20_study() (
  cd "$v20_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v20_study check "$v20_study/manifest.json" "$v20_digest" "$v20_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v20-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v20_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v20_study/manifest.json" "$v20_digest" "$v20_study/pages")
run_v20_study check "$v20_study/manifest.json" "$v20_digest" "$v20_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v20_evidence` to the accepted final digest for this trial.

```sh
run_v20_study score "$v20_study/manifest.json" "$v20_digest" "$v20_evidence" "$v20_study"/pages/*.json > "$v20_study/report.json"
```

## Resume the frozen v19 study

Use the [December 17 v19 manifest](reports/bots-smart-v19-forward-manifest.json) and [initial receipt](reports/bots-smart-v19-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v19-2026-12-17.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v19_source="$repo/output/smart-nineteen/frozen-source"
v19_study="$repo/output/smart-nineteen/forward"
v19_digest=4c4c2dc3a7c6e161090438bb6718869889dc9abac938f196ae7f77e5791bb25c
run_v19_study() (
  cd "$v19_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v19_study check "$v19_study/manifest.json" "$v19_digest" "$v19_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v19-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v19_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v19_study/manifest.json" "$v19_digest" "$v19_study/pages")
run_v19_study check "$v19_study/manifest.json" "$v19_digest" "$v19_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v19_evidence` to the accepted final digest for this trial.

```sh
run_v19_study score "$v19_study/manifest.json" "$v19_digest" "$v19_evidence" "$v19_study"/pages/*.json > "$v19_study/report.json"
```

## Resume the frozen v18 study

Use the [December 17 v18 manifest](reports/bots-smart-v18-forward-manifest.json) and [initial receipt](reports/bots-smart-v18-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v18-2026-12-17.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v18_source="$repo/output/smart-eighteen/frozen-source"
v18_study="$repo/output/smart-eighteen/forward"
v18_digest=f32058ee4d8fe36fcded5b18b794563133a6673605ad65dccafdfd844b1dbffa
run_v18_study() (
  cd "$v18_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v18_study check "$v18_study/manifest.json" "$v18_digest" "$v18_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v18-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v18_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v18_study/manifest.json" "$v18_digest" "$v18_study/pages")
run_v18_study check "$v18_study/manifest.json" "$v18_digest" "$v18_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v18_evidence` to the accepted final digest for this trial.

```sh
run_v18_study score "$v18_study/manifest.json" "$v18_digest" "$v18_evidence" "$v18_study"/pages/*.json > "$v18_study/report.json"
```

## Resume the frozen v17 study

Use the [December 17 v17 manifest](reports/bots-smart-v17-forward-manifest.json) and [initial receipt](reports/bots-smart-v17-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v17-2026-12-17.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v17_source="$repo/output/smart-seventeen/frozen-source"
v17_study="$repo/output/smart-seventeen/forward"
v17_digest=c85dc0084447b52c42f81adbd9e245c86e327efbd5a967dea8d97e7fdcc5375f
run_v17_study() (
  cd "$v17_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v17_study check "$v17_study/manifest.json" "$v17_digest" "$v17_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v17-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v17_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v17_study/manifest.json" "$v17_digest" "$v17_study/pages")
run_v17_study check "$v17_study/manifest.json" "$v17_digest" "$v17_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v17_evidence` to the accepted final digest for this trial.

```sh
run_v17_study score "$v17_study/manifest.json" "$v17_digest" "$v17_evidence" "$v17_study"/pages/*.json > "$v17_study/report.json"
```

## Resume the frozen v16 study

Use the [December 16 v16 manifest](reports/bots-smart-v16-forward-manifest.json) and [initial receipt](reports/bots-smart-v16-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v16-2026-12-16.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v16_source="$repo/output/smart-sixteen/frozen-source"
v16_study="$repo/output/smart-sixteen/forward"
v16_digest=035448e0b86146b9353c57a71345a8d8ec27ea103f2379bee142e5fb574e1d93
run_v16_study() (
  cd "$v16_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v16_study check "$v16_study/manifest.json" "$v16_digest" "$v16_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v16-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v16_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v16_study/manifest.json" "$v16_digest" "$v16_study/pages")
run_v16_study check "$v16_study/manifest.json" "$v16_digest" "$v16_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v16_evidence` to the accepted final digest for this trial.

```sh
run_v16_study score "$v16_study/manifest.json" "$v16_digest" "$v16_evidence" "$v16_study"/pages/*.json > "$v16_study/report.json"
```

## Resume the frozen v15 study

Use the [December 16 v15 manifest](reports/bots-smart-v15-forward-manifest.json) and [initial receipt](reports/bots-smart-v15-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v15-2026-12-16.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v15_source="$repo/output/smart-fifteen/frozen-source"
v15_study="$repo/output/smart-fifteen/forward"
v15_digest=2f4bcd4d7b41f151e27b9e4a3e04e882507e88bc73a32bc8637d10fb1c594d02
run_v15_study() (
  cd "$v15_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v15_study check "$v15_study/manifest.json" "$v15_digest" "$v15_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v15-forward-initial.json"
```

This trial has the same dates and first six source page hashes as v14. The manifest and evidence digest are specific to v15. Keep the studies separate. The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The [completed v15 warmup](reports/bots-smart-v15-forward-warmup.json) adds page seven and verifies all 502 closes through 14:00 UTC with no scored data. Before appending observations, repeat the check above with `000[1-7].json` and `bots-smart-v15-forward-warmup.json`. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v15_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v15_study/manifest.json" "$v15_digest" "$v15_study/pages")
run_v15_study check "$v15_study/manifest.json" "$v15_digest" "$v15_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v15_evidence` to the accepted final digest for this trial.

```sh
run_v15_study score "$v15_study/manifest.json" "$v15_digest" "$v15_evidence" "$v15_study"/pages/*.json > "$v15_study/report.json"
```

## Resume the frozen v14 study

Use the [December 16 v14 manifest](reports/bots-smart-v14-forward-manifest.json) and [initial receipt](reports/bots-smart-v14-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v14-2026-12-16.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v14_source="$repo/output/smart-fourteen/frozen-source"
v14_study="$repo/output/smart-fourteen/forward"
v14_digest=addfd3449e8f0aabd453a8157746523ac0ca05db741888f987211f2458ed0f51
run_v14_study() (
  cd "$v14_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v14_study check "$v14_study/manifest.json" "$v14_digest" "$v14_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v14-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v14_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v14_study/manifest.json" "$v14_digest" "$v14_study/pages")
run_v14_study check "$v14_study/manifest.json" "$v14_digest" "$v14_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v14_evidence` to the accepted final digest for this trial.

```sh
run_v14_study score "$v14_study/manifest.json" "$v14_digest" "$v14_evidence" "$v14_study"/pages/*.json > "$v14_study/report.json"
```

## Resume the frozen v13 study

Use the [December 16 v13 manifest](reports/bots-smart-v13-forward-manifest.json) and [initial receipt](reports/bots-smart-v13-forward-initial.json) with the source retained at freeze. The [research report](reports/bots-smart-v13-2026-12-16.md) records the exact test interval. From the repository root, verify the initial six pages offline before appending any new pages.

```sh
repo="$PWD"
v13_source="$repo/output/smart-thirteen/frozen-source"
v13_study="$repo/output/smart-thirteen/forward"
v13_digest=1ef4ed7e313a288417d6c2da1ce0c0c3198e0e527099b19e5f25f879de642f97
run_v13_study() (
  cd "$v13_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v13_study check "$v13_study/manifest.json" "$v13_digest" "$v13_study"/pages/000[1-6].json |
  node -e '
    const fs = require("node:fs");
    const expected = JSON.parse(fs.readFileSync(process.argv[1]));
    const checked = JSON.parse(fs.readFileSync(0));
    delete checked.nextPageSeconds;
    delete expected.nextPageSeconds;
    require("node:assert/strict").deepEqual(checked, expected);
  ' "$repo/docs/reports/bots-smart-v13-forward-initial.json"
```

The study directory holds an identical copy of the manifest. The six pages cover 501 of 502 warmup hours. The next request interval changes with the clock, so the check compares every receipt field except `nextPageSeconds`. To resume collection, use the retained source, keeping the same manifest, digest and page directory.

```sh
(cd "$v13_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v13_study/manifest.json" "$v13_digest" "$v13_study/pages")
run_v13_study check "$v13_study/manifest.json" "$v13_digest" "$v13_study"/pages/*.json
```

Follow [the evidence review](#score-once-after-review) only after all 672 scored closes arrive. Set `v13_evidence` to the accepted final digest for this trial.

```sh
run_v13_study score "$v13_study/manifest.json" "$v13_digest" "$v13_evidence" "$v13_study"/pages/*.json > "$v13_study/report.json"
```

## Resume the frozen v12 study

The [December 16 v12 trial](reports/bots-smart-v12-2026-12-16.md#verification-and-forward-study) is already frozen. Its [manifest](reports/bots-smart-v12-forward-manifest.json) and [initial receipt](reports/bots-smart-v12-forward-initial.json) are separate from v11. From the repository root with Node 26 and the retained dependencies, check the archived source and pages.

```sh
repo="$PWD"
v12_source="$repo/output/smart-twelve/frozen-source"
v12_study="$repo/output/smart-twelve/forward"
v12_manifest="$repo/docs/reports/bots-smart-v12-forward-manifest.json"
v12_digest=0b83c72c44eb7108113970391d8abfa645fc5c25190afac39ab8d5931b9eab13
run_v12_study() (
  cd "$v12_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v12_study check "$v12_manifest" "$v12_digest" "$v12_study"/pages/*.json
```

Match the first six hashes to the initial receipt. They cover 501 warmup hours through 10:00 UTC. The seventh page completed the 502-hour warmup through 11:00 UTC on December 16. The [full warmup receipt](reports/bots-smart-v12-forward-warmup.json) has zero scored closes and evidence SHA-256 `c6d126b4d354f7eade44c003fd7476e3e99f555ed8e00eb57158685019a98d83`. To verify this prefix after additional pages arrive, pass `"$v12_study"/pages/000[1-7].json` to the checker. The next available request can change with the clock. The ordered page hashes and evidence digest must still match.

The 672 scored closes run from 12:00 UTC on December 16, 2026 through 11:00 UTC on January 13, 2027. Resume read-only collection of finalized hours from the retained source and keep each receipt separately.

```sh
(cd "$v12_source" && node --import tsx scripts/bots/super-smart-capture.ts "$v12_manifest" "$v12_digest" "$v12_study/pages")
run_v12_study check "$v12_manifest" "$v12_digest" "$v12_study"/pages/*.json
```

Once all 672 scored hours are present, follow [the evidence review](#score-once-after-review). Use the reviewed final digest for this study as `v12_evidence`.

```sh
run_v12_study score "$v12_manifest" "$v12_digest" "$v12_evidence" "$v12_study"/pages/*.json > "$v12_study/report.json"
```

## Freeze before observing the test interval

From the repository root with Node 26, after finishing the strategy changes, create a new manifest. Keep the original checkout, dependencies, manifest bytes and the printed SHA-256 in an independently dated review record before the next hour starts. The file is created exclusively. Changing a rule or seeing data before the freeze invalidates that trial. Start any new trial after the last inspected hour.

```sh
study="$(mktemp -d)"
mkdir -p "$study/pages"
run_forward_study() {
  node --import tsx scripts/bots/super-smart-forward.ts "$@"
}
run_forward_study freeze-smart-twenty-one "$study/manifest.json"
```

Set `manifest` to the 64-character `manifestSha256` recorded at freeze. Do not recompute it from a subsequently supplied file.

```sh
run_forward_study check "$study/manifest.json" "$manifest"
```

## Smart launch studies

`freeze-smart-twenty-one` locks the policy implementations including `drawdown-budget.ts`, `impact-budget.ts`, `liquidity-budget.ts`, `adaptive-entry.ts`, `frontier-order.ts` and `resilient-order.ts`, sizing and crowding rules, launcher, replay, cost inputs and evidence checks before scoring. The pinned reserve observation in `inspectedHour` is the [06:00 UTC close on 16 December 2026](reports/bots-smart-ten-hour.json). The [fee evidence](../tests/fixtures/bot-trading/xorDaiSmartTen20261216.json) comes from block 28,742,433. The [v12 warmup](#resume-the-frozen-v12-study) already reached 11:00 UTC that day. The new study uses that later time as its earliest permissible freeze (`lastInspectedAt`). A freeze predating the evidence fails. The checker validates the retained source bytes, the closing block and successor, and the reserves wherever the evidence overlaps. Never substitute an older manifest or move the cutoff back to include data already seen.

The cutoff rounds up to the next UTC hour boundary. The first scored close is one hour later. Collect all **502 prior closes and 672 scored closes** in chronological order. The 502 prior closes plus the first signal provide a 336-hour review with 167 additional hours of indicator history. No rows later than the launch enter its review. Each policy and cost schedule gets a separate 3 XOR two-way quote against the launch reserves and its own impact ceiling computed from the review. A missing quote, insufficient median depth or either direction exceeding 5% is a rejected review. Report these rejections separately from admitted sessions with no fills.

The study starts two disjoint 336-hour grants, each with 10 XOR including the 2 XOR fee reserve, a 2 XOR base and 3 XOR maximum. The day-seven score uses only the first 168 hourly observations of its grant, keeping the original 14-day expiry and execution opportunities. The 336-hour report replays from the same start and carries the entire position and fees through day seven. The four reports represent **two** starts. Neither the first-week score nor the second week should be interpreted as a fresh bot expiring after seven days.

Ordinary costs assume the pinned network fee of 0.100020612589707326 XOR per swap, directional pool fees of 0.6% and 0.600000000000000018%, and 0.5% slippage. Higher costs use 0.125025765737134158 XOR per swap with 1% slippage. Both are frozen assumptions. A finalized hourly reserve observation cannot establish when the browser first received it or what a live wallet could actually sign.

The primary `direct` simulation quotes and executes at the decision close. This assumes immediate availability. Each additional scenario changes one execution condition.

| Scenario                    | Assumption                                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `delayed-inclusion`         | A submitted order reaches the pool 60 minutes after the quote. An unobserved receipt stays pending.                                                            |
| `competing-quote`           | One equal-size order in the same direction reaches the pool before the refreshed quote.                                                                        |
| `competing-inclusion`       | One such order reaches the pool after signing and before execution.                                                                                            |
| `failed-buy`, `failed-sell` | The first eligible order on that side fails, spends its network fee and leaves the input unswapped. A null `forcedFailureAt` means no eligible order occurred. |
| `missed-close`              | The first otherwise executable purchase signal is stale. Skip it without submitting or charging a fee.                                                         |
| `fee-rise`                  | Increase each direction’s network fee by 25%, rounded up to the next base unit, from the second close. Keep the original review.                               |
| `thin-exit`                 | Only the sale side has reduced depth. Compare 50%, 25%, 15%, 14%, 13% and 10% separately.                                                                      |

Read `reviews` before `outcomes`. Compare spendable `cashXor` and `cashChangeXor`, completed cycles, lost cycles, failed orders, maximum drawdown, `heldDai`, `terminalMark` and `markedChangeXor` together. Partial sales add their actual proceeds to cash. A cycle counts once, when its final DAI sells. For an unfinished cycle, `openPrincipalXor` is the original order size. `settledChangeXor` excludes the open cycle's purchases and partial sales and debits any failed fees immediately. `networkFeesXor` already includes `failedFeesXor`. Do not subtract them again. A pending order has no assumed receipt or fee. All results remain simulations, including a complete 28-day score.

## Resume the frozen v11 study

The [December 16 trial](reports/bots-smart-v11-2026-12-16.md#forward-test) has already been frozen. Its [original manifest](reports/bots-smart-v11-forward-manifest.json) binds 40 input files. Use the exact retained directory as the working directory so TypeScript aliases, relative data paths and source hashes resolve to that checkout. Start at the repository root using Node 26 and dependencies installed from the retained lockfile. Preserve the original manifest, seven warmup pages and subsequent receipts. This offline check supersedes the earlier root-directory command.

```sh
repo="$PWD"
v11_source="$repo/output/smart-eleven/frozen-source"
v11_study="$repo/output/smart-eleven/forward"
v11_manifest="$repo/docs/reports/bots-smart-v11-forward-manifest.json"
v11_digest=ba8f8eb1a70b26551f99e6b5dc64c8af55945b00371662d9fb2dda08cd201ec3
run_v11_study() (
  cd "$v11_source" && node --import tsx scripts/bots/super-smart-forward.ts "$@"
)
run_v11_study check "$v11_manifest" "$v11_digest" "$v11_study"/pages/*.json
```

Compare the first seven ordered hashes to the [complete warmup receipt](reports/bots-smart-v11-forward-warmup.json). That prefix covers 502 warmup closes and zero scored closes. The remaining 672 closes run from 11:00 UTC on December 16, 2026 through 10:00 UTC on January 13, 2027. To request more completed hours from Pi, run the retained capture script in the same directory. Retain its printed receipt separately each time.

```sh
(
  cd "$v11_source" &&
    node --import tsx scripts/bots/super-smart-capture.ts "$v11_manifest" "$v11_digest" "$v11_study/pages"
)
run_v11_study check "$v11_manifest" "$v11_digest" "$v11_study"/pages/*.json
```

After [reviewing the complete capture](#score-once-after-review), set `v11_evidence` to the accepted final digest specific to v11.

```sh
run_v11_study score "$v11_manifest" "$v11_digest" "$v11_evidence" "$v11_study"/pages/*.json > "$v11_study/report.json"
```

If the retained files are unavailable, restore the verified snapshot before continuing. Running `freeze-smart-eleven` again creates a different study.

## Earlier studies

The manifest binds the replay sources and lockfile, pair, chain, costs, policies, time ranges and settings. For `freeze-smart`, the last inspected close is 15 UTC on 15 December 2026. The study uses the directional swap rates in [the Smart comparison](reports/bots-smart-v2-2026-12-15.md). For `freeze-orbit`, the last inspected fixture closes at 14 UTC on 15 December 2026. Use `freeze-curve` for Guarded and Curve with the 13 UTC fixture. The original `freeze` command uses the Pulse and Guarded comparison with the 12 UTC fixture. The clock must be at least that late. The cutoff rounds the freeze time up to the next UTC hour boundary. The close at the cutoff belongs only to warmup. The first scored observation is one hour later, so even the partially observed hour at freeze cannot count. Manifest times use epoch milliseconds.

The [Smart v10 comparison](reports/bots-smart-v10-2026-12-16.md) uses `--smart-ten` with `super-smart-compare.ts` and `smart-timing.ts` through 05:00 UTC on 16 December 2026. With `smart-timing.ts`, `--smart-ten-forward` adds only the 06:00 UTC endpoint. Both endpoints informed development. The timing grid includes 10% through 25% exit depth. Report remaining DAI separately from spendable XOR.

The [Smart v9 comparison](reports/bots-smart-v9-2026-12-16.md) uses `--smart-nine` with both commands on the matched 04:00 UTC panel. Use `--smart-nine-forward` with `smart-timing.ts` to include the next verified hour through 05:00 UTC. Both cuts informed development. Neither is a frozen forward test.

The [Smart v8 comparison](reports/bots-smart-v8-2026-12-16.md) uses `--smart-eight` with both commands through 04:00 UTC. It includes a separate 14-day session and the change during its final week. The weekly opportunity test also bounds the network fee compatible with a fourth profitable round trip under the sampled reserves.

The [Smart v7 comparison](reports/bots-smart-v7-2026-12-16.md) uses `--smart-seven` with both commands on the same data through 03:00 UTC. The [weekly opportunity test](../tests/unit/features/bot-trading/smart-weekly-bound.spec.ts) counts the maximum number of sequential profitable whole-lot round trips on the sampled reserves with hindsight. It is an offline diagnostic. It never supplies signals or order sizes.

The [Smart v6 comparison](reports/bots-smart-v6-2026-12-16.md) uses `--smart-six` on both `super-smart-compare.ts` and `smart-timing.ts`. It compares v5 and v6 on matched panels through 03:00 UTC on December 16. The execution study includes 15 overlapping fortnight windows and three overlapping weeks. The same observations informed strategy selection. Keep them separate from the frozen forward trials.

The [Smart v5 comparison](reports/bots-smart-v5-2026-12-16.md) uses `--smart-delay` to compare v4 and v5 on the same panels through 01:00 UTC. Separately, `yarn tsx scripts/bots/smart-timing.ts` checks 14 adjacent starts using hourly signals and sampled execution delays. The last two windows through 01:00 and 02:00 UTC include additional liquidity shocks. These observations informed the design and cannot serve as independent forward evidence.

The [Smart v4 depth comparison](reports/bots-smart-v4-2026-12-16.md) uses `--smart-depth` and includes the 01:00 UTC close on December 16. That observation was already available during development. Treat the study as historical. The `quote5` rows also screen both directions of the initial 3 XOR quote for the 5% impact limit.

The [Smart v3 rollover and matched comparisons](reports/bots-smart-v3-2026-12-16.md) are a separate offline study. Use `--smart-next` with `super-smart-compare.ts` to reproduce those panels. The existing `freeze-smart` manifest continues to identify the earlier v2 study.

## Retain continuous finalized pages

The [Pulse and Guarded](reports/bots-xor-dai-super-smart-guarded.md), [Guarded and Curve](reports/bots-xor-dai-super-smart-curve.md), [Curve and Orbit](reports/bots-xor-dai-super-smart-orbit.md) and [Smart revisions](reports/bots-smart-v2-2026-12-15.md) trials each have their own frozen manifest and local source snapshot. To resume a trial, use the snapshot commands in its report. Curve, Orbit and the revised Smart study retain one, two and three earlier observations respectively. The checker counts these in `precedingHours` and excludes them from warmup and scoring. For a new trial, use the manifest and directory created above.

The capture tool reads hourly XOR and DAI snapshots from `https://pi.soramitsu.io/graphql`. It requests up to 100 completed hours per page, retaining unmodified JSON bodies in chronological order under `pages/`. Each page must contain verified evidence for both assets at every expected close before it is added. A rerun validates the prefix and requests only additional hours. A failed or incomplete response leaves the last verified page in place. Wait for finalization and retry without skipping, interpolating or duplicating hours.

```sh
node --import tsx scripts/bots/super-smart-capture.ts "$study/manifest.json" "$manifest" "$study/pages" > "$study/receipt.json"
run_forward_study check "$study/manifest.json" "$manifest" "$study"/pages/*.json
```

Keep each receipt and compare its ordered `sources` with the prefix of the next receipt. A null `nextPageSeconds` means either no more hours have completed yet or the panel is full. Only `missingHours` equal to zero indicates a full panel.

The checker requires exact finalized-hour evidence for both assets, matching block boundaries, the mainnet genesis and denominator, and positive XOR/DAI reserves. It checks the inspected anchor wherever it overlaps, rejects out-of-order, missing, future or excess rows, and returns no metrics during capture. The raw pages preserve evidence that compact reserve runs alone cannot establish. A local digest cannot prove endpoint authenticity, finality, clock accuracy or when someone first viewed the observations. Verify acquisition provenance and the independent freeze receipt during review.

## Score once after review

Require the full warmup and all 672 subsequent closes. The launch study needs 502 warmup closes and the earlier studies need 167. Check the complete ordered list of source hashes, the capture origin and the final `evidenceSha256` linked to the original manifest. Set `evidence` to that final digest. Any byte change or reordered page invalidates it.

For v22 use the [guarded final comparison](#resume-the-frozen-v22-study). The following command applies to earlier trials after the overlapping v22 holdout has been evaluated.

```sh
run_forward_study score "$study/manifest.json" "$manifest" "$evidence" "$study"/pages/*.json > "$study/report.json"
```

Interpret each Smart comparison using the [launch study procedure](#smart-launch-studies) above.

### Reading the earlier trials

Compare ending spendable XOR changes within each matched window, including idle and losing windows. Report all four disjoint weeks and both disjoint fortnights separately. The two horizons use the same 28 days and cannot be counted as six independent observations. Each window resets to 10 XOR including a 2 XOR network-fee reserve, with 2 XOR base size and 3 XOR ceiling. Its preceding 167 observations supply indicator history only. The first decision uses the first scored close and the primary replay executes at the following close. Compare separate stress runs with a two-hour delay and with half the usual pool depth only on sales. Both apply to both fee schedules.

The exact practice replay uses integer XYK calculations, a 20% maximum impact ceiling and each policy's own entry rules. Ordinary costs use the retained directional fee observation, 0.6% pool fee and 0.5% slippage each way. Higher costs use 0.125025765737134158 XOR network fee and 1% slippage each way. Report both. Quoted historical reserves cannot establish real execution, individual approval limits or future fee availability.

`cashChangeXor` includes actual purchase debits. `settledChangeXor` isolates completed lots after costs. Report any `heldDai` and `openPrincipalXor` alongside `markedChangeXor`, which uses the whole-lot sale estimate. Both comparison policies use the same conservative marks. Blocked sales receive zero credit. Saved Pulse accounts retain their original behavior. Check `terminalMark` before comparing drawdowns or marked results. Report paper losses, losing round trips, drawdown, trades, quote declines, network fees and pool fees. The replay already charges both kinds of fees. Never book an estimated sale as settled XOR.

## Historical Smart grants

The [v22 overfitting study](reports/smart-validation-v22/README.md) reports nested chronological tests, purged combinations, resampling and parameter checks. It keeps declined launches in the primary calendar at zero change. The older summaries below use only accepted launches for their means.

These simulations use observations that informed development. The default policies are v20, v21 and v22. The historical cutoff remains 11:00 UTC on December 16, 2026. The `--latest` replay samples four quote offsets on each of two starts through 06:00 UTC that day, the last matched quarter-hour endpoint. Keep the separate hourly windows through 11:00 UTC distinct from those timing comparisons. The daily historical replay applies every stress. The hourly replay runs the direct control and optionally one or more integer sale depths from 10% to 15%, plus 25%, 50% and 75%. Each extra depth adds one replay per accepted start and horizon. Omit `--exit-depth` for the direct control alone.

```sh
out="$(mktemp -d)"
node --import tsx scripts/bots/smart-grants.ts --latest > "$out/latest.csv"
node --import tsx scripts/bots/smart-grants.ts --daily > "$out/daily.csv"
node --import tsx scripts/bots/smart-grants.ts --hourly --exit-depth=10,13,14,15 > "$out/hourly.csv"
node --import tsx scripts/bots/smart-grants-summary.ts --daily "$out/daily.csv" --hourly "$out/hourly.csv" > "$out/history.csv"
node --import tsx scripts/bots/smart-grants-summary.ts --pair smart-v21,smart-v22 --daily "$out/daily.csv" --hourly "$out/hourly.csv" > "$out/activity.csv"
node --import tsx scripts/bots/smart-grants.ts --hourly --exit-depth=25,50,75 > "$out/medium.csv"
node --import tsx scripts/bots/smart-grants-summary.ts --hourly "$out/medium.csv" > "$out/medium-history.csv"
```

The separate [sale-depth comparison](reports/bots-smart-v22-sweep.csv) compares Smart v21 and v22. It uses the same 117 admitted daily starts, full 336-hour sessions and zero-minute quotes. Run `node --import tsx scripts/bots/smart-depth-sweep.ts` for every integer depth from 10% through 100%. Pass two inclusive endpoints to check a smaller range, for example `node --import tsx scripts/bots/smart-depth-sweep.ts 45 49`. For an earlier comparison, pass its flag before any endpoints. Use `--twenty-one` for [v20 and v21](reports/bots-smart-v21-sweep.csv), `--twenty` for [v19 and v20](reports/bots-smart-v20-sweep.csv), `--nineteen` for [v18 and v19](reports/bots-smart-v19-sweep.csv) or `--eighteen` for [v17 and v18](reports/bots-smart-v18-sweep.csv). The check requires identical launch decisions, current impact quotes and approved limits. Prior fills can differ by policy. The scenario weights do not model the probability of market events.

The summarizer separates rejected reviews from accepted sessions and groups the first week and full grant separately. `idle` counts sessions with zero fills, zero failures and no pending order. `zeroFills` also includes sessions with failed or pending orders. `unsold` counts sessions holding DAI and `heldDai` sums their quantities. Means use accepted sessions only. Overlapping starts can count one event many times. The `nonoverlap` cohort takes every 336th hourly start from each panel's end before screening reviews.

The paired results group starts using the full 336-hour ordinary scenario for each policy. The first policy in `--pair` is the baseline. The four groups are active under both policies, newly active, newly idle and idle under both. Short windows and stress tests keep these groups fixed, even if an order fails or a session stays idle under stress. This is a retrospective breakdown and never an input to the strategy. It excludes jointly refused reviews and rejects unequal admissions or mismatched impact limits. Compare these groups with the unfiltered review counts in `history.csv` and the timing cases in `latest.csv`.

Compare the [v22 recent rows](reports/bots-smart-v22-recent.csv), [history summary](reports/bots-smart-v22-history.csv), [matched activity](reports/bots-smart-v22-activity.csv) and [additional depths](reports/bots-smart-v22-depths.csv) with the default run.

To check the [rolling endpoints](reports/bots-smart-v22-windows.csv) and the [two grants that were idle under v21](reports/bots-smart-v22-idle.csv), run both offline regression suites.

```sh
yarn vitest run --project unit-scripts tests/unit/scripts/bots/smart-v12-windows.spec.ts tests/unit/scripts/bots/smart-v17-idle.spec.ts
```

The idle-grant test follows the remaining starts in the [v17 rows](reports/bots-smart-v17-idle.csv), [v18 rows](reports/bots-smart-v18-idle.csv), [v19 rows](reports/bots-smart-v19-idle.csv), [v20 rows](reports/bots-smart-v20-idle.csv) and [v21 rows](reports/bots-smart-v21-idle.csv). It replays the ordinary sale and the 14% and 50% depth scenarios. For the two March starts, it also examines every opening size on the 800-step grid and every later full sale at ordinary depth. This hindsight calculation keeps the fee ceiling, crowd limit on purchase impact and first-buy deadline. It relaxes other entry checks and lets the sale take place at the best later hourly close. The seven-day calculation keeps the cash floor and fee ceiling. It checks the size grid, then uses the tangent to the pool payout curve to bound every amount between the minimum and maximum. Both checks allow perfect timing on the recorded hourly reserves for one round trip.

The cash and impact limits used by the v21 upper bounds also cover v22. Its extra delay reserve can only reduce the opening size. The [continuous bound](reports/bots-smart-v21-bound.csv) for the March starts allows every integer principal between the economic minimum and the smaller of the impact and cash limits. It gives each buy the best possible later hourly sale and checks a hypothetical split sale separately. Reproduce the figures with `node --import tsx scripts/bots/smart-idle-bound.ts`. The unit suite checks the tangent inequality and both March grants at the old and new cash limits.

Use one option at a time for the additional checks. Each assumes perfect timing on recorded hourly reserves. These bounds cannot establish that Smart would find a trade.

- [`--week`](reports/bots-smart-v21-week.csv) checks the last seven days through the 11:00 UTC cutoff with and without the purchase impact limit.
- [`--fees`](reports/bots-smart-v21-fees.csv) gives an upper bound on the per-swap fee that could permit break-even for each start.
- [`--capacity`](reports/bots-smart-v21-capacity.csv) bounds the net XOR gain for each possible count of profitable round trips over the last seven and fourteen days. It requires a fresh close after each sale but relaxes entry signals, size increments, impact limits and the total fee budget. A split can use the best sale price for every piece.

- [`--exposure`](reports/bots-smart-v22-exposure.csv) counts accepted starts that cannot have a profitable opening at a given cap on principal plus purchase fee. A backward scan retains the first possible sale for all later opening times. A scenario that passes this optimistic bound can still lose money.

To reproduce an earlier historical comparison, add its cohort flag to each `smart-grants.ts` command. Keep the output for each cohort in a fresh directory. The summarizer reads the policies and depths from the input CSVs. For the activity results, use each cohort’s daily and hourly CSVs with `--pair smart-v19,smart-v20` for v20, `--pair smart-v18,smart-v19` for v19, `--pair smart-v17,smart-v18` for v18, `--pair smart-v16,smart-v17` for v17, `--pair smart-v15,smart-v16` for v16, `--pair smart-v14,smart-v15` for v15 or `--pair smart-v13,smart-v14` for v14. For v17 through v20, also run the separate `--exit-depth=25,50,75` comparison to reproduce the additional depths. These retrospective options leave the frozen trials untouched.

| Cohort flag    | Additional hourly option   | Recorded results                                                                                                                                                                                                                |
| -------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--twenty-one` | `--exit-depth=10,13,14,15` | [v21 recent rows](reports/bots-smart-v21-recent.csv), [history summary](reports/bots-smart-v21-history.csv), [matched activity](reports/bots-smart-v21-activity.csv) and [additional depths](reports/bots-smart-v21-depths.csv) |
| `--twenty`     | `--exit-depth=10,13,14,15` | [v20 recent rows](reports/bots-smart-v20-recent.csv), [history summary](reports/bots-smart-v20-history.csv), [matched activity](reports/bots-smart-v20-activity.csv) and [additional depths](reports/bots-smart-v20-depths.csv) |
| `--nineteen`   | `--exit-depth=10,13,14,15` | [v19 recent rows](reports/bots-smart-v19-recent.csv), [history summary](reports/bots-smart-v19-history.csv), [matched activity](reports/bots-smart-v19-activity.csv) and [additional depths](reports/bots-smart-v19-depths.csv) |
| `--eighteen`   | `--exit-depth=10,13,14,15` | [v18 recent rows](reports/bots-smart-v18-recent.csv), [history summary](reports/bots-smart-v18-history.csv), [matched activity](reports/bots-smart-v18-activity.csv) and [additional depths](reports/bots-smart-v18-depths.csv) |
| `--seventeen`  | `--exit-depth=10,13,14,15` | [v17 recent rows](reports/bots-smart-v17-recent.csv), [history summary](reports/bots-smart-v17-history.csv), [matched activity](reports/bots-smart-v17-activity.csv) and [additional depths](reports/bots-smart-v17-depths.csv) |
| `--sixteen`    | `--exit-depth=10,13,14,15` | [v16 recent rows](reports/bots-smart-v16-recent.csv), [history summary](reports/bots-smart-v16-history.csv) and [activity](reports/bots-smart-v16-activity.csv)                                                                 |
| `--fifteen`    | `--exit-depth=10,13,14,15` | [v15 recent rows](reports/bots-smart-v15-recent.csv), [history summary](reports/bots-smart-v15-history.csv) and [activity](reports/bots-smart-v15-activity.csv)                                                                 |
| `--fourteen`   | `--exit-depth=10,13,14,15` | [v14 recent rows](reports/bots-smart-v14-recent.csv), [history summary](reports/bots-smart-v14-history.csv) and [activity](reports/bots-smart-v14-activity.csv)                                                                 |
| `--thirteen`   | `--exit-depth=10,13,14,15` | [v13 recent rows](reports/bots-smart-v13-recent.csv) and [history summary](reports/bots-smart-v13-history.csv)                                                                                                                  |
| `--twelve`     | `--exit-depth=10,13,14,15` | [v12 recent rows](reports/bots-smart-v12-recent.csv) and [history summary](reports/bots-smart-v12-history.csv)                                                                                                                  |
| `--eleven`     | Omit `--exit-depth`        | [v11 report](reports/bots-smart-v11-2026-12-16.md)                                                                                                                                                                              |

## Reproduce the earlier historical comparison separately

The historical control uses the same plan size and directional costs as the forward study. It is a retrospective diagnostic for strategy development. Run either command from the repository root. Both write compact CSV to standard output.

```sh
node .yarn/releases/yarn-4.18.1.cjs tsx scripts/bots/super-smart-compare.ts --orbit --quick > "$study/daily.csv"
node .yarn/releases/yarn-4.18.1.cjs tsx scripts/bots/super-smart-compare.ts --orbit > "$study/hourly.csv"
```

The two historical panels span 29 and 6 weeks, separated by a gap. With `--orbit`, Curve is the control. The command preserves the historical endpoint at 13 UTC on 15 December 2026. A [separate replay test](../tests/unit/features/bot-trading/orbit-order.spec.ts) checks the 14 UTC endpoint. Use `--curve` for Guarded as control through 13 UTC or omit both switches for Pulse through 12 UTC. Use `--days=7` or `--days=14` and `--cost=ordinary` or `--cost=higher` to run complete subsets. Fixed blocks count backwards from each historical panel's end. Other starts advance by 24 hours in the quick check and one hour in the full check. A reviewed start requires a full prior interval ending at the opening signal. That interval determines the historical impact component of the approval. A same-state 3 XOR quote and its pre-slippage reverse supply the two reviewed impacts. Both directions must fit the 20% ceiling.

| Scenario                  | Approval and execution                                                              |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `latest`, `wide`, `fixed` | 20% ceiling for the latest window, rolling starts and disjoint blocks, respectively |
| `reviewed`                | Both strategies use the control’s review and execute one hour later                 |
| `own`                     | Each uses its own prior review and executes one hour later                          |
| `lag2`                    | Same control approval, two-hour delay                                               |
| `half`                    | Same control approval, both directions at 50% depth                                 |
| `exit25`                  | Same control approval, purchases at full depth and sales at 25% depth               |

Mean cash change is relative to the initial 10 XOR and excludes unsold DAI. Mean drawdown averages session drawdowns. `feesXor` counts network expenses and `poolFeesXor` counts pool fees already included in execution. Each losing trip contributes its purchase hour once to `distinctLosingBuyHours` across overlapping windows in the same cohort. These metrics use the exact practice replay and synthetic execution assumptions. They do not measure live order availability.
