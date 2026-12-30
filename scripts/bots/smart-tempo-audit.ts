/**
 * Post-score audit of first offers only. The policy cannot see this module or the outcomes.
 * node --import tsx scripts/bots/smart-tempo-audit.ts > NEW_FILE
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { auditQuote } from './smart-arrival-audit';
import type { TempoOffer, TempoEvent } from './smart-tempo-rule';
import { calendar, HOUR, HOURS, panelDigest, units, xor } from './smart-validation-replay';
import { comparisonPanels, smartTenForwardObservation } from './super-smart-compare';

type Trace = {
  panel: string;
  arm: string;
  phase: number;
  startMs: number;
  scenario: string;
  decisions: TempoEvent[];
  events: { at: number; input: string; minimum: string }[];
  fills: { quotedAt?: number; output: string }[];
  failed: { quotedAt?: number }[];
};

/** Check the first bid's exact price floor, credit cap and timing decision independently of the policy. */
export function auditTempoTerms(
  offer: Pick<
    TempoOffer,
    'input' | 'fee' | 'minimum' | 'target' | 'floor' | 'surprise' | 'credit' | 'samples' | 'estimateMs' | 'admitted'
  >
) {
  const { input, fee, minimum, target, floor, surprise, credit, samples, estimateMs, admitted } = offer;
  assert(target && [input, fee, minimum, target, floor].every((x) => typeof x === 'string' && /^[1-9]\d*$/.test(x)));
  assert([surprise, credit].every((x) => typeof x === 'string' && /^(0|[1-9]\d*)$/.test(x)));
  assert(Number.isSafeInteger(samples) && samples >= 0);
  assert(Number.isSafeInteger(estimateMs) && estimateMs >= 0 && estimateMs <= HOUR);
  if (!samples) assert.equal(estimateMs, HOUR / 2, 'Unexpected prior delay');
  const held = BigInt(minimum),
    hurdle = BigInt(target),
    boundary = BigInt(floor);
  assert(held >= boundary && hurdle >= boundary, 'Opening below price floor');
  const gain = held > hurdle ? BigInt(input) * (held - hurdle) : 0n;
  const cost = BigInt(surprise),
    allowance = BigInt(credit);
  // The allowance must be the greatest integer satisfying both caps.
  assert(allowance <= cost && allowance * held <= gain, 'Excess timing credit');
  assert(allowance === cost || (allowance + 1n) * held > gain, 'Understated timing credit');
  const wait = BigInt(estimateMs),
    hour = BigInt(HOUR);
  const exposure = cost * wait - BigInt(fee) * hour;
  assert.equal(admitted, exposure <= allowance * (hour - wait), 'Inconsistent opening admission');
  return {
    input,
    fee,
    minimum,
    target,
    floor,
    surprise,
    credit,
    samples,
    estimateMs,
    belowPriorFloor: held < boundary,
    dependsOnCredit: admitted && exposure > 0n,
  };
}

/** Parse signed cash amounts for the two matched development calendars in this report. */
function balances(arm: 'arrival' | 'tempo') {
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
export function tempoAudit() {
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
  const prior = balances('arrival'),
    candidate = balances('tempo');
  const all: Trace[] = JSON.parse(readFileSync('docs/reports/smart-tempo/fills.json', 'utf8'));
  const starts = all.filter((r) => r.scenario === 'delay');
  for (const scenario of ['direct', 'delay', 'delayHalf']) {
    const traces = all.filter((t) => t.scenario === scenario);
    assert.equal(traces.length, 117);
    assert(traces.every((t) => t.arm === 'tempo'));
    assert.equal(new Set(traces.map((t) => t.startMs)).size, 117);
  }
  return starts.map((t) => {
    const { startMs, panel, phase } = t;
    assert(panel === 'older' || panel === 'recent');
    const m = panels[panel],
      begin = m.timestamps.indexOf(startMs);
    assert(calendar(m).some((g) => g.index === begin && g.phase === phase));
    const openings = (x: Trace) => x.decisions.filter((d): d is TempoOffer => d.action === 'opening');
    const attempts = openings(t);
    const checked = attempts.map((offer) => ({ offer, terms: auditTempoTerms(offer) }));
    const startUtc = new Date(startMs).toISOString();
    const accepted = checked.find(({ offer }) => offer.admitted);
    const submitted = accepted?.offer;
    const deferred = checked.filter(({ offer }) => !offer.admitted);
    const compute = (entry: (typeof checked)[number] | undefined) => {
      if (!entry) return null;
      const { offer: a, terms } = entry;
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
        ...terms,
        ...result,
      };
    };
    const first = compute(accepted);
    const change = (scenario: string) => {
      const tape = all.find((x) => x.scenario === scenario && x.startMs === startMs);
      assert(tape && tape.phase === phase && tape.panel === panel);
      assert.deepEqual(openings(tape), attempts);
      assert.equal(submitted?.at, tape.events[0]?.at);
      assert.equal(submitted?.input, tape.events[0]?.input);
      assert.equal(submitted?.minimum, tape.events[0]?.minimum);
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
  process.stdout.write(JSON.stringify(tempoAudit(), null, 2) + '\n');
}
