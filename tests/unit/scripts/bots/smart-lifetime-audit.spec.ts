// @vitest-environment node
/** The audit must accept the packed ledger and reject one changed field at a time. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { cohortTime } from '../../../../scripts/bots/smart-cohort-clock';
import { priceCohortOrder } from '../../../../scripts/bots/smart-cohort-book';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import {
  auditArm,
  CHARGE,
  drawnDelay,
  quoteTimes,
  sharedPrefix,
  swap,
  toUnits,
  type AuditGrant,
} from '../../../../scripts/bots/smart-lifetime-audit';
import type { LifeRecord, LifeTrial } from '../../../../scripts/bots/smart-lifetime-study';
import { entryCases } from '../../../../scripts/bots/smart-second-entry-study';

const HOUR = 3_600_000,
  LIFE = 414_000,
  start = 500_000 * HOUR;

it('draws the same delays as the simulator for every profile', () => {
  for (const profile of ['mixed', 'normal', 'slow', 'hour'] as const)
    for (const seed of [17, 29])
      for (let h = 0; h < 60; h++)
        for (const wallet of [0, 4, 9]) {
          const close = start + h * HOUR;
          expect(drawnDelay(profile, seed, wallet, close)).toBe(
            cohortTime(profile, 'spread', seed, wallet, close).delayMs
          );
        }
  expect(() => drawnDelay('prompt', 17, 0, start)).toThrow('Unexpected delay profile');
});

it('prices like the simulator at both depths and haircuts', () => {
  const pool = { x: 98_765_432_109_876_543_210n, t: 123_456_789_012_345_678_901n };
  for (const side of ['buy', 'sell'] as const)
    for (const depth of [50, 100] as const)
      for (const haircut of [25, 50] as const)
        for (const sold of side === 'buy' ? [0n] : [0n, 10n ** 17n]) {
          const input = 1_234_567_890_123_456_789n;
          const { output, after } = priceCohortOrder(
            pool,
            { kind: 'order', at: start, side, input, fee: CHARGE, minimum: 1n, sold },
            { depth, haircut, sellRate: 600000000000000018n }
          );
          expect(swap(pool, { side, input, sold }, depth, haircut)).toEqual({ output, after });
        }
});

it('parses exact amounts and refuses anything else', () => {
  expect(toUnits('0.000000000000000001')).toBe(1n);
  expect(toUnits('-12.5')).toBe(-125n * 10n ** 17n);
  for (const bad of ['', '1.', '.5', '1e3', '+1', '1.0000000000000000001', ' 1']) expect(() => toUnits(bad)).toThrow();
});

it('spaces quotes by slot and holds an offset for one hour after a watch or an offer', () => {
  const log = { startMs: start, wallet: 0, watched: [2], sales: [5], quotes: 336, missing: [] };
  const at = quoteTimes({ users: 5, seed: 17 }, start, log as unknown as Parameters<typeof quoteTimes>[2]);
  const offset = at.map((t, h) => t - start - h * HOUR);
  expect(new Set(offset.slice(0, 2)).size).toBe(2);
  expect(offset[3]).toBe(offset[2]);
  expect(offset[6]).toBe(offset[5]);
  expect(offset[4]).not.toBe(offset[3]);
  expect(offset.every((o) => o > 0 && o < 900_000)).toBe(true);
});

describe('packed ledger', () => {
  let record: LifeRecord, reference: LifeTrial['trial'], grants: Map<number, AuditGrant>;
  const { design } = entryCases()[38];
  const line = (file: string) =>
    JSON.parse(
      gunzipSync(readFileSync('docs/reports/' + file))
        .toString()
        .split('\n')[38]
    );
  beforeAll(() => {
    record = line('smart-lifetime/replay.ndjson.gz');
    reference = line('smart-second-entry/replay.ndjson.gz').control;
    grants = new Map(cohortPanels().grants.map((g) => [g.startMs, g]));
  }, 60_000);
  const audit = (arm: LifeTrial, lifeMs = LIFE) => auditArm(arm, design, grants, lifeMs);
  /** A private copy of the short-window arm after one change. */
  const changed = (edit: (arm: LifeTrial) => void) => {
    const arm = structuredClone(record.life414);
    edit(arm);
    return () => audit(arm);
  };
  const traces = (arm: LifeTrial) => arm.trial.replay.outcomes.flatMap((g) => g.traces);
  const rowOf = (arm: LifeTrial, e: { startMs: number; wallet: number }) =>
    arm.trial.replay.outcomes.find((g) => g.startMs === e.startMs)!.rows[e.wallet];

  it('accepts all three arms of one case and counts every signature once', () => {
    const counts = audit(record.life414);
    expect(counts.expired).toBe(record.life414.expired.length);
    expect(counts.expired).toBeGreaterThan(0);
    expect(counts.signed).toBe(counts.included + counts.pending + counts.expired);
    expect(counts.failed).toBe(0);
    expect(audit(record.life126, 126_000).expired).toBeGreaterThan(counts.expired);
    expect(audit({ trial: reference, expired: [] }, HOUR)).toMatchObject({ expired: 0 });
  });

  it('rejects the ledger under any other window', () => {
    expect(() => audit(record.life414, 126_000)).toThrow();
    expect(() => audit(record.life126, LIFE)).toThrow();
    expect(() => audit({ trial: reference, expired: [] })).toThrow('Included after the window closed');
  });

  it.each<[string, (e: LifeTrial['expired'][number]) => void, string]>([
    ['released a millisecond early', (e) => (e.due -= 1), 'Wrong expiry time'],
    ['held a millisecond too long', (e) => (e.due += 1), 'Wrong expiry time'],
    [
      'another drawn delay',
      (e) => (e.delayMs = e.delayMs === HOUR ? 900_000 : HOUR),
      'Expired although it was in time',
    ],
    ['a receipt field', (e) => Object.assign(e, { output: '1' }), 'Expired order has a receipt'],
    ['another minimum', (e) => (e.minimum = String(BigInt(e.minimum) + 1n)), 'Changed signed minimum'],
    ['another quoted pool', (e) => (e.quoteX = String(BigInt(e.quoteX) + 1n)), 'Signed on another pool'],
    ['another charge', (e) => (e.fee = '1'), 'Unexpected charge'],
  ])('rejects an expired order with %s', (_, edit, message) => {
    expect(changed((arm) => edit(arm.expired[0]))).toThrow(message);
  });

  it('rejects a missing expiry and a charge, a fill or a loss booked for one', () => {
    expect(changed((arm) => arm.expired.shift())).toThrow();
    const book = (edit: (row: ReturnType<typeof rowOf>) => void) => changed((arm) => edit(rowOf(arm, arm.expired[0])));
    expect(book((r) => (r.feesXor = '3'))).toThrow('Fees do not reconcile');
    expect(book((r) => (r.cashXor = '3'))).toThrow('Cash does not reconcile');
    expect(book((r) => r.fills++)).toThrow('Counts do not reconcile');
    expect(book((r) => r.failures++)).toThrow('Counts do not reconcile');
  });

  it('rejects a receipt with another price, time or result', () => {
    const first = (edit: (t: ReturnType<typeof traces>[number]) => void) => changed((arm) => edit(traces(arm)[0]));
    expect(first((t) => (t.output = String(BigInt(t.output!) + 1n)))).toThrow('Wrong proceeds');
    expect(first((t) => (t.due += 1000))).toThrow('Included after the window closed');
    expect(first((t) => (t.inclusionX = String(BigInt(t.inclusionX) + 1n)))).toThrow('Included on another pool');
    expect(first((t) => (t.status = 'failed'))).toThrow('Wrong receipt');
    expect(first((t) => (t.collisionMiss = true))).toThrow('Participating peer caused a failure');
  });

  it('rejects a refusal after the reservation was released and an unexplained quote gap', () => {
    const denials = (arm: LifeTrial) => arm.trial.denials;
    expect(denials(record.life414).length).toBeGreaterThan(0);
    expect(changed((arm) => (denials(arm)[0].at += HOUR))).toThrow();
    expect(changed((arm) => (denials(arm)[0].holder = 4 - denials(arm)[0].holder))).toThrow();
    expect(changed((arm) => arm.trial.replay.logs[0].missing.push(7))).toThrow('Unexplained missing quote');
  });

  it('matches the reference until the first expiry and notices one earlier change', () => {
    const counts = sharedPrefix(record.life414, reference);
    expect(counts.comparedStarts).toBeGreaterThan(0);
    expect(counts.identicalOrders).toBeGreaterThan(0);
    const arm = structuredClone(record.life414);
    const own = new Set(arm.expired.map((e) => e.startMs));
    const g = arm.trial.replay.outcomes.find((o) => own.has(o.startMs) || o.traces.length)!;
    const target = [...g.traces, ...arm.expired.filter((e) => e.startMs === g.startMs)].sort(
      (a, b) => a.quotedAt - b.quotedAt
    )[0];
    target.minimum = String(BigInt(target.minimum) - 1n);
    expect(() => sharedPrefix(arm, reference)).toThrow();
  });
});
