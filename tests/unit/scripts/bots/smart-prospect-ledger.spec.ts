// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { verdict } from '../../../../scripts/bots/smart-prospect-sequence';
import {
  COUNT_DUE,
  DECISION_DUE,
  FIRST_LINK,
  HISTORY,
  HOUR,
  HOURS,
  type LedgerConfig,
  ORDER_LIFE,
  type Plan,
  RESERVE,
  SCORE_DUE,
  checkLedger,
  ledgerLine,
  link,
  studyStreams,
} from '../../../../scripts/bots/smart-prospect-ledger';

type Row = Record<string, unknown>;
const PROTOCOL = 'ab'.repeat(32);
const ONE = 10n ** 18n;
const CHARGE = 100_020_612_589_707_326n;
const FROZEN = RESERVE.to - 100 * HOUR; // The protocol may be frozen while observations are still reserved.
const LAUNCH = RESERVE.to + (HISTORY + 1) * HOUR;
const SPAN = HOURS * HOUR;
const plan: Plan = {
  firstLaunch: LAUNCH,
  launches: 2,
  sessions: 180,
  model: 'life-414',
  worstLoss: (30804n * ONE) / 10_000n,
};

const row = (kind: string, at: number, rest: Row = {}): Row => ({ kind, at, recordedAt: at, ...rest });
const freeze = row('freeze', FROZEN, {
  protocol: PROTOCOL,
  comparator: 'nothing',
  challenger: 'reference',
  ideas: 140,
});
const launch = (name: string, at = LAUNCH, rest: Row = {}) =>
  row('start', at, { start: name, historyFrom: at - HISTORY * HOUR, approved: true, reason: 'rule', ...rest });
const start = launch('s1');
const book = row('book', LAUNCH + 10, { block: 100, phase: 'best', x: '5', t: '7', swaps: 0 });
const offer = row('offer', LAUNCH + 20, {
  start: 's1',
  offer: 'o1',
  session: 'w1',
  arm: 'challenger',
  liquidity: 'live',
  side: 'buy',
  block: 100,
  input: ONE.toString(),
  output: '900',
  minimum: '800',
  decision: 'take',
  reason: 'none',
});
const step = (stage: string, at: number, block: number | null = null, scanned: number | null = null) =>
  row('step', LAUNCH + at, { offer: 'o1', stage, block, scanned });
const sent = [step('prepared', 30), step('signed', 40, 100), step('requoted', 50), step('broadcast', 60)];
const receipt = (rest: Row = {}) =>
  row('receipt', LAUNCH + 500_000, {
    offer: 'o1',
    branch: 'observed',
    model: null,
    status: 'filled',
    charge: CHARGE.toString(),
    output: '900',
    adverseBps: -3,
    ...rest,
  });
const simulated = { branch: 'simulated', model: 'life-414', at: LAUNCH + 90_000, recordedAt: LAUNCH + 90_000 };
const stop = (rest: Row = {}) =>
  row('stop', LAUNCH + 500_001, {
    start: 's1',
    session: 'w1',
    cause: 'timeout',
    unresolved: true,
    blockedBots: 2,
    resumed: false,
    ...rest,
  });
/** Hourly counts of one start. `eligible` lists the offers per hour, `missed` the hours without recording. */
const ticks = (name: string, at: number, eligible: Record<number, number> = {}, missed = 0) =>
  Array.from({ length: HOURS }, (_, hour) =>
    row('tick', at + (hour + 1) * HOUR - 1, {
      start: name,
      hour,
      eligible: eligible[hour] ?? 0,
      missedBlocks: hour >= HOURS - missed ? 600 : 0,
    })
  );
const score = (name: string, at: number, liquidity: string, challenger = '0', rest: Row = {}) =>
  row('score', at + SPAN + ORDER_LIFE, {
    start: name,
    liquidity,
    sessions: 180,
    comparator: '0',
    challenger,
    ...rest,
  });
const quiet = (name: string, at: number) => [
  launch(name, at),
  ...ticks(name, at),
  score(name, at, 'hourly'),
  score(name, at, 'persistent'),
];
const close = (records: number, starts: number, scored = starts, voided = 0, at = LAUNCH + 2 * SPAN + HOUR) =>
  row('close', at, { records, starts, scored, voided });

const write = (rows: Row[]) =>
  rows.reduce<string[]>((lines, item) => [...lines, ledgerLine(item, lines[lines.length - 1])], []);
const tailOf = (lines: string[]) => ({ lines: lines.length, last: link(lines[lines.length - 1]) });
/** Validate a file whose length was declared elsewhere, one minute after its last record. */
const check = (rows: Row[], changed: Partial<LedgerConfig> = {}) => {
  const lines = write(rows);
  return checkLedger(lines, {
    reserved: [RESERVE],
    now: Math.max(...rows.map((item) => item.recordedAt as number)) + 60_000,
    protocol: PROTOCOL,
    plan,
    tail: tailOf(lines),
    ...changed,
  });
};
const codes = (rows: Row[], changed: Partial<LedgerConfig> = {}) =>
  check(rows, changed).map((p) => `${p.line}:${p.code}`);
const details = (rows: Row[], changed: Partial<LedgerConfig> = {}) => check(rows, changed).map((p) => p.detail);
const swap = (rows: Row[], test: (item: Row) => boolean, rest: Row) =>
  rows.map((item) => (test(item) ? { ...item, ...rest } : item));

