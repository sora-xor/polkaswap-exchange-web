// @vitest-environment node
/** Reconcile the archived one-hour replacement diagnostics to the original unsigned orders. */
import { readFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { replacementBook, type revisitAccess } from '../../../../scripts/bots/smart-revisit-access';
import { HOUR, units } from '../../../../scripts/bots/smart-validation-replay';

it('checks every original Relapse wait, including blocked replacements and failed next quotes', () => {
  const data: ReturnType<typeof revisitAccess> = JSON.parse(
    readFileSync('docs/reports/smart-revisit/access.json', 'utf8')
  );
  const archive: Parameters<typeof replacementBook>[0][] = JSON.parse(
    readFileSync('docs/reports/smart-relapse/relapse/fills.json', 'utf8')
  );
  for (const d of data) {
    const waits = archive
      .filter((t) => t.scenario === d.scenario)
      .flatMap((t) => t.events.filter((e) => e.action === 'wait').map((e) => ({ t, e })));
    expect(waits.length).toBe(d.waits);
    for (const [i, { t, e }] of waits.entries()) {
      const r = d.rows[i];
      expect(Date.parse(r.startUtc)).toBe(t.startMs);
      expect(Date.parse(r.quoteUtc)).toBe(e.at);
      expect(units(r.targetXor)).toBe(BigInt(e.originalTarget!));
      expect(r.qualified).toBe(
        r.nextLegal && units(r.nextMinimumXor) >= units(r.targetXor) && units(r.nextMinimumXor) > units(r.breakEvenXor)
      );
      expect(r.filled).toBe(r.qualified && units(r.receiptXor) >= units(r.nextMinimumXor));
      if (r.signedWhole && r.filled) expect(r.netIfFilledXor).toBe(r.actual.cashXor);
      if (r.declinedTargetXor) {
        const refusal = t.decisions.find((x) => x.at === e.at + HOUR && x.action === 'advance' && !x.admitted);
        expect(BigInt(refusal!.target!)).toBe(units(r.declinedTargetXor));
        expect(units(r.declinedTargetXor)).toBeGreaterThan(units(r.nextMinimumXor));
        expect(r.signedWhole).toBe(false);
      }
    }
  }
});

it('distinguishes clearance at signing from the following receipt and rejects a missing hourly book', () => {
  const archive: Parameters<typeof replacementBook>[0][] = JSON.parse(
    readFileSync('docs/reports/smart-relapse/relapse/fills.json', 'utf8')
  );
  const t = archive.find((t) => t.scenario === 'delay' && t.events.some((e) => e.action === 'wait'))!;
  const e = t.events.find((e) => e.action === 'wait')!;
  const quote = {
    ...e,
    input: '1000',
    minimum: '985',
    originalTarget: '985',
    fee: '10',
    calibration: { ...e.calibration!, feeBasis: '974' },
  };
  const market = {
    timestamps: [e.at, e.at + HOUR, e.at + 2 * HOUR],
    xorReserves: [100000n, 100000n, 90000n],
    tokenReserves: [100000n, 100000n, 100000n],
  };
  const trial = { ...t, decisions: [], fills: [], failed: [], events: [quote] };
  expect(replacementBook(trial, quote, market, 0n)).toMatchObject({
    qualified: true,
    filled: false,
    netIfFilledXor: null,
  });
  market.xorReserves[2] = 100000n;
  expect(replacementBook(trial, quote, market, 0n)).toMatchObject({
    filled: true,
    netIfFilledXor: '0.000000000000000001',
  });
  market.timestamps.pop();
  expect(() => replacementBook(trial, quote, market, 0n)).toThrow();
});
