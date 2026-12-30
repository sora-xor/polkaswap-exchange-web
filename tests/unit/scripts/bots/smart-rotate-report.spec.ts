// @vitest-environment node
/** Verify archived schedules, signatures and wallet balances without any market input. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { packRotation, rotationReport } from '../../../../scripts/bots/smart-rotate-report';
import type { spacingStudy } from '../../../../scripts/bots/smart-rotate-spacing';
import type { rotateStudy } from '../../../../scripts/bots/smart-rotate-study';
import { units } from '../../../../scripts/bots/smart-validation-replay';

const dir = 'docs/reports/smart-rotate/';
const original = dir + 'original.ndjson.gz',
  spacing = dir + 'spacing.ndjson.gz';

it('rebuilds all 282 paired outcomes and the disjoint versus overlapping checks', () => {
  const report = rotationReport(original);
  expect(report).toEqual(JSON.parse(readFileSync(dir + 'summary.json', 'utf8')));
  expect(report).toMatchObject({
    promote: false,
    verified: {
      schedules: 282,
      soloMatches: 117,
      quotes: 4653066,
      orders: 10775,
      entryReserved: 65065,
      saleReserved: 160215,
    },
    ordinary: { round: { paired: 0, audit: { everFirst: 1800, accepted: 1800, confirmed: 2716 } } },
  });
}, 60000);

it('keeps matched spacing comparisons ineligible and separate from the original study', () => {
  const report = rotationReport(original, spacing);
  expect(report).toEqual(JSON.parse(readFileSync(dir + 'sensitivity.json', 'utf8')));
  expect(report).toMatchObject({
    promote: false,
    verified: { schedules: 248, soloMatches: 0 },
    ordinary: { count: 132 },
    carry: { count: 116 },
  });
}, 60000);

it('rejects incomplete archives rather than silently using a subset', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'rotate-evidence-'));
  try {
    const file = join(tmp, 'partial.ndjson.gz');
    writeFileSync(file, gzipSync('{}\n'));
    expect(() => packRotation(file, false)).toThrow();
    expect(() => rotationReport(file)).toThrow();
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

it.each([
  [original, false],
  [spacing, true],
] as const)(
  'reconciles paid fees, sale credits and ending balances for %s',
  (file, control) => {
    const archive = gunzipSync(readFileSync(file));
    assert.deepEqual(gunzipSync(packRotation(file, control)), archive);
    const rate = 10n ** 20n,
      sell = 600000000000000018n;
    for (const line of archive.toString().trimEnd().split('\n')) {
      const r: ReturnType<typeof rotateStudy> | ReturnType<typeof spacingStudy> = JSON.parse(line);
      for (const grant of r.outcomes) {
        for (const row of grant.rows) {
          let beforeFees = 0n,
            inventory = 0n,
            network = 0n,
            cycles = 0;
          for (const o of grant.traces.filter((o) => o.wallet === row.wallet)) {
            if (o.status === 'pending') continue;
            assert(o.due <= Date.UTC(2026, 11, 16, 6));
            assert.equal(o.fee, '100020612589707326');
            network += BigInt(o.fee);
            if (o.status === 'failed') continue;
            const given = BigInt(o.input),
              credit = BigInt(o.output!);
            if (o.side === 'buy') {
              beforeFees -= given;
              inventory += credit;
            } else {
              const divisor = r.schedule.depth === 50 ? 2n : 1n;
              const x = BigInt(o.inclusionX) / divisor,
                t = BigInt(o.inclusionT) / divisor,
                prior = t + BigInt(o.sold);
              const gross = (given * ((x * t) / prior)) / (prior + given);
              beforeFees += credit + gross - (gross * (rate - sell)) / rate;
              inventory -= given;
              assert(inventory >= 0n);
              if (!inventory) cycles++;
            }
          }
          assert.equal(row.open, inventory > 0n);
          assert.equal(row.cycles, cycles);
          assert(network <= units('2') && network <= units(row.feesXor));
          assert.equal(beforeFees - units(row.feesXor), units(row.cashXor));
        }
      }
    }
  },
  30000
);
