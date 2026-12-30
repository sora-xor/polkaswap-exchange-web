/** Replay the stored forecasts from bounded historical observations, then
 * reconcile signatures, unsigned skips and the wallet's previous receipts. */
import assert from 'node:assert/strict';
import type { cohortPanels } from './smart-cohort-panels';
import { priceCohortOrder } from './smart-cohort-book';
import { dualForecast, NETWORK, SELL_RATE } from './smart-dual-margin-model';
import { allowBid, type dualTrial } from './smart-dual-margin-study';
import { auditQueue } from './smart-queue-audit';
import type { queueStudy } from './smart-queue-study';
import { auditRequote } from './smart-requote-audit';
import type { RequoteCheck } from './smart-requote-study';
import { CAPITAL, HOUR, HOURS, PRIOR, units } from './smart-validation-replay';

type Result = ReturnType<typeof dualTrial>;
type Grant = ReturnType<typeof cohortPanels>['grants'][number];
type Receipt = Result['trial']['replay']['outcomes'][number]['traces'][number];
type Arm = 'screen' | 'expand';

/** Each buy's gross input is on the pinned sizing grid. Do not credit
 * an unresolved sale or charge its fee before a receipt arrives. */
function debit(o: Receipt) {
  assert.equal(o.fee, String(NETWORK));
  assert.notEqual(o.status, 'pending');
  if (o.status === 'failed') return NETWORK;
  return NETWORK + (o.side === 'buy' ? (BigInt(o.input) * 1000n + 993n) / 994n : -BigInt(o.output!));
}

/** Recompute the book at each quote, including skipped bids. Every delay
 * profile in this experiment is strictly positive, so same-time receipts
 * belong to earlier batches and settle before the new quotes. */
function verifyBook(replay: Result['trial']['replay'], data: Grant, traces: Receipt[], offers: Result['decisions']) {
  const { market: m, startMs } = data;
  const { schedule, carry } = replay;
  const logs = new Map(replay.logs.filter((l) => l.startMs === startMs).map((l) => [l.wallet, l]));
  const quotes = Map.groupBy(offers, (d) => d.at);
  const included = Map.groupBy(
    traces.filter((o) => o.status !== 'pending'),
    (o) => o.due
  );
  const signed = Map.groupBy(traces, (o) => o.quotedAt);
  const times = Array.from(new Set([...quotes.keys(), ...included.keys(), ...signed.keys()])).sort((a, b) => a - b);
  const book = (i: number) => ({ x: m.xorReserves[PRIOR + i], t: m.tokenReserves[PRIOR + i] });
  let previous = book(0),
    current = previous,
    index = 0;
  for (const at of times) {
    const hour = Math.floor((at - startMs) / HOUR);
    assert(Number.isInteger(hour) && hour >= index && hour < HOURS);
    while (index < hour) {
      const next = book(++index);
      if (!carry || next.x !== previous.x || next.t !== previous.t) current = next;
      previous = next;
    }
    for (const o of included.get(at) ?? []) {
      assert(
        o.due > o.quotedAt && o.inclusionX === String(current.x) && o.inclusionT === String(current.t),
        'Wrong inclusion pool'
      );
      current = priceCohortOrder(
        current,
        {
          kind: 'order',
          side: o.side,
          at: o.quotedAt,
          input: BigInt(o.input),
          fee: BigInt(o.fee),
          minimum: BigInt(o.minimum),
          sold: BigInt(o.sold),
        },
        { depth: schedule.depth, haircut: schedule.haircut, sellRate: SELL_RATE }
      ).after;
    }
    for (const o of signed.get(at) ?? [])
      assert(o.quoteX === String(current.x) && o.quoteT === String(current.t), 'Wrong signed quote pool');
    for (const d of quotes.get(at) ?? []) {
      assert(d.x === String(current.x) && d.t === String(current.t), 'Wrong decision pool');
      const log = logs.get(d.wallet);
      assert(log && !log.missing.includes(hour));
      let h = hour;
      while (log.watched.includes(h - 1) || log.sales.includes(h - 1)) h--;
      const offset = (log.firstMs + h * (900000 / schedule.users)) % 900000;
      assert.equal(at, startMs + hour * HOUR + offset, 'Off-schedule quote');
    }
  }
}

/** Rebuild every forecast once per distinct state. The cache belongs to one
 * pair of fixed panels and is keyed by time, inventory and available funds. */
