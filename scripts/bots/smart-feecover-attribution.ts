/** Post-score account reconciliation for profitable recovery after another miss.
 * Run smart-feecover-attribution.ts STUDY > STUDY/attribution.json.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { calibrateWaitTotals } from './smart-calibrate-attribution';
import { feecoverDecisions } from './smart-feecover-depth';
import { attributeRelapse, relapseFiles } from './smart-relapse-attribution';
import type { FeecoverEvent } from './smart-feecover-rule';
import type { replacementSale } from './smart-replacement-rule';
import { HOUR, HOURS } from './smart-validation-replay';

type Prior = Parameters<typeof attributeRelapse>[0];
type Base = Prior['screen']['traces'][number];
type Trace = Omit<Base, 'events'> & {
  events: (Base['events'][number] & {
    calibration?: ReturnType<typeof replacementSale>;
    feecover?: FeecoverEvent;
  })[];
};
const labels = {
  next: 'next',
  screen: 'screen',
  relapseScreen: 'feecoverScreen',
  relapseRisk: 'feecoverValue',
  relapse: 'feecover',
  recheck: 'recheck',
} as const satisfies Record<keyof Prior, string>;
type Arm = (typeof labels)[keyof Prior];
const keys = Object.keys(labels) as (keyof Prior)[];

/** The earlier auditor accepts unsigned waits only on intact lots.
 * Verify split inventory separately, then count all waits together so that
 * one approval or shared hour never contributes twice to the distinct counts. */
function waitTotals(traces: Trace[]) {
  return calibrateWaitTotals(
    traces.flatMap((t) =>
      t.events.flatMap((e, i) => {
        if (e.action !== 'wait') return [];
        const buy = t.fills.findLast((f) => f.side === 'buy' && f.timestamp < e.at);
        const next = t.events[i + 1];
        assert(buy && (!next || (next.side === 'sell' && next.action === 'submit' && next.at > e.at)));
        const receipt = next && [...t.fills, ...t.failed].find((f) => f.quotedAt === next.at);
        const outcome = !next
          ? 'expired'
          : !receipt
            ? 'pending'
            : 'reason' in receipt
              ? 'failed'
              : receipt.partial
                ? 'partial'
                : 'filled';
        return [
          {
            arm: t.arm,
            scenario: t.scenario,
            phase: t.phase,
            startMs: t.startMs,
            at: e.at,
            buyAt: buy.timestamp,
            retry: true,
            nextAt: next?.at ?? null,
            outcome,
            hoursToNextSaleOrExpiry: ((next?.at ?? t.startMs + HOURS * HOUR) - e.at) / HOUR,
          },
        ];
      })
    )
  );
}

/** Verify the forecast clock and the signal used by this arm before passing
 * its receipts and unsigned decisions to the frozen retry accounting code.
 */
export function attributeFeecover(data: Record<Arm, { csv: string; traces: Trace[] }>) {
  const slot = (key: keyof Prior) => {
    const arm = labels[key];
    const { csv, traces } = data[arm];
    const rows = csv.trimEnd().split('\n');
    for (let i = 2; i < rows.length; i += 2) {
      const fields = rows[i].split(',');
      assert.equal(fields[4], arm, 'Unexpected grant arm');
      fields[4] = key;
      rows[i] = fields.join();
    }
    const mapped = traces.map((t) => {
      assert.equal(t.arm, arm, 'Unexpected trace arm');
      const events = t.events.map((e) => {
        const c = e.calibration;
        const decision = e.feecover;
        if (decision) {
          assert.equal(decision.mode, arm);
          assert.equal(decision.wait, arm === 'feecoverValue' ? decision.value : decision.robust);
          assert.equal(decision.wait, e.action === 'wait');
          assert.equal(decision.kind, c ? 'whole' : 'balance');
          assert.equal(decision.remainingMs, t.startMs + HOURS * HOUR - e.at);
        }
        if (!c) return e;
        assert.equal(c.mode, arm === 'feecoverScreen' ? 'replacementScreen' : 'replacement', 'Wrong whole-lot policy');
        const f = c.forecast;
        assert.equal(f.remainingMs, t.startMs + HOURS * HOUR - e.at, 'Wrong target horizon');
        assert.equal(c.signal, !!decision?.wait, 'Inconsistent retry decision');
        return { ...e, calibration: { ...c, mode: key } };
      });
      if (t.events.some((e) => e.feecover?.kind === 'balance')) {
        assert(arm === 'feecoverScreen' || arm === 'feecoverValue' || arm === 'feecover');
        feecoverDecisions(arm, t.startMs, t.events, t.fills, t.failed);
      }
      return { ...t, arm: key, events: events.filter((e) => !(e.action === 'wait' && e.feecover?.kind === 'balance')) };
    });
    return { csv: rows.join('\n'), traces: mapped };
  };
  const mapped = Object.fromEntries(keys.map((k) => [k, slot(k)])) as Prior;
  return attributeRelapse(mapped).map((row) => {
    const summary = Object.fromEntries(
      keys.map((k) => {
        const arm = labels[k];
        const traces = data[arm].traces.filter((t) => t.scenario === row.scenario && (row.daily || !t.phase));
        const totals = waitTotals(traces);
        const balances = traces
          .flatMap((t) => t.events)
          .filter((e) => e.action === 'wait' && e.feecover?.kind === 'balance').length;
        assert.equal(totals.saleWaits, row.summary[k].saleWaits + balances);
        if (!balances)
          for (const field of Object.keys(totals) as (keyof typeof totals)[])
            assert.deepEqual(totals[field], row.summary[k][field]);
        return [arm, { ...row.summary[k], ...totals }];
      })
    ) as Record<Arm, typeof row.summary.screen>;
    const pair = (p: (typeof row.comparisons)[number]) => ({
      ...p,
      baseline: labels[p.baseline],
      candidate: labels[p.candidate],
      saleWaits: summary[labels[p.candidate]].saleWaits - summary[labels[p.baseline]].saleWaits,
    });
    return { ...row, summary, comparisons: row.comparisons.map(pair), recheckComparison: pair(row.recheckComparison) };
  });
}

/** Load only the three scored treatments and the three archived reference accounts. */
export function feecoverAttribution(root: string) {
  const data = Object.fromEntries(
    keys.map((key) => {
      const arm = labels[key];
      const { csv, fills } =
        arm === 'next' || arm === 'screen' || arm === 'recheck'
          ? relapseFiles(root, arm)
          : {
              csv: readFileSync(join(root, arm, 'grants.csv'), 'utf8'),
              fills: readFileSync(join(root, arm, 'fills.json'), 'utf8'),
            };
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Parameters<typeof attributeFeecover>[0];
  const rows = attributeFeecover(data);
  for (const r of rows) assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10));
  return rows;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  console.log(JSON.stringify(feecoverAttribution(process.argv[2]), null, 2));
}
