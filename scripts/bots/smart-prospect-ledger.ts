/**
 * Append-only ledger of a prospective study, one JSON object per line, and its validator.
 *
 * The validator answers one question: may this file be used as evidence? It reports
 *
 * - records with missing prerequisites, times in the future and broken links between lines;
 * - anything observed or used as history inside a reserved interval. Leaving the program's reserve out of the
 *   configuration is itself a problem;
 * - a scheduled start that is absent, or an approved one that is neither scored in both books nor void;
 * - a decision that was written down late, after its outcome was known, or on a book that was already old;
 * - an outcome after the end of the order's life, and a sale of DAI that had not arrived yet;
 * - anything but the end after a start was given up because the study ended, or giving it up after its horizon;
 * - a score that differs from the receipts of its start;
 * - an open file whose length was not declared elsewhere, so that a lost end is noticed.
 *
 * It does not recompute quotes or fills from the books, it takes launch approvals and missed blocks as recorded,
 * and it does not compute the verdict. `studyStreams` turns a valid file into the input of the verdict, with every
 * lost start counted. Somebody who
 * rewrites the whole file can forge a consistent one. Only a line count and digest kept outside the file
 * (`tail`) reveal that. It accepts surprising amounts: a charge on an expired order is a finding, not an error.
 *
 * Observed and simulated outcomes cannot be mixed. An observed receipt needs the whole chain of observed
 * steps of a real order. A simulated receipt must name its frozen settlement model and may exist for
 * skipped offers as well. Scores use only taken offers under the plan's model.
 *
 * Only the fields below are allowed. There is no field for an account, address, transaction hash, block hash
 * or free text. `session` and `offer` are labels given by the study and must not be derived from an account.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { type Stream, perSession } from './smart-prospect-sequence';

export const HOUR = 3_600_000;
/** Hourly closes of one start. */
export const HOURS = 336;
/** Completed hourly closes that every launch needs as history. */
export const HISTORY = 502;
/** Blocks for which the shipped app signs. The last possible block is the era's birth block plus 63. */
export const ERA = 64;
/** Longest path from quote to inclusion of an order the shipped app signs. The scored model may not take longer. */
export const ORDER_LIFE = 414_000;
/** An hour counts as missed when this many of its roughly 600 blocks were not recorded. */
export const MISSED_BLOCKS = 60;
/** A start with more missed hours than this must be void, and then counts as lost. Otherwise it must be scored. */
export const MISSED_HOURS = 24;
/**
 * Longest time from the book of a quote to the decision, and from the decision to its record. The shipped app
 * refuses to send a quote that is older.
 */
export const DECISION_DUE = 30_000;
/** An hourly count written later than this after its hour stands for a missed hour. */
export const COUNT_DUE = HOUR;
/** Time after its horizon by which a start must be scored or void. */
export const SCORE_DUE = 48 * HOUR;
export const FIRST_LINK = '0'.repeat(64);
export const BOOKS = ['hourly', 'persistent'] as const;

export interface Interval {
  /** Both ends are reserved. */
  from: number;
  to: number;
  label: string;
}
/** The program's reserve. The configuration must cover all of it. */
export const RESERVE: Interval = {
  from: Date.UTC(2026, 11, 16, 6, 0, 0, 1),
  to: Date.UTC(2027, 0, 14, 16),
  label: 'reserve',
};

/** Values of the frozen protocol that the file is checked against. */
export interface Plan {
  firstLaunch: number;
  /** Scheduled launches, 336 hours apart. Zero for a study that only records books. */
  launches: number;
  /** Wallet sessions per approved start and book. */
  sessions: number;
  /** Settlement model whose receipts make the scores. */
  model: string;
  /** Most that a session can lose, in base units of XOR. The gain test rests on it. */
  worstLoss: bigint;
}
export interface LedgerConfig {
  reserved: readonly Interval[];
  /** Time of validation. */
  now: number;
  /** Digest of the frozen protocol file. */
  protocol: string;
  /** Required. Optional in the type so that a caller without it gets a problem report, not a crash. */
  plan?: Plan;
  /** Line count and digest of the last line, kept outside the file. Required until the file has a `close`. */
  tail?: { lines: number; last: string };
}
export interface Problem {
  /** Line number, or 0 for the configuration. */
  line: number;
  code:
    | 'config'
    | 'syntax'
    | 'shape'
    | 'chain'
    | 'tail'
    | 'freeze'
    | 'reserved'
    | 'future'
    | 'late'
    | 'order'
    | 'missing'
    | 'duplicate'
    | 'branch'
    | 'mismatch';
  detail: string;
}

