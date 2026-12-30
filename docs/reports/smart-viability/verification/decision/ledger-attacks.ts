import { HOUR, HOURS, ORDER_LIFE, checkLedger, studyStreams, ledgerLine, link } from '../../../../../scripts/bots/smart-prospect-ledger';
import { verdict } from '../../../../../scripts/bots/smart-prospect-sequence';
type Row = Record<string, unknown>;
const P = 'cd'.repeat(32), SPAN = HOURS * HOUR, X = 10n ** 18n;
const RES = { from: Date.UTC(2026, 11, 16, 6, 0, 0, 1), to: Date.UTC(2027, 0, 14, 16), label: 'reserve' };
const T0 = RES.to + 503 * HOUR;
const row = (kind: string, at: number, rest: Row = {}): Row => ({ kind, at, recordedAt: at, ...rest });
const freeze = row('freeze', RES.to - HOUR, { protocol: P, comparator: 'nothing', challenger: 'reference', ideas: 140 });
const launch = (n: string, at: number, rest: Row = {}) => row('start', at, { start: n, historyFrom: at - 502 * HOUR, approved: true, reason: 'rule', ...rest });
const quiet = (n: string, at: number, e: Record<number, number> = {}, missed: (h: number) => boolean = () => false) => Array.from({ length: HOURS }, (_, h) => row('tick', at + (h + 1) * HOUR - 1, { start: n, hour: h, eligible: e[h] ?? 0, missedBlocks: missed(h) ? 600 : 0 }));
const score = (n: string, at: number, c: bigint, l = 'hourly', rest: Row = {}) => row('score', at + SPAN + ORDER_LIFE, { start: n, liquidity: l, sessions: 180, comparator: '0', challenger: String(c), ...rest });
const idle = (n: string, at: number) => [launch(n, at), ...quiet(n, at), score(n, at, 0n), score(n, at, 0n, 'persistent')];
const sort = (r: Row[]) => r.toSorted((a, b) => (a.recordedAt as number) - (b.recordedAt as number));
const lines = (rows: Row[]) => rows.reduce<string[]>((l, r) => [...l, ledgerLine(r, l.at(-1))], []);
const conf = (l: string[], launches: number) => ({ reserved: [RES], now: JSON.parse(l.at(-1)!).recordedAt + 60_000, protocol: P, plan: { firstLaunch: T0, launches, sessions: 180, model: 'era-414', worstLoss: 30804n * 10n ** 14n }, tail: { lines: l.length, last: link(l.at(-1)!) } });
const out: Record<string, unknown> = {};
const test = (name: string, rows: Row[], launches = 1) => {
  const l = lines(rows), c = conf(l, launches), p = checkLedger(l, c);
  out[name] = p.length ? [...new Set(p.map((x) => `${x.code}: ${x.detail}`))] : { accepted: true, streams: studyStreams(l, c).map((s) => [s.name, s.values]) };
};
const h = (n: number) => T0 + n * HOUR;
const book = (at: number, block: number, rest: Row = {}) => row('book', at, { block, phase: 'best', x: '5', t: '7', swaps: 0, ...rest });
const off = (id: string, side: string, at: number, block: number, input: bigint, output: bigint, rest: Row = {}) => row('offer', at, { start: 's1', session: 'w1', arm: 'challenger', liquidity: 'hourly', decision: 'take', offer: id, side, block, reason: 'none', input: String(input), output: String(output), minimum: String(output - output / 200n), ...rest });
const got = (id: string, at: number, output: bigint, rest: Row = {}) => row('receipt', at, { branch: 'simulated', model: 'era-414', status: 'filled', charge: '100020612589707326', adverseBps: 0, offer: id, output: String(output), ...rest });
const whole = (mid: Row[], e: Record<number, number>, c: bigint, m?: (h: number) => boolean) => sort([freeze, launch('s1', T0), ...mid, ...quiet('s1', T0, e, m), score('s1', T0, c), score('s1', T0, 0n, 'persistent')]);
const F = 100020612589707326n;
// 1. stale quote: at hour 205 sell against the best book seen, that of hour 100. Every time in the file is true.
test('stale quote: a sale of hour 205 is quoted on the book of hour 100', whole([book(h(5) + 5, 1), off('b', 'buy', h(5) + 9, 1, X, 900n), got('b', h(5) + 99, 900n), book(h(100), 2), book(h(205), 3), off('s', 'sale', h(205) + 9, 2, 900n, 2n * X), got('s', h(205) + 99, 2n * X)], { 5: 1, 205: 1 }, X - 2n * F));
// 2. settlement long after the order could exist
test('late settlement: an order of hour 10 is filled in hour 300', whole([book(h(5) + 5, 1), off('b', 'buy', h(5) + 9, 1, X, 900n), got('b', h(5) + 99, 900n), book(h(10), 2), off('s', 'sale', h(10) + 9, 2, 900n, X), got('s', h(300), 3n * X)], { 5: 1, 10: 1 }, 2n * X - 2n * F));
// 3. sale before the purchase has an outcome
test('sale signed before its purchase was filled', whole([book(h(5) + 5, 1), off('b', 'buy', h(5) + 9, 1, X, 900n), book(h(6), 2), off('s', 'sale', h(6) + 9, 2, 900n, 2n * X), got('b', h(7), 900n), got('s', h(7) + 1, 2n * X)], { 5: 1, 6: 1 }, X - 2n * F));
// 4. void rule
const two = (reason: string, k: number, late = 0) => [freeze, ...idle('s1', T0), launch('s2', T0 + SPAN), ...quiet('s2', T0 + SPAN, {}, () => reason === 'gap').slice(0, k), row('void', T0 + SPAN + k * HOUR, { start: 's2', reason, recordedAt: T0 + SPAN + k * HOUR + late })];
test('void gap after 25 missed hours, study goes on', sort([...two('gap', 25), ...idle('s3', T0 + 2 * SPAN)]), 3);
test('void ended halfway, study goes on', sort([...two('ended', 100), ...idle('s3', T0 + 2 * SPAN)]), 3);
{ const r = sort(two('ended', 335, 30 * HOUR)); test('void ended, back-dated and written 30 h later, after the start is over', [...r, row('close', T0 + 2 * SPAN + 30 * HOUR, { records: r.length + 1, starts: 2, scored: 1, voided: 1 })], 2); }
// 5. refusals and approvals
test('refused 29 s after the launch', sort([freeze, launch('s1', T0, { approved: false, reason: 'recorder', recordedAt: T0 + 29_000 }), ...idle('s2', T0 + SPAN)]), 2);
test('refused 31 s after the launch', sort([freeze, launch('s1', T0, { approved: false, reason: 'recorder', recordedAt: T0 + 31_000 }), ...idle('s2', T0 + SPAN)]), 2);
// 6. missed hours up to the limit hide offers that the recorder left out; the count is the recorder's own
test('24 hours counted late as missed', whole([], {}, 0n, (k) => k < 24).map((r) => (r.kind === 'tick' && (r.hour as number) < 24 ? { ...r, recordedAt: h(200) } : r)).toSorted((a, b) => (a.recordedAt as number) - (b.recordedAt as number)));
// 7. old attack b with the outcome recorded after the offers but offers late
test('old attack: purchase of hour 5 written down in hour 201', whole([book(h(5), 1), off('b', 'buy', h(5) + 9, 1, X, 900n, { recordedAt: h(201) }), got('b', h(5) + 99, 900n, { recordedAt: h(201) + 1 }), book(h(200), 2), off('s', 'sale', h(200) + 9, 2, 900n, 2n * X, { recordedAt: h(201) + 2 }), got('s', h(200) + 99, 2n * X, { recordedAt: h(201) + 3 })], { 5: 1, 200: 1 }, X - 2n * F));
// 8. same, with a lying clock: at = recordedAt = false times, order of lines kept
test('lying clock: the same records with false recording times', whole([book(h(5), 1), off('b', 'buy', h(5) + 9, 1, X, 900n), got('b', h(5) + 99, 900n), book(h(200), 2), off('s', 'sale', h(200) + 9, 2, 900n, 2n * X), got('s', h(200) + 99, 2n * X)], { 5: 1, 200: 1 }, X - 2n * F));
// 9. more than the wallet owns
test('one wallet buys 100 XOR at once', whole([book(h(5), 1), off('b', 'buy', h(5) + 9, 1, 100n * X, 90000n), got('b', h(5) + 99, 90000n), book(h(200), 2), off('s', 'sale', h(200) + 9, 2, 90000n, 120n * X), got('s', h(200) + 99, 120n * X)], { 5: 1, 200: 1 }, 20n * X - 2n * F));
// verdict with lost starts
const D = { worstLoss: 30804n * 10n ** 14n, worthwhile: 36n * 10n ** 15n, gainCap: 25n * 10n ** 16n, alpha: 0.05, horizon: 400 };
const s = (v: (number | null)[]) => ['hourly', 'persistent'].flatMap((b) => (['comparator', 'cash'] as const).map((against) => ({ name: b + against, against, values: v })));
out['verdict: 399 starts of +1 and one lost'] = verdict(s([...Array(398).fill(1), null]), D);
out['verdict: 398 starts of +1'] = verdict(s(Array(398).fill(1)), D);
out['verdict: three lost starts'] = verdict(s([null, null, null]), D);
console.log(JSON.stringify(out, null, 1));
