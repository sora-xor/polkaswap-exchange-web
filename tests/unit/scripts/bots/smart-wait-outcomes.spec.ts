// @vitest-environment node
/** Cross-check the integer cash paths using independent, per-hour balance updates. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import { verifyAction, type waitOutcomes } from '../../../../scripts/bots/smart-wait-outcomes';

const entry = { x: 100000n, t: 101000n },
  sale = { x: 110000n, t: 100000n };
const terms = {
  ...entry,
  ceiling: 1000n,
  maximum: 1000n,
  lotCap: 2000n,
  remainingMs: 30 * 3600000,
  costs: { buyFee: 2n, sellFee: 3n, buyRate: 0n, sellRate: 0n, slip: 5n * 10n ** 17n },
  available: 50n,
  opening: true,
  gain: 0n,
  limitBps: 500n,
};

it('charges debits and credits at inclusion and keeps each arm on the same clock', () => {
  const path = Array.from({ length: 25 }, () => entry);
  const run = (start: 0 | 1, lag: 0 | 1, depth: 1n | 2n) => verifyAction(path, 1000n, 995n, terms, start, lag, depth);
  assert.deepEqual(run(0, 1, 1n), { cash: -1002n, area: -1002n * 24n, state: 'held', failures: 0 });
  path[2] = sale;
  assert.deepEqual(run(0, 1, 2n), { cash: -1005n, area: -1002n * 24n - 3n * 22n, state: 'failedSale', failures: 1 });
  assert.deepEqual(run(1, 1, 1n), { cash: -2n, area: -2n * 23n, state: 'stale', failures: 1 });
  path[3] = sale;
  const sold = run(0, 1, 1n);
  assert.equal(sold.state, 'sold');
  assert.equal(sold.area, sold.cash * 22n - 2n * 1002n);
  path[1] = sale;
  assert.equal(run(1, 0, 1n).state, 'idle');
  path.fill(entry);
  path[24] = sale;
  assert.equal(run(1, 1, 1n).state, 'held');
  assert.equal(run(0, 0, 2n).state, 'sold');
});

it('independently reconstructs all disjoint samples and the realized 24-hour comparisons', () => {
  const root = 'docs/reports/smart-wait/';
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-wait-outcomes.ts'], {
    encoding: 'utf8',
  });
  assert.equal(output, readFileSync(root + 'outcomes.json', 'utf8'));
  const report: ReturnType<typeof waitOutcomes> = JSON.parse(output);
  assert.deepEqual(
    report.map((r) => r.scenario),
    ['direct', 'delay', 'delayHalf']
  );
  const traces: { scenario: string; decisions: { waiting?: unknown }[] }[] = JSON.parse(
    readFileSync(root + 'fills.json', 'utf8')
  );
  for (const row of report) {
    const decisions = traces
      .filter((t) => t.scenario === row.scenario)
      .flatMap((t) => t.decisions.filter((d) => d.waiting));
    assert.equal(row.quotes.length, decisions.length);
    assert(row.quotes.length > 0);
    for (const q of row.quotes) {
      assert(Number.isSafeInteger(q.inputs) && q.inputs >= 0 && q.inputs <= 19);
      if (q.inputs < 2) assert(q.submit);
    }
  }
}, 120000);
