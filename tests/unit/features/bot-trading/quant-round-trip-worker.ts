/** Offline worker for contiguous starts of the exhaustive round-trip study. */
import { toCodec } from '@/features/bot-trading/amounts';
import {
  prefixSums,
  replayQuantCandidate,
  type QuantCandidate,
  type QuantMarket,
  type QuantReplayCosts,
} from '@/features/bot-trading/quant-loop';

export interface ReplayBatch {
  candidates: QuantCandidate[];
  duration: number;
  starts: [panel: number, from: number][];
}

export type WindowResult = [change: bigint, trades: number, losingSales: number];

if (!process.send) throw new Error('Round-trip replay requires a worker');
const send = process.send.bind(process);
process.once('message', ({ markets, costs }: { markets: QuantMarket[]; costs: QuantReplayCosts }) => {
  const prefixes = markets.map(prefixSums);

  /** Reuse only price history. Each call starts a new ledger with exactly 10 XOR. */
  function replayBatch({ candidates, duration, starts }: ReplayBatch): WindowResult[][] {
    return candidates.map((candidate) =>
      starts.map(([panel, from]) => {
        const market = markets[panel];
        const result = replayQuantCandidate(market, candidate, from, from + duration, costs, prefixes[panel]);
        if (result.xorBalance !== undefined)
          throw new Error(
            `Open DAI position for ${candidate.quotePolicy} at ${market.timestamps[from]} after ${duration}h`
          );
        return [
          BigInt(toCodec(result.equity.at(-1)!.value, 18)) - 10n ** 19n,
          result.trades,
          result.fills.filter((fill) => fill.roundTripNetXor?.startsWith('-')).length,
        ];
      })
    );
  }

  process.on('message', (batch: ReplayBatch) => {
    send({ result: replayBatch(batch) });
  });
  send({ ready: true });
});
