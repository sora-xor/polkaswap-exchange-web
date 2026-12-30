/**
 * First changed bids and vetoed Screen admissions. Run after attribution with
 * node --import tsx scripts/bots/smart-joint-impact.ts STUDY > STUDY/impact.json
 *
 * A veto can be followed by a replacement, including an added opening. Multiple vetoes
 * within a start share one expiry result. Only identical Screen signatures are matched.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { codec, fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { type attributeJoint, jointArms, jointFiles, jointSlot } from './smart-joint-attribution';
import { saleEpisodes } from './smart-retry-audit';
import { windowImpactRows } from './smart-window-impact';

const hour = 3600000;
const utc = (ms: number) => new Date(ms).toISOString();
const amount = (n: bigint) => (n < 0n ? '-' : '') + fromCodec(String(n < 0n ? -n : n), 18);
const slots = ['screen', 'windowEntry', 'windowExit', 'window'] as const;
type Audit = ReturnType<typeof attributeJoint>;
type Prior = Parameters<typeof windowImpactRows>[0];
type Original = Prior['screen']['traces'][number];
type Decision = Omit<Original['decisions'][number], 'window'> & {
  joint?: { mode: string; add: boolean; veto: boolean };
};
type Trace = Omit<Original, 'decisions'> & { decisions: Decision[] };
type Arm = (typeof jointArms)[keyof Prior];
type Inputs = Record<Arm, { csv: string; traces: Trace[] }>;

/** Restore the prior slot identities only in the in-memory accounting passed to Window. */
function priorAudit(audit: Audit): Parameters<typeof windowImpactRows>[1] {
  const keys = Object.keys(jointArms) as (keyof typeof jointArms)[];
  const slot = (arm: (typeof jointArms)[keyof typeof jointArms]) => {
    const key = keys.find((k) => jointArms[k] === arm);
    assert(key, 'Unexpected attribution label');
    return key;
  };
  return audit.map((r) => {
    const summary = Object.fromEntries(keys.map((k) => [k, r.summary[jointArms[k]]])) as Parameters<
      typeof windowImpactRows
    >[1][number]['summary'];
    const pair = (p: Audit[number]['comparisons'][number]) => {
      const baseline = slot(p.baseline),
        candidate = slot(p.candidate);
      assert(candidate !== 'recheck', 'Recheck is only a reference');
      return { ...p, baseline, candidate };
    };
    return { ...r, summary, comparisons: r.comparisons.map(pair), recheckComparison: pair(r.recheckComparison) };
  });
}

/** A veto is unsigned and must precede the first actual purchase, if there is one. */
function priorInputs(data: Inputs): Prior {
  return Object.fromEntries(
    slots.map((k) => {
      const { csv, traces } = jointSlot(k, data[jointArms[k]]);
      const mapped = traces.map((t) => {
        const decisions = t.decisions.map(({ joint, ...d }) => {
          assert(!('window' in d), 'Unexpected Window decision');
          if (!joint) return d;
          const { mode, add, veto } = joint;
          assert(k !== 'screen' && d.action === 'opening' && mode === jointArms[k], 'Wrong Joint decision');
          assert(typeof add === 'boolean' && typeof veto === 'boolean' && !(add && veto), 'Invalid Joint flags');
          if (add) assert(mode !== 'jointRisk' && d.admitted, 'Invalid Joint addition');
          if (veto) {
            assert(mode !== 'jointCash', 'Cash cannot veto');
            const cutoff = t.events[0]?.at ?? t.startMs + 336 * hour;
            assert(
              !d.admitted && Number.isSafeInteger(d.at) && d.at % hour === 0 && d.at >= t.startMs && d.at < cutoff,
              'Invalid veto'
            );
            assert(codec(d.input) > 0n && codec(d.minimum) > 0n && codec(d.fee) > 0n, 'Invalid veto terms');
          }
          return d;
        });
        return { ...t, decisions };
      });
      return [k, { csv, traces: mapped }];
    })
  ) as Prior;
}

/** A signed first bid can fail and still lead to a successful later purchase in that grant. */
function activity(t: Trace) {
  const { cash, network, pool } = saleEpisodes(t);
  const first = t.events[0];
  const fate = !first
    ? 'idle'
    : t.failed.some((r) => r.quotedAt === first.at)
      ? 'failed'
      : t.fills.some((r) => r.quotedAt === first.at)
        ? 'filled'
        : 'pending';
  return {
    cash,
    fees: network + pool,
    fate,
    filled: !!t.fills.length,
    failures: t.failed.length,
    completedCycles: t.fills.filter((r) => r.side === 'sell' && !r.partial).length,
    unsold: BigInt(toCodec(t.heldDai, 18)) > 0n,
  };
}

/** Match the exact paid or pending Screen bid, not an earlier unsigned opportunity.
 * Distinct inherited latency histories can lead to vetoes on bids Screen never submitted.
 */
function vetoPath(screen: Trace, candidate: Trace) {
  const vetoes = candidate.decisions.filter((d) => d.joint?.veto);
  if (!vetoes.length) return [];
  const original = screen.events[0],
    replacement = candidate.events[0];
  const matched = vetoes.find(
    (v) =>
      original &&
      v.at === original.at &&
      v.input === original.input &&
      v.minimum === original.minimum &&
      v.fee === original.fee
  );
  const historyChanged = !isDeepStrictEqual(screen.history, candidate.history);
  if (!historyChanged) assert(matched && matched.at === vetoes[0].at, 'Unmatched veto on identical history');
  const first = vetoes[0].at;
  assert(
    vetoes.every((d, i) => !i || d.at > vetoes[i - 1].at),
    'Repeated or unordered veto'
  );
  return [
    {
      startUtc: utc(candidate.startMs),
      historyChanged,
      quotes: vetoes.map((d) => utc(d.at)),
      matchedUtc: matched ? utc(matched.at) : null,
      replacementUtc: replacement ? utc(replacement.at) : null,
      hoursToReplacement: replacement ? (replacement.at - (matched?.at ?? first)) / hour : null,
      addedReplacement: candidate.decisions.some((d) => d.joint?.add),
      screen: activity(screen),
      candidate: activity(candidate),
    },
  ];
}
type Veto = ReturnType<typeof vetoPath>[number];

