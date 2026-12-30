// @vitest-environment node
/** Reconcile recorded replacement decisions against the unchanged queue. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { admissionReport, packAdmissions, verifyAdmission } from '../../../../scripts/bots/smart-admission-report';
import type { admissionStudy } from '../../../../scripts/bots/smart-admission-study';

const folder = 'docs/reports/smart-admission/';
const archive = folder + 'replay.ndjson.gz';

it('reproduces both books, reconciles unsigned and paid outcomes and checks every matched schedule', () => {
  const result = admissionReport(archive);
  expect(result).toEqual(JSON.parse(readFileSync(folder + 'summary.json', 'utf8')));
  expect(result.ordinary.economics.before).toMatchObject({
    paths: 2520,
    accepted: 1800,
    idle: 1436,
    fills: 1011,
    cycles: 492,
    failures: 9,
    open: 27,
    worstDrawdownBps: 791,
  });
  expect(result.ordinary.scores).toMatchObject({ checks: 1262, signed: { events: 248 }, filled: { events: 244 } });
  for (const book of [result.ordinary, result.persistent]) {
    const { economics, scores, replacements } = book;
    expect(economics.details).toHaveLength(24);
    expect(economics.passed).toBe(economics.details.filter((s) => s.passed).length);
    const { all, scarce, other, byStart } = replacements;
    expect(scarce.watches + other.watches).toBe(all.watches);
    expect(book.scarce).toBe(scarce.watches);
    expect(book.advances).toBe(0);
    expect(all.projectedImmediateGains).toEqual({ full: 180, half: 180, fullWithoutBest: 180, halfWithoutBest: 0 });
    expect(scarce.projectedImmediateGains).toMatchObject({ full: 0, half: 0 });
    expect(all.watches).toBe(scores.checks);
    expect(all.filled).toBe(scores.filled.events);
    expect(all.signed).toBe(scores.signed.events);
    expect(byStart).toHaveLength(scores.starts);
    expect(all.signed + all.deniedWithoutRetrySignature + all.noEligibleQuote).toBe(all.watches);
    expect(byStart.reduce((s, v) => s + v.watches, 0)).toBe(all.watches);
    if (!book.advances) expect(economics.after).toEqual(economics.before);
  }
}, 60000);

it('reconstructs the packed replay and rejects missing pairs, inflated fill counts and flipped decisions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'admission-report-'));
  try {
    const bytes = readFileSync(archive);
    const lines = gunzipSync(bytes).toString().trimEnd().split('\n');
    expect(lines).toHaveLength(48);
    expect(() => packAdmissions(dir)).toThrow();
    lines.forEach((line, i) => writeFileSync(join(dir, i + '.json'), line + '\n'));
    expect(packAdmissions(dir).equals(bytes)).toBe(true);
    const [shadow]: ReturnType<typeof admissionStudy>[] = JSON.parse(lines[0]);
    const c = shadow.checks[0];
    verifyAdmission(c);
    expect(() => verifyAdmission({ ...c, forecast: { ...c.forecast, filled: c.forecast.signed + 1 } })).toThrow();
    expect(() => verifyAdmission({ ...c, forecast: { ...c.forecast, advance: !c.forecast.advance } })).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
