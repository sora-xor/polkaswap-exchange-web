/** Post-replay assessment of the first purchase, its delayed exit and
 * the chance of a later order when the current quote remains unsigned. */
import assert from 'node:assert/strict';
import type { FirstProbe, firstTrial } from './smart-first-group-study';
import { xor } from './smart-validation-replay';

type Arm = ReturnType<typeof firstTrial>;
type Grant = Arm['trial']['replay']['outcomes'][number];
type Sample = { startMs: number; probability: number; event: boolean };

/** Stop at the first paid buy miss or final sale of that exact lot.
 * Charge failed sales and never credit an open lot with a marked gain. */
export function firstCycle(probe: FirstProbe, grant: Grant) {
  const [buy, ...orders] = grant.traces.filter((o) => o.wallet === probe.wallet);
  const input = BigInt(probe.input);
  assert(probe.added && grant.startMs === probe.startMs && buy?.side === 'buy' && buy.quotedAt === probe.at);
  assert.equal(buy.input, String((input * 994n) / 1000n));
  const filled = buy.status === 'filled';
  let cash = buy.status === 'pending' ? 0n : -BigInt(buy.fee);
  let held = filled ? BigInt(buy.output!) : 0n;
  if (filled) cash -= input;
  let failures = 0;
  for (const sale of orders) {
    if (!held) break;
    assert(sale.side === 'sell');
    if (sale.status === 'pending') break;
    cash -= BigInt(sale.fee);
    if (sale.status === 'failed') {
      failures++;
      continue;
    }
    cash += BigInt(sale.output!);
    held -= BigInt(sale.input);
    assert(held >= 0n);
  }
  const closed = filled && !held;
  return {
    cash,
    filled,
    failed: buy.status === 'failed',
    pending: buy.status === 'pending',
    open: held > 0n,
    positive: closed && cash > 0n,
    nonpositive: closed && cash <= 0n,
    failedSales: failures,
  };
}

/** Report squared error and the worst deletion of a whole start. Neither
 * replicated wallets nor scenario counts constitute independent samples. */
export function probabilityScore(samples: Sample[]) {
  if (!samples.length) return null;
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const error = (s: Sample) => (s.probability - Number(s.event)) ** 2;
  const dates = new Set(samples.map((s) => s.startMs));
  return {
    count: samples.length,
    dates: dates.size,
    events: samples.filter((s) => s.event).length,
    mean: mean(samples.map((s) => s.probability)),
    brier: mean(samples.map(error)),
    worstWithoutStart:
      dates.size > 1
        ? Math.max(...Array.from(dates, (start) => mean(samples.filter((s) => s.startMs !== start).map(error))))
        : null,
  };
}

/** Compare the first forecast in each unchanged group to whether a later
 * order was observed. Count proposed hours separately from grant counts. */
export function opportunities(controls: Arm[]) {
  const samples: Sample[] = [];
  const counts = () => ({
    groups: 0,
    withProbe: 0,
    withPass: 0,
    withWatch: 0,
    withEntry: 0,
    hours: 0,
    pass: 0,
    watch: 0,
    profit: 0,
    concentration: 0,
    inventory: 0,
    wait: 0,
    enter: 0,
  });
  const idle = counts(),
    trading = counts();
  for (const { trial, probes } of controls) {
    const quotes = Map.groupBy(probes, (c) => c.startMs);
    for (const g of trial.replay.outcomes) {
      if (!g.rows[0].accepted) continue;
      const rows = quotes.get(g.startMs) ?? [];
      const submitted = !!g.traces.length;
      const bucket = submitted ? trading : idle;
      bucket.groups++;
      if (!rows.length) continue;
      samples.push({ startMs: g.startMs, probability: rows[0].forecast.history.probability, event: submitted });
      bucket.withProbe++;
      bucket.withWatch += Number(rows.some((c) => c.action === 'watch'));
      bucket.withPass += Number(rows.some((c) => c.action === 'pass'));
      bucket.withEntry += Number(rows.some((c) => c.forecast.enter));
      for (const c of rows) {
        const reasons = [c.forecast.full.reason, c.forecast.half.reason];
        bucket[c.action]++;
        bucket.hours++;
        for (const key of ['profit', 'concentration', 'inventory', 'wait', 'enter'] as const)
          if (reasons.includes(key)) {
            bucket[key]++;
            break;
          }
      }
    }
  }
  return { idle, trading, laterSignature: probabilityScore(samples) };
}

/** Score only actual added orders. Actual depth is used for scoring
 * after the run. The policy had to check both possible depths. */
export function purchaseScores(pairs: { control: Arm['trial']; action: Arm }[]) {
  const rows = pairs.flatMap(({ control, action }) => {
    const { schedule, outcomes } = action.trial.replay;
    const additions = new Map(action.probes.filter((p) => p.added).map((p) => [p.startMs, p]));
    return outcomes.flatMap((g, i) => {
      const probe = additions.get(g.startMs);
      if (!probe) return [];
      const price = probe.forecast[schedule.depth === 50 ? 'half' : 'full'];
      const cycle = firstCycle(probe, g);
      return [
        {
          ...cycle,
          startMs: g.startMs,
          action: probe.action,
          idle: !control.replay.outcomes[i].traces.length,
          model: probe.forecast.enter,
          probability: price.winBps / 10000,
          fillProbability: 1 - price.missBps / 10000,
          estimate: BigInt(price.cash),
        },
      ];
    });
  });
  const summarize = (group: typeof rows) => {
    const count = (key: 'filled' | 'failed' | 'pending' | 'open' | 'positive' | 'nonpositive' | 'model') =>
      group.filter((r) => r[key]).length;
    return {
      orders: group.length,
      dates: new Set(group.map((r) => r.startMs)).size,
      clearedModel: count('model'),
      filled: count('filled'),
      failed: count('failed'),
      pending: count('pending'),
      open: count('open'),
      positive: count('positive'),
      nonpositive: count('nonpositive'),
      failedSales: group.reduce((s, r) => s + r.failedSales, 0),
      cashXor: xor(group.reduce((s, r) => s + r.cash, 0n)),
      forecastCashXor: xor(group.reduce((s, r) => s + r.estimate, 0n)),
      profitable: probabilityScore(
        group.map((r) => ({ startMs: r.startMs, probability: r.probability, event: r.positive }))
      ),
      fill: probabilityScore(
        group
          .filter((r) => !r.pending)
          .map((r) => ({ startMs: r.startMs, probability: r.fillProbability, event: r.filled }))
      ),
    };
  };
  const idle = rows.filter((r) => r.idle);
  return {
    all: summarize(rows),
    idle: summarize(idle),
    idlePass: summarize(idle.filter((r) => r.action === 'pass')),
    idleWatch: summarize(idle.filter((r) => r.action === 'watch')),
    trading: summarize(rows.filter((r) => !r.idle)),
  };
}
