import assert from 'node:assert/strict';
import type { Page } from '@playwright/test';
import { FPNumber } from '../../../../src/lib/substrate/math';

const HOUR = 3_600_000;
const START = Date.parse('2026-03-01T00:00Z');
// The last pre-recovery block had no successor in the next hour. The following 141
// hours had no close. No other absent, interpolated or out-of-order observation is valid.
const FIRST_MISSING = Date.parse('2026-10-25T15:00Z');
const LAST_MISSING = Date.parse('2026-10-31T12:00Z');

interface Decision {
  id: string;
  direction: string;
  selected: boolean;
}

/** Reconcile each public decision with its execution hour and exact directional network fee. */
export function reconcileBotHistory(rows: Decision[], endAt: number, buy: string, sell: string) {
  const hours = (endAt - START) / HOUR;
  assert(Number.isSafeInteger(hours) && hours > 1 && hours <= 10_000, 'Invalid hourly study window');
  assert(/^0\.1\d{0,17}$/.test(buy) && /^0\.1\d{0,17}$/.test(sell), 'Unexpected XOR network fees');
  const fees = { Buy: FPNumber.fromNatural(buy), Sell: FPNumber.fromNatural(sell) };
  let total = FPNumber.ZERO;
  let fills = 0;
  let index = 0;
  // The first observed candle is the first signal. Every subsequent close executes
  // one selected or excluded decision (research.ts), including after the recovery.
  for (let timestamp = START + 2 * HOUR; timestamp <= endAt; timestamp += HOUR) {
    if (timestamp >= FIRST_MISSING && timestamp <= LAST_MISSING) continue;
    const row = rows[index];
    assert.equal(row?.id, `trade-${index}-${timestamp}`, `Unexpected close at ${new Date(timestamp).toISOString()}`);
    assert(row.direction === 'Buy' || row.direction === 'Sell', 'Unknown direction');
    if (row.selected) {
      total = total.add(fees[row.direction]);
      fills++;
    }
    index++;
  }
  assert.equal(index, rows.length, 'Unexpected additional decisions');
  const observed = index + 1;
  const coverage = observed / hours;
  return {
    startAt: START + HOUR,
    endAt,
    coverage,
    percent: FPNumber.fromNatural(String(coverage)).mul(FPNumber.HUNDRED).toFixed(2),
    missing: hours - observed,
    fills,
    networkFeeXor: total.toString(),
    lastId: rows.at(-1)!.id,
  };
}

/** Read all ledger pages through the public controls, with no access to application state. */
export async function readBotLedger(element: Element): Promise<Decision[]> {
  const paint = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const buttons = element.querySelectorAll<HTMLButtonElement>('.ledger-pagination button');
  const previous = buttons[0];
  const next = buttons[buttons.length - 1];
  for (let count = 0; !previous.disabled && count < 300; count++) {
    previous.click();
    await paint();
  }
  const result: Decision[] = [];
  for (let count = 0; count < 300; count++) {
    for (const row of element.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
      result.push({
        id: row.cells[0].querySelector('button')!.textContent!.trim(),
        direction: row.cells[2].textContent!.trim(),
        selected: !!row.cells[3].querySelector('.selection-dot.included'),
      });
    }
    if (next.disabled) return result;
    next.click();
    await paint();
  }
  throw new Error('The real trade ledger did not terminate within its 10,000-candidate bound.');
}

/** Check the exact observed range, complete archive, later gap disclosure and actual fills. */
export async function verifyBotHistory(page: Page, expected: number, startedAt: number) {
  const field = (id: string) => page.getByTestId(id);
  const text = async (id: string) => (await field(id).textContent())!.trim();
  await field('research-trade-filter').selectOption('all');
  const rows = await field('research-ledger').evaluate(readBotLedger);
  assert.equal(rows.length, expected);
  const range = await text('research-available-range');
  const dates = range.match(/\d{4}-\d{2}-\d{2} \d{2}:00/g);
  assert.equal(dates?.length, 2, 'Missing UTC observations');
  assert.equal(dates![0], '2026-03-01 01:00');
  const end = Date.parse(dates![1].replace(' ', 'T') + 'Z');
  assert(end >= Math.floor(startedAt / HOUR) * HOUR && end <= Date.now(), 'Stale or future history');
  const summary = reconcileBotHistory(
    rows,
    end,
    await text('research-network-fee'),
    await text('research-sell-network-fee')
  );
  assert.equal(await text('playground-history-coverage'), `Data coverage: ${summary.percent}%`);
  if (summary.missing) {
    assert.match(await text('validation-notes'), /incomplete history coverage/);
    assert.match(await text('validation-samples'), /^0 of 3 test periods meet the sample screen/);
  }
  assert.equal(await text('research-executions'), String(summary.fills));
  assert.equal(
    (await field('research-costs').locator('b').first().textContent())!.trim(),
    `${summary.networkFeeXor} XOR`
  );
  return summary;
}