/** One purchase in hour 0 and its sale in hour 2 by one hourly-book session, and a skipped offer in hour 3. */
const at = (hour: number, ms = 0) => LAUNCH + hour * HOUR + ms;
const inOrder = (rows: Row[]) => rows.toSorted((a, b) => (a.recordedAt as number) - (b.recordedAt as number));
/** The book of its hour, the offer and its outcome. */
const trade = (name: string, hour: number, rest: Row, outcome: Row): Row[] => [
  { ...book, block: 100 + hour, at: at(hour, 10), recordedAt: at(hour, 10) },
  {
    ...{ ...offer, liquidity: 'hourly', offer: name, block: 100 + hour },
    ...{ at: at(hour, 20), recordedAt: at(hour, 20), ...rest },
  },
  { ...receipt({ ...simulated, ...outcome }), offer: name, at: at(hour, 90_000), recordedAt: at(hour, 90_000) },
];
const SOLD = (13n * ONE) / 10n;
const GAIN = SOLD - ONE - 2n * CHARGE;
const traded = (() => {
  const counts = ticks('s1', LAUNCH, { 0: 1, 2: 1, 3: 1 });
  return [
    freeze,
    start,
    ...trade('buy', 0, {}, {}),
    ...counts.slice(0, 2),
    ...trade('sell', 2, { side: 'sale', input: '900', output: '2', minimum: '1' }, { output: SOLD.toString() }),
    counts[2],
    ...trade('skipped', 3, { decision: 'skip', reason: 'confirm' }, {}),
    ...counts.slice(3),
    score('s1', LAUNCH, 'hourly', GAIN.toString()),
    score('s1', LAUNCH, 'persistent'),
  ];
})();
const last = traded.length;

describe('scores', () => {
  it('are accepted when they equal the receipts of taken offers', () => {
    expect(codes(traded)).toEqual([]);
    expect(GAIN).toBe(99_958_774_820_585_348n);
  });

  it('are rejected when they do not', () => {
    const off = swap(traded, (item) => item.kind === 'score' && item.liquidity === 'hourly', {
      challenger: (GAIN + 1n).toString(),
    });
    expect(codes(off)).toEqual([`${last - 1}:mismatch`]);
    // The verifier's case: 45 XOR for a start without a single offer.
    const free = [freeze, ...quiet('s1', LAUNCH)];
    expect(codes(free)).toEqual([]);
    expect(details(swap(free, (item) => item.liquidity === 'hourly', { challenger: (45n * ONE).toString() }))).toEqual([
      'Score of the challenger differs from its receipts',
    ]);
    expect(details(swap(free, (item) => item.liquidity === 'persistent', { comparator: '-1' }))).toEqual([
      'Score of the comparator differs from its receipts',
    ]);
  });

  it('ignore skipped offers and other settlement models', () => {
    const extra = {
      ...receipt({ branch: 'simulated', model: 'one-hour', status: 'missed', output: '0' }),
      offer: 'buy',
    };
    const rows: Row[] = [
      ...traded.slice(0, 5),
      { ...extra, at: at(0, 90_001), recordedAt: at(0, 90_001) },
      ...traded.slice(5),
    ];
    expect(codes(rows)).toEqual([]);
    // The taken offer needs an outcome under the plan's own model.
    expect(
      details(swap(traded, (item) => item.kind === 'receipt' && item.offer === 'buy', { model: 'other' }))
    ).toContain('Offer buy has no outcome');
  });

  it('need every hour, every counted offer, the planned sessions and the horizon', () => {
    const rows = (test: (item: Row) => boolean) => details(traded.filter((item) => !test(item)));
    expect(rows((item) => item.kind === 'tick' && item.hour === 7)).toContain('No hourly count for hour 7');
    expect(details(swap(traded, (item) => item.hour === 0, { eligible: 2 }))).toContain(
      'Hour 0 has a different number of offers than counted'
    );
    expect(details(swap(traded, (item) => item.kind === 'score', { sessions: 179 }))).toContain(
      'Different number of sessions than planned'
    );
    const early = { at: LAUNCH + SPAN + ORDER_LIFE - 1 };
    expect(details(swap(traded, (item) => item.kind === 'score', early))).toContain('Scored before the horizon');
  });

  it('expose impossible wallets', () => {
    expect(details(swap(traded, (item) => item.offer === 'sell' && item.kind === 'offer', { input: '901' }))).toContain(
      'The session sells DAI that it does not hold yet'
    );
    expect(
      details(swap(traded, (item) => item.kind === 'receipt' && item.offer === 'buy', { output: '799' }))
    ).toContain('The output does not fit the outcome and the signed minimum');
    // The gain test rests on the worst loss, so a larger one is a problem of the study.
    expect(details(traded, { plan: { ...plan, worstLoss: 1n } })).toEqual([]);
    const unsold = traded.filter((item) => item.offer !== 'sell').map((item) => ({ ...item }));
    const loss = (-ONE - CHARGE).toString();
    const rows = swap(
      swap(unsold, (item) => item.hour === 2, { eligible: 0 }),
      (item) => item.liquidity === 'hourly' && item.kind === 'score',
      { challenger: loss }
    );
    expect(codes(rows)).toEqual([]);
    expect(details(rows, { plan: { ...plan, worstLoss: ONE } })).toEqual(['A session lost more than the worst loss']);
  });
});

