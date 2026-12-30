// @vitest-environment node
/** Regenerate and verify the full development-only schedule archive. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { cohortPanels } from '../../../../scripts/bots/smart-cohort-panels';
import { marginAudit } from '../../../../scripts/bots/smart-dual-margin-audit';
import type { dualReport } from '../../../../scripts/bots/smart-dual-margin-report';
import type { dualTrial } from '../../../../scripts/bots/smart-dual-margin-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const dir = 'docs/reports/smart-dual-margin/',
  archive = dir + 'replay.ndjson.gz';

it('rejects forged cash, forecasts, prices and signatures in a mixed-delay calendar', () => {
  const raw = gunzipSync(readFileSync(archive)).toString().split('\n', 1)[0];
  const { expand }: { expand: ReturnType<typeof dualTrial> } = JSON.parse(raw);
  const audit = marginAudit(cohortPanels().grants);
  audit('expand', expand);
  const unsigned = expand.decisions.find((d) => !d.signed)!;
  for (const change of [{ x: String(BigInt(unsigned.x) + 1n) }, { at: unsigned.at + 1 }]) {
    const revised = expand.decisions.map((d) => (d === unsigned ? { ...d, ...change } : d));
    expect(() => audit('expand', { ...expand, decisions: revised })).toThrow();
  }
  const original = expand.decisions.find((d) => d.signed)!;
  for (const change of [
    { cash: '0' },
    { held: '0' },
    { available: '1' },
    { signed: false },
    { forecast: { ...original.forecast, horizon: original.forecast.horizon + 1 } },
  ]) {
    const decisions = expand.decisions.map((d) => (d === original ? { ...d, ...change } : d));
    expect(() => audit('expand', { ...expand, decisions })).toThrow();
  }
  expect(() => audit('expand', { ...expand, decisions: expand.decisions.filter((d) => d !== original) })).toThrow();
}, 180000);

it('reproduces every schedule with paired cash, resolved outcomes, first buys and deletion checks', () => {
  const text = execFileSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/bots/smart-dual-margin-report.ts', archive],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  );
  expect(text === readFileSync(dir + 'summary.json', 'utf8')).toBe(true);
  const report: ReturnType<typeof dualReport> = JSON.parse(text);
  const prior = JSON.parse(readFileSync('docs/reports/smart-wallet-earnings/summary.json', 'utf8'));
  for (const book of ['ordinary', 'persistent'] as const) {
    for (const key of ['expand', 'screen'] as const) {
      const r = report[book][key],
        e = r.economics;
      expect(e.before).toEqual(prior[book].economics.before);
      expect(e.scenarios).toBe(24);
      expect(r.diagnostics).toHaveLength(8);
      expect(r.delta.starts).toHaveLength(14);
      const { decisions, changes, first } = r.source;
      expect(r.active.dual.dual).toBe(changes.kept + changes.new);
      const { lots, dates, peersXor, sameWalletOtherXor, otherGroupsXor } = r.source;
      expect(lots.signatures).toBe(changes.extraSignatures);
      const effects = r.source.effectsByStart;
      expect(effects.reduce((n, g) => n + g.open, 0)).toBe(e.after.open - e.before.open);
      expect(effects.reduce((n, g) => n + g.failedBuys + g.failedSales, 0)).toBe(e.after.failures - e.before.failures);
      expect(effects.reduce((n, g) => n + units(g.otherGroupsXor), 0n)).toBe(units(otherGroupsXor));
      expect(lots.afterFee).toBeLessThanOrEqual(lots.dual);
      expect(lots.dual).toBeLessThanOrEqual(lots.positive);
      expect(lots.positive).toBeLessThanOrEqual(lots.closed);
      expect(dates.reduce((n, g) => n + units(g.lotXor), 0n)).toBe(units(lots.lotXor));
      expect(units(lots.lotXor) + units(sameWalletOtherXor) + units(peersXor) + units(otherGroupsXor)).toBe(
        units(r.delta.cashXor)
      );
      expect(r.base.dual.dual).toBe(changes.kept + changes.lost);
      expect(changes.new - changes.lost).toBe(r.delta.dual);
      expect(first.passed.signed + first.failed.signed).toBe(r.active.earnings.active);
      expect(first.passed.dual + first.failed.dual).toBe(r.active.dual.dual);
      expect(decisions.signed + decisions.skipped).toBe(decisions.considered);
      expect(r.active.earnings.totalCashXor).toBe(e.after.totalCashXor);
      expect(r.wallets.deltaXor).toBe(r.delta.cashXor);
      expect(r.delta.starts.reduce((n, g) => n + units(g.cashXor), 0n)).toBe(units(r.delta.cashXor));
      for (const start of r.delta.starts) {
        expect(r.delta.dual - start.dual).toBeGreaterThanOrEqual(r.delta.dualWithoutBest);
        expect(units(r.delta.cashXor) - units(start.cashXor)).toBeGreaterThanOrEqual(units(r.delta.cashWithoutBestXor));
      }
      expect(r.qualifies).toBe(Object.values(r.gates).every(Boolean));
      if (key === 'screen') {
        expect(first.failed.signed).toBe(0);
        expect(decisions.passed).toBe(decisions.signed);
      }
    }
  }
}, 600000);