type Check = (value: unknown) => boolean;
const count: Check = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const whole: Check = (v) => Number.isSafeInteger(v);
/** Unsigned and signed integers in base units, as strings. */
const amount: Check = (v) => typeof v === 'string' && /^(0|[1-9]\d{0,38})$/.test(v);
const change: Check = (v) => typeof v === 'string' && /^(0|-?[1-9]\d{0,38})$/.test(v);
/** Short study labels. The length limit keeps out addresses and hashes. */
const label: Check = (v) => typeof v === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && v.length <= 24;
const digest: Check = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const flag: Check = (v) => typeof v === 'boolean';
const one =
  (...values: string[]): Check =>
  (v) =>
    typeof v === 'string' && values.includes(v);
const maybe =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);

/** Stage of a real order and the stages that may come directly before it. */
export const STAGES: Record<string, readonly string[]> = {
  prepared: ['offer'],
  signed: ['prepared'],
  requoted: ['signed'],
  refused: ['signed', 'requoted'],
  broadcast: ['requoted'],
  included: ['broadcast'],
  expired: ['broadcast'],
  dropped: ['broadcast'],
  finalized: ['included'],
};
/** Last observed stage that each observed receipt needs. */
export const RECEIPTS: Record<string, string> = {
  filled: 'finalized',
  missed: 'finalized',
  expired: 'expired',
  rejected: 'dropped',
  withdrawn: 'refused',
};
/** `timeout` is the app's 90-second wait for finality. */
export const STOPS = [
  'requote',
  'timeout',
  'context',
  'funds',
  'fee',
  'chain',
  'receipt',
  'hidden',
  'user',
  'end',
  'other',
];
export const SKIPS = ['none', 'confirm', 'queue', 'cash', 'fee', 'impact', 'time', 'forecast', 'rule', 'other'];

const FIELDS: Record<string, Record<string, Check>> = {
  freeze: { protocol: digest, comparator: label, challenger: label, ideas: count },
  /**
   * `historyFrom` is the first completed close used, 502 hours before the launch. The approval rule decides
   * (`rule`), unless the recorder or a changed runtime prevents the launch. Nothing else can keep a start out.
   */
  start: { start: label, historyFrom: count, approved: flag, reason: one('rule', 'recorder', 'runtime') },
  book: { block: count, phase: one('best', 'finalized'), x: amount, t: amount, swaps: count },
  tick: { start: label, hour: count, eligible: count, missedBlocks: count },
  offer: {
    start: label,
    offer: label,
    session: label,
    arm: one('comparator', 'challenger'),
    /** Liquidity book in which the arm trades. Real orders use `live` and are never scored. */
    liquidity: one(...BOOKS, 'live'),
    side: one('buy', 'sale'),
    block: count,
    input: amount,
    output: amount,
    minimum: amount,
    decision: one('take', 'skip'),
    reason: one(...SKIPS),
  },
  step: {
    offer: label,
    stage: one(...Object.keys(STAGES)),
    /** `signed`: birth block of the era. `expired`: finalized height when expiry was proven. */
    block: maybe(count),
    /** `expired` only: finalized blocks after the birth block that were read in full without the order. */
    scanned: maybe(count),
  },
  receipt: {
    offer: label,
    branch: one('observed', 'simulated'),
    model: maybe(label),
    status: one(...Object.keys(RECEIPTS)),
    charge: amount,
    output: amount,
    /** Price change against the trader from quote to settlement, in basis points. */
    adverseBps: whole,
  },
  stop: {
    start: label,
    session: label,
    cause: one(...STOPS),
    /** An order of the session was still without a proven end. The app then refuses new orders of the account. */
    unresolved: flag,
    blockedBots: count,
    resumed: flag,
  },
  /** Spendable XOR change of all sessions of one start and book, per arm. */
  score: { start: label, liquidity: one(...BOOKS), sessions: count, comparator: change, challenger: change },
  /**
   * `gap`: too many missed hours. The start is lost and counts against both claims.
   * `ended`: the study closes before the start's horizon. Only the end of the file may follow.
   */
  void: { start: label, reason: one('gap', 'ended') },
  /** Last line of a finished study. `records` counts all lines including this one. */
  close: { records: count, starts: count, scored: count, voided: count },
};
const COMMON: Record<string, Check> = { kind: label, at: count, recordedAt: count, previous: digest };