describe('scheduled starts', () => {
  const second = LAUNCH + SPAN;
  const done = [freeze, ...quiet('s1', LAUNCH).slice(0, -2)];
  const scores = quiet('s1', LAUNCH).slice(-2);
  const two = [...done, launch('s2', second), ...scores, ...ticks('s2', second), ...quiet('s2', second).slice(-2)];

  it('are accepted when all are scored', () => {
    expect(codes(two)).toEqual([]);
    expect(codes([...two, close(two.length + 1, 2)], { tail: undefined })).toEqual([]);
  });

  it('must all be present', () => {
    // The first start is left out and the second one kept.
    const only = [freeze, ...quiet('s2', second)];
    expect(details(only)).toContain('Scheduled start 1 is absent or late');
    // The second start never appears.
    expect(details([freeze, ...quiet('s1', LAUNCH)], { now: second + HOUR })).toEqual(['Scheduled start 2 is absent']);
    expect(details([freeze], { now: LAUNCH + HOUR })).toEqual(['Scheduled start 1 is absent']);
    expect(details([freeze, launch('s1', LAUNCH - HOUR)])).toContain('Launch before its schedule');
    expect(details([freeze, launch('s1', LAUNCH + HOUR)])).toContain('Scheduled start 1 is absent or late');
    expect(details([freeze, start], { plan: { ...plan, launches: 0 } })).toContain('More starts than planned');
  });

  it('must be scored in both books', () => {
    const due = { now: LAUNCH + SPAN + ORDER_LIFE + SCORE_DUE, plan: { ...plan, launches: 1 } };
    expect(details([freeze, ...quiet('s1', LAUNCH)], due)).toEqual([]);
    expect(details([freeze, ...quiet('s1', LAUNCH).slice(0, -1)], due)).toEqual([
      'Start s1 is neither scored nor void',
    ]);
    expect(details(done, due)).toEqual(['Start s1 is neither scored nor void']);
    expect(details(done, { ...due, now: due.now - 1 })).toEqual([]);
    // A later start cannot be scored while an earlier one is open.
    expect(details(two.filter((item) => !(item.start === 's1' && item.kind === 'score')))).toContain(
      'Start s1 is neither scored nor void'
    );
  });

  it('may be void only for a recorded gap or the end of the study', () => {
    const voided = (reason: string, time = LAUNCH + SPAN) => row('void', time, { start: 's1', reason });
    const gap = (missed: number) => [freeze, start, ...ticks('s1', LAUNCH, {}, missed)];
    const alone = { plan: { ...plan, launches: 1 }, now: LAUNCH + 2 * SPAN };
    expect(details([...gap(25), voided('gap')], alone)).toEqual([]);
    expect(details([...gap(24), voided('gap')], alone)).toEqual(['Too few missed hours for a gap']);
    expect(details([...gap(25), ...scores])).toContain('Too many missed hours, the start must be void');
    expect(details([...gap(24), ...scores])).toEqual([]);
    expect(details([freeze, ...quiet('s1', LAUNCH), voided('gap', LAUNCH + SPAN + ORDER_LIFE)])).toContain(
      'Void after a score'
    );
    expect(() => ledgerLine(voided('unlucky'))).toThrow('void.reason');
    // Ending the study voids a running start, never a finished one, and needs the last record.
    const ended = [freeze, start, voided('ended', LAUNCH + HOUR)];
    const end = close(4, 1, 0, 1, LAUNCH + 2 * HOUR);
    expect(details([...ended, end], alone)).toEqual([]);
    expect(details(ended, alone)).toEqual(['An ended study needs its last record']);
    expect(details([...done, voided('ended', LAUNCH + SPAN + ORDER_LIFE)])).toContain(
      'A start that reached its horizon must be scored'
    );
  });

  it('cannot be refused after the fact', () => {
    const refused = launch('s1', LAUNCH, { approved: false });
    expect(codes([freeze, refused])).toEqual([]);
    expect(codes([freeze, { ...refused, recordedAt: LAUNCH + DECISION_DUE }])).toEqual([]);
    expect(details([freeze, { ...refused, recordedAt: LAUNCH + DECISION_DUE + 1 }])).toEqual([
      'Refusal recorded more than 30 seconds after the launch',
    ]);
    // The recorder may refuse at once and for two reasons. Written down late, a start counts as approved.
    expect(codes([freeze, { ...refused, reason: 'recorder' }])).toEqual([]);
    expect(() => ledgerLine({ ...refused, reason: 'unlucky' })).toThrow('start.reason');
    expect(details([freeze, launch('s1', LAUNCH, { reason: 'runtime' })])).toEqual([
      'Only the rule can approve a start',
    ]);
    expect(codes([freeze, { ...start, recordedAt: LAUNCH + 3 * HOUR }])).toEqual([]);
  });

  it('need 502 closes of history', () => {
    for (const hours of [2, 501, 503])
      expect(details([freeze, launch('s1', LAUNCH, { historyFrom: LAUNCH - hours * HOUR })])).toContain(
        'History must begin 502 hours before the launch'
      );
  });
});

