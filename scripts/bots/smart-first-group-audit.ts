/** Independent checks on saved first-order decisions. No replay engine or
 * later market observations are needed to validate the recorded cash gates. */
import assert from 'node:assert/strict';
import { groupChance, type FirstHistory } from './smart-first-group-model';
import type { FirstProbe, firstStudy } from './smart-first-group-study';
import { auditQueue } from './smart-queue-audit';
import type { queueStudy } from './smart-queue-study';
import { advanceRegime, regimeOdds, type Label } from './smart-regime-odds-model';
import { auditRequote } from './smart-requote-audit';
import type { RequoteCheck } from './smart-requote-study';
import { HOUR } from './smart-validation-replay';

type Result = ReturnType<typeof firstStudy>;
type Trial = Result['model']['trial'];
const FEE = 100020612589707326n;
const verifyWatch = auditRequote as (
  trial: ReturnType<typeof queueStudy> & {
    mode: 'shadow' | 'active';
    checks: (Omit<RequoteCheck, 'forecast'> & { forecast: { advance: boolean } })[];
  }
) => void;

/** Reconstruct the signed DAI floor, smoothed incidence and the two
 * independent waiting hurdles. Fee debits are in codec XOR throughout. */
function verifyProbe(c: FirstProbe, past: FirstHistory[], grant: FirstHistory) {
  const { forecast: f, estimateMs, at } = c;
  assert(c.action === 'watch' || c.action === 'pass');
  assert(Number.isSafeInteger(estimateMs) && estimateMs > 0 && estimateMs <= HOUR);
  assert.equal(c.fee, String(FEE));
  for (const x of [c.input, c.minimum, c.quoteX, c.quoteT]) assert(/^[1-9]\d{0,38}$/.test(x));
  const net = (BigInt(c.input) * 994n) / 1000n;
  assert.equal(String((((net * BigInt(c.quoteT)) / (BigInt(c.quoteX) + net)) * 995n) / 1000n), c.minimum);
  assert(Number.isSafeInteger(f.paths) && f.paths > 0);
  assert.deepEqual(f.history, groupChance(past, grant, at));
  for (const v of [f.full, f.half]) {
    for (const b of [v.winBps, v.missBps, v.openBps, v.laterSignedBps])
      assert(Number.isInteger(b) && b >= 0 && b <= 10000);
    assert(v.winBps + v.openBps + v.missBps <= 10000);
    assert(BigInt(v.trimmed) <= BigInt(v.cash) && BigInt(v.debit) >= 0n && BigInt(v.failedSaleFees) >= 0n);
    const scaled = BigInt(v.laterCash) * 10000n * BigInt(f.history.signed + 1);
    const divisor = BigInt(v.laterSignedBps) * BigInt(f.history.groups + 2);
    const wait = BigInt(v.wait);
    if (scaled <= 0n || !divisor) assert.equal(wait, 0n);
    else assert(wait * divisor >= scaled && (wait - 1n) * divisor < scaled);
    const reason =
      v.winBps <= 5000
        ? 'profit'
        : BigInt(v.trimmed) <= 0n
          ? 'concentration'
          : BigInt(v.debit) > FEE
            ? 'inventory'
            : BigInt(v.cash) <= wait
              ? 'wait'
              : 'enter';
    assert.equal(v.reason, reason);
  }
  assert.equal(f.enter, f.full.reason === 'enter' && f.half.reason === 'enter');
  return String(net);
}

/** Reconcile each probe with its rotated quote, first signature, cash
 * treatment and the original one-slot rule. No later quote may be scored
 * after a paid miss, fill or pending first purchase. */
export function auditFirst(record: Result, control: Trial, labels: readonly Label[]) {
  const { kind, observed, model, first } = record;
  assert.equal(!!first, kind === 'primary');
  const original = Map.groupBy(observed, (c) => c.startMs);
  const verify = ({ trial, probes }: Result['model'], mode: 'observe' | 'model' | 'first') => {
    const { replay: r, checks } = trial;
    assert(trial.policy === 'guard' && trial.arm === 'regime' && trial.mode === 'active');
    assert.equal(r.carry, control.replay.carry);
    assert.equal(r.mode, 'spaced');
    assert.deepEqual(r.schedule, control.replay.schedule);
    assert.equal(r.outcomes.length, control.replay.outcomes.length);
    auditQueue(r, trial.denials);
    verifyWatch(trial);
    const logs = Map.groupBy(r.logs, (g) => g.startMs),
      quotes = Map.groupBy(probes, (c) => c.startMs);
    const watches = Map.groupBy(checks, (c) => c.startMs);
    const past: FirstHistory[] = [];
    const changed = new Set<string>();
    for (const [index, g] of r.outcomes.entries()) {
      const { startMs, rows, traces } = g;
      const { panel, phase, accepted } = rows[0];
      const base = control.replay.outcomes[index];
      assert(
        base.startMs === startMs &&
          base.rows[0].accepted === accepted &&
          base.rows[0].phase === phase &&
          base.rows[0].panel === panel
      );
      const chain = panel + '/' + phase;
      const order = traces.toSorted((a, b) => a.quotedAt - b.quotedAt)[0];
      const grant = { startMs, panel, phase, firstMs: order?.quotedAt };
      const seen = quotes.get(startMs) ?? [],
        prior = original.get(startMs) ?? [];
      quotes.delete(startMs);
      let previous = -1,
        extra: FirstProbe | undefined;
      for (const [i, c] of seen.entries()) {
        const { at, wallet, added } = c;
        const hour = Math.floor((at - startMs) / HOUR);
        assert(!extra && accepted && Number.isSafeInteger(at) && hour > previous && hour < 311);
        previous = hour;
        const log = logs.get(startMs)?.find((l) => l.wallet === wallet);
        assert(log && !log.missing.includes(hour) && !log.compared.includes(hour));
        let source = hour;
        while (source > 0 && log.watched.includes(source - 1)) source--;
        assert.equal(at, startMs + hour * HOUR + ((log.firstMs + source * (900000 / r.schedule.users)) % 900000));
        const net = verifyProbe(c, past, grant);
        assert.equal(added, mode === 'first' || (mode === 'model' && c.forecast.enter));
        assert.equal(log.watched.includes(hour), c.action === 'watch' && !added);
        if (!changed.has(chain)) assert.deepEqual(c, { ...prior[i], added });
        if (added) {
          assert(order && order.side === 'buy' && order.quotedAt === at && order.wallet === wallet);
          assert(order.minimum === c.minimum && order.input === net && order.fee === c.fee);
          assert(order.quoteX === c.quoteX && order.quoteT === c.quoteT);
          extra = c;
          changed.add(chain);
        } else if (order) assert(order.quotedAt >= at);
      }
      if (!changed.has(chain)) {
        assert.deepEqual(seen, prior);
        assert.deepEqual(g, base);
      }
      let used = false;
      for (const c of watches.get(startMs) ?? []) {
        const odds = regimeOdds(labels, panel, startMs, c.state.regime);
        const special = extra?.at === c.at && extra.wallet === c.wallet;
        const old = advanceRegime(odds, c.supported, used || !!(extra && extra.at < c.at), 'regime');
        assert(!special || !old);
        assert.deepEqual(c.forecast, { ...odds, advance: special || old });
        assert.equal(c.advanced, special || old);
        if (old) used = true;
      }
      assert(!(extra && used));
      if (accepted) past.push(grant);
    }
    assert.equal(quotes.size, 0);
    if (!changed.size) assert.deepEqual(trial, control);
  };
  verify({ trial: control, probes: observed }, 'observe');
  verify(model, 'model');
  if (first) verify(first, 'first');
}