export type LedgerRecord = Record<string, unknown> & { kind: string; at: number; recordedAt: number };

export const link = (line: string) => createHash('sha256').update(line).digest('hex');

/** Serialize the next line. `previous` is the last line of the file, or undefined for the first record. */
export function ledgerLine(record: Record<string, unknown>, previous?: string) {
  const line = JSON.stringify({ ...record, previous: previous === undefined ? FIRST_LINK : link(previous) });
  const wrong = shape(JSON.parse(line));
  assert(!wrong, wrong ?? '');
  return line;
}

/** First unknown, absent or malformed field. The value itself is never repeated, in case it is private. */
function shape(record: unknown): string | null {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return 'Not an object';
  const row = record as Record<string, unknown>,
    own = typeof row.kind === 'string' && Object.hasOwn(FIELDS, row.kind) ? FIELDS[row.kind] : undefined;
  if (!own) return 'Unknown kind';
  const fields = { ...COMMON, ...own };
  if (Object.keys(row).some((key) => !Object.hasOwn(fields, key))) return `Unknown field in ${row.kind}`;
  const bad = Object.keys(fields).find((key) => !Object.hasOwn(row, key) || !fields[key](row[key]));
  return bad ? `Missing or malformed ${row.kind}.${bad}` : null;
}

/** Everything wrong with the configuration itself. */
function checkConfig({ reserved, now, protocol, plan, tail }: LedgerConfig) {
  const wrong: string[] = [];
  if (!count(now) || !digest(protocol)) wrong.push('Malformed time or protocol digest');
  if (reserved.some((r) => !count(r.from) || !count(r.to) || r.from > r.to)) wrong.push('Malformed reserved interval');
  if (!reserved.some((r) => r.from <= RESERVE.from && r.to >= RESERVE.to))
    wrong.push('The reserved intervals do not cover the reserve of the program');
  if (!plan) wrong.push('No plan with the scheduled launches');
  else if (
    !count(plan.firstLaunch) ||
    plan.firstLaunch % HOUR !== 0 ||
    !count(plan.launches) ||
    !count(plan.sessions) ||
    !plan.sessions ||
    !label(plan.model) ||
    typeof plan.worstLoss !== 'bigint' ||
    plan.worstLoss <= 0n
  )
    wrong.push('Malformed plan');
  if (tail && (!count(tail.lines) || !digest(tail.last))) wrong.push('Malformed tail');
  return wrong;
}

interface StartState {
  name: string;
  at: number;
  approved: boolean;
  /** Eligible offers counted per hour, and offers actually recorded. */
  ticks: Map<number, number>;
  offers: Map<number, number>;
  missedHours: number;
  scored: Set<string>;
  void: false | 'gap' | 'ended';
  /** Exact scores by book: challenger and comparator. */
  scores: Map<string, [bigint, bigint]>;
  /** By book, arm and session. */
  sessions: Map<string, Wallet>;
}
/** What taken offers did to one session under the plan's model. */
interface Wallet {
  /** Change of spendable XOR. */
  cash: bigint;
  /** DAI with the time it arrived: filled purchases, and lots that a failed sale gave back. */
  arrived: { at: number; amount: bigint }[];
  /** DAI sold or on offer. */
  given: bigint;
}
interface OfferState {
  start: string;
  at: number;
  recordedAt: number;
  take: boolean;
  liquidity: string;
  /** Book, arm and session. */
  wallet: string;
  side: string;
  input: bigint;
  minimum: bigint;
  stage: string;
  stageAt: number;
  birth: number | null;
  observed: boolean;
  models: Set<string>;
}

