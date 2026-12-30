// @vitest-environment node
/** The sealed summary must follow from the sources, archives and recorded books. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import { bidAt, panelBooks } from '../../../../scripts/bots/smart-hazard-evaluate';
import { HazardModel, STRESS } from '../../../../scripts/bots/smart-hazard-model';
import { approvedSessions, semanticsSplit } from '../../../../scripts/bots/smart-hazard-outcomes';
import { GRID, SHIPPED } from '../../../../scripts/bots/smart-hazard-paths';
import {
  compactNumber,
  matchedForecasts,
  recordedOffers,
  semantics,
} from '../../../../scripts/bots/smart-hazard-report';
import { HOUR, units, xor } from '../../../../scripts/bots/smart-validation-replay';

vi.setConfig({ testTimeout: 600_000 });

const dir = 'docs/reports/smart-hazard/';
const summary = () => JSON.parse(readFileSync(dir + 'summary.json', 'utf8'));
const section = (name: string) =>
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/bots/smart-hazard-report.ts', name], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

it('differs from the scored sources only in the corrected cache key', () => {
  // protocol.sha256 records the state that was scored. It is never rewritten.
  const corrected = 'scripts/bots/smart-hazard-model.ts';
  const added = '      delay.expires ?? 0,\n';
  const lines = readFileSync(dir + 'protocol.sha256', 'utf8')
    .trim()
    .split('\n');
  expect(lines).toHaveLength(8);
  for (const line of lines) {
    const [hash, file] = line.split('  ');
    const now = readFileSync(file, 'utf8');
    if (file === corrected) expect(now.split(added)).toHaveLength(2);
    const scored = file === corrected ? now.replace(added, '') : now;
    expect(createHash('sha256').update(scored).digest('hex'), file).toBe(hash);
  }
});

it('reproduces sealed sections in a fresh process', () => {
  const sealed = summary();
  for (const name of ['population', 'quarter', 'offerDelays'])
    expect(JSON.parse(section(name)), name).toEqual(sealed[name]);
  expect(() => section('unknown')).toThrow();
});

it('derives the comparison of order semantics from the sealed tables', () => {
  const sealed = summary();
  expect(JSON.parse(JSON.stringify(semantics(sealed), compactNumber))).toEqual(sealed.semantics);
  const { hour, mixed } = sealed.semantics.signedOffers;
  expect(hour).toMatchObject({ shippedMeanXor: '0', shippedMeanPerPurchaseXor: null, purchasesIncluded: 0 });
  expect(mixed.purchasesIncluded).toBe(0.8);
});

it('splits a change of semantics exactly', () => {
  const row = (meanXor: string, failureChargesXor: string, expiredPurchase: number) =>
    ({ meanXor, failureChargesXor, classes: { expiredPurchase }, holdingHours: 5, unsoldGivenFilled: 0.5 }) as never;
  const s = semanticsSplit(row('-0.5', '0.2', 0), row('-0.1', '0.05', 0.5));
  expect(s).toMatchObject({
    changeXor: '0.4',
    chargesRemovedXor: '0.15',
    everythingElseXor: '0.25',
    shippedMeanPerPurchaseXor: '-0.2',
    shippedChargesPerPurchaseXor: '0.1',
  });
  expect(semanticsSplit(row('-0.5', '0.2', 0), null)).toMatchObject({
    changeXor: '0.5',
    everythingElseXor: '0.3',
    unsoldGivenFilled: [0.5, null],
  });
  for (const v of ['-1.25', '0', '3.000000000000000001']) expect(xor(units(v))).toBe(v);
});

it('counts each recorded purchase once and remembers whether any wallet signed it', () => {
  const [session] = approvedSessions(cohortPanels().grants);
  const offer = (hour: number, gross: string, signed: boolean, cash = '10') => ({
    startMs: session.startMs,
    at: session.startMs + hour * HOUR + 60_000,
    gross: String(units(gross)),
    cash: String(units(cash)),
    available: String(units('2')),
    x: '1',
    t: '1',
    signed,
  });
  const runs = [
    {
      shadow: [offer(5, '1.1', false), offer(2, '1.1', false)],
      decisions: [offer(5, '1.1', true), offer(5, '1.05', false)],
    },
    { shadow: [offer(5, '1.1', false, '9')], decisions: [] },
  ];
  const { items, rows } = recordedOffers(runs as never, [session]);
  expect(items.map((i) => [i.hour, i.d.gross, i.d.cash, i.signed])).toEqual([
    [2, String(units('1.1')), String(units('10')), false],
    [5, String(units('1.05')), String(units('10')), false],
    [5, String(units('1.1')), String(units('10')), true],
    [5, String(units('1.1')), String(units('9')), false],
  ]);
  // The same purchase with less cash is one row, and one signature marks it.
  expect(rows(GRID.hour).map((r) => [r.hour, r.gross, r.signed])).toEqual([
    [2, units('1.1'), false],
    [5, units('1.05'), false],
    [5, units('1.1'), true],
  ]);
});

it('gives the forecaster the same delay as the lots it is scored on', () => {
  const { grants } = cohortPanels();
  const [session] = approvedSessions(grants).slice(-1);
  const model = new HazardModel(panelBooks(grants));
  const gross = units('1.09');
  const limit = { ...STRESS, delay: SHIPPED.limit };
  const scored = matchedForecasts(model, [session], gross, limit, ['state']);
  expect(scored).toHaveLength(330);
  for (const at of [0, 100, 329]) {
    const bid = bidAt(session, scored[at].hour, gross);
    const own = model.forecast(bid, 'state', limit),
      stress = model.forecast(bid, 'state', STRESS);
    expect(own.ready && own.expected).toBe(scored[at].forms.state!.expected);
    expect(stress.ready && stress.expected).not.toBe(scored[at].forms.state!.expected);
  }
});
