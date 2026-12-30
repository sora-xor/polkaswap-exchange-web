/** Hand-built replay ledgers for the viability metrics. Every cash amount
 * follows from the listed attempts, never from the code under test. */
import { NETWORK } from '../../../../../scripts/bots/smart-dual-margin-model';
import { HOUR, units, xor } from '../../../../../scripts/bots/smart-validation-replay';
import {
  ledgerSessions,
  SPAN,
  type LedgerOrder,
  type LedgerRun,
} from '../../../../../scripts/bots/smart-viability-metrics';

export const flat = { x: '1', t: '1' };
export const START = 1000 * HOUR;
export const PERIOD = 336 * HOUR;
export const GROSS = units('1');
export const NET = (GROSS * 994n) / 1000n;
export const DAI = units('5');
export type Row = LedgerRun['outcomes'][number]['rows'][number];
export type Step = {
  side: 'buy' | 'sell';
  status?: LedgerOrder['status'];
  output?: bigint;
  part?: bigint;
  delay?: number;
};

/** Build one wallet from an ordered list of attempts, one hour apart. The
 * sale pool charge is supplied, so cash and total fees follow by hand. */
export function wallet(
  startMs: number,
  index: number,
  steps: Step[],
  options: { salePool?: bigint; mark?: bigint } = {}
) {
  let held = 0n,
    cash = 0n,
    pool = 0n,
    included = 0,
    fills = 0,
    cycles = 0;
  const failed = { buy: 0, sell: 0 };
  const traces = steps.map((s, i): LedgerOrder => {
    const status = s.status ?? 'filled';
    const input = s.side === 'buy' ? NET : (s.part ?? held);
    const output = s.side === 'buy' ? DAI : s.output!;
    if (status !== 'pending') {
      included++;
      cash -= NETWORK;
    }
    if (status === 'failed') failed[s.side]++;
    if (status === 'filled') {
      fills++;
      if (s.side === 'buy') {
        cash -= GROSS;
        pool += GROSS - NET;
        held = DAI;
      } else {
        cash += output;
        held -= input;
        if (!held) cycles++;
      }
    }
    const quotedAt = startMs + (i + 1) * HOUR;
    return {
      wallet: index,
      quotedAt,
      due: status === 'pending' ? startMs + SPAN + 1 : quotedAt + (s.delay ?? 60) * 1000,
      side: s.side,
      input: String(input),
      fee: String(NETWORK),
      output: status === 'filled' ? String(output) : null,
      status,
    };
  });
  const row: Row = {
    scenario: 'test',
    arm: 'reference',
    panel: 'older',
    phase: 0,
    startMs,
    wallet: index,
    accepted: true,
    cashXor: xor(cash),
    markedXor: xor(held ? cash + (options.mark ?? 0n) : cash),
    feesXor: xor(BigInt(included) * NETWORK + pool + (options.salePool ?? 0n)),
    drawdownBps: 0,
    fills,
    failures: failed.buy + failed.sell,
    open: held > 0n,
    pending: traces.at(-1)?.status === 'pending',
    cycles,
    failedBuys: failed.buy,
    failedSales: failed.sell,
    collisions: 0,
    collisionMisses: 0,
  };
  return { row, traces };
}
type Built = ReturnType<typeof wallet>;

/** Assemble one schedule from groups of wallets. */
export function ledger(groups: Built[][], name = 'test'): LedgerRun {
  return {
    kind: 'primary',
    carry: false,
    schedule: { name, users: groups[0].length, profile: 'mixed', seed: 17, depth: 50, haircut: 50 },
    outcomes: groups.map((g) => ({
      startMs: g[0].row.startMs,
      rows: g.map((w) => ({ ...w.row, scenario: name })),
      traces: g.flatMap((w) => w.traces),
    })),
  };
}
export const rates = (run: LedgerRun, end = flat) =>
  new Map(run.outcomes.map((g) => [g.startMs, { startMs: g.startMs, initial: flat, end }]));
export const score = (groups: Built[][], end = flat) => {
  const run = ledger(groups);
  return ledgerSessions(run, rates(run, end));
};
export const idle = (startMs: number, index: number) => wallet(startMs, index, []);
/** Sale proceeds leaving exactly `net` spendable XOR after two charges. */
export const sell = (net: bigint, charges = 2n): Step => ({ side: 'sell', output: GROSS + charges * NETWORK + net });
export const refuse = ({ row }: Built): Built => ({ row: { ...row, accepted: false }, traces: [] });
