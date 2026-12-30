// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { pairedGrantBootstrap, type PairedGrant } from '../../../../scripts/bots/smart-validation-bootstrap';

const grant = 336 * 3_600_000;
const options = { seed: 42, replications: 1000, blockLengths: [1, 2, 3] };

/** Build paired synthetic reset grants without requiring a market or network connection. */
function pair(index: number, netReturn: number, baseline = 0, panel = 'first'): PairedGrant {
  return {
    panel,
    startMs: index * grant,
    candidate: { netReturn, maxDrawdown: Math.abs(netReturn) },
    baseline: { netReturn: baseline, maxDrawdown: Math.abs(baseline) },
  };
}

describe('paired moving blocks of 14-day Smart grants', () => {
  it('includes cash refusals and compares worst grant drawdowns even when the two maxima differ in time', () => {
    const rows = [pair(0, 0.25, 0.125), pair(1, -0.125, -0.25), pair(2, 0), pair(3, 0, -0.125)];
    rows[0].baseline.maxDrawdown = 0.5;
    rows[1].candidate.maxDrawdown = 0.375;
    const { point } = pairedGrantBootstrap(rows, options);
    expect(point.candidate).toEqual({
      meanNetReturn: 0.03125,
      meanDownside: 0.03125,
      lossRate: 0.25,
      meanDrawdown: 0.15625,
      maxDrawdown: 0.375,
    });
    expect(point.improvement).toEqual({
      meanNetReturn: 0.09375,
      meanDownside: 0.0625,
      lossRate: 0.25,
      meanDrawdown: 0.0625,
      maxDrawdown: 0.125,
    });
  });

  it('preserves positive and negative neighbors in full blocks and uses the same sample for both policies', () => {
    const rows = [0.25, -0.25, 0.25, -0.25].map((value, i) => pair(i, value, value - 0.125));
    const [single, adjacent] = pairedGrantBootstrap(rows, options).sensitivity;
    expect(single.candidate.meanNetReturn.degenerate).toBe(false);
    expect(single.improvement.meanNetReturn).toEqual({ p025: 0.125, p50: 0.125, p975: 0.125, degenerate: true });
    expect(adjacent.candidate.meanNetReturn).toEqual({ p025: 0, p50: 0, p975: 0, degenerate: true });
    expect(adjacent.candidate.lossRate).toEqual({ p025: 0.5, p50: 0.5, p975: 0.5, degenerate: true });
  });

  it('preserves panel lengths and gaps, without joining endpoints or dropping the residual grant', () => {
    // Every contiguous pair in the three-grant run contains the only nonzero return.
    const rows = [pair(0, 0), pair(1, 0), pair(3, 0), pair(4, 0.25), pair(5, 0), pair(6, 0, 0, 'second')];
    const { runs, sensitivity } = pairedGrantBootstrap(rows, options);
    expect(runs).toEqual([
      { panel: 'first', startMs: 0, grants: 2 },
      { panel: 'first', startMs: 3 * grant, grants: 3 },
      { panel: 'second', startMs: 6 * grant, grants: 1 },
    ]);
    expect(sensitivity[1]).toMatchObject({
      blockLength: 2,
      possibleSequences: '6',
      fixedGrants: 3,
      resampledGrants: 3,
      draws: 1000,
      diagnostics: { allFlat: 0 },
      candidate: { meanNetReturn: { p025: 0.25 / 6, p975: 0.5 / 6 } },
    });
    expect(sensitivity[2]).toMatchObject({
      blockLength: 3,
      possibleSequences: '1',
      fixedGrants: 6,
      resampledGrants: 0,
      draws: 0,
      improvement: { maxDrawdown: { p025: null, p50: null, p975: null, degenerate: true } },
    });
  });

  it('reports the limited resampling support of a 14-grant history with short panels', () => {
    const rows = Array.from({ length: 14 }, (_, i) =>
      pair(i, i % 2 ? 0.25 : -0.25, 0, i < 9 ? 'a' : i < 12 ? 'b' : 'c')
    );
    const report = pairedGrantBootstrap(rows, { replications: 100 });
    expect(report).toMatchObject({ seed: 20261218, grants: 14, grantHours: 336 });
    expect(report.sensitivity.map(({ fixedGrants, possibleSequences }) => [fixedGrants, possibleSequences])).toEqual([
      [0, String(9 ** 9 * 3 ** 3 * 2 ** 2)],
      [2, String(8 ** 4 * 9 * 2 * 3)],
      [5, String(7 ** 3)],
      [5, String(6 ** 2 * 9)],
    ]);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it('retains uninformative draws and reports the absence of variation explicitly', () => {
    const { sensitivity } = pairedGrantBootstrap([pair(0, 0), pair(1, 0)], options);
    expect(sensitivity[0].diagnostics).toMatchObject({
      noPairDifference: 1000,
      noCandidateLoss: 1000,
      noBaselineLoss: 1000,
      allFlat: 1000,
    });
    expect(sensitivity[0].improvement.maxDrawdown).toEqual({ p025: 0, p50: 0, p975: 0, degenerate: true });
    expect(sensitivity[1].draws).toBe(0);
  });

  it('reproduces the fixed seed and nearest ranks independently of other requested lengths', () => {
    const rows = [0, 0.25, 0, -0.125, 0.25, 0.5].map((v, i) => pair(i, v));
    const config = { seed: 42, replications: 100, blockLengths: [2] };
    const [result] = pairedGrantBootstrap(rows, config).sensitivity;
    expect(result).toEqual(pairedGrantBootstrap(rows, { ...config, blockLengths: [1, 2] }).sensitivity[1]);
    expect(result.diagnostics).toMatchObject({ originalOrder: 1, noCandidateLoss: 26, noBaselineLoss: 100 });
    expect(result.improvement.meanNetReturn).toEqual({
      p025: -0.0625,
      p50: 0.125,
      p975: 1.75 / 6,
      degenerate: false,
    });
    expect(pairedGrantBootstrap(rows, { ...config, seed: 0 }).sensitivity[0]).not.toEqual(result);
  });

  it('rejects duplicate periods, overlap across panels and invalid normalized input', () => {
    const row = pair(0, 0);
    expect(() => pairedGrantBootstrap([])).toThrow(/complete/);
    expect(() => pairedGrantBootstrap([row, row])).toThrow(/non-overlapping/);
    expect(() => pairedGrantBootstrap([row, pair(0.5, 0, 0, 'other')])).toThrow(/non-overlapping/);
    expect(() => pairedGrantBootstrap([pair(1, 0), row])).toThrow(/ordered/);
    expect(() => pairedGrantBootstrap([pair(0, 0, 0, ' ')])).toThrow(/panel/);
    expect(() => pairedGrantBootstrap([{ ...row, startMs: NaN }])).toThrow(/start/);
    expect(() => pairedGrantBootstrap([pair(0, -1.1)])).toThrow(/return/);
    expect(() => pairedGrantBootstrap([pair(0, 0, Infinity)])).toThrow(/return/);
    expect(() => pairedGrantBootstrap([{ ...row, baseline: { netReturn: 0, maxDrawdown: -0.1 } }])).toThrow(/drawdown/);
    expect(() => pairedGrantBootstrap([pair(0, 2)])).toThrow(/drawdown/);
  });

  it('rejects invalid sampling plans instead of emitting empty or duplicate sensitivity results', () => {
    const rows = [pair(0, 0)];
    expect(() => pairedGrantBootstrap(rows, { seed: -1 })).toThrow(/seed/);
    expect(() => pairedGrantBootstrap(rows, { replications: 1 })).toThrow(/replication/);
    for (const blockLengths of [[], [0], [1, 1], [1.1], [NaN]]) {
      expect(() => pairedGrantBootstrap(rows, { blockLengths })).toThrow(/block lengths/);
    }
  });
});