/** Finding 27 of the second verification, both attacks as they were found, and what keeps a lost start in the test. */
describe('attempts to improve a result', () => {
  const [second, third] = [LAUNCH + SPAN, LAUNCH + 2 * SPAN];
  const three = { ...plan, launches: 3 };
  const giveUp = (reason: string, time: number) => row('void', time, { start: 's2', reason });
  const finishFile = (rows: Row[], scored: number) => [
    ...rows,
    close(rows.length + 1, 3, scored, 3 - scored, third + 2 * SPAN),
  ];

  it('cannot give a start up halfway and go on', () => {
    const half = second + 100 * HOUR;
    const rows = finishFile(
      inOrder([
        ...[freeze, ...quiet('s1', LAUNCH), launch('s2', second), ...ticks('s2', second).slice(0, 100)],
        ...[giveUp('ended', half), ...quiet('s3', third)],
      ]),
      2
    );
    const found = check(rows, { plan: three });
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found.map((p) => p.detail))).toEqual(
      new Set(['Only the last record may follow a start that ended with the study'])
    );
    // The first record after the start was given up is already refused.
    expect(found[0].line).toBe(rows.findIndex((item) => item.kind === 'void') + 2);
    // Without the third start the study really ends there, and the given-up start belongs to no look.
    const real = inOrder([
      ...[freeze, ...quiet('s1', LAUNCH), launch('s2', second), ...ticks('s2', second).slice(0, 100)],
      giveUp('ended', half),
    ]);
    const lines = write([...real, close(real.length + 1, 2, 1, 1, half + 1)]);
    const config = { reserved: [RESERVE], now: third, protocol: PROTOCOL, plan: three };
    expect(checkLedger(lines, config)).toEqual([]);
    expect(studyStreams(lines, config).map((s) => s.values)).toEqual([[0], [0], [0], [0]]);
  });

  it('keep a start that was lost to a gap in both tests', () => {
    const rows = finishFile(
      inOrder([
        ...[freeze, ...quiet('s1', LAUNCH), launch('s2', second), ...ticks('s2', second, {}, 236)],
        ...[giveUp('gap', second + SPAN), ...quiet('s3', third)],
      ]),
      2
    );
    const lines = write(rows),
      config = { reserved: [RESERVE], now: third + 3 * SPAN, protocol: PROTOCOL, plan: three };
    expect(checkLedger(lines, config)).toEqual([]);
    const streams = studyStreams(lines, config);
    expect(streams.map((s) => s.name)).toEqual([
      'hourly/comparator',
      'hourly/cash',
      'persistent/comparator',
      'persistent/cash',
    ]);
    for (const s of streams) expect(s.values).toEqual([0, null, 0]);
    const design = { worstLoss: 3n * ONE, worthwhile: ONE / 30n, gainCap: ONE / 4n, alpha: 0.05, horizon: 50 };
    expect(verdict(streams, design)).toBe('continue');
    // Not even perfect starts can still confirm a gain.
    const perfect = streams.map((s) => ({ ...s, values: [...s.values, ...Array<number>(20).fill(3)] }));
    expect(verdict(perfect, design)).toBe('continue');
  });

  it('cannot write a purchase down after its sale is known', () => {
    const trades = [
      ...trade('buy', 5, {}, {}),
      ...trade('sell', 200, { side: 'sale', input: '900', output: '2', minimum: '1' }, { output: SOLD.toString() }),
    ];
    const rows = inOrder([
      ...[freeze, start, ...ticks('s1', LAUNCH, { 5: 1, 200: 1 })],
      ...trades.map((item) => (item.kind === 'book' ? item : { ...item, recordedAt: at(201) })),
      score('s1', LAUNCH, 'hourly', GAIN.toString()),
      score('s1', LAUNCH, 'persistent'),
    ]);
    const first = 1 + rows.findIndex((item) => item.kind === 'offer');
    expect(codes(rows)).toEqual([
      ...[`${first}:late`, `${first + 1}:late`],
      ...[`${first + 2}:late`, `${first + 3}:late`],
    ]);
  });

  it('have 30 seconds for each decision and an hour for each count', () => {
    const wait = (ms: number) => ({ ...offer, recordedAt: LAUNCH + 20 + ms });
    expect(codes([freeze, start, book, wait(DECISION_DUE)])).toEqual([]);
    expect(codes([freeze, start, book, wait(DECISION_DUE + 1)])).toEqual(['4:late']);
    const halt = stop({ unresolved: false, blockedBots: 0 });
    const due = (halt.at as number) + DECISION_DUE;
    expect(codes([freeze, start, { ...halt, recordedAt: due }])).toEqual([]);
    expect(codes([freeze, start, { ...halt, recordedAt: due + 1 }])).toEqual(['3:late']);
    // A quick outcome does not excuse a slow record.
    const settled = { ...receipt(simulated), at: LAUNCH + 5_000, recordedAt: LAUNCH + 6_000 };
    const paper = { ...offer, liquidity: 'hourly' };
    expect(codes([freeze, start, book, { ...paper, recordedAt: LAUNCH + 4_999 }, settled])).toEqual([]);
    expect(codes([freeze, start, book, { ...paper, recordedAt: LAUNCH + 5_000 }, settled])).toEqual(['5:late']);
    // An hour that is counted late can only be a missed one.
    const tick = row('tick', LAUNCH + HOUR, { start: 's1', hour: 0, eligible: 0, missedBlocks: 0 });
    const end = LAUNCH + HOUR - 1;
    expect(codes([freeze, start, { ...tick, recordedAt: end + COUNT_DUE }])).toEqual([]);
    expect(codes([freeze, start, { ...tick, recordedAt: end + COUNT_DUE + 1 }])).toEqual(['3:late']);
    expect(codes([freeze, start, { ...tick, at: at(9), recordedAt: at(9) }])).toEqual(['3:late']);
    expect(codes([freeze, start, { ...tick, recordedAt: at(9), missedBlocks: 600 }])).toEqual([]);
  });

  it('cannot use a file with problems', () => {
    const lines = write([freeze, start]);
    const config = { reserved: [RESERVE], now: LAUNCH + 1, protocol: PROTOCOL, plan };
    expect(() => studyStreams(lines, config)).toThrow('without problems');
    expect(studyStreams(lines, { ...config, tail: tailOf(lines) }).every((s) => !s.values.length)).toBe(true);
  });

  it('give the verdict the exact scores', () => {
    const lines = write(traded);
    const config = {
      reserved: [RESERVE],
      now: LAUNCH + SPAN + ORDER_LIFE,
      protocol: PROTOCOL,
      plan,
      tail: tailOf(lines),
    };
    const values = studyStreams(lines, config).map((s) => s.values);
    expect(values[0][0]).toBeCloseTo(0.0999587748 / 180, 12);
    expect(values.slice(1)).toEqual([values[0], [0], [0]]);
  });
});

