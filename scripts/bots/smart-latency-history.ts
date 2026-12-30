/** Receipt-only state for a series of nonoverlapping paper grants on the same route. */
import assert from 'node:assert/strict';
import { observedBid, type BidObservation } from '@/features/bot-trading/latency/observation';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';

const HOUR = 3600000;
const GRANT = 336 * HOUR;
interface Chain {
  end: number;
  receipts: BidObservation[];
}

/**
 * Use each simulated order's quote instant as the pre-sign observation. Allow a
 * full extra hour for reconciliation. A pending swap never becomes a sample.
 */
export function buyObservations(start: number, replay: Pick<QuantReplay, 'fills' | 'failedFills'>) {
  assert(Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(start + GRANT));
  const rows = [...replay.fills, ...(replay.failedFills ?? [])]
    .filter((f) => f.side === 'buy')
    .sort((a, b) => a.timestamp - b.timestamp);
  let last = start - 1;
  return rows.map((f) => {
    assert(f.quotedAt !== undefined && f.quotedAt > last && f.timestamp < start + GRANT);
    const sample = observedBid(f.quotedAt, f.timestamp, f.timestamp + HOUR, 'reason' in f);
    assert(sample);
    last = f.timestamp;
    return Object.freeze(sample);
  });
}

/** Each calendar, market and stress path has its own history and its own reset boundary. */
export class GrantHistory {
  private readonly chains = new Map<string, Chain>();
  /** Start once, commit once. Refuse overlap, reversed grants or replaying into another scenario. */
  open(panel: string, phase: number, scenario: string, start: number) {
    assert(
      panel &&
        scenario &&
        Number.isSafeInteger(phase) &&
        phase >= 0 &&
        phase < 14 &&
        Number.isSafeInteger(start) &&
        start > 0 &&
        Number.isSafeInteger(start + GRANT)
    );
    const key = JSON.stringify([panel, phase, scenario]);
    const chain = this.chains.get(key) ?? { end: 0, receipts: [] };
    assert(chain.end <= start, 'Overlapping grants');
    const history = Object.freeze(chain.receipts.filter((x) => start - x.includedAt < GRANT));
    const active = { end: Infinity, receipts: [] };
    this.chains.set(key, active);
    return {
      history,
      close: (result: Pick<QuantReplay, 'fills' | 'failedFills'>) => {
        assert(this.chains.get(key) === active, 'Closed grant');
        this.chains.set(key, { end: start + GRANT, receipts: buyObservations(start, result) });
      },
    };
  }
}