/** Report activities actually taken on both sides through expiry. Keep unmatched starts separate. */
function effects(rows: Veto[]) {
  const sum = (key: 'screen' | 'candidate', field: 'cash' | 'fees') => rows.reduce((n, r) => n + r[key][field], 0n);
  const side = (key: 'screen' | 'candidate') => ({
    submitted: rows.filter((r) => r[key].fate !== 'idle').length,
    firstFilled: rows.filter((r) => r[key].fate === 'filled').length,
    firstFailed: rows.filter((r) => r[key].fate === 'failed').length,
    firstPending: rows.filter((r) => r[key].fate === 'pending').length,
    filledStarts: rows.filter((r) => r[key].filled).length,
    completedCycles: rows.reduce((s, r) => s + r[key].completedCycles, 0),
    failures: rows.reduce((s, r) => s + r[key].failures, 0),
    unsold: rows.filter((r) => r[key].unsold).length,
    cashXor: amount(sum(key, 'cash')),
    feesXor: amount(sum(key, 'fees')),
  });
  return {
    starts: rows.length,
    screen: side('screen'),
    candidate: side('candidate'),
    cashDeltaXor: amount(sum('candidate', 'cash') - sum('screen', 'cash')),
    feesDeltaXor: amount(sum('candidate', 'fees') - sum('screen', 'fees')),
  };
}

/** The Window policy required 24 hours of inactivity. Joint can act earlier, so use its
 * own validated admission flags for each group and omission in the new result.
 */
function countAdditions(row: ReturnType<typeof windowImpactRows>[number], traces: Trace[]) {
  const starts = new Set(traces.filter((t) => t.decisions.some((d) => d.joint?.add)).map((t) => utc(t.startMs)));
  row.total.added = starts.size;
  for (const c of row.changed) {
    c.added = starts.has(c.startUtc);
    c.delta.added = Number(c.added);
  }
  const changed = row.changed.filter((c) => c.added);
  row.activated.added = changed.filter((c) => c.kind === 'activated').length;
  row.displaced.added = changed.filter((c) => c.kind === 'displaced').length;
  row.sameOpening.added = starts.size - row.activated.added - row.displaced.added;
  assert(row.sameOpening.added >= 0 && row.sameOpening.added <= row.sameOpening.starts);
  for (const group of row.byHour) {
    group.delta.added = changed.filter((c) => c.firstChangeUtc === group.hourUtc).length;
    group.withoutHour.added = starts.size - group.delta.added;
  }
  for (const group of row.omitEither) {
    group.withoutHour.added =
      starts.size -
      changed.filter((c) => c.screenChange?.quoteUtc === group.hourUtc || c.candidateChange?.quoteUtc === group.hourUtc)
        .length;
  }
}

/** Retain the Window groups and both quote-hour omission checks. The veto groups overlap
 * them and are a second description of the same grants, never additional trades.
 */
export function jointImpactRows(data: Inputs, audit: Audit) {
  const reports = windowImpactRows(priorInputs(data), priorAudit(audit));
  const screen = new Map(data.screen.traces.map((t) => [[t.scenario, t.startMs].join(), t]));
  return reports.map((r) => {
    const arm = jointArms[r.arm];
    const traces = data[arm].traces.filter((t) => t.scenario === r.scenario && (r.daily || !t.phase));
    countAdditions(r, traces);
    const paths = traces.flatMap((t) => {
      const prior = screen.get([t.scenario, t.startMs].join());
      assert(prior, 'Missing Screen start');
      return vetoPath(prior, t);
    });
    const matched = paths.filter((p) => p.matchedUtc);
    const details = paths.map(({ screen, candidate, ...path }) => ({
      ...path,
      screenFate: screen.fate,
      candidateFate: candidate.fate,
      cashDeltaXor: amount(candidate.cash - screen.cash),
      feesDeltaXor: amount(candidate.fees - screen.fees),
    }));
    const vetoed = {
      starts: paths.length,
      quotes: paths.reduce((s, p) => s + p.quotes.length, 0),
      quoteHours: new Set(paths.flatMap((p) => p.quotes)).size,
      matched: effects(matched),
      foregone: effects(matched.filter((p) => !p.replacementUtc)),
      replaced: effects(matched.filter((p) => p.replacementUtc)),
      unmatched: effects(paths.filter((p) => !p.matchedUtc)),
      details,
    };
    return { ...r, arm, vetoed };
  });
}

/** Read only Screen, the three scored arms and the matched attribution report. */
export function jointImpact(root: string, read: (path: string, encoding: 'utf8') => string = readFileSync) {
  const data = Object.fromEntries(
    slots.map((k) => {
      const arm = jointArms[k],
        { csv, fills } = jointFiles(root, arm, read);
      return [arm, { csv, traces: JSON.parse(fills) }];
    })
  ) as Inputs;
  const rows = jointImpactRows(data, JSON.parse(read(join(root, 'attribution.json'), 'utf8')));
  for (const r of rows)
    assert(r.scheduled === (r.daily ? 177 : 14) && r.accepted === (r.daily ? 117 : 10), 'Wrong development schedule');
  return rows;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, 'Expected scored folder');
  process.stdout.write(JSON.stringify(jointImpact(process.argv[2]), null, 2) + '\n');
}