/** Finding 42 of the third verification: four faults that a file with true times shows by itself. */
describe('times that cannot be', () => {
  const PROCEEDS = 2n * ONE;
  /** One lot of 1 XOR sold for 2 XOR: hours of the purchase, the sale, the sale's book and the two outcomes. */
  const lot = (
    { buy = 5, sale = 205, quoted = sale, bought = buy, sold = sale },
    changes: Record<string, Row> = {}
  ) => {
    const change = (item: Row) => ({ ...item, ...changes[`${item.kind} ${item.offer ?? item.block}`] });
    const terms = { side: 'sale', input: '900', output: PROCEEDS.toString(), minimum: PROCEEDS.toString() };
    const outcome = (hour: number) => ({ at: at(hour, 90_000), recordedAt: at(hour, 90_000) });
    const purchase = trade('buy', buy, {}, {}),
      disposal = trade('sale', sale, { ...terms, block: 100 + quoted }, { output: PROCEEDS.toString() });
    return inOrder(
      [
        ...[freeze, start, ...purchase.slice(0, 2), { ...purchase[2], ...outcome(bought) }],
        ...[...disposal.slice(0, 2), { ...disposal[2], ...outcome(sold) }],
        ...(quoted === sale ? [] : trade('unused', quoted, {}, {}).slice(0, 1)),
        ...ticks('s1', LAUNCH, { [buy]: 1, [sale]: 1 }),
        score('s1', LAUNCH, 'hourly', (PROCEEDS - ONE - 2n * CHARGE).toString()),
        score('s1', LAUNCH, 'persistent'),
      ].map(change)
    );
  };
  const alone = { plan: { ...plan, launches: 1 } };
  const found = (rows: Row[]) => details(rows, alone);

  it('are absent from a lot that was quoted and settled in its hours', () => {
    expect(found(lot({}))).toEqual([]);
  });

  it('include a quote on an old book', () => {
    const old = 'Offer quoted on a book older than 30 seconds';
    expect(found(lot({ quoted: 100 }))).toEqual([old]);
    const wait = (ms: number) => {
      const time = { at: at(205, 10 + ms), recordedAt: at(205, 10 + ms) };
      return found(lot({}, { 'offer sale': time }));
    };
    expect(wait(DECISION_DUE)).toEqual([]);
    expect(wait(DECISION_DUE + 1)).toEqual([old]);
    // Real orders and skipped offers as well.
    const slow = { at: LAUNCH + 11 + DECISION_DUE, recordedAt: LAUNCH + 11 + DECISION_DUE };
    expect(details([freeze, start, book, { ...offer, ...slow }])).toEqual([old]);
    expect(details([freeze, start, book, { ...offer, ...slow, decision: 'skip', reason: 'confirm' }])).toEqual([old]);
  });

  it('include an old book that is recorded again when it is final', () => {
    const final = { ...book, phase: 'finalized', at: at(1), recordedAt: at(1) };
    const order = { ...offer, at: at(1, 20), recordedAt: at(1, 20) };
    expect(details([freeze, start, book, final])).toEqual([]);
    expect(details([freeze, start, book, final, order])).toEqual(['Offer quoted on a book older than 30 seconds']);
    // Without an earlier record it is the first sight of that block.
    expect(details([freeze, start, final, order])).toEqual([]);
  });

  it('include an outcome after the end of the order life', () => {
    const late = 'Outcome after the end of the order life';
    expect(found(lot({ sale: 10, sold: 300 }))).toEqual([late]);
    const settled = (ms: number, rest: Row = {}) => {
      const time = { at: LAUNCH + 20 + ms, recordedAt: LAUNCH + 20 + ms };
      return details([
        freeze,
        start,
        book,
        { ...offer, liquidity: 'hourly', ...rest },
        receipt({ ...simulated, ...time }),
      ]);
    };
    expect(settled(ORDER_LIFE)).toEqual([]);
    expect(settled(ORDER_LIFE + 1)).toEqual([late]);
    expect(settled(ORDER_LIFE + 1, { decision: 'skip', reason: 'confirm' })).toEqual([late]);
    // The archived rule fills after an hour. It is reported apart and never makes a score.
    const hour = { ...simulated, model: 'one-hour', at: LAUNCH + 20 + HOUR, recordedAt: LAUNCH + 20 + HOUR };
    expect(details([freeze, start, book, { ...offer, liquidity: 'hourly' }, receipt(hour)])).toEqual([]);
  });

  it('include a sale before the purchase is settled', () => {
    const early = 'The session sells DAI that it does not hold yet';
    expect(found(lot({ sale: 6, bought: 7, sold: 8 }))).toContain(early);
    // The same fault within a minute: the purchase is filled at one time, written down at another, and then sold.
    const sold = (filled: number, written: number, offered: number, noted = offered) =>
      details([
        ...[freeze, start, book, { ...offer, liquidity: 'hourly' }],
        ...inOrder([
          { ...book, block: 101, at: at(0, 50_000), recordedAt: at(0, 50_000) },
          { ...receipt(simulated), at: at(0, filled), recordedAt: at(0, written) },
          {
            ...{ ...offer, liquidity: 'hourly', offer: 'sale', side: 'sale', block: 101, input: '900' },
            ...{ at: at(0, offered), recordedAt: at(0, noted) },
          },
        ]),
      ]);
    expect(sold(60_000, 60_000, 60_000)).toEqual([]);
    expect(sold(60_001, 60_001, 60_000, 60_002)).toEqual([early]);
    // A session cannot act on an outcome that is not in the file yet.
    expect(sold(60_000, 60_002, 60_001)).toEqual([early]);
  });

  it('allow another try for DAI that a failed sale gave back, and no second sale before that', () => {
    const terms = { side: 'sale', input: '900', output: '2', minimum: '1' };
    const [quote, first, failed] = trade('first', 2, terms, { status: 'missed', output: '0' });
    const again = (ms: number) => ({ ...first, offer: 'again', at: at(2, ms), recordedAt: at(2, ms) });
    const base = [freeze, start, ...trade('buy', 0, {}, {}), quote, first];
    const outcome = { ...failed, at: at(2, 25_000), recordedAt: at(2, 25_000) };
    expect(details([...base, outcome, again(25_001)])).toEqual([]);
    expect(details([...base, again(24_000)])).toEqual(['The session sells DAI that it does not hold yet']);
    // Another session or book cannot lend its DAI.
    const other = { ...first, offer: 'other' };
    for (const rest of [{ session: 'w2' }, { liquidity: 'persistent' }, { arm: 'comparator' }])
      expect(details([...base.slice(0, -1), { ...other, ...rest }])).toEqual([
        'The session sells DAI that it does not hold yet',
      ]);
    // Nothing is sold by an offer that was skipped.
    expect(details([freeze, start, quote, { ...first, decision: 'skip', reason: 'rule' }])).toEqual([]);
  });

  it('include an end that was written down when the result was known', () => {
    const second = LAUNCH + SPAN,
      time = second + SPAN - HOUR;
    const file = (recordedAt: number) => {
      const rows = inOrder([
        ...[freeze, ...quiet('s1', LAUNCH), launch('s2', second), ...ticks('s2', second)],
        row('void', time, { start: 's2', reason: 'ended', recordedAt }),
      ]);
      return details([...rows, close(rows.length + 1, 2, 1, 1, Math.max(recordedAt, second + SPAN))]);
    };
    const late = ['A start that reached its horizon must be scored'];
    expect(file(time + 30 * HOUR)).toEqual(late);
    expect(file(second + SPAN + ORDER_LIFE)).toEqual(late);
    expect(file(second + SPAN + ORDER_LIFE - 1)).toEqual([]);
  });
});

