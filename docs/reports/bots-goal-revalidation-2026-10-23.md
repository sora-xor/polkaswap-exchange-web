# Bots goal revalidation — 23 October 2026

The goal remains incomplete. This check establishes current source and test evidence; it does not establish a qualifying strategy, a personally authorized transaction, or profit.

## Deployment identity and source boundary

At 13:12 UTC, the public root returned HTTP 200 and `x-ipfs-roots: bafybeicjwe24zlmugkwtmtue6ynybsyqfcnzfjyeipdbonsinv7gt2ig7i`, matching the [October 22 release](deployment-2026-10-22.md). SHA-256 comparisons against `output/playwright/liquidity-deploy-20261022/source-evidence.json` matched the current `ai-research.ts`, `ai.ts`, `desktop-ai.ts`, `autopilot.ts`, `autopilot-diagnostics.ts`, `research-fees.ts`, `allocation.ts`, `live.ts`, and `storage.ts` under `src/features/bot-trading/`.

The current engine and Bots page differ from that manifest. In particular, the local engine contains an additional opt-in break-even exit rule. No publication or source mutation was performed: the mixed working checkout must not be substituted for the deployed assembly without release-wide provenance and validation.

## Fresh unit checks

Commands used Node 26.12.1 and the pinned Yarn entry, because `yarn` was absent from the shell PATH:

```sh
node .yarn/releases/yarn-4.10.3.cjs test:unit --project unit tests/unit/features/bot-trading/ai-research.spec.ts tests/unit/features/bot-trading/autopilot-diagnostics.spec.ts tests/unit/features/bot-trading/controller-goal.spec.ts
node .yarn/releases/yarn-4.10.3.cjs test:unit --project unit tests/unit/features/bot-trading/engine.spec.ts tests/unit/features/bot-trading/controller.spec.ts
node .yarn/releases/yarn-4.10.3.cjs test:unit --project unit tests/unit/features/bot-trading/research-fees.spec.ts tests/unit/features/bot-trading/autopilot.spec.ts tests/unit/features/bot-trading/allocation.spec.ts tests/unit/features/bot-trading/live.spec.ts tests/unit/features/bot-trading/storage.spec.ts
```

Results: 203, 226, and 268 tests passed respectively (697 total across ten files). The eight suites other than engine and controller also match their deployed manifest hashes. These are mocked unit checks of the current checkout, not a complete build, full-suite release gate, or browser test of deployed bytes. Existing Browserslist warnings and two FPNumber nil-data warnings did not fail the runs.

Coverage includes detached exact budgets and cost context without held-out outcomes, bounded useful failure diagnostics, finalized fee observations before drafting, output-token reserve exclusion, live checks around wallet authorization, and allocation settlement. Passing these checks cannot make an unqualified strategy qualify.

## Remaining live evidence

A subsequent fresh public delivery check completed successfully:

```sh
IPFS_CHECK_SETTLE_MS=30000 node scripts/ipfs/check-browser.js --url 'https://polkaswap.io/#/bots' --no-spawn-gateway --browser=webkit
```

The command exited 0. WebKit 26.0 reached `Bots - Polkaswap` on `/bots`, with mounted route UI, no bootstrap loader, zero failed requests and zero console errors. The checker also verified the official mainnet RPC through a successful genesis read on the open `wss://ws.mof.sora.org/` connection. This isolated browser has no tc1 wallet session; this establishes public route delivery, not the user's goal or its decision. The deployed snapshot's Bots page wires `loadFees: researchFees.load` at line 1370.

Chrome automation is not exposed by the current tool inventory. A fresh request to `http://127.0.0.1:39847/health` failed with curl exit 7. Consequently the current tc1 goal, limits, page decision and Last check cannot be inspected or safely resumed here. No wallet action, signing, transaction or reset was attempted.

Completion still requires genuine Chrome verification of the maximum 10 KUSD KUSD→XOR goal, separate 1 XOR fee reserve, 10% combined-portfolio drawdown cap, 1% impact cap and 5% target, together with current market evidence and the actual page decision. If a strategy qualifies, trading success requires canonical finalized evidence for a transaction personally authorized by the user. No such result was established in this check.
