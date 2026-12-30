// @vitest-environment node
/** Exact first receipt, time and forecast path boundaries. */
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { HOUR, firstReceipt, passageTracks } from '../../../../scripts/bots/smart-passage-model';
import { quotedCredit } from '../../../../scripts/bots/smart-cadence-audit';

const q = {
  held: 10n,
  x: 4000n,
  t: 190n,
  sellRate: 0n,
  basis: 100n,
  fee: 10n,
  minimum: 199n,
  target: 140n,
  available: 20n,
  lagMs: HOUR,
};
const X = Array<bigint>(503).fill(8000n),
  T = Array<bigint>(503).fill(380n);
const offers =
  (prices: bigint[], blocked = -1) =>
  (h: number) => ({ credit: prices[h] ?? 0n, legal: h !== blocked });
const hour = BigInt(HOUR);

it('uses only complete earlier windows at full grant length and excludes expiry', () => {
  const paths = passageTracks(q, X, T, 336 * HOUR);
  assert.equal(paths.length, 12);
  assert.deepEqual(
    paths.map((p) => p.index),
    Array.from({ length: 12 }, (_, i) => 166 - 3 * i)
  );
  for (const path of paths) {
    assert.deepEqual(path.offer(335), { credit: q.minimum, legal: true });
    assert.throws(() => path.offer(336));
    assert.throws(() => path.offer(-1));
  }
  assert.equal(passageTracks(q, X, T, 10 * HOUR + 1)[0].index, 491);
  assert.equal(passageTracks(q, X, T, 10 * HOUR)[0].index, 492);
});
it('transfers reserve ratios to current depth with pool fee and signed haircut', () => {
  const rate = 6n * 10n ** 17n;
  const minimum = quotedCredit('sell', q.held, q.x, q.t, rate, 50n);
  const xs = X.with(496, 8100n),
    ts = T.with(496, 360n);
  const p = passageTracks({ ...q, sellRate: rate, minimum }, xs, ts, 7 * HOUR)[0];
  assert.equal(p.index, 495);
  assert.deepEqual(p.offer(1), { credit: quotedCredit('sell', 10n, 4050n, 180n, rate, 50n), legal: false });
  assert.strictEqual(p.offer(1), p.offer(1));
});
it('rejects invalid books, short authorization, unexecutable and mismatched quotes', () => {
  assert.throws(() => passageTracks(q, X.slice(1), T, 7 * HOUR));
  assert.throws(() => passageTracks(q, X, T.with(1, 0n), 7 * HOUR));
  assert.throws(() => passageTracks(q, X, T, 6 * HOUR));
  assert.throws(() => passageTracks({ ...q, t: 189n }, X, T, 7 * HOUR));
  assert.throws(() => passageTracks({ ...q, minimum: 200n }, X, T, 7 * HOUR));
  assert.deepEqual(passageTracks(q, X.with(1, 1n), T, 7 * HOUR), []);
});
it('debits each landed fee and raises both the target and the strict profit floor after a failure', () => {
  const result = firstReceipt(q, offers([199n, 198n, 149n, 150n, 150n], 4), 7 * HOUR, 0, 1);
  assert.deepEqual(result, { sold: true, time: 4 * HOUR, paid: 20n, failed: 10n, cash: 130n, area: 360n * hour });
  assert.equal(
    firstReceipt({ ...q, target: 100n }, offers([199n, 198n, 120n, 121n, 121n]), 7 * HOUR, 0, 1).time,
    4 * HOUR
  );
});
it('does not re-sign on a receipt close, spend beyond provision or invent credit from an open position', () => {
  const result = firstReceipt(q, offers([199n, 180n, 200n, 199n, 300n, 300n]), 8 * HOUR, 0, 1);
  assert.deepEqual(result, { sold: false, time: 8 * HOUR, paid: 20n, failed: 20n, cash: -20n, area: -120n * hour });
});
it('never signs a blocked offer or charges a receipt at or beyond expiry', () => {
  const f = offers([199n, 199n, 199n, 200n], 1);
  assert.deepEqual(firstReceipt(q, f, 3 * HOUR, 1, 1), {
    sold: false,
    time: 3 * HOUR,
    paid: 0n,
    failed: 0n,
    cash: 0n,
    area: 0n,
  });
  assert.equal(firstReceipt(q, f, 3 * HOUR + 1, 1, 1).area, 190n);
  assert.equal(firstReceipt(q, f, 3 * HOUR, 1, 0).time, 2 * HOUR);
});
