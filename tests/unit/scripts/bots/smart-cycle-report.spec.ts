// @vitest-environment node
/** Test lot-only accounting, tamper rejection and deterministic stored analysis. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import {
  closingMarks,
  deferrals,
  cycleResult,
  supportCounts,
  verifyFork,
  type cycleReport,
} from '../../../../scripts/bots/smart-cycle-report';
import { cycleManifest, type CycleRecord, type CycleDecision } from '../../../../scripts/bots/smart-cycle-study';
import { NETWORK } from '../../../../scripts/bots/smart-dual-margin-model';
import { CAPITAL, HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

const dir = 'docs/reports/smart-cycle/',
  archive = dir + 'replay.ndjson.gz';
const startMs = 100 * HOUR;
const decision: CycleDecision = {
  wallet: 0,
  startMs,
  at: startMs,
  source: 'extra',
  cash: String(CAPITAL),
  available: String(units('2')),
  gross: String(units('1')),
  held: '100',
  x: '1',
  t: '1',
  signed: true,
  forecast: { horizon: 4, add: false, avoid: false, reason: 'expiry' },
};

it('counts a post-sale rebound only for the original lot and charges every receipt', () => {
  const base = {
    wallet: 0,
    quotedAt: startMs,
    due: startMs + 1,
    side: 'buy' as const,
    fee: String(NETWORK),
    input: String(units('0.994')),
    minimum: '100',
    output: '100',
    sold: '0',
    status: 'filled' as const,
    quoteX: '1',
    quoteT: '1',
    inclusionX: '1',
    inclusionT: '1',
    collision: false,
    collisionMiss: false,
  };
  const sell = { ...base, side: 'sell' as const, input: '100', output: String(units('1.35')), inclusionX: '2' };
  const group: Parameters<typeof cycleResult>[1] = {
    startMs,
    rows: [],
    traces: [base, { ...sell, status: 'failed', output: null }, sell, base, { ...sell, inclusionX: '1' }],
  };
  const spot = { startMs, initial: { x: '1', t: '1' }, end: { x: '1', t: '1' } };
  const row = { accepted: true, open: false, pending: false, wallet: 0, cashXor: '0.2' };
  const settled = {
    ...group,
    rows: [row, { ...row, wallet: 1, open: true }, { ...row, wallet: 2, pending: true }],
  } as Parameters<typeof closingMarks>[0][number];
  const rates = new Map([[startMs, spot]]);
  const early = { ...settled, traces: settled.traces.slice(0, 3) };
  expect(closingMarks([early], rates)).toEqual({
    both: 0,
    saleOnly: 0,
    expiryOnly: 1,
    bufferedBoth: 0,
    bufferedExpiryOnly: 1,
  });
  expect(closingMarks([settled], rates)).toMatchObject({ both: 1, bufferedBoth: 1 });
  rates.set(startMs, { ...spot, end: { x: '2', t: '1' } });
  expect(closingMarks([settled], rates)).toMatchObject({ both: 0, saleOnly: 1, expiryOnly: 0 });
  expect(() => closingMarks([{ ...settled, traces: [] }], rates)).toThrow(/Missing sale/);
  expect(cycleResult(decision, group, spot)).toMatchObject({
    immediate: false,
    recovered: true,
    dual: true,
    buffered: false,
    cash: units('0.35') - 3n * NETWORK,
    failedSales: 1,
  });
  expect(cycleResult(decision, group, { ...spot, end: { x: '2', t: '1' } }).dual).toBe(false);
  expect(
    cycleResult(decision, { ...group, traces: [base, { ...sell, status: 'pending', output: null }] }, spot)
  ).toMatchObject({ open: true, dual: false, buffered: false });
  expect(() => cycleResult({ ...decision, signed: false }, group, spot)).toThrow();
  expect(supportCounts([decision, { ...decision, source: 'ordinary' }])).toMatchObject({
    eligible: 1,
    matched: 0,
    added: 0,
  });
});

it('seals the replay dependencies and rejects a changed pre-intervention log', () => {
  expect(cycleManifest()).toBe(readFileSync(dir + 'protocol.sha256', 'utf8'));
  const first: CycleRecord = JSON.parse(gunzipSync(readFileSync(archive)).toString().split('\n', 1)[0]);
  const altered = { ...first, shadow: [{ ...first.shadow[0], held: '0' }, ...first.shadow.slice(1)] };
  expect(() => verifyFork(first.trial, altered)).toThrow();
});

it('rebuilds the forecast audit and compares all clocks to the pinned control', () => {
  const text = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-cycle-report.ts', archive], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  expect(text === readFileSync(dir + 'summary.json', 'utf8')).toBe(true);
  const study: ReturnType<typeof cycleReport> = JSON.parse(text);
  expect(study.schedules).toBe(64);
  expect(study.qualifies).toBe(study.hourly.qualifies && study.persistent.qualifies);
  for (const book of [study.hourly, study.persistent]) {
    const { base, active, delta } = book.metrics;
    expect(book.diagnostics.map((d) => d.kind)).toEqual(['normal', 'slow', 'hour', 'rolling']);
    expect(book.schedules.count).toBe(24);
    expect(base.approved).toBe(1800);
    expect(active.idle + active.active).toBe(base.approved);
    expect(active.dual - base.dual).toBe(delta.dual);
    expect(active.pending).toBeLessThanOrEqual(active.unfinished);
    expect(active.afterFee).toBeLessThanOrEqual(active.dual);
    expect(book.closing.after.both + book.closing.after.expiryOnly).toBe(active.dual);
    expect(book.forecasts.signed).toBe(base.active);
    expect(book.forecasts.unsupported + book.forecasts.paired).toBe(base.active);
    expect(book.source.support.added).toBe(book.source.added.count);
    expect(book.metrics.dates.reduce((sum, r) => sum + units(r.cashXor), 0n)).toBe(units(delta.cashXor));
    expect(book.qualifies).toBe(Object.values(book.gates).every(Boolean));
  }
}, 300000);

it('groups repeated vetoes and separates a lost opening from a later signature', () => {
  const stopped: CycleDecision = { ...decision, source: 'ordinary', signed: false };
  const sample = [
    stopped,
    { ...stopped, at: startMs + HOUR },
    { ...decision, source: 'ordinary' as const, at: startMs + 2 * HOUR },
    { ...stopped, wallet: 1 },
    { ...decision, wallet: 2 },
    { ...stopped, wallet: 2, at: startMs + HOUR },
    { ...stopped, source: 'extra' as const, wallet: 3 },
  ];
  expect(deferrals(sample)).toEqual({ vetoes: 4, wallets: 3, firstAttempt: 2, replaced: 1, sameHour: 0, nowIdle: 1 });
});
