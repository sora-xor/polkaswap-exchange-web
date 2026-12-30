/**
 * Hindsight only. Attribute idle approvals and independently reprice the size
 * recorded at each veto. Never supply these results to a bid or the replay.
 * node --import tsx scripts/bots/smart-tempo-idle.ts > NEW_FILE
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { auditQuote } from './smart-arrival-audit';
import { auditTempoTerms } from './smart-tempo-audit';
import type { openingTempo } from './smart-tempo-comparison';
import type { TempoEvent, TempoOffer } from './smart-tempo-rule';
import { calendar, HOUR, HOURS, panelDigest, units } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Trace = { startMs: number; phase: number; arm: string; panel: string; scenario: string; decisions: TempoEvent[] };
type Verdict = ReturnType<typeof auditQuote> & { at: number };
type Status = 'idle' | 'failed' | 'filled' | 'pending';

/** Count each eligible start once even when there are several potentially tradable hours. */
export function idleSummary(rows: readonly { before: Status; after: Status; deferred: Verdict[] }[]) {
  const idle = rows.filter((r) => r.after === 'idle');
  const revived = rows.filter((r) => r.before === 'idle' && r.after !== 'idle');
  const offers = idle.flatMap((r) => r.deferred);
  return {
    previousIdle: rows.filter((r) => r.before === 'idle').length,
    activated: revived.length,
    firstFilled: revived.filter((r) => r.after === 'filled').length,
    firstFailed: revived.filter((r) => r.after === 'failed').length,
    newlyIdle: idle.filter((r) => r.before !== 'idle').length,
    idle: idle.length,
    noEligibleOffer: idle.filter((r) => !r.deferred.length).length,
    vetoedOffers: offers.length,
    distinctQuoteHours: new Set(offers.map((o) => o.at)).size,
    possibleDelayedBuy: idle.filter((r) => r.deferred.some((o) => o.fills)).length,
    possibleFullExit: idle.filter((r) => r.deferred.some((o) => o.full)).length,
    possibleHalfExit: idle.filter((r) => r.deferred.some((o) => o.half)).length,
  };
}

/** Replay no alternate policy. Inspect only starts where one of the two candidates was idle. */
export function idleAudit() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const { fees } = smartTenForwardObservation();
  const costs = {
    buyRate: units(fees.swapFeePercent),
    saleRate: units(fees.sellSwapFeePercent),
    buyFee: units(fees.networkFeeXor),
    saleFee: units(fees.sellNetworkFeeXor),
  };
  const dir = 'docs/reports/smart-tempo/';
  const pairs: ReturnType<typeof openingTempo> = JSON.parse(readFileSync(dir + 'openings.json', 'utf8')).arrival;
  const traces: Trace[] = JSON.parse(readFileSync(dir + 'fills.json', 'utf8'));
  const paired = pairs.find((p) => p.scenario === 'delay' && p.daily)!;
  assert.equal(paired.starts.length, 117);
  const rows = paired.starts
    .filter((s) => s.baseline.outcome === 'idle' || s.candidate.outcome === 'idle')
    .map(({ startUtc, phase, baseline, candidate }) => {
      const start = Date.parse(startUtc);
      const matches = traces.filter((t) => t.scenario === 'delay' && t.startMs === start);
      assert.equal(matches.length, 1);
      const [trace] = matches;
      assert(trace.arm === 'tempo' && trace.phase === phase && (trace.panel === 'older' || trace.panel === 'recent'));
      const market = panels[trace.panel];
      const begin = market.timestamps.indexOf(start);
      assert(calendar(market).some((g) => g.phase === phase && g.index === begin));
      const offers = trace.decisions.filter((e): e is TempoOffer => e.action === 'opening');
      assert.equal(offers.filter((e) => e.admitted).length, Number(candidate.outcome !== 'idle'));
      const deferred = offers
        .filter((e) => !e.admitted)
        .map((e) => {
          auditTempoTerms(e);
          const index = market.timestamps.indexOf(e.at);
          assert(index >= begin && index + 1 < begin + HOURS);
          const books = market.timestamps.slice(index, begin + HOURS).map((at, j) => {
            assert.equal(at, e.at + HOUR * j);
            return { x: market.xorReserves[index + j], t: market.tokenReserves[index + j] };
          });
          return { at: e.at, input: e.input, ...auditQuote(books, BigInt(e.input), BigInt(e.minimum), costs) };
        });
      return { startUtc, phase, before: baseline.outcome, after: candidate.outcome, deferred };
    });
  return { primary: idleSummary(rows.filter((r) => !r.phase)), daily: idleSummary(rows), rows };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(idleAudit(), null, 2) + '\n');
}
