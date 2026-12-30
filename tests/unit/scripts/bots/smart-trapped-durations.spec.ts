// @vitest-environment node
/** Cross-check the three exposure ledgers without invoking the scoring or timing implementation. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { toCodec } from '@/features/bot-trading/amounts';
import type { QuantFill, QuantFailedFill } from '@/features/bot-trading/quant-loop';

const study = 'docs/reports/smart-trapped/';
const grantMs = 14 * 24 * 3_600_000;
type Trace = { startMs: number; arm: string; scenario: string; fills: QuantFill[]; failed: QuantFailedFill[] };

/** Map every paid sale failure to the next complete disposal. A repeated failure shares its endpoint. */
function intervals(trace: Trace) {
  const expiry = trace.startMs + grantMs;
  const disposals = trace.fills.filter((f) => f.side === 'sell' && !f.partial).map((f) => f.timestamp);
  const starts = new Map<number, number>();
  for (const failure of trace.failed) {
    if (failure.side !== 'sell' || toCodec(failure.fee, 18) === '0') continue;
    const at = failure.timestamp;
    assert(at >= trace.startMs && at < expiry);
    const end = Math.min(expiry, ...disposals.filter((t) => t > at));
    starts.set(end, Math.min(at, starts.get(end) ?? at));
  }
  const durations = Array.from(starts, ([end, start]) => end - start);
  return [starts.size, Number(starts.has(expiry)), durations.reduce((s, t) => s + t, 0), Math.max(0, ...durations)];
}

describe('Smart measured exposure durations', () => {
  const [header, ...raw] = readFileSync(study + 'durations.csv', 'utf8')
    .trimEnd()
    .split('\n');
  const durations = new Map(
    raw.map((line) => {
      const fields = line.split(',');
      assert.equal(fields.length, 10);
      const values = fields.slice(4).map((s) => {
        assert.match(s, /^(0|[1-9]\d*)$/);
        assert(Number.isSafeInteger(Number(s)));
        return Number(s);
      });
      return [fields.slice(0, 4).join(','), values] as const;
    })
  );

  it('covers only accepted named and intrahour opportunities once per arm, including idle starts', () => {
    assert.equal(header, 'startUtc,phase,scenario,arm,episodes,unresolved,exposedMs,blockedMs,partialMs,longestMs');
    assert.equal(raw.length, durations.size);
    const grants = readFileSync(study + 'grants.csv', 'utf8')
      .trimEnd()
      .split('\n')
      .slice(1);
    const expected = new Set<string>();
    let refused = 0;
    for (const line of grants) {
      const fields = line.split(',');
      const [start, , phase, scenario, arm, review] = fields;
      if (scenario.startsWith('depth')) continue;
      if (review !== 'accepted') {
        if (arm === 'control') refused++;
        continue;
      }
      for (const candidate of arm === 'control' ? ['control', 'opening'] : ['trapped']) {
        const key = [start, phase, scenario, candidate].join(',');
        assert(!expected.has(key));
        expected.add(key);
        const row = durations.get(key);
        assert(row, key);
        const [episodes, unresolved, exposed, blocked, partial, longest] = row;
        assert(unresolved <= 1 && unresolved <= episodes);
        assert(blocked + partial <= exposed && exposed <= grantMs);
        assert(longest <= exposed && exposed <= episodes * longest);
        assert.equal(exposed > 0, episodes > 0);
        if (candidate === 'opening') continue;
        assert.equal(arm, candidate);
        assert(episodes <= Number(fields[13]));
        if (unresolved) assert.equal(fields[12], 'true');
      }
    }
    assert.equal(refused, (177 - 117) * 10);
    assert.equal(expected.size, (117 * 10 + 20) * 3);
    assert.equal(durations.size, expected.size);
  });

  it('reconstructs primary durations from receipts and final sales independently for all three arms', () => {
    const traces: Trace[] = JSON.parse(readFileSync(study + 'fills.json', 'utf8'));
    const prior: Trace[] = JSON.parse(readFileSync('docs/reports/smart-opening/fills.json', 'utf8'));
    const expected = new Set([...durations.keys()].filter((key) => key.split(',')[1] === '0'));
    assert.equal(expected.size, (10 * 10 + 20) * 3);
    for (const t of [...traces, ...prior.filter((t) => t.arm === 'opening')]) {
      const key = [new Date(t.startMs).toISOString(), 0, t.scenario, t.arm].join(',');
      assert(expected.delete(key), key);
      const [episodes, unresolved, exposed, , , longest] = durations.get(key)!;
      assert.deepEqual([episodes, unresolved, exposed, longest], intervals(t), key);
    }
    assert.equal(expected.size, 0);
  });
});
