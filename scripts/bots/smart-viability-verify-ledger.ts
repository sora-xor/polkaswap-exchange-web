/**
 * Independent verification: what the ledger validator of the prospective study accepts and rejects.
 *
 *   node --import ./scripts/bots/smart-viability-guard.mjs --import tsx scripts/bots/smart-viability-verify-ledger.ts
 *
 * Every record is synthetic. No file is read. The first pass found seven attacks that the validator accepted. They
 * are kept here with the same records and now act as regression cases. So do the two attacks of the second pass and the
 * four of the third, in which the file itself, with true times, shows the fault.
 */
import { pathToFileURL } from 'node:url';
import {
  HOUR,
  HOURS,
  ORDER_LIFE,
  checkLedger,
  ledgerLine,
  link,
  studyStreams,
  type Interval,
  type LedgerConfig,
} from './smart-prospect-ledger';

type Row = Record<string, unknown>;
const PROTOCOL = 'cd'.repeat(32);
/** The interval the study must not touch, with both ends reserved. */
const RESERVED = { from: Date.UTC(2026, 11, 16, 6, 0, 0, 1), to: Date.UTC(2027, 0, 14, 16), label: 'reserve' };
const CLEAN = RESERVED.to + 503 * HOUR;
const SPAN = HOURS * HOUR;

const row = (kind: string, at: number, rest: Row = {}): Row => ({ kind, at, recordedAt: at, ...rest });
const freeze = row('freeze', RESERVED.to - HOUR, {
  protocol: PROTOCOL,
  comparator: 'nothing',
  challenger: 'reference',
  ideas: 140,
});
const launch = (name: string, at: number, historyFrom = at - 502 * HOUR) =>
  row('start', at, { start: name, historyFrom, approved: true, reason: 'rule' });
/** Hourly counts of a start. `eligible` gives the offers of single hours. */
const quiet = (name: string, at: number, eligible: Record<number, number> = {}) =>
  Array.from({ length: HOURS }, (_, hour) =>
    row('tick', at + (hour + 1) * HOUR - 1, { start: name, hour, eligible: eligible[hour] ?? 0, missedBlocks: 0 })
  );
const score = (name: string, at: number, challenger: string, liquidity = 'hourly') =>
  row('score', at + SPAN + ORDER_LIFE, { start: name, liquidity, sessions: 180, comparator: '0', challenger });

/** Append rows in order and return the lines of the file. */
export function writeLedger(rows: readonly Row[]) {
  const lines: string[] = [];
  for (const item of rows) lines.push(ledgerLine(item, lines[lines.length - 1]));
  return lines;
}

/** The next launch is written down 414 seconds before the scores of the start before it. */
const inOrder = (rows: readonly Row[]) => rows.toSorted((a, b) => (a.recordedAt as number) - (b.recordedAt as number));

export interface Setting {
  reserved?: Interval[];
  /** Scheduled launches of the frozen plan. */
  launches?: number;
  /** The file whose length and last line were declared outside. By default the file itself. */
  declared?: readonly string[];
}

/** Configuration for a validation one minute after the last record of the declared file. */
function configOf(lines: readonly string[], setting: Setting): LedgerConfig {
  const { reserved = [RESERVED], launches = 1, declared = lines } = setting;
  const end = declared.reduce((latest, line) => Math.max(latest, JSON.parse(line).recordedAt), 0);
  return {
    reserved,
    now: end + 60_000,
    protocol: PROTOCOL,
    // Largest loss of a session since the second pass: 3.0804 XOR.
    plan: { firstLaunch: CLEAN, launches, sessions: 180, model: 'era-414', worstLoss: 30_804n * 10n ** 14n },
    ...(declared.length ? { tail: { lines: declared.length, last: link(declared[declared.length - 1]) } } : {}),
  };
}

/** Problem codes for a file. */
export const verdictOf = (lines: readonly string[], setting: Setting = {}) => [
  ...new Set(checkLedger(lines, configOf(lines, setting)).map(({ code, detail }) => `${code}: ${detail}`)),
];

const GAIN = (45n * 10n ** 18n).toString();
/** A whole start without any offer, in which nobody traded. */
const idle = (name: string, at: number) => [
  launch(name, at),
  ...quiet(name, at),
  score(name, at, '0'),
  score(name, at, '0', 'persistent'),
];
const second = CLEAN + SPAN;
const third = CLEAN + 2 * SPAN;
const whole = idle('s1', CLEAN);
const next = idle('s2', second);
const book = (at: number) => row('book', at, { block: 9, phase: 'best', x: '5', t: '7', swaps: 0 });

