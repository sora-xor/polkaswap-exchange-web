/**
 * Post-score development audit. Run with node --import tsx scripts/bots/smart-sizing-attribution.ts STUDY.
 * Reuse the prior cycle, cash, risk and event-omission audit without changing its frozen arms.
 * Size groups refer to the first submitted quote. Outcomes include all subsequent orders for that start.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { saleEpisodes } from './smart-retry-audit';
import { attributeUnwind } from './smart-unwind-attribution';

type Slots = Parameters<typeof attributeUnwind>[0];
type Evidence = Slots['wait'];
type Trace = Evidence['traces'][number];
const names = {
  wait: 'recheck',
  recheck: 'screen',
  screen: 'depthCap',
  split: 'reliable',
  unwind: 'sized',
} as const satisfies Record<keyof Slots, string>;
type Arm = (typeof names)[keyof Slots];
const hour = 3_600_000;
const units = (s: string) => (s.startsWith('-') ? -BigInt(toCodec(s.slice(1), 18)) : BigInt(toCodec(s, 18)));
const amount = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);

/** Validate original arm labels before remapping just the treatment column and trace label. */
function mapArm(slot: keyof Slots, source: Evidence): Evidence {
  const rows = source.csv.trimEnd().split('\n');
  for (let i = 2; i < rows.length; i += 2) {
    const row = rows[i].split(',');
    assert.equal(row[4], names[slot], 'Unexpected grant arm');
    row[4] = slot;
    rows[i] = row.join();
  }
  const traces = source.traces.map((t) => {
    assert.equal(t.arm, names[slot], 'Unexpected trace arm');
    return { ...t, arm: slot };
  });
  return { csv: rows.join('\n'), traces };
}

/** Count exposure from each purchase receipt to full liquidation or the exclusive 336-hour cutoff.
 * A replacement purchase does not retroactively fill the initial bid.
 */
function opening(t: Trace) {
  const { episodes, cash, network, pool } = saleEpisodes(t);
  const first = t.events.find((e) => e.action === 'submit');
  const filled = first && t.fills.find((r) => r.quotedAt === first.at);
  let closed = 0n;
  let holding = 0,
    completed = 0,
    opened: number | undefined;
  for (const r of [...t.fills].sort((a, b) => a.timestamp - b.timestamp)) {
    if (r.side === 'buy') opened = r.timestamp;
    else if (!r.partial) {
      assert(opened !== undefined);
      holding += r.timestamp - opened;
      assert(r.roundTripNetXor !== undefined);
      closed += units(r.roundTripNetXor);
      completed++;
      opened = undefined;
    }
  }
  if (opened !== undefined) holding += t.startMs + 336 * hour - opened;
  const postFailure = episodes.reduce((n, e) => n + e.exposureHours, 0);
  assert(holding % hour === 0 && postFailure <= holding / hour);
  return {
    at: first?.at,
    quoted: first ? BigInt(first.input) : 0n,
    filled: filled ? units(filled.input) : 0n,
    firstFailed: !!first && t.failed.some((r) => r.quotedAt === first.at),
    filledStart: !!t.fills.length,
    closed,
    cash,
    fees: network + pool,
    holding: holding / hour,
    postFailure,
    completed,
    failures: t.failed.length,
    feeOnly: !t.fills.length && t.failed.length > 0,
    open: opened !== undefined,
    fills: t.fills.length,
  };
}
type Account = ReturnType<typeof opening>;
type Pair = { a: Account; b: Account };

/** Timing takes precedence over size. A failed or pending signed bid is active. */
function group({ a, b }: Pair) {
  if (a.at === undefined) return b.at === undefined ? 'bothIdle' : 'activated';
  if (b.at === undefined) return 'newlyIdle';
  if (a.at !== b.at) return 'retimed';
  if (a.quoted === b.quoted) return 'sameSize';
  return a.quoted > b.quoted ? 'smaller' : 'larger';
}

/** Amount differences are candidate minus reference. First-fill totals exclude all replacement bids. */
function effects(pairs: Pair[]) {
  const sum = (key: 'quoted' | 'filled' | 'cash' | 'closed' | 'fees', arm: 'a' | 'b') =>
    pairs.reduce((s, p) => s + p[arm][key], 0n);
  const delta = (
    key:
      | 'holding'
      | 'postFailure'
      | 'completed'
      | 'failures'
      | 'fills'
      | 'open'
      | 'feeOnly'
      | 'firstFailed'
      | 'filledStart'
  ) => pairs.reduce((s, { a, b }) => s + Number(b[key]) - Number(a[key]), 0);
  return {
    starts: pairs.length,
    quoteHours: new Set(pairs.flatMap(({ a, b }) => [a.at, b.at]).filter((at) => at !== undefined)).size,
    baselineQuotedXor: amount(sum('quoted', 'a')),
    candidateQuotedXor: amount(sum('quoted', 'b')),
    quotedDeltaXor: amount(sum('quoted', 'b') - sum('quoted', 'a')),
    baselineFirstFillXor: amount(sum('filled', 'a')),
    candidateFirstFillXor: amount(sum('filled', 'b')),
    firstFillDeltaXor: amount(sum('filled', 'b') - sum('filled', 'a')),
    better: pairs.filter(({ a, b }) => b.cash > a.cash).length,
    worse: pairs.filter(({ a, b }) => b.cash < a.cash).length,
    cashDeltaXor: amount(sum('cash', 'b') - sum('cash', 'a')),
    closedDeltaXor: amount(sum('closed', 'b') - sum('closed', 'a')),
    feesDeltaXor: amount(sum('fees', 'b') - sum('fees', 'a')),
    firstFailures: delta('firstFailed'),
    filledStarts: delta('filledStart'),
    fills: delta('fills'),
    completedCycles: delta('completed'),
    failures: delta('failures'),
    unsold: delta('open'),
    feeOnly: delta('feeOnly'),
    holdingHours: delta('holding'),
    postFailureHours: delta('postFailure'),
  };
}

