/** Verify the full first-order path against Screen, including unsigned decisions.
 * Run smart-qualified-audit.ts STUDY after the ledgers finish. Only private copies are relabeled.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { withQualifiedLedger } from './smart-qualified-ledger';
import { MODES, type QualifiedMode } from './smart-qualified-validation';
import { sizingForecast } from './smart-sizing-forecast';
import type { SizingMode } from './smart-sizing-validation';
import { confirmsQuote, trailingBid } from './smart-patience-rule';
import { delayedWindow } from './smart-regime-idle';
import { HOUR, HOURS, PRIOR, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Study = Parameters<Parameters<typeof withQualifiedLedger>[0]>[1];
type Trace = ReturnType<Study>['traces'][number];
type Quote = { at: number; input: string; minimum: string; fee: string };
type Opening = Quote & {
  action: string;
  admitted: boolean;
  timing: { action: string; fast: boolean; from?: number };
  unwind?: { decision: string };
  margin?: unknown;
  sizing?: {
    originalAdmitted: boolean;
    original: string;
    originalMinimum: string;
    originalDecision: string;
    reason: string;
    proposed: string;
    mode: SizingMode;
  };
};
type Session = Pick<Trace, 'scenario' | 'startMs' | 'phase' | 'panel' | 'history' | 'events'> & {
  arm: string;
  decisions: Opening[];
};
const prior = {
  qualifiedDepth: 'depthCap',
  qualifiedReliability: 'reliable',
  qualified: 'sized',
} as const satisfies Record<QualifiedMode, SizingMode>;

/** For matched histories, require the entire refused, vetoed and watched path to agree.
 * Even an accepted amount must be unchanged if the independent reprice was rejected.
 */
export function checkApproval(original: Opening, actual: Opening, arm: QualifiedMode) {
  assert.equal(original.action, 'opening');
  const { sizing, ...selected } = actual;
  if (!sizing) {
    assert.deepEqual(selected, original, 'Altered unsigned or unscaled decision');
    return false;
  }
  assert.equal(sizing.mode, prior[arm]);
  assert(original.admitted && sizing.originalAdmitted && actual.admitted, 'Resized outside approval');
  assert(!original.timing.fast && !original.margin, 'Protected order');
  assert.deepEqual(
    [actual.at, actual.fee, sizing.original, sizing.originalMinimum, sizing.originalDecision],
    [original.at, original.fee, original.input, original.minimum, original.unwind?.decision],
    'Mismatched signed terms'
  );
  assert(['retain', 'advance'].includes(sizing.originalDecision), 'Original veto');
  if (sizing.reason !== 'resize') {
    assert(['floor', 'unavailable', 'unsupported', 'preserve'].includes(sizing.reason), 'Unexpected sizing exception');
    assert.deepEqual(selected, original, 'Changed fallback');
    return false;
  }
  assert(actual.unwind && ['retain', 'advance'].includes(actual.unwind.decision), 'Failed independent Screen');
  assert(actual.input === sizing.proposed && BigInt(actual.input) < BigInt(original.input), 'Invalid reduction');
  assert(BigInt(actual.minimum) > 0n && BigInt(actual.minimum) <= BigInt(original.minimum), 'Invalid minimum');
  assert.equal(actual.timing.from, original.timing.from, 'Changed confirmation watch');
  return true;
}

/** Check that a paid buy, including a failed buy, has exactly the signed amount, floor and fee. */
function firstOrder(trace: Session, openings: Opening[]) {
  const signed = openings.filter((o) => o.admitted);
  const first = trace.events!.find((o) => o.action === 'submit');
  assert.equal(signed.length, Number(!!first), 'Unexpected admission count');
  if (!first) return;
  const { at, input, minimum, fee } = signed[0];
  assert.partialDeepStrictEqual(first, { at, input, minimum, fee, side: 'buy' });
  assert.equal(signed[0], openings.at(-1));
  return first;
}

/** Match each traced start to its own Screen counterfactual. Report divergent receipt
 * histories separately so a later, different market decision cannot count as a resize.
 */
function compareStarts(screen: Session[], current: Session[], arm: QualifiedMode) {
  const key = (s: Session) => [s.panel, s.phase, s.scenario, s.startMs].join();
  const reference = new Map(screen.map((s) => [key(s), s]));
  assert.equal(reference.size, 441);
  const differentHistory: string[] = [];
  const checks = { pass: 0, observe: 0, veto: 0, admitted: 0, considered: 0, submitted: 0 };
  const changes = current.flatMap((t) => {
    const id = key(t);
    const base = reference.get(id);
    assert(base && base.arm === 'screen' && t.arm === arm, id);
    reference.delete(id);
    const openings = (trace: Session) => trace.decisions.filter((d) => d.action === 'opening');
    const a = openings(base),
      b = openings(t);
    const before = firstOrder(base, a),
      after = firstOrder(t, b);
    if (!isDeepStrictEqual(t.history, base.history)) {
      differentHistory.push(id);
      return [];
    }
    assert.equal(before?.at, after?.at, 'Changed first order hour');
    if (after) checks.submitted++;
    assert.equal(a.length, b.length, id);
    return b.flatMap((bid, i) => {
      const original = a[i];
      if (original.admitted) checks.admitted++;
      else if (original.unwind?.decision === 'veto') checks.veto++;
      else if (original.timing.action === 'pass') checks.pass++;
      else checks.observe++;
      if (bid.sizing) checks.considered++;
      if (!checkApproval(original, bid, arm)) return [];
      return [
        {
          scenario: t.scenario,
          startUtc: new Date(t.startMs).toISOString(),
          phase: t.phase,
          quoteUtc: new Date(bid.at).toISOString(),
          action: original.timing.action,
          selectedAction: bid.timing.action,
          originalXor: xor(BigInt(original.input)),
          selectedXor: xor(BigInt(bid.input)),
        },
      ];
    });
  });
  assert.equal(reference.size, 0);
  assert.equal(checks.admitted, checks.submitted);
  return { arm, matchedStarts: screen.length - differentHistory.length, differentHistory, checks, changes };
}