const horizon = (start: { at: number }) => start.at + HOURS * HOUR + ORDER_LIFE;
/** The wallet of a session, empty at first. */
function walletOf(start: StartState, name: string) {
  const wallet = start.sessions.get(name) ?? { cash: 0n, arrived: [], given: 0n };
  start.sessions.set(name, wallet);
  return wallet;
}
const finished = (s: StartState) => !s.approved || s.void || s.scored.size === BOOKS.length;

/** All problems of a ledger, in file order. An empty list means that the file may be used. */
export const checkLedger = (lines: readonly string[], config: LedgerConfig): Problem[] => read(lines, config).problems;

/**
 * Input of `verdict` from a ledger without problems: both books against the comparator and against doing nothing.
 * Every approved start has a value in calendar order, up to the first one that is still open. A start that is void
 * for a gap is lost (null) and never skipped. A start that ended with the study belongs to no look.
 */
export function studyStreams(lines: readonly string[], config: LedgerConfig): Stream[] {
  const { problems, starts } = read(lines, config);
  assert(!problems.length, 'Only a ledger without problems can be used');
  const approved = [...starts.values()].filter((s) => s.approved),
    open = approved.findIndex((s) => !finished(s) || s.void === 'ended'),
    counted = open < 0 ? approved : approved.slice(0, open);
  return BOOKS.flatMap((book) =>
    (['comparator', 'cash'] as const).map((against) => ({
      name: `${book}/${against}`,
      against,
      values: counted.map((s) => {
        if (s.void) return null;
        const [challenger, comparator] = s.scores.get(book)!;
        return perSession(challenger, against === 'cash' ? 0n : comparator, config.plan!.sessions);
      }),
    }))
  );
}