describe('the end of the file', () => {
  const rows = [freeze, ...quiet('s1', LAUNCH)];
  const lines = write(rows);
  const config = { reserved: [RESERVE], now: LAUNCH + SPAN + HOUR, protocol: PROTOCOL, plan: { ...plan, launches: 1 } };

  it('is known from a declared length or a last record', () => {
    expect(checkLedger(lines, { ...config, tail: tailOf(lines) })).toEqual([]);
    expect(checkLedger(lines, config)).toMatchObject([{ code: 'tail' }]);
    const closed = write([...rows, close(rows.length + 1, 1)]);
    expect(checkLedger(closed, { ...config, now: LAUNCH + 3 * SPAN })).toEqual([]);
  });

  it('cannot be cut off unnoticed', () => {
    // Cut after a complete start, where the hash chain alone sees nothing.
    const cut = lines.slice(0, -2);
    expect(checkLedger(cut, { ...config, tail: tailOf(lines) })).toMatchObject([{ code: 'tail' }]);
    expect(checkLedger([], { ...config, tail: tailOf(lines) }).map((p) => p.code)).toContain('tail');
    const closed = write([...rows, close(rows.length + 1, 1)]);
    expect(checkLedger(closed.slice(0, -1), config).map((p) => p.code)).toContain('tail');
  });

  it('has matching counts and nothing behind it', () => {
    const late = { ...config, now: LAUNCH + 3 * SPAN };
    const wrong = (item: Row) => checkLedger(write([...rows, item]), late).map((p) => p.detail);
    expect(wrong(close(rows.length, 1))).toEqual(['Different number of records']);
    expect(wrong(close(rows.length + 1, 2))).toEqual(['Different number of starts']);
    const more = write([
      ...rows,
      close(rows.length + 2, 1),
      { ...book, ...{ at: LAUNCH + 2 * SPAN + HOUR }, recordedAt: LAUNCH + 2 * SPAN + HOUR },
    ]);
    expect(checkLedger(more, late).map((p) => p.detail)).toContain('Record after the study was closed');
  });
});

