/** Drive one patched wallet by hand to compare an expiry with an unsigned refusal.
 *
 * Inside a private calibration snapshot: smart-lifetime-mechanics.ts
 * Prints one JSON document. Prices are the pinned panel's, except that the last
 * scenario quotes a richer pool on purpose so that a sale is offered every hour.
 * Nothing here is scored. */
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { WalletLedger } from './smart-cohort-ledger';
import { cohortPanels } from './smart-cohort-panels';
import { NETWORK } from './smart-dual-margin-model';
import { GrantHistory } from './smart-latency-history';
import { applyStudyPatch } from './smart-sizing-validation';
import { HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';

type Data = ReturnType<typeof cohortPanels>;
type Outcome = 'fill' | 'fail' | 'lapse' | 'refuse';
type Proposal = { at: number; side: 'buy' | 'sell'; input: string; minimum: string; outcome: Outcome };
type Pool = { x: bigint; t: bigint };
const LIFE = 414_000,
  OFFSET = 60_000;

/** Load the same ledger layers as the study, from the same pinned patches. */
function withLedger<T>(work: (run: WalletLedger) => T) {
  const pins: Record<string, string> = {};
  for (const study of ['queue', 'requote', 'lifetime'])
    for (const line of readFileSync(`docs/reports/smart-${study}/protocol.sha256`, 'utf8').trimEnd().split('\n'))
      pins[line.slice(66)] = line.slice(0, 64);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'smart-lifetime-wallet-')));
  try {
    copyFileSync('scripts/bots/smart-cohort-ledger.ts', join(dir, 'smart-cohort-ledger.ts'));
    for (const name of ['smart-feecover-ledger.ts', 'smart-sizing-validation.ts'])
      symlinkSync(resolve('scripts/bots', name), join(dir, name));
    for (const layer of ['queue-study', 'requote-study', 'lifetime-study']) applyStudyPatch(dir, layer, pins);
    const { withCohortLedger } = createRequire(import.meta.url)(join(dir, 'smart-cohort-ledger.ts'));
    return withCohortLedger(work, pins) as T;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Replay one session with a chosen outcome for each proposal in turn. */
export function drive(
  run: WalletLedger,
  data: Data,
  startMs: number,
  choose: (n: number, side: 'buy' | 'sell') => Outcome,
  quote = (pool: Pool, _bought: boolean) => pool
) {
  const g = data.grants.find((v) => v.startMs === startMs)!;
  assert(g && g.check.rejection === undefined, 'Refused start');
  const { market, panel, phase, check } = g;
  const proposals: Proposal[] = [];
  let bought = false;
  const pool = (at: number) => {
    const i = PRIOR + Math.floor((at - startMs) / HOUR);
    return quote({ x: market.xorReserves[i], t: market.tokenReserves[i] }, bought);
  };
  const options = {
    production: { grantHours: HOURS, quoteMinute: 0 as const },
    opportunity: true,
    patience: true as const,
    entryMode: 'recheck' as const,
    unwindMode: 'screen' as const,
    replacementMode: 'replacement' as const,
    conservativeMarks: true,
    fillSlippageBps: 50n,
    exitDepthPercent: 100n,
    impactLimit: BigInt(check.impactLimit),
    bidObservations: new GrantHistory().open(panel, phase, 'mechanics', startMs).history,
    cohortOffset: () => OFFSET,
    advanceWatch: () => false,
    reserveOutput: (d: { at: number; side: 'buy' | 'sell'; input: bigint; minimum: bigint }) => {
      const outcome = choose(proposals.length, d.side);
      proposals.push({ at: d.at, side: d.side, input: String(d.input), minimum: String(d.minimum), outcome });
      return outcome !== 'refuse';
    },
  };
  const actor = run(market, data.strategy, PRIOR, PRIOR + HOURS, data.rates, undefined, undefined, options);
  let step = actor.next();
  while (!step.done) {
    const e = step.value;
    if (e.at > startMs + (HOURS - 1) * HOUR) {
      step = actor.next(undefined);
      continue;
    }
    if (e.kind === 'quote') {
      step = actor.next(Object.freeze({ at: e.at, ...pool(e.at) }));
      continue;
    }
    const { outcome } = proposals.at(-1)!;
    const now = pool(e.at);
    // A failure needs a worse price at inclusion than the signed minimum allows.
    const worse = e.side === 'sell' ? { x: now.x / 2n, t: now.t } : { x: now.x, t: now.t / 2n };
    const receipt =
      outcome === 'lapse'
        ? { at: e.at + LIFE, x: 0n, t: 0n, lapsed: true as const }
        : { at: e.at + 12_000, ...(outcome === 'fail' ? worse : now) };
    if (outcome === 'fill') bought = e.side === 'buy';
    step = actor.next(Object.freeze(receipt));
  }
  const { trades, failedSwaps, pendingSwap, fills, failedFills } = step.value as typeof step.value & {
    failedSwaps: number;
    pendingSwap: boolean;
    failedFills: { fee: string }[];
  };
  const networkXor = xor([...fills, ...failedFills].reduce((sum, f) => sum + units(f.fee), 0n));
  return { proposals, trades, failed: failedSwaps, pendingSwap, networkXor, result: JSON.stringify(step.value) };
}

/** Compare each lapse with a refusal of the same proposal. */
export function lifetimeMechanics() {
  const data = cohortPanels();
  return withLedger((run) => {
    const starts = data.grants.filter((g) => !g.phase && g.check.rejection === undefined).map((g) => g.startMs);
    const all = starts.map((startMs) => ({ startMs, base: drive(run, data, startMs, () => 'fill') }));
    const traded = all.filter((s) => s.base.proposals.some((p) => p.side === 'sell'));
    assert(traded.length, 'No start with a sale');

    const purchases = all
      .filter((s) => s.base.proposals.length)
      .map(({ startMs }) => {
        const [lapse, refuse] = (['lapse', 'refuse'] as const).map((first) =>
          drive(run, data, startMs, (n) => (n ? 'fill' : first))
        );
        return {
          startMs,
          sameLaterProposals: JSON.stringify(lapse.proposals.slice(1)) === JSON.stringify(refuse.proposals.slice(1)),
          sameTradesAndFees: lapse.networkXor === refuse.networkXor && lapse.trades === refuse.trades,
          laterProposals: lapse.proposals.length - 1,
          failed: lapse.failed,
          pending: lapse.pendingSwap,
        };
      });

    const sales = traded.map(({ startMs, base }) => {
      const first = base.proposals.findIndex((p) => p.side === 'sell');
      const [lapse, refuse] = (['lapse', 'refuse'] as const).map((outcome) =>
        drive(run, data, startMs, (n) => (n === first ? outcome : 'fill'))
      );
      const after = [lapse, refuse].map((r) => r.proposals.slice(first + 1).find((p) => p.side === 'sell'));
      return {
        startMs,
        lapse: after[0] ?? null,
        refuse: after[1] ?? null,
        // A refusal keeps the previous offer, so it may sell sooner. An expiry never sells sooner.
        neverSooner: !after[0] || (!!after[1] && after[0].at >= after[1].at),
        sameFeesPerTrade: lapse.networkXor === xor(BigInt(lapse.trades + lapse.failed) * NETWORK),
      };
    });

    // Exhaust the 2 XOR budget with paid sale failures, then let sales expire at the edge.
    const { startMs } = traded[0];
    const rich = (p: Pool, bought: boolean) => (bought ? { x: p.x * 3n, t: p.t } : p);
    const until = (limit: number, next: Outcome, waits: number) =>
      drive(
        run,
        data,
        startMs,
        (n, side) => (side === 'buy' ? 'fill' : n <= limit ? 'fail' : n <= limit + waits ? next : 'fill'),
        rich
      );
    const exhausted = until(Infinity, 'fail', 0);
    const last = exhausted.failed - 1;
    const budget = {
      paidAttempts: exhausted.failed + exhausted.trades,
      exhaustedXor: exhausted.networkXor,
      runs: (['lapse', 'refuse'] as const).map((outcome) => {
        const r = until(last, outcome, 5);
        const { proposals, trades, failed, networkXor } = r;
        const waited = proposals.filter((p) => p.outcome === outcome);
        const sold = proposals.find((p) => p.side === 'sell' && p.outcome === 'fill');
        return {
          outcome,
          waited: waited.length,
          failed,
          trades,
          networkXor,
          soldAt: sold?.at ?? null,
          hoursBetween: waited.slice(1).map((p, i) => (p.at - waited[i].at) / HOUR),
        };
      }),
    };
    return { purchases, sales, budget };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(JSON.stringify(lifetimeMechanics(), null, 2) + '\n');
