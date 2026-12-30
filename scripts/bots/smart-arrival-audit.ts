/**
 * Post-score audit of first offers only. The policy cannot see this module or the outcomes.
 * node --import tsx scripts/bots/smart-arrival-audit.ts > NEW_FILE
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { FirstOffer, ArrivalEvent } from './smart-arrival-rule';
import { quotedCredit } from './smart-cadence-audit';
import { saleAvailability } from './smart-patience-availability';
import { calendar, HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Book = { x: bigint; t: bigint };
type Costs = { buyRate: bigint; saleRate: bigint; buyFee: bigint; saleFee: bigint };
type Trace = {
  panel: string;
  phase: number;
  startMs: number;
  scenario: string;
  decisions: ArrivalEvent[];
  events: { at: number; input: string; minimum: string }[];
  fills: { quotedAt?: number; output: string }[];
  failed: { quotedAt?: number }[];
};

/**
 * Reconstruct a one-hour receipt, then allow perfect timing of one profitable whole sale.
 * Books start at the quotation, and include no observation outside the grant.
 */
export function auditQuote(books: readonly Book[], principal: bigint, minimum: bigint, costs: Costs) {
  assert(books.length >= 2 && principal > 0n && minimum > 0n && costs.buyFee > 0n && costs.saleFee > 0n);
  const credit = (b: Book) => quotedCredit('buy', principal, b.x, b.t, costs.buyRate, 50n);
  assert.equal(credit(books[0]), minimum, 'Unexpected signed DAI minimum');
  const received = credit(books[1]);
  const fills = received >= minimum;
  const canSell = (d: 1n | 2n) =>
    fills && saleAvailability(books.slice(1), received, { principal, ...costs }, d).settledPositiveQuotes > 0;
  return { fills, received: fills ? String(received) : null, full: canSell(1n), half: canSell(2n) };
}

/** Parse signed cash amounts for the two matched development calendars in this report. */
function balances(arm: 'resilience' | 'arrival') {
  const rows = readFileSync('docs/reports/smart-' + arm + '/grants.csv', 'utf8')
    .trimEnd()
    .split('\n')
    .slice(1);
  const map = new Map<string, bigint>();
  for (const row of rows) {
    const fields = row.split(',');
    const [start, , , scenario, name, review, cash] = fields;
    if (name !== arm || review !== 'accepted' || !['direct', 'delay', 'delayHalf'].includes(scenario)) continue;
    const key = start + scenario;
    assert(!map.has(key));
    map.set(key, units(cash));
  }
  assert.equal(map.size, 3 * 117);
  return map;
}

/** Include every approved start, even when there was no offer. The first declined quote is counted once. */
export function arrivalAudit() {
  const panels = comparisonPanels('smart-ten-forward');
  assert.equal(panelDigest(panels.older), '25d017c90a6998335896b8b2acfa2b40ff790da020edf5168f8ec0895602e9e9');
  assert.equal(panelDigest(panels.recent), '15ab7fd830e7f29d67e2fa70ba7b3305a7686d11933121d7d2d7927db3510dcd');
  const fees = smartTenForwardObservation().fees;
  const costs = {
    buyRate: units(fees.swapFeePercent),
    saleRate: units(fees.sellSwapFeePercent),
    buyFee: units(fees.networkFeeXor),
    saleFee: units(fees.sellNetworkFeeXor),
  };
  const prior = balances('resilience'),
    candidate = balances('arrival');
  const all: Trace[] = JSON.parse(readFileSync('docs/reports/smart-arrival/fills.json', 'utf8'));
  const starts = all.filter((r) => r.scenario === 'delay');
  assert.equal(starts.length, 117);
  assert.equal(new Set(starts.map((t) => t.startMs)).size, 117);
  return starts.map((t) => {
    const { startMs, panel, phase } = t;
    assert(panel === 'older' || panel === 'recent');
    const m = panels[panel],
      begin = m.timestamps.indexOf(startMs);
    assert(calendar(m).some((g) => g.index === begin && g.phase === phase));
    const openings = (x: Trace) => x.decisions.filter((d): d is FirstOffer => d.action === 'opening');
    const attempts = openings(t);
    const startUtc = new Date(startMs).toISOString();
    const submitted = attempts.find((a) => a.admitted);
    const deferred = attempts.filter((a) => !a.admitted);
    const compute = (a: FirstOffer | undefined) => {
      if (!a) return null;
      const i = m.timestamps.indexOf(a.at);
      assert(i >= begin && i < begin + HOURS - 1 && BigInt(a.fee) === costs.buyFee);
      const books = m.timestamps.slice(i, begin + HOURS).map((at, j) => {
        assert.equal(at, a.at + j * HOUR);
        return { x: m.xorReserves[i + j], t: m.tokenReserves[i + j] };
      });
      const result = auditQuote(books, BigInt(a.input), BigInt(a.minimum), costs);
      return {
        at: new Date(a.at).toISOString(),
        route: a.route,
        belowPriorFloor: BigInt(a.minimum) < BigInt(a.floor),
        ...result,
      };
    };
    const first = compute(submitted);
    assert.equal(submitted?.at, t.events[0]?.at);
    const change = (scenario: string) => {
      const tape = all.find((x) => x.scenario === scenario && x.startMs === startMs);
      assert(tape && tape.phase === phase && tape.panel === panel);
      assert.deepEqual(openings(tape), attempts);
      if (first && submitted && scenario !== 'direct') {
        assert.equal(tape.fills[0]?.quotedAt === submitted.at, first.fills);
        if (first.fills) assert.equal(String(units(tape.fills[0].output)), first.received);
        else assert.equal(tape.failed[0].quotedAt, submitted.at);
      }
      const key = startUtc + scenario;
      assert(candidate.has(key) && prior.has(key));
      const cash = candidate.get(key)!;
      return { cash: xor(cash), difference: xor(cash - prior.get(key)!) };
    };
    return {
      startUtc,
      phase,
      deferrals: deferred.length,
      firstDeferred: compute(deferred[0]),
      submitted: first,
      direct: change('direct'),
      delay: change('delay'),
      delayHalf: change('delayHalf'),
    };
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(arrivalAudit(), null, 2) + '\n');
}