/** For approved full-size orders only, check if the one proposed amount could have
 * rescued a stale purchase or enabled an otherwise impossible profitable whole sale.
 * This optimistic diagnostic uses future development books and grants no authority.
 */
function delayedPairs(traces: Session[]) {
  const panels = comparisonPanels('smart-ten-forward');
  const fees = smartTenForwardObservation().fees;
  const costs = {
    buyFee: units(fees.networkFeeXor),
    sellFee: units(fees.sellNetworkFeeXor),
    buyRate: units(fees.swapFeePercent),
    sellRate: units(fees.sellSwapFeePercent),
    slip: 5n * 10n ** 17n,
  };
  return traces.flatMap((t) => {
    if (t.scenario !== 'delay' && t.scenario !== 'delayHalf') return [];
    assert(t.panel === 'older' || t.panel === 'recent');
    const m = panels[t.panel];
    const start = m.timestamps.indexOf(t.startMs);
    assert(start >= PRIOR && start + HOURS <= m.timestamps.length);
    const d = t.decisions.find((o) => o.action === 'opening' && o.admitted);
    if (!d?.sizing || d.sizing.original === d.sizing.proposed) return [];
    const s = d.sizing;
    assert(s.originalAdmitted && BigInt(s.proposed) < BigInt(s.original));
    const i = m.timestamps.indexOf(d.at);
    assert(i >= start && i < start + HOURS - 24);
    const books = Array.from({ length: start + HOURS - i }, (_, j) => ({
      x: m.xorReserves[i + j],
      t: m.tokenReserves[i + j],
    }));
    const original = { at: d.at, input: s.original, minimum: s.originalMinimum, fee: d.fee };
    const alternative = {
      ...original,
      input: s.proposed,
      minimum: String(trailingBid(BigInt(s.proposed), books[0].x, books[0].t, costs)),
    };
    const depth = t.scenario === 'delay' ? 1n : 2n;
    const watch = t.decisions.find((o) => o.action === 'opening' && o.at === d.timing.from);
    let confirms: boolean | null = null;
    if (d.timing.from !== undefined) {
      assert(watch && watch.at === d.at - HOUR && !watch.admitted && watch.timing.action === 'watch');
      const cost = costs.buyFee + costs.sellFee;
      const matches = (bid: Quote) =>
        confirmsQuote(
          BigInt(bid.minimum) * (BigInt(watch.input) + cost),
          BigInt(watch.minimum) * (BigInt(bid.input) + cost),
          HOUR,
          costs.slip
        );
      assert(matches(original));
      confirms = matches(alternative);
      if (s.reason === 'resize') assert(confirms);
    }
    return [
      {
        scenario: t.scenario,
        phase: t.phase,
        startUtc: new Date(t.startMs).toISOString(),
        quoteUtc: new Date(d.at).toISOString(),
        reason: s.reason,
        originalXor: xor(BigInt(s.original)),
        proposedXor: xor(BigInt(s.proposed)),
        confirms,
        original: delayedWindow(original, books, depth, costs).status,
        proposed: delayedWindow(alternative, books, depth, costs).status,
      },
    ];
  });
}

/** Reuse the original integer forecast reconstruction, including protections against lost exits.
 * The private files contain only already-scored development traces.
 */
export function qualifiedAudit(dir: string) {
  const bytes = readFileSync('docs/reports/smart-unwind/screen/fills.json');
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d'
  );
  const screen: Session[] = JSON.parse(bytes.toString('utf8'));
  const scratch = mkdtempSync(join(tmpdir(), 'smart-qualified-audit-'));
  try {
    const admissions = MODES.map((arm) => {
      const traces: Session[] = JSON.parse(readFileSync(join(dir, arm, 'fills.json'), 'utf8'));
      const audit = compareStarts(screen, traces, arm);
      const folder = join(scratch, prior[arm]);
      mkdirSync(folder);
      writeFileSync(join(folder, 'fills.json'), JSON.stringify(traces.map((t) => ({ ...t, arm: prior[arm] }))), {
        flag: 'wx',
      });
      return audit;
    });
    const forecasts = sizingForecast(scratch).map((row) => {
      const arm = MODES.find((m) => prior[m] === row.arm);
      assert(arm);
      return { ...row, arm };
    });
    const delayed = delayedPairs(JSON.parse(readFileSync(join(dir, 'qualified', 'fills.json'), 'utf8')));
    return { admissions, forecasts, delayed };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length === 3 && process.argv[2], 'Expected completed development directory');
  process.stdout.write(JSON.stringify(qualifiedAudit(process.argv[2]), null, 2) + '\n');
}