/** Pair by approved start, never by trace order. The seven disjoint groups partition every approval.
 * resized combines smaller and larger. resizedFilled restricts that union to two successful first receipts.
 */
export function attributeSizing(data: Record<Arm, Evidence>) {
  const slots = Object.keys(names) as (keyof Slots)[];
  const audit = attributeUnwind(Object.fromEntries(slots.map((k) => [k, mapArm(k, data[names[k]])])) as Slots);
  return audit.map(({ summary, comparisons, ...row }) => {
    const sessions = new Map<Arm, Map<number, Account>>();
    const totals = Object.fromEntries(
      slots.map((k) => {
        const name = names[k];
        const accounts = new Map(
          data[name].traces
            .filter((t) => t.scenario === row.scenario && (row.daily || !t.phase))
            .map((t) => [t.startMs, opening(t)])
        );
        assert.equal(accounts.size, row.accepted);
        sessions.set(name, accounts);
        const values = [...accounts.values()];
        const holdingHours = values.reduce((n, a) => n + a.holding, 0);
        const postFailureHours = values.reduce((n, a) => n + a.postFailure, 0);
        assert.equal(amount(values.reduce((n, a) => n + a.cash, 0n)), summary[k].cashXor);
        return [name, { ...summary[k], holdingHours, postFailureHours }] as const;
      })
    );
    const paired = comparisons.map(({ baseline: prior, candidate: next, ...change }) => {
      const baseline = names[prior],
        candidate = names[next];
      const pairs = [...sessions.get(baseline)!].map(([start, a]) => ({ a, b: sessions.get(candidate)!.get(start)! }));
      const groups = Object.groupBy(pairs, group);
      const resized = [...(groups.smaller ?? []), ...(groups.larger ?? [])];
      const sizing = {
        bothIdle: groups.bothIdle?.length ?? 0,
        activated: effects(groups.activated ?? []),
        newlyIdle: effects(groups.newlyIdle ?? []),
        retimed: effects(groups.retimed ?? []),
        sameSize: effects(groups.sameSize ?? []),
        smaller: effects(groups.smaller ?? []),
        larger: effects(groups.larger ?? []),
        resized: effects(resized),
        resizedFilled: effects(resized.filter(({ a, b }) => a.filled && b.filled)),
      };
      assert.equal(sizing.newlyIdle.starts - sizing.activated.starts, change.idle);
      const combined = effects(pairs);
      assert.equal(combined.cashDeltaXor, change.cashDeltaXor);
      assert.equal(combined.closedDeltaXor, change.closedDeltaXor);
      return { baseline, candidate, ...change, sizing };
    });
    return { ...row, summary: totals, comparisons: paired };
  });
}

const archives = {
  recheck: [
    'docs/reports/smart-recheck/recheck',
    'd7999ceed31825f8e3d72f1dd9380a62c85249ef3af3c724c3c839b222a41e5c',
    'c98aad25768f94f411031e12bf4abaeef19c850ddcd6c54ef88984c45d6e3bc2',
  ],
  screen: [
    'docs/reports/smart-unwind/screen',
    'c770709ea4a54b68cdf198f247f4f7ea21e0d36cdbe1fffffec280756e2ec774',
    'b1cfbdacae4588fc257c0de787b09fe20444ab1bbad750ecdb307aaf0ec7218d',
  ],
} as const;

/** Read only the two archived comparisons and three scored arms, checking archived file hashes. */
export function sizingAttribution(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const load = (arm: Arm): Evidence => {
    const archive = arm === 'recheck' || arm === 'screen' ? archives[arm] : undefined;
    const path = archive?.[0] ?? join(root, arm);
    const csv = read(join(path, 'grants.csv'), 'utf8'),
      fills = read(join(path, 'fills.json'), 'utf8');
    if (archive) {
      const hash = (s: string) => createHash('sha256').update(s).digest('hex');
      assert.equal(hash(csv), archive[1], 'Changed archived grants');
      assert.equal(hash(fills), archive[2], 'Changed archived receipts');
    }
    return { csv, traces: JSON.parse(fills) };
  };
  const result = attributeSizing({
    recheck: load('recheck'),
    screen: load('screen'),
    depthCap: load('depthCap'),
    reliable: load('reliable'),
    sized: load('sized'),
  });
  for (const r of result) {
    assert.equal(r.scheduled, r.daily ? 177 : 14);
    assert.equal(r.accepted, r.daily ? 117 : 10);
  }
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(sizingAttribution(process.argv[2]), null, 2) + '\n');
}
