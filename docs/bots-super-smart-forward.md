# Super Smart forward study for SORA v2 XOR/DAI

The original study compares Pulse and Guarded. Separate studies compare Guarded with Curve and Curve with Orbit. Each pair uses the same future hourly pool observations. A freeze or a partial capture provides **no evidence of future performance**. Freezing, checking and scoring run offline. The separate capture command reads the approved public Pi endpoint. Neither command uses a wallet or submits trades.

## Freeze before observing the test interval

From the repository root with Node 26, after finishing the strategy changes, create a new manifest. Keep the original checkout, dependencies, manifest bytes and the printed SHA-256 in an independently dated review record before the next hour starts. The file is created exclusively. Changing a rule or seeing data before the freeze invalidates that trial. Start any new trial after the last inspected hour.

```sh
mkdir -p output/xor-study/forward/pages
study=output/xor-study/forward
run_forward_study() {
  node .yarn/releases/yarn-4.18.1.cjs tsx scripts/bots/super-smart-forward.ts "$@"
}
run_forward_study freeze-orbit "$study/manifest.json"
```

Set `manifest` to the 64-character `manifestSha256` recorded at freeze. Do not recompute it from a subsequently supplied file.

```sh
run_forward_study check "$study/manifest.json" "$manifest"
```

The manifest binds the replay sources and lockfile, pair, chain, costs, policies, time ranges and settings. For `freeze-orbit`, the last inspected fixture closes at 14 UTC on 15 December 2026. Use `freeze-curve` for Guarded and Curve with the 13 UTC fixture. The original `freeze` command uses the Pulse and Guarded comparison with the 12 UTC fixture. The clock must be at least that late. The cutoff rounds the freeze time up to the next UTC hour boundary. The close at the cutoff belongs only to warmup. The first scored observation is one hour later, so even the partially observed hour at freeze cannot count. Manifest times use epoch milliseconds.

## Retain continuous finalized pages

The [Pulse and Guarded](reports/bots-xor-dai-super-smart-guarded.md), [Guarded and Curve](reports/bots-xor-dai-super-smart-curve.md) and [Curve and Orbit](reports/bots-xor-dai-super-smart-orbit.md) trials each have their own frozen manifest and local source snapshot. To resume a trial, use the snapshot commands in its report. The Curve and Orbit trials reuse pages with one and two earlier observations respectively. The checker counts these in `precedingHours` and excludes them from warmup and scoring. For a new trial, use the manifest and directory created above.

The capture tool reads hourly XOR and DAI snapshots from `https://pi.soramitsu.io/graphql`. It requests up to 100 completed hours per page, retaining unmodified JSON bodies in chronological order under `pages/`. Each page must contain verified evidence for both assets at every expected close before it is added. A rerun validates the prefix and requests only additional hours. A failed or incomplete response leaves the last verified page in place. Wait for finalization and retry without skipping, interpolating or duplicating hours.

```sh
node --import tsx scripts/bots/super-smart-capture.ts "$study/manifest.json" "$manifest" "$study/pages" > "$study/receipt.json"
run_forward_study check "$study/manifest.json" "$manifest" "$study"/pages/*.json
```

Keep each receipt and compare its ordered `sources` with the prefix of the next receipt. A null `nextPageSeconds` means either no more hours have completed yet or the panel is full. Only `missingHours` equal to zero indicates a full panel.

The checker requires exact finalized-hour evidence for both assets, matching block boundaries, the mainnet genesis and denominator, and positive XOR/DAI reserves. It checks the inspected anchor wherever it overlaps, rejects out-of-order, missing, future or excess rows, and returns no metrics during capture. The raw pages preserve evidence that compact reserve runs alone cannot establish. A local digest cannot prove endpoint authenticity, finality, clock accuracy or when someone first viewed the observations. Verify acquisition provenance and the independent freeze receipt during review.

## Score once after review

Require all 167 warmup closes and 672 subsequent closes. Check the complete ordered list of source hashes, the capture origin and the final `evidenceSha256` linked to the original manifest. Set `evidence` to that final digest. Any byte change or reordered page invalidates it.

```sh
run_forward_study score "$study/manifest.json" "$manifest" "$evidence" "$study"/pages/*.json > "$study/report.json"
```

Compare ending spendable XOR changes within each matched window, including idle and losing windows. Report all four disjoint weeks and both disjoint fortnights separately. The two horizons use the same 28 days and cannot be counted as six independent observations. Each window resets to 10 XOR including a 2 XOR network-fee reserve, with 2 XOR base size and 3 XOR ceiling. Its preceding 167 observations supply indicator history only. The first decision uses the first scored close and the primary replay executes at the following close. Compare separate stress runs with a two-hour delay and with half the usual pool depth only on sales. Both apply to both fee schedules.

The exact practice replay uses integer XYK calculations, a 20% maximum impact ceiling and each policy's own entry rules. Ordinary costs use the retained directional fee observation, 0.6% pool fee and 0.5% slippage each way. Higher costs use 0.125025765737134158 XOR network fee and 1% slippage each way. Report both. Quoted historical reserves cannot establish real execution, individual approval limits or future fee availability.

`cashChangeXor` includes actual purchase debits. `settledChangeXor` isolates completed lots after costs. Report any `heldDai` and `openPrincipalXor` alongside `markedChangeXor`, which uses the whole-lot sale estimate. Both comparison policies use the same conservative marks. Blocked sales receive zero credit. Saved Pulse accounts retain their original behavior. Check `terminalMark` before comparing drawdowns or marked results. Report paper losses, losing round trips, drawdown, trades, quote declines, network fees and pool fees. The replay already charges both kinds of fees. Never book an estimated sale as settled XOR.

## Reproduce the historical comparison separately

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
| `lag2`                    | Same control approval, two-hour delay                                                 |
| `half`                    | Same control approval, both directions at 50% depth                                   |
| `exit25`                  | Same control approval, purchases at full depth and sales at 25% depth                 |

Mean cash change is relative to the initial 10 XOR and excludes unsold DAI. Mean drawdown averages session drawdowns. `feesXor` counts network expenses and `poolFeesXor` counts pool fees already included in execution. Each losing trip contributes its purchase hour once to `distinctLosingBuyHours` across overlapping windows in the same cohort. These metrics use the exact practice replay and synthetic execution assumptions. They do not measure live order availability.