/** A purchase of hour 5 and its sale of hour 200, all written down in hour 201 and quoted on the book of the launch. */
function decidedLate() {
  const unit = 10n ** 18n;
  const hour = (h: number) => CLEAN + h * HOUR;
  const recordedAt = hour(201);
  const shared = { start: 's1', session: 'w1', arm: 'challenger', liquidity: 'hourly', decision: 'take', recordedAt };
  const outcome = { branch: 'simulated', model: 'era-414', status: 'filled', charge: '0', adverseBps: 0, recordedAt };
  const trades = [
    row('offer', hour(5) + 9, {
      ...{ ...shared, offer: 'buy', side: 'buy', block: 9, reason: 'none' },
      ...{ input: unit.toString(), output: '900', minimum: '890' },
    }),
    row('receipt', hour(5) + 99, { ...outcome, offer: 'buy', output: '900' }),
    row('offer', hour(200) + 9, {
      ...{ ...shared, offer: 'sale', side: 'sale', block: 9, reason: 'none' },
      ...{ input: '900', output: (2n * unit).toString(), minimum: '1' },
    }),
    row('receipt', hour(200) + 99, { ...outcome, offer: 'sale', output: (2n * unit).toString() }),
  ];
  const counts = quiet('s1', CLEAN, { 5: 1, 200: 1 });
  return [
    ...[freeze, launch('s1', CLEAN), book(CLEAN), ...counts.slice(0, 201), ...trades, ...counts.slice(201)],
    ...[score('s1', CLEAN, unit.toString()), score('s1', CLEAN, '0', 'persistent')],
  ];
}

/** Three starts of which the second is given up halfway. For a gap, its hours are recorded as missed. */
function abandoned(reason: 'ended' | 'gap') {
  const half = second + 100 * HOUR,
    missedBlocks = reason === 'gap' ? 600 : 0;
  const rows = inOrder([
    ...[freeze, ...whole, launch('s2', second)],
    ...quiet('s2', second)
      .slice(0, 100)
      .map((tick) => ({ ...tick, missedBlocks })),
    row('void', half, { start: 's2', reason }),
    ...idle('s3', third),
  ]);
  return [...rows, row('close', third + 2 * SPAN, { records: rows.length + 1, starts: 3, scored: 2, voided: 1 })];
}

/** What the tests receive if the second of three starts is lost: one value per start in each of four streams. */
export function lostStart() {
  const lines = writeLedger(abandoned('gap'));
  return studyStreams(lines, configOf(lines, { launches: 3 })).map(({ values }) => values);
}

/** The last start is given up as unfinished, but the line is written 30 hours later, when its result is known. */
function endedLate() {
  const at = second + (HOURS - 1) * HOUR,
    recordedAt = at + 30 * HOUR;
  const rows = inOrder([
    ...[freeze, ...whole, launch('s2', second), ...quiet('s2', second)],
    row('void', at, { start: 's2', reason: 'ended', recordedAt }),
  ]);
  return [...rows, row('close', recordedAt, { records: rows.length + 1, starts: 2, scored: 1, voided: 1 })];
}

interface Trade {
  /** Hours of the purchase, the sale, the book that the sale is quoted on, and the two outcomes. Fractions are fine. */
  buy: number;
  sale: number;
  quoted: number;
  bought: number;
  sold: number;
}
/** One lot of 1 XOR, sold for 2 XOR. Every record is written down when it happens. */
function traded({ buy, sale, quoted, bought, sold }: Trade) {
  const unit = 10n ** 18n,
    at = (hour: number, ms: number) => CLEAN + Math.round(hour * HOUR) + ms;
  const books = new Map([buy, quoted, sale].map((hour, i) => [hour, i + 1]));
  const offer = (name: string, hour: number, block: number, input: string, output: string) =>
    row('offer', at(hour, 9), {
      ...{ start: 's1', session: 'w1', arm: 'challenger', liquidity: 'hourly', decision: 'take', reason: 'none' },
      ...{ offer: name, side: name, block, input, output, minimum: output },
    });
  const receipt = (name: string, hour: number, output: string) =>
    row('receipt', at(hour, 99), {
      ...{ branch: 'simulated', model: 'era-414', status: 'filled', charge: '0', adverseBps: 0, offer: name, output },
    });
  const eligible: Record<number, number> = {};
  for (const hour of [buy, sale].map(Math.floor)) eligible[hour] = (eligible[hour] ?? 0) + 1;
  return inOrder([
    ...[freeze, launch('s1', CLEAN)],
    ...[...books].map(([hour, block]) => row('book', at(hour, 5), { block, phase: 'best', x: '5', t: '7', swaps: 0 })),
    offer('buy', buy, books.get(buy)!, `${unit}`, '900'),
    receipt('buy', bought, '900'),
    offer('sale', sale, books.get(quoted)!, '900', `${2n * unit}`),
    receipt('sale', sold, `${2n * unit}`),
    ...quiet('s1', CLEAN, eligible),
    ...[score('s1', CLEAN, `${unit}`), score('s1', CLEAN, '0', 'persistent')],
  ]);
}

