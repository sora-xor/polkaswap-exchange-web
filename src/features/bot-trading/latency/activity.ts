/** Read-only diagnostics for the current Smart activity panel. No signing, scheduling or settlement authority. */
import { shallowRef, watch } from 'vue';
import { sameBotAccount } from '../account-identity';
import { usesTimingRules } from '../quote-target';
import type { BotDefinition, BotOrder } from '../types';
import { observedBid, type BidObservation } from './observation';

interface Reader {
  orders: (botId: string) => Promise<BotOrder[]>;
  eligible: (bot: BotDefinition, orders: BotOrder[]) => BotOrder[];
  blocks: (order: BotOrder) => Promise<{ headAt: number; includedAt: number } | undefined>;
}

/** Load only when there are Smart receipts to inspect. Use the normal read-only ledger transaction. */
async function createReader(): Promise<Reader> {
  const [{ createBotStorage }, { bidOrders }, { readBidBlocks }] = await Promise.all([
    import('../storage'),
    import('./orders'),
    import('./chain'),
  ]);
  const storage = createBotStorage();
  return { orders: storage.listOrders, eligible: bidOrders, blocks: readBidBlocks };
}

/** Only the visible, connected account can initiate these reads. Keep the scope stable through unrelated re-renders. */
export function useBidTiming(
  selected: () => BotDefinition | null,
  address: () => string | undefined,
  connection: () => string,
  currentConnection: () => string,
  load = createReader
) {
  const results = shallowRef<ReadonlyMap<string, BidObservation>>(new Map());
  let reader: Promise<Reader> | undefined;
  watch(
    () => {
      const bot = selected(),
        account = address();
      if (
        !bot ||
        bot.mode !== 'live' ||
        !account ||
        !sameBotAccount(bot.account, account) ||
        !usesTimingRules(bot.strategy.quotePolicy)
      )
        return;
      const recent = bot.activity
        .slice()
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 50)
        .filter((e) => e.txHash && (e.kind === 'trade' || e.kind === 'error'));
      if (!recent.length) return;
      return JSON.stringify([
        bot.id,
        bot.account,
        account,
        bot.network,
        bot.strategy.quotePolicy,
        connection(),
        recent.map((e) => [e.id, e.txHash, e.kind, e.message, e.timestamp]),
      ]);
    },
    async (scope, _, cleanup) => {
      results.value = new Map();
      const bot = selected();
      if (!scope || !bot) return;
      const identity = connection();
      let active = true;
      cleanup(() => {
        active = false;
      });
      const valid = () => active && identity === currentConnection();
      try {
        const api = await (reader ??= load());
        if (!valid()) return;
        const orders = await api.orders(bot.id);
        if (!valid()) return;
        const visible = bot.activity
          .slice()
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 50);
        const eligible = api.eligible(bot, orders);
        // Bound the total number of archive reads on an activity refresh. Never poll or run bids in parallel.
        const bids = visible.flatMap((e) => eligible.filter((o) => o.id === e.id)).slice(0, 4);
        for (const bid of bids) {
          if (!valid()) return;
          const times = await api.blocks(bid);
          if (!valid()) return;
          if (!times) continue;
          const sample = observedBid(times.headAt, times.includedAt, Date.now(), bid.status === 'failed');
          if (sample) results.value = new Map(results.value).set(bid.id, sample);
        }
      } catch {
        if (active) reader = undefined;
      }
    },
    { immediate: true, flush: 'sync' }
  );
  return results;
}

/** Format exact elapsed milliseconds using the browser's localized seconds unit. */
export function bidDuration(bid: BidObservation, locale?: string) {
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', maximumFractionDigits: 3 }).format(
    (bid.includedAt - bid.headAt) / 1000
  );
}
