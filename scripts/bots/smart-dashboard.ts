/**
 * Generate the static XOR/DAI results from the pinned development report.
 * Run from the repo root with `node --import tsx scripts/bots/smart-dashboard.ts`.
 * Only smart-simulation.json belongs in the client bundle.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { toCodec } from '@/features/bot-trading/amounts';
import type { requoteReport } from './smart-requote-report';

const source = 'docs/reports/smart-requote/';
const digest = '5e51766379263cb2010189365bab0a1c42b255b1471aaf032a0679eda47f10b8';
const capitalXor = '10';
const sessionHours = 336;
type Report = ReturnType<typeof requoteReport>;

/** Preserve signed XOR deltas at full token precision. */
function atoms(xor: string) {
  return xor.startsWith('-') ? -BigInt(toCodec(xor.slice(1), 18)) : BigInt(toCodec(xor, 18));
}

/** Round only the final displayed ratio, with ties away from zero. */
export function displayRatio(n: bigint, d: bigint, places: 2 | 4 | 6, signed = false) {
  assert(d > 0n);
  const value = (((n < 0n ? -n : n) * 10n ** BigInt(places) + d / 2n) / d).toString();
  const sign = value === '0' ? '' : n < 0n ? '-' : signed ? '+' : '';
  const digits = value.padStart(places + 1, '0');
  return sign + digits.slice(0, -places) + '.' + digits.slice(-places);
}

/** The denominator includes every scheduled wallet, including refusals at zero.
 * Unsold inventory contributes no spendable XOR. Fees have already been deducted. */
function projectBook(book: Report['ordinary']) {
  const { after, scenarios } = book.spaced.guard;
  const { paths, accepted, idle, fills, cycles, failures, failedBuys, failedSales, open, pending, worstDrawdownBps } =
    after;
  assert.equal(scenarios, 24);
  assert.equal(after.starts.length, 14);
  assert.equal(paths, 2520);
  assert.equal(accepted, 1800);
  assert.equal(idle + after.feeOnly + after.filled, accepted);
  assert.equal(failedBuys + failedSales, failures);
  assert.equal(fills, cycles * 2 + open);
  const cash = atoms(after.totalCashXor);
  assert.equal(
    after.starts.reduce((sum, start) => sum + atoms(start.totalCashXor), 0n),
    cash
  );
  assert.equal(cash / BigInt(paths), atoms(after.meanCashXor));
  return {
    paths,
    accepted,
    idle,
    fills,
    cycles,
    failures,
    failedBuys,
    failedSales,
    open,
    pending,
    worstDrawdownBps,
    returnPercent: displayRatio(100n * cash, BigInt(paths) * atoms(capitalXor), 4, true),
    meanCashXor: displayRatio(cash, BigInt(paths) * atoms('1'), 6),
    meanFeesXor: displayRatio(atoms(after.meanFeesXor), atoms('1'), 6),
    drawdownPercent: displayRatio(BigInt(worstDrawdownBps), 100n, 2),
  };
}

/** Publish only the primary rotating, fully participating Smart Requote arms.
 * The two liquidity assumptions reuse the same dates and must stay separate. */
export function smartDashboard(bytes = readFileSync(source + 'summary.json')) {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, 'Unverified Smart results');
  const evidence = readFileSync(source + 'evidence.sha256', 'utf8').split('\n');
  assert(evidence.includes(digest + '  ' + source + 'summary.json'));
  const report: Report = JSON.parse(bytes.toString('utf8'));
  const starts = report.ordinary.spaced.guard.after.starts.map((s) => s.startMs);
  assert.deepEqual(
    report.carry.spaced.guard.after.starts.map((s) => s.startMs),
    starts
  );
  const through = new Date(Math.max(...starts) + (sessionHours - 1) * 3_600_000).toISOString();
  assert.equal(through, '2026-12-16T06:00:00.000Z');
  return {
    strategy: 'Smart Requote',
    pair: 'XOR/DAI',
    through,
    capitalXor,
    networkBudgetXor: '2',
    sessionHours,
    minDelaySeconds: 12,
    maxDelayMinutes: 60,
    scenarios: report.ordinary.spaced.guard.scenarios,
    starts: starts.length,
    qualified: report.qualifies.spaced,
    ordinary: projectBook(report.ordinary),
    carry: projectBook(report.carry),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync('src/features/bot-trading/smart-simulation.json', JSON.stringify(smartDashboard(), null, 2) + '\n');
}