describe('configuration', () => {
  it('must cover the reserve and hold a plan', () => {
    expect(codes([freeze], { reserved: [] })).toEqual(['0:config']);
    expect(codes([freeze], { reserved: [{ ...RESERVE, to: RESERVE.to - 1 }] })).toEqual(['0:config']);
    expect(codes([freeze], { reserved: [{ from: 2, to: 1, label: 'x' }, RESERVE] })).toEqual(['0:config']);
    expect(codes([freeze], { plan: undefined })).toEqual(['0:config']);
    expect(codes([freeze], { plan: { ...plan, firstLaunch: LAUNCH + 1 } })).toEqual(['0:config']);
    expect(codes([freeze], { plan: { ...plan, worstLoss: 0n } })).toEqual(['0:config']);
  });

  it('protects the reserve even if it is left out', () => {
    const inside = { ...book, at: RESERVE.to - HOUR, recordedAt: RESERVE.to - HOUR };
    expect(codes([freeze, inside], { reserved: [] })).toEqual(['0:config', '2:reserved']);
  });
});

describe('time', () => {
  it('rejects anything observed inside a reserved interval, at both ends', () => {
    const observed = (time: number) => codes([freeze, { ...book, at: time, recordedAt: time }]);
    const early = { ...freeze, at: RESERVE.from - HOUR, recordedAt: RESERVE.from - HOUR };
    expect(codes([early, { ...book, at: RESERVE.from, recordedAt: RESERVE.from }])).toEqual(['2:reserved']);
    expect(observed(RESERVE.to)).toEqual(['2:reserved']);
    expect(observed(RESERVE.to + 1)).toEqual([]);
    expect(codes([freeze, { ...book, at: RESERVE.to, recordedAt: LAUNCH }])).toEqual(['2:reserved']);
    // A further interval of a sibling trial.
    const sibling = { from: LAUNCH, to: LAUNCH + HOUR, label: 'sibling' };
    expect(details([freeze, book], { reserved: [RESERVE, sibling] })).toEqual(['Observation inside sibling']);
  });

  it('rejects a start whose history touches a reserved interval', () => {
    const sooner = LAUNCH - HOUR;
    expect(codes([freeze, start])).toEqual([]);
    expect(codes([freeze, launch('s1', sooner)], { plan: { ...plan, firstLaunch: sooner } })).toEqual(['2:reserved']);
  });

  it('rejects future times and records out of order', () => {
    expect(codes([freeze, start, book], { now: LAUNCH + 9 })).toEqual(['3:future']);
    expect(codes([freeze, start, { ...book, at: LAUNCH + 11 }])).toEqual(['3:future']);
    expect(codes([freeze, start, book, { ...book, block: 99, recordedAt: LAUNCH + 9, at: LAUNCH }])).toEqual([
      '4:order',
    ]);
  });

  it('requires a matching protocol before the first observation', () => {
    expect(codes([start])).toEqual(['1:freeze']);
    expect(codes([freeze], { protocol: 'cd'.repeat(32) })).toEqual(['1:freeze']);
    expect(codes([freeze, { ...freeze }])).toEqual(['2:freeze']);
    const late = { ...freeze, at: LAUNCH, recordedAt: LAUNCH + 15 };
    expect(codes([late, { ...book, recordedAt: LAUNCH + 16 }])).toEqual(['2:freeze']);
  });
});