function read(lines: readonly string[], config: LedgerConfig) {
  const { now, protocol, plan, tail } = config,
    reserved = [...config.reserved, RESERVE];
  const problems: Problem[] = checkConfig(config).map((detail) => ({ line: 0, code: 'config', detail })),
    starts = new Map<string, StartState>(),
    offers = new Map<string, OfferState>(),
    /** Time at which each block was first seen. */
    books = new Map<number, number>();
  let last = -1,
    frozen: number | undefined,
    closed: number | undefined,
    ended = false;
  type Say = (code: Problem['code'], detail: string) => void;
  /** A single moment, or a span of history, that touches a reserved interval. */
  const blocked = (from: number, to = from) => reserved.find((r) => from <= r.to && to >= r.from);
  const launchOf = (index: number) => (plan ? plan.firstLaunch + index * HOURS * HOUR : NaN);

  lines.forEach((text, index) => {
    const say: Say = (code, detail) => problems.push({ line: index + 1, code, detail });
    let row: LedgerRecord;
    try {
      row = JSON.parse(text);
    } catch {
      return say('syntax', 'Not JSON');
    }
    const wrong = shape(row);
    if (wrong) return say('shape', wrong);
    if (row.previous !== (index ? link(lines[index - 1]) : FIRST_LINK)) say('chain', 'Broken link to the line before');
    const { kind, at, recordedAt } = row;
    if (recordedAt > now || at > recordedAt) say('future', 'A time lies after its recording or the validation');
    if (recordedAt < last) say('order', 'Recorded before the line above');
    last = Math.max(last, recordedAt);
    if (closed !== undefined) say('tail', 'Record after the study was closed');
    else if (ended && kind !== 'close' && !(kind === 'void' && row.reason === 'ended'))
      say('order', 'Only the last record may follow a start that ended with the study');

    if (kind === 'freeze') {
      if (index) say('freeze', 'Only the first line may freeze the protocol');
      if (row.protocol !== protocol) say('freeze', 'Different protocol digest');
      // A protocol may be frozen during a reserved interval, because it holds no observation.
      frozen ??= recordedAt;
      return;
    }
    if (frozen === undefined) say('freeze', 'Observation before the protocol was frozen');
    else if (at < frozen) say('freeze', 'Observed before the protocol was frozen');
    const hit = blocked(at);
    if (hit) say('reserved', `Observation inside ${hit.label}`);

    if (kind === 'close') {
      closed = at;
      const all = [...starts.values()];
      if (row.records !== lines.length || row.records !== index + 1) say('tail', 'Different number of records');
      if (
        row.starts !== all.length ||
        row.scored !== all.filter((s) => s.scored.size === BOOKS.length).length ||
        row.voided !== all.filter((s) => s.void).length
      )
        say('tail', 'Different number of starts');
      return;
    }
    if (kind === 'book') {
      if (books.has(row.block as number) && row.phase === 'best') say('duplicate', 'Block already recorded');
      // Its finality comes later and does not make the book any younger.
      if (!books.has(row.block as number)) books.set(row.block as number, at);
      return;
    }
    if (kind === 'start') return launch(row, say, hit);
    if (kind === 'step' || kind === 'receipt') return follow(row, say);

    const start = starts.get(row.start as string);
    if (!start) return say('missing', `${kind} without its start`);
    if (!start.approved) return say('missing', `${kind} for a refused start`);
    if (kind === 'score') return score(row, start, say);
    if (kind === 'void') return discard(row, start, say);
    if (start.scored.size || start.void) say('order', `${kind} after the start was scored or void`);
    if (kind === 'tick') {
      const end = start.at + ((row.hour as number) + 1) * HOUR - 1;
      if ((row.hour as number) >= HOURS) say('order', 'tick outside its start');
      if (start.ticks.has(row.hour as number)) say('duplicate', 'Hour already counted');
      if (at < end) say('order', 'Hour counted before it ended');
      // After an outage the recorder may still count its hours, but only as missed ones.
      if (recordedAt > end + COUNT_DUE && (row.missedBlocks as number) < MISSED_BLOCKS)
        say('late', 'An hour counted late is a missed hour');
      if ((row.missedBlocks as number) >= MISSED_BLOCKS) {
        start.missedHours++;
        if (row.eligible) say('branch', 'Offers in an hour that was not recorded');
      }
      start.ticks.set(row.hour as number, row.eligible as number);
      return;
    }
    const hour = Math.floor((at - start.at) / HOUR);
    if (hour < 0 || hour >= HOURS) say('order', `${kind} outside its start`);
    // Otherwise a decision could be written down after its result is known.
    if (recordedAt > at + DECISION_DUE) say('late', `${kind} recorded more than 30 seconds after the decision`);
    if (kind === 'stop') {
      if (row.blockedBots && !row.unresolved) say('branch', 'Only an unresolved order blocks other bots');
    } else if (kind === 'offer') {
      if (offers.has(row.offer as string)) say('duplicate', 'Offer already recorded');
      const book = books.get(row.block as number);
      if (book === undefined) say('missing', 'Offer without the book it was quoted on');
      else if (book > at) say('order', 'Offer earlier than the book it was quoted on');
      else if (at - book > DECISION_DUE) say('late', 'Offer quoted on a book older than 30 seconds');
      if ((row.decision === 'take') !== (row.reason === 'none')) say('missing', 'A skipped offer needs its reason');
      if (BigInt(row.minimum as string) > BigInt(row.output as string)) say('missing', 'Minimum above the quote');
      start.offers.set(hour, (start.offers.get(hour) ?? 0) + 1);
      const name = `${row.liquidity}/${row.arm}/${row.session}`,
        input = BigInt(row.input as string);
      if (row.decision === 'take' && row.side === 'sale' && row.liquidity !== 'live') {
        const wallet = walletOf(start, name),
          arrived = wallet.arrived.filter((lot) => lot.at <= at).reduce((sum, lot) => sum + lot.amount, 0n);
        if (arrived - wallet.given < input) say('order', 'The session sells DAI that it does not hold yet');
        wallet.given += input;
      }
      offers.set(row.offer as string, {
        start: row.start as string,
        at,
        recordedAt,
        take: row.decision === 'take',
        liquidity: row.liquidity as string,
        wallet: name,
        side: row.side as string,
        input,
        minimum: BigInt(row.minimum as string),
        stage: 'offer',
        stageAt: at,
        birth: null,
        observed: false,
        models: new Set(),
      });
    }
  });
  finish();
  return { problems, starts };

  /** A launch must be the next one of the schedule and rest on exactly 502 completed, unreserved closes. */
  function launch(row: LedgerRecord, say: Say, hit: Interval | undefined) {
    const at = row.at,
      from = row.historyFrom as number;
    const history = blocked(from, at);
    if (history && !hit) say('reserved', `History overlaps ${history.label}`);
    // A late refusal could hide a start that went badly. A late approval only brings missed hours with it.
    if (!row.approved && row.recordedAt > at + DECISION_DUE)
      say('late', 'Refusal recorded more than 30 seconds after the launch');
    if (row.approved && row.reason !== 'rule') say('missing', 'Only the rule can approve a start');
    if (from !== at - HISTORY * HOUR) say('missing', `History must begin ${HISTORY} hours before the launch`);
    if (starts.has(row.start as string)) say('duplicate', 'Start already recorded');
    if ([...starts.values()].some((s) => at < s.at + HOURS * HOUR)) say('order', 'Overlaps an earlier start');
    if (plan) {
      const next = launchOf(starts.size);
      if (starts.size >= plan.launches) say('order', 'More starts than planned');
      else if (at > next) say('missing', `Scheduled start ${starts.size + 1} is absent or late`);
      else if (at < next) say('order', 'Launch before its schedule');
    }
    starts.set(row.start as string, {
      name: row.start as string,
      at,
      approved: row.approved as boolean,
      ticks: new Map(),
      offers: new Map(),
      missedHours: 0,
      scored: new Set(),
      void: false,
      scores: new Map(),
      sessions: new Map(),
    });
  }

  function score(row: LedgerRecord, start: StartState, say: Say) {
    const book = row.liquidity as string;
    if (row.at < horizon(start)) say('order', 'Scored before the horizon');
    if (start.void) say('order', 'Score of a void start');
    if (start.scored.has(book)) say('duplicate', 'Already scored');
    // Scoring in calendar order keeps an unfavorable start from being passed over.
    const open = [...starts.values()].find((s) => s.at < start.at && !finished(s));
    if (open) say('missing', `Start ${open.name} is neither scored nor void`);
    if (start.missedHours > MISSED_HOURS) say('order', 'Too many missed hours, the start must be void');
    if (!start.scored.size) {
      for (let h = 0; h < HOURS; h++) {
        if (!start.ticks.has(h)) {
          say('missing', `No hourly count for hour ${h}`);
          break;
        }
        if (start.ticks.get(h) !== (start.offers.get(h) ?? 0)) {
          say('missing', `Hour ${h} has a different number of offers than counted`);
          break;
        }
      }
      for (const [name, o] of offers) {
        if (o.start !== start.name) continue;
        const needed = o.liquidity === 'live' ? o.observed : o.take && plan ? o.models.has(plan.model) : o.models.size;
        if (!needed) {
          say('missing', `Offer ${name} has no outcome`);
          break;
        }
      }
    }
    start.scored.add(book);
    start.scores.set(book, [BigInt(row.challenger as string), BigInt(row.comparator as string)]);
    if (plan && row.sessions !== plan.sessions) say('mismatch', 'Different number of sessions than planned');
    for (const arm of ['comparator', 'challenger']) {
      const wallets = [...start.sessions].filter(([key]) => key.startsWith(`${book}/${arm}/`)).map(([, w]) => w);
      if (plan && wallets.length > plan.sessions) say('mismatch', `More ${arm} sessions than planned`);
      if (wallets.reduce((sum, w) => sum + w.cash, 0n) !== BigInt(row[arm] as string))
        say('mismatch', `Score of the ${arm} differs from its receipts`);
      if (plan && wallets.some((w) => w.cash < -plan.worstLoss))
        say('mismatch', 'A session lost more than the worst loss');
    }
  }

  function discard(row: LedgerRecord, start: StartState, say: Say) {
    if (start.scored.size) say('order', 'Void after a score');
    if (start.void) say('duplicate', 'Already void');
    if (row.reason === 'gap' && start.missedHours <= MISSED_HOURS) say('missing', 'Too few missed hours for a gap');
    if (row.reason === 'ended') {
      // Its result is known from the horizon on, whatever time the end itself claims.
      if (row.recordedAt >= horizon(start)) say('order', 'A start that reached its horizon must be scored');
      ended = true;
    }
    start.void = row.reason as 'gap' | 'ended';
  }

  function follow(row: LedgerRecord, say: Say) {
    const offer = offers.get(row.offer as string);
    if (!offer) return say('missing', `${row.kind} without its offer`);
    const start = starts.get(offer.start)!;
    if (start.scored.size || start.void) say('order', `${row.kind} after the start was scored or void`);
    if (row.kind === 'step') {
      const stage = row.stage as string,
        block = row.block as number | null;
      if (!offer.take) say('branch', 'A skipped offer has no real order');
      if (offer.liquidity !== 'live') say('branch', 'A real order belongs to the live pool');
      if (offer.observed) say('order', 'Step after the receipt');
      if (!STAGES[stage].includes(offer.stage)) say('missing', `${stage} cannot follow ${offer.stage}`);
      if (row.at < offer.stageAt) say('order', `${stage} is earlier than ${offer.stage}`);
      if (['signed', 'included', 'expired'].includes(stage) && block === null) say('missing', `${stage} needs a block`);
      if (stage === 'signed') offer.birth = block;
      const age = block === null || offer.birth === null ? null : block - offer.birth;
      if (stage === 'included' && age !== null && (age < 1 || age >= ERA)) say('order', 'Included outside its era');
      if (stage === 'expired' && age !== null && age < ERA) say('order', 'Called expired before its era ended');
      // A partial read proves nothing: the order may sit in a block that was not read.
      if (stage === 'expired' && row.scanned !== ERA - 1) say('missing', 'Expiry needs a read of all 63 blocks');
      if (stage !== 'expired' && row.scanned !== null) say('shape', 'Only an expiry has scanned blocks');
      offer.stage = stage;
      offer.stageAt = row.at;
      return;
    }
    const status = row.status as string,
      output = BigInt(row.output as string);
    if (row.at < offer.at) say('order', 'Outcome before the offer');
    if (status === 'filled' ? output < offer.minimum : output !== 0n)
      say('mismatch', 'The output does not fit the outcome and the signed minimum');
    if (row.branch === 'observed') {
      if (row.model !== null) say('branch', 'An observed receipt has no model');
      if (offer.observed) say('duplicate', 'Second observed receipt');
      if (offer.stage !== RECEIPTS[status]) say('missing', `${status} needs the step ${RECEIPTS[status]}`);
      offer.observed = true;
      return;
    }
    if (row.model === null) return say('branch', 'A simulated receipt must name its model');
    if (row.at <= offer.recordedAt) say('late', 'The outcome was known before the offer was recorded');
    if (offer.models.has(row.model as string)) return say('duplicate', 'Model already applied to this offer');
    offer.models.add(row.model as string);
    // Other models, such as the archived one-hour rule, never make a score.
    if (row.model !== plan?.model) return;
    if (row.at - offer.at > ORDER_LIFE) say('late', 'Outcome after the end of the order life');
    // Only orders that the arm took change its wallet.
    if (!offer.take) return;
    const wallet = walletOf(start, offer.wallet);
    wallet.cash -= BigInt(row.charge as string);
    if (offer.side === 'buy') {
      if (status !== 'filled') return;
      wallet.cash -= offer.input;
      wallet.arrived.push({ at: row.at, amount: output });
    } else if (status === 'filled') wallet.cash += output;
    // A failed sale gives its DAI back.
    else wallet.arrived.push({ at: row.at, amount: offer.input });
  }

  /** What is absent at the end of the file: starts, scores, or the end itself. */
  function finish() {
    const say: Say = (code, detail) => problems.push({ line: lines.length, code, detail });
    if (tail && (tail.lines !== lines.length || !lines.length || tail.last !== link(lines[lines.length - 1])))
      say('tail', 'The file differs from its declared length or last line');
    if (!tail && closed === undefined) say('tail', 'An open file needs its declared length');
    if (ended && closed === undefined) say('missing', 'An ended study needs its last record');
    const until = closed ?? now;
    if (plan && !ended && starts.size < plan.launches && launchOf(starts.size) + HOUR <= until)
      say('missing', `Scheduled start ${starts.size + 1} is absent`);
    for (const s of starts.values())
      if (!finished(s) && (closed !== undefined || now >= horizon(s) + SCORE_DUE))
        say('missing', `Start ${s.name} is neither scored nor void`);
  }
}