export function marginAudit(grants: readonly Grant[]) {
  const source = new Map(grants.map((g) => [g.startMs, g]));
  assert.equal(source.size, grants.length);
  const cache = new Map<string, ReturnType<typeof dualForecast>>();
  return (arm: Arm, { trial, decisions }: Result) => {
    const { replay } = trial;
    assert.equal(trial.policy, 'guard');
    auditQueue(replay, trial.denials);
    const verify = auditRequote as (
      t: ReturnType<typeof queueStudy> & {
        mode: 'active' | 'shadow';
        checks: (Omit<RequoteCheck, 'forecast'> & { forecast: { advance: boolean } })[];
      }
    ) => void;
    verify(trial);
    const offers = Map.groupBy(decisions, (d) => d.startMs);
    for (const g of replay.outcomes) {
      const { startMs, rows, traces } = g;
      const data = source.get(startMs);
      assert(
        data &&
          rows.every(
            (w) =>
              w.panel === data.panel && w.phase === data.phase && w.accepted === (data.check.rejection === undefined)
          )
      );
      verifyBook(replay, data, traces, offers.get(startMs) ?? []);
      const { market: m } = data;
      const last = startMs + (HOURS - 1) * HOUR;
      const buys = traces.filter((o) => o.side === 'buy');
      const keys = new Set<string>(),
        hours = new Set<number>();
      let early = false,
        prior = startMs,
        signatures = 0;
      for (const d of offers.get(startMs) ?? []) {
        const { wallet, at, source: kind } = d;
        const hour = Math.floor((at - startMs) / HOUR);
        assert(
          Number.isSafeInteger(at) &&
            at >= prior &&
            at <= last &&
            rows[wallet]?.accepted &&
            rows[wallet].wallet === wallet
        );
        assert(['extra', 'incumbent', 'ordinary'].includes(kind));
        prior = at;
        const id = wallet + '/' + at;
        assert(!keys.has(id));
        keys.add(id);
        for (const raw of [d.gross, d.held, d.x, d.t]) assert(typeof raw === 'string' && /^[1-9]\d{0,38}$/.test(raw));
        const gross = BigInt(d.gross),
          held = BigInt(d.held),
          net = (gross * 994n) / 1000n;
        assert.equal((((net * BigInt(d.t)) / (BigInt(d.x) + net)) * 199n) / 200n, held, 'Invalid buy minimum');
        const old = traces.filter((o) => o.wallet === wallet && o.quotedAt < at);
        assert(old.every((o) => o.due < at));
        const cash = old.reduce((balance, o) => balance - debit(o), CAPITAL);
        const available = units('2') - NETWORK * BigInt(old.length);
        assert.equal(d.cash, String(cash));
        assert.equal(d.available, String(available));
        assert(!buys.some((o) => o.quotedAt < at && o.due > at), 'Occupied buy queue');
        if (kind !== 'ordinary') {
          assert(!early && !old.length && last - at > 24 * HOUR);
          if (kind === 'extra') {
            assert(!hours.has(hour) && !buys.some((o) => o.quotedAt < at), 'Invalid group expansion');
            hours.add(hour);
          }
          if (d.signed) early = true;
        }
        const timeLeftMs = last - at;
        const index = PRIOR + hour;
        assert.equal(m.timestamps[index], startMs + hour * HOUR);
        const key = [startMs, hour, Math.floor(timeLeftMs / HOUR), gross, held, cash, available].join('/');
        let predicted = cache.get(key);
        if (!predicted) {
          predicted = dualForecast(
            {
              capitalX: m.xorReserves[PRIOR],
              capitalT: m.tokenReserves[PRIOR],
              gross,
              held,
              cash,
              available,
              timeLeftMs,
            },
            m.xorReserves.slice(hour, index + 1),
            m.tokenReserves.slice(hour, index + 1)
          );
          cache.set(key, predicted);
        }
        assert.deepEqual(d.forecast, predicted);
        assert.equal(d.signed, allowBid(arm, kind, predicted.enter));
        const order = buys.find((o) => o.wallet === wallet && o.quotedAt === at);
        assert.equal(d.signed, !!order);
        if (order) {
          signatures++;
          assert(
            order.input === String(net) && order.minimum === d.held && order.quoteX === d.x && order.quoteT === d.t
          );
        }
      }
      assert.equal(signatures, buys.length, 'Unaccounted buy');
      offers.delete(startMs);
    }
    assert.equal(offers.size, 0, 'Unknown grant');
  };
}
