/** Compare paying now with the first actual signature on projected paths.
 * The outcome of the real grant is never an argument to this model. */
import assert from 'node:assert/strict';
import { admissionPath, type Prefix, type Setting } from './smart-admission-path';
import type { WalletLedger } from './smart-cohort-ledger';
import { compareBids } from './smart-defer-model';
import { terminalLot } from './smart-horizon-model';
import { jointOrigins } from './smart-joint-model';
import { trailingBid } from './smart-patience-rule';
import type { RecoveryTerms } from './smart-recovery-model';
import type { screenOpening } from './smart-unwind-rule';
import { HOUR } from './smart-validation-replay';

const RATE = 10n ** 20n;
type Path = ReturnType<typeof admissionPath>;
type Buy = Path['results'][number]['buy'];
type Bid = Pick<ReturnType<typeof screenOpening>, 'at' | 'input' | 'minimum' | 'fee' | 'elapsedMs' | 'estimateMs'>;

/** Separate the paid miss from expiry. Use the real receipt bucket, debit
 * the entire principal until sale, and charge every attempted sale. */
export function admissionCash(
  buy: Buy,
  books: Path['books'],
  at: number,
  terms: RecoveryTerms,
  depth: 1n | 2n,
  lag: 0 | 1
) {
  const { buyFee, sellFee, sellRate, slip } = terms.costs;
  const close = at - (at % HOUR);
  const remainingMs = terms.remainingMs - HOUR;
  if (!buy) return { sign: null, cash: 0n, stale: false, open: false, retries: 0 };
  assert(
    buy.input > 0n && buy.at >= at && buy.due >= buy.at && buy.due <= buy.at + HOUR && buy.due - at <= remainingMs
  );
  const sign = Math.floor((buy.at - close) / HOUR),
    receipt = Math.floor((buy.due - close) / HOUR);
  if (!buy.held) return { sign, cash: -buyFee, stale: true, open: false, retries: 0 };
  const basis = buy.input + buyFee;
  if (buy.held > terms.lotCap) return { sign, cash: -basis, stale: false, open: true, retries: 0 };
  const result = terminalLot(
    {
      principal: buy.input,
      basis,
      fee: sellFee,
      available: terms.available - buyFee,
      ageMs: -receipt * HOUR,
      remainingMs,
    },
    (h) => {
      const x = books[h].x / depth,
        t = books[h].t / depth;
      const net = (((buy.held * x) / (t + buy.held)) * (RATE - sellRate)) / RATE;
      return { credit: (net * (RATE - slip)) / RATE, legal: 19n * buy.held <= t };
    },
    receipt + 1,
    lag
  );
  return { sign, cash: result.cash, stale: false, open: result.open, retries: result.failures };
}

/** Reuse an origin across ranks only for identical public inputs and
 * identical private latency histories. Each rank has its own queue result. */
export function admissionModel(run: WalletLedger) {
  const cache = new Map<string, Map<number, Path>>();
  return (offer: Bid, xs: readonly bigint[], ts: readonly bigint[], terms: RecoveryTerms, settings: Setting) => {
    const { at, input, minimum, fee, elapsedMs, estimateMs } = offer;
    const offset = at % HOUR,
      close = at - offset;
    const slot = offset / (900000 / settings.users) - 0.5;
    const hours = (terms.remainingMs + offset) / HOUR;
    assert(Number.isInteger(slot) && slot >= 0 && slot < settings.users && Number.isInteger(hours));
    assert(terms.opening && terms.remainingMs > 25 * HOUR && terms.costs.buyFee === BigInt(fee));
    assert(Number.isSafeInteger(estimateMs) && estimateMs > 0 && estimateMs <= HOUR);
    const q = { input: BigInt(input), minimum: BigInt(minimum), elapsedMs, estimateMs };
    const origins = jointOrigins(q, xs, ts, { ...terms, remainingMs: hours * HOUR });
    const prefix: Prefix = {
      ...settings,
      history: settings.history?.filter((h) => h.knownAt < at && at - h.includedAt < 336 * HOUR),
      close,
      hours,
      watch: { input, minimum, fee },
      lotCap: terms.lotCap,
      x: terms.x,
      t: terms.t,
      xs,
      ts,
    };
    const key = JSON.stringify(prefix, (_, v) => (typeof v === 'bigint' ? String(v) : v));
    const saved = cache.get(key) ?? new Map<number, Path>();
    if (cache.size >= 256) cache.clear();
    cache.set(key, saved);
    const paths = origins.map((origin) => {
      const projection = saved.get(origin) ?? admissionPath(run, prefix, origin);
      saved.set(origin, projection);
      const { books, results } = projection;
      const { blocked, nowLag, buy } = results[slot];
      const pool = books[Math.floor((offset + nowLag) / HOUR)];
      const out = trailingBid(q.input, pool.x, pool.t, terms.costs);
      const now = { at, due: at + nowLag, input: q.input, held: out >= q.minimum ? out : 0n };
      const clocks = ([0, 1] as const).flatMap((lag) => {
        const weight = BigInt(lag ? estimateMs : HOUR - estimateMs);
        if (!weight) return [];
        const pair = (depth: 1n | 2n) => ({
          now: admissionCash(now, books, at, terms, depth, lag),
          later: admissionCash(buy, books, at, terms, depth, lag),
        });
        return [{ weight, full: pair(1n), half: pair(2n) }];
      });
      return { buy, blocked, clocks };
    });
    const compare = (depth: 'full' | 'half') =>
      compareBids(
        paths.map((p) => p.clocks.map((c) => ({ weight: c.weight, pair: c[depth] }))),
        terms.costs.sellFee
      );
    const full = compare('full'),
      half = compare('half');
    const purchases = paths.flatMap((p) => (p.buy ? [p.buy] : []));
    const signed = purchases.length,
      filled = purchases.filter((b) => b.held > 0n).length;
    const scarce = 2 * signed < paths.length;
    const advance = scarce && [full, half].every((d) => d.enter && d.now.openBps <= d.later.openBps);
    return {
      paths: paths.length,
      blocked: paths.filter((p) => p.blocked).length,
      signed,
      filled,
      nextHour: purchases.filter((b) => b.at === at + HOUR).length,
      meanSignMs: signed ? Math.floor(purchases.reduce((s, b) => s + b.at - at, 0) / signed) : null,
      meanInput: signed ? String(purchases.reduce((s, b) => s + b.input, 0n) / BigInt(signed)) : null,
      full,
      half,
      scarce,
      advance,
    };
  };
}
