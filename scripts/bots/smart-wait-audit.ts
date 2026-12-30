/**
 * Postscore audit of Wait against Margin and Confirm using completed development ledgers only.
 * node --import tsx scripts/bots/smart-wait-audit.ts > NEW_FILE.json
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromCodec, toCodec } from '@/features/bot-trading/amounts';
import { compareTiming } from './smart-confirm-audit';
import type { openingWait } from './smart-wait-comparison';

type Reference = 'margin' | 'confirm';
type Calendar = Parameters<typeof compareTiming>[0];
type Openings = ReturnType<typeof openingWait>;

/**
 * Translate only the treatment label for the frozen timing audit. Sum actual fees at 18 decimals.
 * Fee-only debits include all attempts in a failed session without fills. Retried sessions with
 * fills contribute to total fees only because the ledger cannot isolate the failed attempt's fee.
 */
function ledger(csv: string, expected: Reference | 'wait', calendar: Calendar) {
  const lines = csv.trimEnd().split('\n');
  let total = 0n,
    only = 0n,
    count = 0;
  for (let i = 2; i < lines.length; i += 2) {
    const fields = lines[i].split(',');
    assert.equal(fields[4], expected, 'Unexpected arm');
    fields[4] = expected === 'wait' ? 'confirm' : 'margin';
    lines[i] = fields.join(',');
    if (fields[3] !== calendar.scenario || (!calendar.daily && fields[2] !== '0') || fields[5] !== 'accepted') continue;
    const fees = BigInt(toCodec(fields[8], 18));
    total += fees;
    if (fields[10] === '0' && fields[13] !== '0') {
      only += fees;
      count++;
    }
  }
  return {
    csv: lines.join('\n') + '\n',
    count,
    fees: { totalFeesXor: fromCodec(String(total), 18), feeOnlyXor: fromCodec(String(only), 18) },
  };
}

/** Pair the two policies by review and start, retaining refused starts in the cash denominators. */
export function compareWaitTiming(calendar: Calendar, reference: Reference, prior: string, wait: string) {
  const baseline = ledger(prior, reference, calendar);
  const candidate = ledger(wait, 'wait', calendar);
  const result = compareTiming(calendar, baseline.csv, candidate.csv);
  assert.equal(result.baseline.feeOnly, baseline.count);
  assert.equal(result.candidate.feeOnly, candidate.count);
  return {
    ...result,
    baseline: { ...result.baseline, ...baseline.fees },
    candidate: { ...result.candidate, ...candidate.fees },
  };
}

/** Verify all six clocks and alignments per comparator against their archived opening counts. */
export function waitAudit() {
  const root = 'docs/reports/smart-wait/';
  const openings: Record<Reference, Openings> = JSON.parse(readFileSync(root + 'openings.json', 'utf8'));
  const wait = readFileSync(root + 'grants.csv', 'utf8');
  const compare = (reference: Reference) => {
    const prior = readFileSync('docs/reports/smart-' + reference + '/grants.csv', 'utf8');
    const rows = openings[reference];
    assert.equal(rows.length, 6);
    return (['direct', 'delay', 'delayHalf'] as const).flatMap((scenario) =>
      [false, true].map((daily) => {
        const row = rows.find((r) => r.scenario === scenario && r.daily === daily);
        assert(row);
        const result = compareWaitTiming(row, reference, prior, wait);
        assert.equal(result.scheduled, daily ? 177 : 14);
        assert.equal(result.accepted, daily ? 117 : 10);
        assert.equal(result.accepted, row.accepted);
        assert.deepEqual(result.transitions, row.transitions);
        assert.equal(result.timing.earlier, row.firstBid.earlier);
        assert.equal(result.timing.later, row.firstBid.later);
        assert.equal(result.timing.same, row.firstBid.sameTime);
        return result;
      })
    );
  };
  const margin = compare('margin'),
    confirm = compare('confirm');
  for (const [i, row] of margin.entries()) assert.deepEqual(row.candidate, confirm[i].candidate);
  return { margin, confirm };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 2);
  process.stdout.write(JSON.stringify(waitAudit(), null, 2) + '\n');
}
