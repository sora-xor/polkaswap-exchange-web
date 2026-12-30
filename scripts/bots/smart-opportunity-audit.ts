/** Measure realized missed exits only after both policies have finished scoring. */
import assert from 'node:assert/strict';
import type { QuantReplay } from '@/features/bot-trading/quant-loop';
import { executionResult } from './smart-execution';
import { HOUR, units, xor } from './smart-validation-replay';
import type { OpportunityReplay } from './smart-opportunity-ledger';
import type { OpportunityEvent } from './smart-opportunity-rule';

/** Both branches pay for all later attempts. Preserve the difference between cash, marks and an unresolved sale. */
function snapshot(replay: QuantReplay, at: number) {
  const result = executionResult(replay);
  const receipt = replay.fills.find((f) => f.quotedAt === at);
  const failure = replay.failedFills?.find((f) => f.quotedAt === at);
  const near = replay.equity.findLast((p) => p.timestamp <= at + 2 * HOUR);
  assert(near);
  return {
    receipt: receipt ? 'filled' : failure ? 'failed' : 'none',
    netReceiptXor: receipt
      ? xor(units(receipt.output) - units(receipt.fee))
      : failure
        ? xor(-units(failure.fee))
        : null,
    markTime: near.timestamp,
    markedEquityWithinTwoHours: near.value,
    cashXor: xor(result.cash),
    markedXor: xor(result.marked),
    feesXor: xor(result.fees),
    drawdownBps: Number(result.drawdown),
    failed: result.failures,
    open: result.unsold,
    pending: result.pending,
  };
}

interface RecordTrace {
  arm: string;
  scenario: string;
  startMs: number;
  events?: OpportunityEvent[];
}

/** Fork each eligible decision exactly once on the same truncated market and clock. No downstream result enters the policy. */
export function withOpportunityAudit(run: OpportunityReplay) {
  const jobs: { args: Parameters<OpportunityReplay>; events: OpportunityEvent[]; result: QuantReplay }[] = [];
  const collect: OpportunityReplay = (...args) => {
    const options = args[6];
    assert.equal(options.auditFlipAt, undefined);
    if (!options.opportunity || !options.observeOpportunity) return run(...args);
    const events: OpportunityEvent[] = [];
    const result = run(args[0], args[1], args[2], args[3], args[4], args[5], {
      ...options,
      observeOpportunity: (event) => {
        events.push(event);
        options.observeOpportunity?.(event);
      },
    });
    jobs.push({ args, events, result });
    return result;
  };
  const audit = (traces: RecordTrace[]) => {
    const arms = traces.filter((r) => r.arm === 'opportunity');
    assert.equal(arms.length, jobs.length);
    return jobs.flatMap(({ args, events, result }, j) => {
      const [market, strategy, from, to, costs, prefix, options] = args;
      const { startMs, scenario } = arms[j];
      assert.equal(startMs, market.timestamps[from]);
      assert.deepEqual(events, arms[j].events);
      return events.flatMap((event, index) => {
        if (!event.score) return [];
        const { at, action } = event;
        const changed: OpportunityEvent[] = [];
        const alternative = run(market, strategy, from, to, costs, prefix, {
          ...options,
          auditFlipAt: at,
          observeOpportunity: (e) => changed.push(e),
        });
        assert.deepEqual(changed.slice(0, index), events.slice(0, index));
        assert.deepEqual(changed[index], { ...event, action: action === 'wait' ? 'submit' : 'wait' });
        const submit = snapshot(action === 'submit' ? result : alternative, at);
        const wait = snapshot(action === 'wait' ? result : alternative, at);
        assert.equal(wait.receipt, 'none');
        assert.notEqual(submit.receipt, 'none');
        return [
          {
            startMs,
            scenario,
            at,
            action,
            submit,
            wait,
            missedCashXor: xor(units(submit.cashXor) - units(wait.cashXor)),
            missedMarkedXor: xor(units(submit.markedXor) - units(wait.markedXor)),
          },
        ];
      });
    });
  };
  return { collect, audit };
}