/** Each case with the problems that the validator reports. An empty list means "accepted as evidence". */
export function ledgerCases(): Record<string, string[]> {
  const both = writeLedger(inOrder([freeze, ...whole, ...next]));
  return {
    'control: one quiet start': verdictOf(writeLedger([freeze, ...whole])),
    'control: two quiet starts': verdictOf(both, { launches: 2 }),
    'reserved: book one millisecond into the interval': verdictOf(writeLedger([freeze, book(RESERVED.from)])),
    'reserved: book at its last millisecond': verdictOf(writeLedger([freeze, book(RESERVED.to)])),
    'reserved: book one millisecond after it': verdictOf(writeLedger([freeze, book(RESERVED.to + 1)])),
    'reserved: launch whose history reaches one close into it': verdictOf(
      writeLedger([freeze, launch('s1', CLEAN - HOUR, RESERVED.to)])
    ),
    'reserved: the same observation, with no interval configured': verdictOf(
      writeLedger([{ ...freeze, at: RESERVED.from, recordedAt: RESERVED.from }, book(RESERVED.from + 1)]),
      { reserved: [] }
    ),
    'reserved: launch that declares only two hours of history': verdictOf(
      writeLedger([freeze, launch('s1', RESERVED.to + 3 * HOUR, RESERVED.to + HOUR)])
    ),
    'score: 45 XOR gained by a start without one offer': verdictOf(
      writeLedger([
        ...[freeze, launch('s1', CLEAN), ...quiet('s1', CLEAN)],
        ...[score('s1', CLEAN, GAIN), score('s1', CLEAN, '0', 'persistent')],
      ])
    ),
    'score: only one of the two books': verdictOf(
      writeLedger(inOrder([freeze, launch('s1', CLEAN), ...quiet('s1', CLEAN), score('s1', CLEAN, '0'), ...next])),
      { launches: 2 }
    ),
    'starts: an approved start is never scored': verdictOf(writeLedger([freeze, launch('s1', CLEAN), ...next]), {
      launches: 2,
    }),
    'starts: a scheduled start is left out': verdictOf(writeLedger(inOrder([freeze, ...whole, ...idle('s3', third)])), {
      launches: 3,
    }),
    'chain: last start cut off the end': verdictOf(both.slice(0, 1 + whole.length + 1), {
      launches: 2,
      declared: both,
    }),
    'chain: one line removed from the middle': verdictOf(writeLedger([freeze, ...whole]).filter((_, i) => i !== 5)),
    'second pass: a start is given up halfway and the study goes on': verdictOf(writeLedger(abandoned('ended')), {
      launches: 3,
    }),
    'second pass: a purchase of hour 5 is written down in hour 201, after its sale is known': verdictOf(
      writeLedger(decidedLate())
    ),
    'control: a start is lost to a gap and the study goes on': verdictOf(writeLedger(abandoned('gap')), {
      launches: 3,
    }),
    'control: one lot, quoted and settled in its hours': verdictOf(
      writeLedger(traded({ buy: 5, sale: 205, quoted: 205, bought: 5, sold: 205 }))
    ),
    'third pass: a sale of hour 205 is quoted on the book of hour 100': verdictOf(
      writeLedger(traded({ buy: 5, sale: 205, quoted: 100, bought: 5, sold: 205 }))
    ),
    'third pass: a sale of hour 10 is filled in hour 300, though an order lives 414 seconds': verdictOf(
      writeLedger(traded({ buy: 5, sale: 10, quoted: 10, bought: 5, sold: 300 }))
    ),
    'third pass: DAI is sold an hour before its purchase is filled': verdictOf(
      writeLedger(traded({ buy: 5, sale: 6, quoted: 6, bought: 7, sold: 8 }))
    ),
    'third pass: the same within one order life': verdictOf(
      writeLedger(traded({ buy: 5, sale: 5.05, quoted: 5.05, bought: 5.1, sold: 5.12 }))
    ),
    'third pass: the last start is called unfinished 29 hours after its horizon': verdictOf(writeLedger(endedLate()), {
      launches: 2,
    }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(`${JSON.stringify(ledgerCases(), null, 2)}\n`);
