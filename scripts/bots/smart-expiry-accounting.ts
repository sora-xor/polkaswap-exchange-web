/** Post-score accounting for actual completed positions, unspent capital and fee-only outcomes. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { saleEpisodes, type expiryAudit } from './smart-expiry-audit';
import { units, xor } from './smart-validation-replay';

type Trace = Parameters<typeof saleEpisodes>[0];
const zero = () => ({ closed: 0n, openPrincipal: 0n, openFees: 0n, unattachedFees: 0n, cash: 0n });
type Flow = ReturnType<typeof zero>;

/** Charge failed opening fees to the next acquired position if one exists. Every unpaid claim
 * remains outside spendable XOR. Failed fees while flat at expiry stay separate.
 */
export function positionCash(t: Trace): Flow {
  const paid = saleEpisodes(t);
  const result = zero();
  let principal = 0n,
    fees = 0n,
    sales = 0n;
  for (const r of [...t.fills, ...t.failed].sort((a, b) => a.timestamp - b.timestamp)) {
    fees += units(r.fee);
    if ('reason' in r) continue;
    if (r.side === 'buy') {
      assert(!principal);
      principal = units(r.input);
    } else {
      sales += units(r.output);
      if (!r.partial) {
        result.closed += sales - principal - fees;
        principal = fees = sales = 0n;
      }
    }
  }
  // These cohorts contain only whole sales. Require an explicit allocation method if that changes.
  assert(!sales && !t.fills.some((r) => r.partial));
  result.openPrincipal = principal;
  result.openFees = principal ? fees : 0n;
  result.unattachedFees = principal ? 0n : fees;
  result.cash = result.closed - principal - fees;
  assert.equal(result.cash, paid.cash);
  return result;
}

const keys = Object.keys(zero()) as (keyof Flow)[];
const format = (r: Flow) => Object.fromEntries(keys.map((k) => [k, xor(r[k])]));
const plus = (a: Flow, b: Flow, sign = 1n) => {
  const out = zero();
  for (const key of keys) out[key] = a[key] + sign * b[key];
  return out;
};

/** Omit the entire paired cohort for a first quote used by either policy.
 * Starts with no trades remain in the denominator and never create an artificial hour.
 */
export function cashReport() {
  const read = (arm: string): Trace[] => JSON.parse(readFileSync('docs/reports/smart-' + arm + '/fills.json', 'utf8'));
  const previous = read('wait'),
    current = read('expiry');
  const audit: ReturnType<typeof expiryAudit> = JSON.parse(
    readFileSync('docs/reports/smart-expiry/expiry-audit.json', 'utf8')
  );
  return audit.map((r) => {
    const select = (t: Trace) => t.scenario === r.scenario && (r.daily || !t.phase);
    const id = (t: Trace) => [t.panel, t.phase, t.startMs].join();
    const byStart = new Map(previous.filter(select).map((t) => [id(t), t]));
    const pairs = current.filter(select).map((t) => {
      const before = byStart.get(id(t));
      assert(before && before.arm === 'wait' && t.arm === 'expiry');
      byStart.delete(id(t));
      const hours = [
        ...new Set(
          [before, t].flatMap((v) =>
            v.events
              .filter((e) => e.action === 'submit' && e.side === 'buy')
              .slice(0, 1)
              .map((e) => new Date(e.at).toISOString())
          )
        ),
      ];
      const wait = positionCash(before),
        expiry = positionCash(t);
      return { startUtc: new Date(t.startMs).toISOString(), hours, wait, expiry, delta: plus(expiry, wait, -1n) };
    });
    assert(!byStart.size && pairs.length === r.accepted);
    const sum = (key: 'wait' | 'expiry' | 'delta', rows = pairs) => rows.reduce((a, b) => plus(a, b[key]), zero());
    const wait = sum('wait'),
      expiry = sum('expiry'),
      delta = sum('delta');
    assert.equal(xor(wait.cash), r.wait.cashXor);
    assert.equal(xor(expiry.cash), r.expiry.cashXor);
    assert.equal(xor(delta.cash), r.cashDeltaXor);
    const omitEither = [...new Set(pairs.flatMap((p) => p.hours))].sort().map((hour) => {
      const kept = pairs.filter((p) => !p.hours.includes(hour));
      return {
        hour,
        removed: pairs.length - kept.length,
        scheduled: r.refused + kept.length,
        delta: format(sum('delta', kept)),
      };
    });
    const changed = pairs
      .filter((p) => keys.some((k) => p.delta[k] !== 0n))
      .map((p) => ({ startUtc: p.startUtc, hours: p.hours, delta: format(p.delta) }));
    return {
      scenario: r.scenario,
      daily: r.daily,
      scheduled: r.scheduled,
      wait: format(wait),
      expiry: format(expiry),
      delta: format(delta),
      changed,
      omitEither,
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(cashReport(), null, 2) + '\n');
}
