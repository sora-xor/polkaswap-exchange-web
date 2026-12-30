// @vitest-environment node
/** Independently recover each decision from its recorded timing and passage counts. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'vitest';
import type { ExpiryOffer, firstExit } from '../../../../scripts/bots/smart-expiry-rule';
import type { saleEpisodes } from '../../../../scripts/bots/smart-expiry-audit';
import type { PatienceEvent } from '../../../../scripts/bots/smart-patience-rule';
import { toCodec } from '@/features/bot-trading/amounts';

const hour = 3600000;
type Trace = Parameters<typeof saleEpisodes>[0] & {
  decisions: (ExpiryOffer | (PatienceEvent & { projection?: ReturnType<typeof firstExit> }))[];
};
const traces: Trace[] = JSON.parse(readFileSync('docs/reports/smart-expiry/fills.json', 'utf8'));
const units = (s: string) => BigInt(toCodec(s, 18));

it('reconciles every submitted opening and every resized principal to all four passage tables', () => {
  let sized = 0;
  for (const t of traces) {
    const orders = t.events.filter((e) => e.action === 'submit');
    const bids = t.decisions.filter((d): d is ExpiryOffer => d.action === 'opening');
    assert.equal(bids.filter((d) => d.admitted).length, Number(orders.length > 0));
    for (const b of bids) {
      assert.equal(b.admitted, orders[0]?.at === b.at);
      if (!b.admitted) continue;
      assert.deepEqual([b.input, b.minimum, b.fee], [orders[0].input, orders[0].minimum, orders[0].fee]);
      assert(BigInt(b.minimum) >= BigInt(b.floor) && BigInt(b.input) <= BigInt(b.limit!));
      if (!b.sizing) continue;
      sized++;
      const { remainingMs, original, smaller, proposed, originalInput, reduced } = b.sizing;
      assert.equal(remainingMs, t.startMs + 336 * hour - b.at);
      const horizon = Math.floor(remainingMs / hour) - 1;
      assert(remainingMs >= 7 * hour && BigInt(proposed) <= BigInt(originalInput));
      assert.equal(b.input, reduced ? proposed : originalInput);
      if (smaller) assert(BigInt(proposed) < BigInt(originalInput));
      let permitted = !!smaller;
      for (const depth of ['full', 'half'] as const)
        for (const mode of ['ordinary', 'failed'] as const) {
          const prior = original[depth][mode],
            next = smaller?.[depth][mode];
          for (const v of [prior, next]) {
            if (!v) continue;
            assert.equal(v.paths, 502 - horizon);
            assert(v.recovered >= 0 && v.recovered <= v.paths && v.hours <= v.paths * horizon);
            assert(BigInt(v.withoutBest) <= BigInt(v.cash));
            if (mode === 'failed') assert(v.failures >= v.paths);
            if (b.supportedToExpiry && v === (reduced ? next : prior))
              assert(2 * v.recovered > v.paths && BigInt(v.withoutBest) > 0n);
          }
          if (
            next &&
            (next.recovered < prior.recovered ||
              next.hours > prior.hours ||
              next.failures > prior.failures ||
              BigInt(next.cash) < BigInt(prior.cash))
          )
            permitted = false;
        }
      assert.equal(reduced, permitted);
    }
  }
  assert(sized > 0);
});

it('recomputes first-sale risks and checks every action before signing, including vetoes', () => {
  let checked = 0;
  for (const t of traces) {
    const deferred = new Set<number>();
    for (const d of t.decisions) {
      if (d.action !== 'advance' || !d.projection) continue;
      checked++;
      const p = d.projection;
      const bid = t.fills.filter((f) => f.side === 'buy' && f.timestamp < d.at).at(-1);
      assert(
        bid && bid.quotedAt !== undefined && bid.timestamp > bid.quotedAt && d.lagMs === bid.timestamp - bid.quotedAt
      );
      assert(!t.events.some((e) => e.side === 'sell' && e.at > bid.timestamp && e.at < d.at));
      assert.equal(p.remainingMs, t.startMs + 336 * hour - d.at);
      assert(p.remainingMs > 6 * hour && p.lagMs > 0 && p.lagMs <= hour);
      assert.equal(p.alreadyDeferred, deferred.has(bid.timestamp));
      const minimum = BigInt(d.minimum),
        floor = BigInt(d.floor!),
        gain = minimum - floor,
        fee = BigInt(d.fee);
      assert(gain > 0n && BigInt(d.target!) > floor);
      const available =
        units('2') - [...t.fills, ...t.failed].filter((r) => r.timestamp < d.at).reduce((a, r) => a + units(r.fee), 0n);
      let earlier = !!p.prior && BigInt(p.prior) > floor && BigInt(p.prior) <= minimum;
      let later = !p.alreadyDeferred && available >= 2n * fee;
      for (const s of [p.full, p.half]) {
        const mass = BigInt(s.mass),
          bad = BigInt(s.bad);
        assert.equal(s.wait.paths, 503 - Math.floor(p.remainingMs / hour));
        assert.equal(s.wait.paths, s.failed.paths);
        assert.equal(mass, BigInt(2 * s.samples + 2) * BigInt(hour));
        assert.equal(bad, BigInt(2 * s.stale + 1) * BigInt(p.lagMs));
        assert.equal(BigInt(s.submit), (mass - bad) * gain * BigInt(s.wait.paths) + bad * BigInt(s.failed.cash));
        const delta = BigInt(s.submit) - mass * BigInt(s.wait.cash);
        assert(BigInt(s.robustNow) <= delta && BigInt(s.robustLater) <= -delta);
        earlier = earlier && s.samples > 0 && BigInt(s.submit) > 0n && BigInt(s.robustNow) > 0n;
        later =
          later &&
          s.samples > 0 &&
          bad * fee >= (mass - bad) * gain &&
          BigInt(s.robustLater) > 0n &&
          BigInt(s.wait.withoutBest) > 0n &&
          BigInt(s.wait.cash) > BigInt(s.failed.cash);
      }
      assert.equal(p.action, minimum >= BigInt(p.hurdle) ? (later ? 'defer' : 'submit') : earlier ? 'advance' : 'skip');
      if (p.action === 'defer') deferred.add(bid.timestamp);
      const event = t.events.find((e) => e.at === d.at);
      assert.equal(d.admitted, p.action === 'submit' || p.action === 'advance');
      assert.equal(!!event, d.admitted);
      if (event)
        assert.deepEqual([event.input, event.minimum, event.fee, event.side], [d.input, d.minimum, d.fee, 'sell']);
    }
  }
  assert(checked > 0);
});
