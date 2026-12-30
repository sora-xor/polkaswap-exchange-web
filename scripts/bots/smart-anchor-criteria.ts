/** Predeclared checks against the most recent development policy. */
import assert from 'node:assert/strict';
import type { anchorParticipation } from './smart-anchor-participation';

type Row = ReturnType<typeof anchorParticipation>[number];
type Measures = Pick<
  Row['anchor'],
  'idle' | 'filled' | 'fills' | 'cashCodec' | 'markedCodec' | 'failures' | 'feeOnly' | 'worstBps' | 'open'
>;

/** Both calendars are paired, so comparing net totals is equivalent to comparing means. */
export function anchorCriteria(rows: (Pick<Row, 'scenario' | 'daily'> & { anchor: Measures; recovery: Measures })[]) {
  const primary = rows.filter((r) => ['direct', 'delay', 'delayHalf'].includes(r.scenario));
  assert(primary.length === 6 && new Set(primary.map((r) => [r.scenario, r.daily].join())).size === 6);
  const direct = primary.filter((r) => r.scenario === 'direct');
  const late = primary.filter((r) => !r.daily && r.scenario !== 'direct');
  const criteria = {
    fewerIdle: direct.every(({ anchor: a, recovery: r }) => a.idle < r.idle),
    moreFilled: direct.every(({ anchor: a, recovery: r }) => a.filled > r.filled),
    moreFills: direct.every(({ anchor: a, recovery: r }) => a.fills > r.fills),
    moreCash: direct.every(({ anchor: a, recovery: r }) => BigInt(a.cashCodec) > BigInt(r.cashCodec)),
    cash: primary.every(({ anchor: a, recovery: r }) => BigInt(a.cashCodec) >= BigInt(r.cashCodec)),
    marked: primary.every(({ anchor: a, recovery: r }) => BigInt(a.markedCodec) >= BigInt(r.markedCodec)),
    failures: primary.every(({ anchor: a, recovery: r }) => a.failures <= r.failures),
    feeOnly: primary.every(({ anchor: a, recovery: r }) => a.feeOnly <= r.feeOnly),
    drawdown: primary.every(({ anchor: a, recovery: r }) => a.worstBps <= r.worstBps),
    unsold: primary.every(({ anchor: a, recovery: r }) => a.open <= r.open),
    delayImproved: late.some(({ anchor: a, recovery: r }) => a.failures < r.failures && a.worstBps < r.worstBps),
  };
  return { criteria, passed: Object.values(criteria).every(Boolean) };
}