describe('prerequisites', () => {
  it('ties an offer to an approved start, a book and a reason', () => {
    expect(codes([freeze, start, book, offer])).toEqual([]);
    expect(codes([freeze, book, offer])).toEqual(['3:missing']);
    expect(codes([freeze, start, offer])).toEqual(['3:missing']);
    expect(codes([freeze, { ...start, approved: false }, book, offer])).toEqual(['4:missing']);
    expect(codes([freeze, start, book, { ...offer, decision: 'skip' }])).toEqual(['4:missing']);
    expect(codes([freeze, start, book, { ...offer, minimum: '901' }])).toEqual(['4:missing']);
    expect(codes([freeze, start, book, offer, offer])).toEqual(['5:duplicate']);
  });

  it('follows a real order step by step', () => {
    const base = [freeze, start, book, offer];
    expect(codes([...base, step('signed', 40, 100)])).toEqual(['5:missing']);
    expect(codes([...base, step('prepared', 30), step('signed', 40)])).toEqual(['6:missing']);
    expect(codes([...base, ...sent, step('included', 6_000, 163)])).toEqual([]);
    expect(codes([...base, ...sent, step('included', 6_000, 164)])).toEqual(['9:order']);
    expect(codes([...base, step('prepared', 30), step('signed', 40, 100), step('refused', 45)])).toEqual([]);
    expect(codes([...base, receipt()])).toEqual(['5:missing']);
    expect(codes([...base, ...sent, step('included', 6_000, 101), step('finalized', 20_000), receipt()])).toEqual([]);
    expect(codes([...base.slice(0, 3), { ...offer, liquidity: 'hourly' }, step('prepared', 30)])).toEqual(['5:branch']);
  });

  it('accepts an expiry only after a complete read of its era', () => {
    const base = [freeze, start, book, offer, ...sent];
    expect(codes([...base, step('expired', 400_000, 164, 63)])).toEqual([]);
    expect(codes([...base, step('expired', 400_000, 163, 63)])).toEqual(['9:order']);
    expect(codes([...base, step('expired', 400_000, 170, 62)])).toEqual(['9:missing']);
    expect(codes([...base, step('expired', 400_000, 170)])).toEqual(['9:missing']);
    // A charge on an expired order would be a finding, so the ledger must be able to hold it.
    expect(codes([...base, step('expired', 400_000, 170, 63), receipt({ status: 'expired', output: '0' })])).toEqual(
      []
    );
  });

  it('records why a session stopped and what it blocks', () => {
    const base = [freeze, start, book, offer, ...sent];
    expect(codes([...base, stop()])).toEqual([]);
    expect(codes([...base, stop({ unresolved: false })])).toEqual(['9:branch']);
    expect(() => ledgerLine(stop({ cause: 'attention' }))).toThrow('stop.cause');
  });

  it('allows no offer in an hour that was not recorded', () => {
    const tick = row('tick', LAUNCH + HOUR, { start: 's1', hour: 0, eligible: 1, missedBlocks: 60 });
    expect(codes([freeze, start, tick])).toEqual(['3:branch']);
    expect(codes([freeze, start, { ...tick, missedBlocks: 59 }])).toEqual([]);
  });
});

describe('observed and simulated outcomes', () => {
  const skipped = { ...offer, liquidity: 'hourly', decision: 'skip', reason: 'confirm' };

  it('stay apart', () => {
    const base = [freeze, start, book];
    expect(codes([...base, skipped, receipt(simulated)])).toEqual([]);
    expect(codes([...base, skipped, receipt(simulated), receipt({ ...simulated, model: 'hour' })])).toEqual([]);
    expect(codes([...base, skipped, receipt(simulated), receipt(simulated)])).toEqual(['6:duplicate']);
    expect(codes([...base, skipped, receipt({ branch: 'simulated' })])).toEqual(['5:branch']);
    expect(codes([...base, { ...skipped, liquidity: 'live' }, step('prepared', 30)])).toEqual(['5:branch']);
    expect(codes([...base, offer, receipt({ model: 'life-414' })])).toEqual(['5:branch', '5:missing']);
  });
});

describe('integrity and privacy', () => {
  it('detects an edited, removed or malformed line', () => {
    const lines = write([freeze, start, book, offer]);
    const config = { reserved: [RESERVE], now: LAUNCH + 60_000, protocol: PROTOCOL, plan, tail: tailOf(lines) };
    const edited = [...lines];
    edited[2] = edited[2].replace('"x":"5"', '"x":"6"');
    expect(checkLedger(edited, config)).toMatchObject([{ line: 4, code: 'chain' }]);
    const removed = lines.filter((_, i) => i !== 2);
    expect(checkLedger(removed, config).map((p) => p.code)).toEqual(['chain', 'missing', 'tail']);
    expect(checkLedger(['{'], config)[0]).toMatchObject({ line: 1, code: 'syntax' });
    expect(checkLedger(['[]'], config)[0]).toMatchObject({ line: 1, code: 'shape' });
    expect(JSON.parse(lines[0]).previous).toBe(FIRST_LINK);
  });

  it('has no place for an address, a hash or free text', () => {
    const address = 'cnTestAddressTestAddressTestAddressTestAddressTest';
    expect(() => ledgerLine({ ...offer, account: address })).toThrow('Unknown field');
    expect(() => ledgerLine({ ...offer, session: address })).toThrow('offer.session');
    expect(() => ledgerLine({ ...offer, offer: `0x${'a'.repeat(64)}` })).toThrow('offer.offer');
    expect(() => ledgerLine({ ...start, reason: 'Paused, see mail' })).toThrow('start.reason');
    expect(() => ledgerLine({ kind: 'toString', at: 1, recordedAt: 1 })).toThrow('Unknown kind');
    // The message names the field and never repeats its value.
    const line = JSON.stringify({ ...offer, session: address, previous: FIRST_LINK });
    const [problem] = checkLedger([line], { reserved: [RESERVE], now: LAUNCH + HOUR, protocol: PROTOCOL, plan });
    expect(problem.detail).toContain('offer.session');
    expect(problem.detail).not.toContain(address);
  });

  it('keeps amounts as integers in base units', () => {
    for (const x of [5, '5.0', '-5', '05', '1e3']) expect(() => ledgerLine({ ...book, x })).toThrow('book.x');
  });
});
