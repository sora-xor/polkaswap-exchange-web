// @vitest-environment jsdom
import type { Page } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { readBotLedger, reconcileBotHistory, verifyBotHistory } from '../../../e2e/ui/support/bot-history';

const start = Date.parse('2026-03-01T00:00Z');
const hour = 3_600_000;
const buy = '0.100020612589707326';
const sell = '0.100020612589707327';
const rows = [
  { id: `trade-0-${start + 2 * hour}`, direction: 'Buy', selected: true },
  { id: `trade-1-${start + 3 * hour}`, direction: 'Buy', selected: false },
  { id: `trade-2-${start + 4 * hour}`, direction: 'Sell', selected: true },
];

describe('Live bot ledger evidence', () => {
  it('requires every close in a complete window and sums only actual fills in exact XOR units', () => {
    expect(reconcileBotHistory(rows, start + 4 * hour, buy, sell)).toMatchObject({
      percent: '100.00',
      coverage: 1,
      missing: 0,
      fills: 2,
      networkFeeXor: '0.200041225179414653',
    });
  });

  it('accepts precisely the October recovery gap and requires all subsequent hours', () => {
    const decisions = [];
    for (let time = start + 2 * hour; time <= start + 7208 * hour; time += hour) {
      if (time >= Date.parse('2026-10-25T15:00Z') && time < Date.parse('2026-10-31T13:00Z')) continue;
      decisions.push({ id: `trade-${decisions.length}-${time}`, direction: 'Sell', selected: false });
    }
    expect(reconcileBotHistory(decisions, start + 7208 * hour, buy, sell)).toMatchObject({
      percent: '98.02',
      coverage: 7066 / 7208,
      missing: 142,
    });
    expect(() => reconcileBotHistory(decisions.slice(0, -1), start + 7208 * hour, buy, sell)).toThrow(/close/);
    const i = decisions.findIndex((row) => row.id.endsWith(String(Date.parse('2026-10-31T13:00Z'))));
    decisions[i].id = `trade-${i}-${Date.parse('2026-10-31T12:00Z')}`;
    expect(() => reconcileBotHistory(decisions, start + 7208 * hour, buy, sell)).toThrow(/close/);
  });

  it('rejects missing, duplicate, reordered, additional or unaligned observations and invalid fees', () => {
    for (const invalid of [rows.slice(1), [rows[0], rows[0]], [...rows].reverse(), [...rows, rows[2]]]) {
      expect(() => reconcileBotHistory(invalid, start + 4 * hour, buy, sell)).toThrow();
    }
    expect(() => reconcileBotHistory(rows, start + 4 * hour + 1, buy, sell)).toThrow(/window/);
    expect(() => reconcileBotHistory(rows, start + 4 * hour, '0.0007', sell)).toThrow(/fees/);
    expect(() => reconcileBotHistory([{ ...rows[0], direction: 'Other' }], start + 2 * hour, buy, sell)).toThrow(
      /direction/
    );
  });

  it('rewinds and visits each public ledger page exactly once', async () => {
    const ledger = document.createElement('div');
    ledger.innerHTML =
      '<div class="ledger-pagination"><button></button><button></button></div><table><tbody></tbody></table>';
    const [previous, next] = ledger.querySelectorAll('button');
    const render = (index: number) => {
      previous.disabled = index === 0;
      next.disabled = index === rows.length - 1;
      const row = rows[index];
      ledger.querySelector('tbody')!.innerHTML =
        `<tr><td><button>${row.id}</button></td><td></td><td>${row.direction}</td><td><span class="selection-dot ${row.selected ? 'included' : ''}"></span></td></tr>`;
      previous.onclick = () => render(index - 1);
      next.onclick = () => render(index + 1);
    };
    render(1);
    await expect(readBotLedger(ledger)).resolves.toEqual(rows);
  });

  it('rejects stale ranges and misleading fee or coverage labels', async () => {
    const fields: Record<string, string> = {
      'research-available-range': '2026-03-01 01:00 — 2026-03-01 04:00 (UTC)',
      'research-network-fee': buy,
      'research-sell-network-fee': sell,
      'playground-history-coverage': 'Data coverage: 100.00%',
      'research-executions': '2',
      'research-costs': '0.200041225179414653 XOR',
    };
    const page = {
      getByTestId: (id: string) => ({
        selectOption: vi.fn(),
        evaluate: () => rows,
        textContent: () => fields[id],
        locator: () => ({ first: () => ({ textContent: () => fields[id] }) }),
      }),
    } as unknown as Page;
    await expect(verifyBotHistory(page, 3, start + 4 * hour)).resolves.toMatchObject({ fills: 2 });
    await expect(verifyBotHistory(page, 3, start + 5 * hour)).rejects.toThrow(/Stale/);
    fields['research-costs'] = '0 XOR';
    await expect(verifyBotHistory(page, 3, start + 4 * hour)).rejects.toThrow();
    fields['playground-history-coverage'] = 'Data coverage: 99.99%';
    await expect(verifyBotHistory(page, 3, start + 4 * hour)).rejects.toThrow();
  });
});
