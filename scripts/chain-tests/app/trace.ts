/** Read every finalized block of the private chain for the trading account, independently of the app. */
import { DAI } from '../lib/amounts';
import { accountAt, eventsAt, poolReserves, readOutcome } from '../lib/blocks';

import type { ApiPromise } from '@polkadot/api';
import type { AccountState, IncludedOrder, TraceBlock } from './checks';

/** Balances and nonce of `address` in one block, as text for the evidence. */
async function accountState(api: ApiPromise, hash: string, address: string): Promise<AccountState> {
  const { nonce, xor, dai } = await accountAt(api, address, hash);
  return { nonce, xor: xor.toString(), dai: dai.toString() };
}

async function readBlock(api: ApiPromise, hash: string, at: number, address: string) {
  const [{ block }, account] = await Promise.all([api.rpc.chain.getBlock(hash), accountState(api, hash, address)]);
  const own = block.extrinsics.flatMap((extrinsic, index) =>
    extrinsic.isSigned && extrinsic.signer.toString() === address ? [{ extrinsic, index }] : []
  );
  const records = own.length ? await eventsAt(api, hash) : [];
  const parent = block.header.parentHash.toHex();
  const before = own.length ? await poolReserves(api, DAI, parent) : undefined;
  const orders = own.map(({ extrinsic, index }): IncludedOrder => {
    const { success, error, feeWithdrawn, exchanges } = readOutcome(api, records, index);
    const events = records.filter(({ phase }) => phase.isApplyExtrinsic && phase.asApplyExtrinsic.eq(index));
    return {
      hash: extrinsic.hash.toHex(),
      index,
      nonce: extrinsic.nonce.toNumber(),
      success,
      bytes: extrinsic.encodedLength,
      fee: feeWithdrawn.map(String),
      exchanges: exchanges.map(({ amountIn, amountOut, sources }) => ({
        amountIn: amountIn.toString(),
        amountOut: amountOut.toString(),
        sources,
      })),
      poolBefore: before!.map(String),
      events: events.map(({ event }) => `${event.section}.${event.method}${event.data.toString()}`),
      ...(error ? { error } : {}),
    };
  });
  const row: TraceBlock = { height: block.header.number.toNumber(), hash, at, account, orders };
  return { row, parent };
}

/** Blocks in order, without a gap from the first one on. */
export class ChainTrace {
  readonly blocks: TraceBlock[] = [];
  /** Set when a block could not be read. The run is then inconclusive and must stop. */
  failure: unknown;
  private stop: (() => void) | undefined;
  private turn: Promise<void> = Promise.resolve();

  /** Follow finalized heads and fill in every block between two of them. */
  static async follow(api: ApiPromise, address: string): Promise<ChainTrace> {
    const trace = new ChainTrace();
    trace.stop = await api.rpc.chain.subscribeFinalizedHeads((header) => {
      const at = Date.now();
      const head = header.hash.toHex();
      trace.turn = trace.turn
        .then(() => trace.extend(api, head, header.number.toNumber(), at, address))
        .catch((error: unknown) => {
          trace.failure ??= error;
        });
    });
    return trace;
  }

  get height(): number {
    return this.blocks.at(-1)?.height ?? 0;
  }

  /** Wait for blocks that are still being read, then stop following. */
  async close(): Promise<void> {
    this.stop?.();
    await this.turn;
  }

  private async extend(api: ApiPromise, head: string, height: number, at: number, address: string) {
    const previous = this.blocks.at(-1);
    if (previous && height <= previous.height) return;
    const added: TraceBlock[] = [];
    let hash = head;
    do {
      const { row, parent } = await readBlock(api, hash, at, address);
      added.unshift(row);
      hash = parent;
    } while (previous && added[0].height > previous.height + 1);
    if (previous && hash !== previous.hash) throw new Error(`Finalized block ${previous.height} was replaced`);
    this.blocks.push(...added);
  }
}
