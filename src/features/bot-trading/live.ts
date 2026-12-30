import { Keyring } from '@polkadot/keyring';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsHex, sha256AsU8a } from '@polkadot/util-crypto';
import { canonicalizeAgentIntent } from '@/features/agent-trading/intent';
import { createPolkaswapAgentApi } from '@/features/agent-trading/service';
import { buildSwapCall } from '@/features/agent-trading/swap-call';
import { api as walletApi } from '@/lib/soraneo-wallet/src/api';
import { getWallet, isInternalSource } from '@/lib/soraneo-wallet/src/services/wallet';
import { FPNumber } from '@/lib/substrate/math';
import { SoraPrefix } from '@/lib/substrate/sdk/apiAccount';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { codec, fromCodec, toCodec } from './amounts';
import { botAccountKey, sameBotAccount } from './account-identity';
import { assertTradeFunds } from './allocation';
import { assessGoalTradeAdmission } from './goalAdmission';
import { fetchBotMarketSnapshot, maySplitPlan } from './market';
import { canSplitSale, partialInput, saleBand } from './liquidation';
import { isPairPolicy, recordsTradeTime, usesStagedExits } from './quote-target';
import { manualPauseId, pausedByUser } from './run-continuity';
import { fetchBotHistory } from './history';
import { readHistoryIdentity } from './playground-history';
import { readFinalizedDiscoveryCampaignMark } from './campaign-mark';
import { validateDiscoveryCampaign, type DiscoveryCampaign, type DiscoveryCampaignMark } from './campaign';
import {
  assertLegacyGoalRecords,
  copyGoalStorageData,
  hasGoalExecutionMarker,
  readGoalExecutionBot,
} from './goal-storage';
import {
  assertAllocations,
  assertPrepared,
  assertPreparedContext,
  assertQuote,
  assertSession,
  consentIdentity,
  passesPaperQuotePolicy,
  pendingOrder,
  proposalInput,
  validatePolicy,
} from './policy';
import {
  BOT_LEGACY_EXPIRY_BLOCKS,
  BOT_RECEIPT_SCAN_LEAD_BLOCKS,
  botOrderEraEnd,
  botOrderExpiryWindow,
  provesBotOrderExpired,
} from './order-expiry';
import { BotFlagged, faultReason } from './execution-faults';
import type {
  BotAsset,
  BotCandle,
  BotDefinition,
  BotGoal,
  BotGoalState,
  BotOrder,
  BotSession,
  TradeProposal,
} from './types';
import {
  acceptsSaleMinimum,
  acceptsPaperQuote,
  evaluateStrategy,
  isLiveSmart,
  canResumePairSale,
  requiredSmartCloses,
  type PaperFill,
} from './engine';
import type {
  BotFlagOptions,
  BotFlagResult,
  BotSettlement,
  BotStorage,
  DiscoveryCampaignStorage,
  GoalEnabledBotStorage,
} from './storage';
import type { GoalLiveDependencies, GoalLiveExecutor } from './goal-live';
import type { GoalExecutionBot } from './goal-execution-types';
import type { AgentPreparedSwap, AgentSwapQuote, PolkaswapAgentApi } from '@/features/agent-trading/types';
import type { AppWallet } from '@/lib/soraneo-wallet/src/consts';
import type { KeyringPair, KeyringPair$Json } from '@polkadot/keyring/types';
import type { SubmittableExtrinsic } from '@polkadot/api-base/types';
import type { Signer } from '@polkadot/types/types';

type Extrinsic = SubmittableExtrinsic<'promise'>;
/** How long a sent order is watched before `reconcile` takes over. The order stays reserved. */
export const BOT_FINALITY_WAIT_MS = 90_000;
/** How long a ledger read may stay silent where nothing else ends the wait for it. */
const LEDGER_READ_LIMIT_MS = 10_000;
/**
 * Receipt errors of the scan time and the connection. They say nothing about a sent order, so its wait ends as for a
 * late one and the scheduler's check of open orders decides.
 */
const UNANSWERED_RECEIPTS = new Set(['bots.errors.pending', 'bots.errors.network', 'bots.errors.session']);
/** Blocks read at the same time while scanning for an order, so a full window fits the 30 s limit. */
const RECEIPT_SCAN_CHUNK = 16;
/**
 * The quote no longer meets the strategy's requirements. No transaction left the browser.
 */
class BotOrderDeclined extends Error {}
/**
 * The scheduler ended the bot's run before the order was sent, for a sleep or for any other reason of its own.
 * Nothing left the browser: the reserved order is released as one that was never sent, and the bot is not flagged.
 */
class BotOrderWithdrawn extends Error {}
/**
 * A failure that a later run would not find again, or that must stop automatic continuation: a loss limit or an
 * order that could not be stored, or a signature that does not fit the order. It is stored as the bot's own fault
 * also when the run has ended meanwhile. It is marked where it happens, because an ordinary read that a sleep cut
 * off can carry the same message.
 */
class BotFault extends Error {}
/** Give a ledger read a limit. Silence shows as little as an error, so it ends as a failed read. */
const withinReadLimit = async <T>(read: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('bots.errors.storage')), LEDGER_READ_LIMIT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};
/**
 * Read a ledger list, and once more at once if that fails: a single aborted read says nothing about the bot. Only for
 * plain reads, which change nothing. A second failure is thrown as it is. The second try has a limit, because the
 * failure of the first one would have ended the wait.
 */
const readTwice = <T>(read: () => Promise<T>): Promise<T> => read().catch(() => withinReadLimit(read()));
/**
 * The node refused the order, or the connection failed as it was sent. The order may have arrived all the same, so
 * it stays reserved, and that is the reason to store. `failure` is the raw error, which is never shown.
 */
class BotSendRefused extends Error {
  constructor(readonly failure: unknown) {
    super('bots.errors.pending');
  }
}

/**
 * A wallet's signer that looks first, each time it is asked. The SDK reads the chain between the call to sign and
 * its question to the wallet, so a look before that call can come too early. A look that throws keeps the
 * wallet from being asked.
 */
export function lookingFirst(signer: Signer, look: () => void): Signer {
  const guarded: Signer = {};
  if (signer.signPayload)
    guarded.signPayload = async (payload) => {
      look();
      if (!signer.signPayload) throw new Error('bots.errors.wallet');
      return signer.signPayload(payload);
    };
  if (signer.signRaw)
    guarded.signRaw = async (raw) => {
      look();
      if (!signer.signRaw) throw new Error('bots.errors.wallet');
      return signer.signRaw(raw);
    };
  if (signer.update) guarded.update = (id, status) => signer.update?.(id, status);
  return guarded;
}
interface SessionSigner {
  /** `beforeSigning` runs after the signer's own reads, right before the wallet is asked. It may throw. */
  sign(tx: Extrinsic, beforeSigning?: () => void): Promise<Extrinsic>;
  lock(): void;
}
interface PrivateSession extends BotSession {
  identity: string;
  source: string;
  signer: SessionSigner;
  timer: ReturnType<typeof setTimeout>;
  campaignGrantId?: string;
  campaignId?: string;
  /** A reviewed close permits at most one attempt, even when the minimum output is declined. */
  lastSmartClose?: number;
}
export interface BotLiveDependencies {
  agent: PolkaswapAgentApi;
  now(): number;
  market: typeof fetchBotMarketSnapshot;
  history: typeof fetchBotHistory;
  identity: typeof readHistoryIdentity;
  campaignMark: typeof readFinalizedDiscoveryCampaignMark;
  balances(bot: BotDefinition): Promise<Record<string, string>>;
  signer(bot: BotDefinition, password?: string): Promise<SessionSigner>;
  build(prepared: AgentPreparedSwap): Extrinsic;
  block(): Promise<number>;
  /**
   * Settle a sent order from finalized blocks: its receipt, a proof that it expired, or null while neither is
   * proved. Before either answer the block it rests on must be final and canonical on a second look. A request
   * that fails rejects with `bots.errors.network`, whatever the node or the socket said.
   *
   * A full expiry scan takes up to 47 request rounds (59 without a stored era end), as polkadot-js also
   * reads the header and runtime version of each block. That fits the 30 s limit up to about 0.6 s per request
   * (0.5 s). Blocks read by an earlier attempt come from the provider's call cache, which makes a retry shorter.
   * Failed block reads are not kept (repository patches of rpc-provider and rpc-core), so a scan that a dropped
   * connection interrupted can complete on its next attempt after the automatic reconnect.
   */
  receipt(
    order: BotOrder,
    candidateBlockHash?: string,
    policy?: BotDefinition['strategy']['quotePolicy']
  ): Promise<BotSettlement | null>;
  acquire(key: string): Promise<() => void>;
  /** Explicit application dependency. A marker or public certificate alone never enables goal execution. */
  goal?: {
    qualification: GoalLiveDependencies['qualification'];
    client?: GoalLiveDependencies['client'];
  };
}
/** Read-only budget readiness; these values are not an allocation or permission to sign. */
export interface BotFundingPreview {
  sufficient: boolean;
  assets: Array<{ asset: BotAsset; availableCodec: string; requiredCodec: string }>;
}
/** What the scheduler lets the executor ask while it works on one order. */
export interface BotExecutionWatch {
  /**
   * Whether the scheduler has ended this bot's run since it handed the order over. It also ends the run, with
   * those of the tab's other bots, when it finds on this call that the computer slept since its last sign of
   * life. Whoever ended the run stores the bot's status, so the executor does not flag the bot.
   */
  withdrawn(): boolean;
  /**
   * Called when a step of the order is done, for the scheduler's warning that nothing moves. A notification only:
   * it answers nothing, and an error it throws is ignored.
   */
  progress?(): void;
}
export interface BotLiveExecutor {
  previewAllocation(bot: BotDefinition): Promise<BotFundingPreview>;
  /**
   * Grant a live session to a stored bot. A bot without a stored record was deleted meanwhile and is refused, and
   * so is one whose stored settings are no longer those of `bot`. A new run also needs the status of `bot` to be the
   * stored one. `endsAt` continues an earlier run until its saved end instead: the stored run must still be open
   * until that time, or the start is refused, as it is when that time has passed. The session is then never longer
   * than a fresh grant.
   */
  authorize(bot: BotDefinition, password?: string, options?: { endsAt?: number }): Promise<void>;
  /** One built-in-wallet unlock for a fixed reviewed campaign of at most three bots. */
  authorizeCampaign(campaignId: string, password: string): Promise<void>;
  stopCampaign(campaignId: string): Promise<void>;
  /**
   * Tell the browser's other tabs that a campaign was paused in storage, so that they end its sessions. With
   * `grantId` only sessions of that grant end, and a late message cannot end a newer one. Best effort: it never
   * throws, and the stored pause holds without it.
   */
  notifyCampaignPaused?(campaignId: string, grantId?: string): void;
  /**
   * Quote, reserve, sign and send one order. With `watch` the executor asks whether the run was withdrawn: once
   * the order is prepared, right before the signature, as the wallet is asked, right before sending, and when a
   * step fails before sending. After a yes it signs and sends nothing, releases what it reserved and returns.
   *
   * Rejects with `BotFlagged` when it stored the failure itself. That includes a withdrawn run whose order could
   * not be released, or that met a fault of its own. After any other error it stored nothing about the bot, for
   * example because the record was no longer running when an ordinary failure was to be stored.
   */
  execute(bot: BotDefinition, proposal: TradeProposal, watch?: BotExecutionWatch): Promise<void>;
  reconcile(bot: BotDefinition, candidateBlockHash?: string): Promise<void>;
  /** Revoke immediately. New-protocol goals additionally return a durable pause promise. */
  stop(botId: string): void | Promise<void>;
  dispose(): void;
}
export interface BotChainEvent {
  phase?: { isApplyExtrinsic: boolean; asApplyExtrinsic: { toNumber(): number } };
  event: { section: string; method: string; data: ArrayLike<unknown> };
}
const value = (item: unknown): string => {
  if (item && typeof item === 'object' && 'code' in item) return String(item.code);
  return String(item);
};
/** Decode only this extrinsic's finalized swap and fee events; never estimate settled proceeds. */
export function parseBotReceipt(order: BotOrder, records: readonly BotChainEvent[], txIndex: number): BotSettlement {
  let success = 0;
  let failed = 0;
  let outputCodec: string | undefined;
  let feeCodec: string | undefined;
  for (const record of records) {
    if (!record.phase?.isApplyExtrinsic || record.phase.asApplyExtrinsic.toNumber() !== txIndex) continue;
    const { section, method, data } = record.event;
    if (section === 'system' && method === 'ExtrinsicSuccess') success++;
    if (section === 'system' && method === 'ExtrinsicFailed') failed++;
    if (section === 'xorFee' && method === 'FeeWithdrawn' && sameBotAccount(value(data[0]), order.account)) {
      const feeAsset = data.length === 3 ? value(data[1]) : XOR.address;
      if (feeAsset !== order.feeAsset || feeCodec !== undefined) throw new Error('bots.errors.receipt');
      feeCodec = codec(value(data[data.length - 1])).toString();
    }
    if (section === 'liquidityProxy' && method === 'Exchange') {
      if (
        outputCodec !== undefined ||
        !sameBotAccount(value(data[0]), order.account) ||
        value(data[2]) !== order.inputAsset ||
        value(data[3]) !== order.outputAsset ||
        codec(value(data[4])) !== codec(order.inputCodec)
      )
        throw new Error('bots.errors.receipt');
      outputCodec = codec(value(data[5])).toString();
    }
  }
  if (
    !((success === 1 && failed === 0) || (success === 0 && failed === 1)) ||
    feeCodec === undefined ||
    (success === 1 ? outputCodec === undefined : outputCodec !== undefined)
  ) {
    throw new Error('bots.errors.receipt');
  }
  return { success: success === 1, outputCodec: success === 1 ? outputCodec! : '0', actualFeeCodec: feeCodec };
}

/** Hash the exact serialized signed envelope for independent finalized inclusion checks. */
export function botSignedEnvelopeDigest(signedHex: string): string {
  if (!/^0x(?:[0-9a-f]{2})+$/i.test(signedHex) || signedHex.length > 8194) throw new Error('bots.errors.receipt');
  return u8aToHex(sha256AsU8a(hexToU8a(signedHex))).slice(2);
}

/** Acquire a browser-wide lifetime lease. Browsers without Web Locks cannot start live sessions. */
async function acquireBrowserLease(key: string): Promise<() => void> {
  if (!globalThis.navigator?.locks?.request) throw new Error('bots.errors.storage');
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request(`polkaswap-bot:${key}`, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
        if (!lock) {
          reject(new Error('bots.errors.busy'));
          return;
        }
        await new Promise<void>((release) => resolve(release));
      })
      .catch(() => reject(new Error('bots.errors.storage')));
  });
}

/** Application-only production adapters; constructing them never unlocks or mutates the shared wallet key. */
export function createBotLiveDependencies(storage: BotStorage, agent: PolkaswapAgentApi): BotLiveDependencies {
  return {
    agent,
    now: () => Date.now(),
    market: fetchBotMarketSnapshot,
    history: fetchBotHistory,
    identity: readHistoryIdentity,
    campaignMark: readFinalizedDiscoveryCampaignMark,
    acquire: acquireBrowserLease,
    block: async () => (await walletApi.api.rpc.chain.getHeader()).number.toNumber(),
    balances: async (bot) => {
      const bots = (await readTwice(() => storage.listBots())).filter(
        (b) => sameBotAccount(b.account, bot.account) && b.network === bot.network
      );
      const addresses = [...new Set([bot, ...bots].flatMap((b) => Object.keys(b.portfolio.holdings)))];
      const entries = await Promise.all(
        addresses.map(async (address) => {
          const asset = await walletApi.assets.getAccountAsset(address, bot.account);
          const balance = asset.balance?.transferable;
          if (balance === undefined) throw new Error('bots.errors.balance');
          return [address, codec(String(balance)).toString()] as const;
        })
      );
      return Object.fromEntries(entries);
    },
    signer: async (bot, password) => {
      const source = agent.status().wallet.source;
      let pair: KeyringPair | undefined;
      let externalSigner: Signer | undefined;
      let revoked = false;
      if (isInternalSource(source as AppWallet)) {
        const accounts = walletApi.keyring.accounts.subject.getValue();
        const json = Object.values(accounts).find((entry) => sameBotAccount(entry.json.address, bot.account))?.json as
          KeyringPair$Json | undefined;
        if (!json?.encoded || !password) throw new Error('bots.errors.wallet');
        // createFromJson never adds to the global wallet keyring or persists this private pair.
        pair = new Keyring({ ss58Format: SoraPrefix }).createFromJson(JSON.parse(JSON.stringify(json)));
        try {
          pair.decodePkcs8(password);
        } catch {
          pair.lock();
          throw new Error('bots.errors.wallet');
        }
        if (!sameBotAccount(pair.address, bot.account)) {
          pair.lock();
          throw new Error('bots.errors.wallet');
        }
      } else {
        const wallet = await getWallet(source as AppWallet);
        const accounts = await wallet.getAccounts();
        if (!accounts?.some((a) => sameBotAccount(a.address, bot.account)) || !wallet.signer)
          throw new Error('bots.errors.wallet');
        externalSigner = wallet.signer;
      }
      return {
        sign: async (tx, beforeSigning) => {
          if (revoked) throw new Error('bots.errors.session');
          if (hasGoalExecutionMarker(bot)) {
            const { signGoalExtrinsic } = await import('./goal-signing');
            if (revoked) throw new Error('bots.errors.session');
            const client = walletApi.api;
            const runtime = client.runtimeVersion;
            const metadata = client.runtimeMetadata;
            const runtimeHex = runtime.toHex();
            const metadataHex = metadata.toHex();
            const genesisHash = client.genesisHash.toHex();
            const nonce = await client.rpc.system.accountNextIndex(bot.account);
            return signGoalExtrinsic({
              transaction: tx,
              account: bot.account,
              nonce,
              pair,
              externalSigner,
              metadataHex,
              genesisHash,
              runtimeVersion: {
                specVersion: runtime.specVersion.toNumber(),
                transactionVersion: runtime.transactionVersion.toNumber(),
              },
              assertCurrent: () => {
                if (
                  revoked ||
                  walletApi.api !== client ||
                  !client.isConnected ||
                  client.runtimeVersion !== runtime ||
                  runtime.toHex() !== runtimeHex ||
                  client.runtimeMetadata !== metadata ||
                  metadata.toHex() !== metadataHex ||
                  client.genesisHash.toHex() !== genesisHash
                )
                  throw new Error('bots.errors.session');
              },
            });
          }
          const look = () => {
            if (revoked) throw new Error('bots.errors.session');
            beforeSigning?.();
          };
          const nonce = await walletApi.api.rpc.system.accountNextIndex(bot.account);
          // The nonce read can outlast a sleep or a pause, and so can the reads the SDK makes before it asks the
          // wallet. The caller looks after each. A built-in key is not asked: for it the first look is the last.
          look();
          return tx.signAsync(pair ?? bot.account, {
            nonce,
            era: 64,
            signer: externalSigner && lookingFirst(externalSigner, look),
          });
        },
        lock: () => {
          revoked = true;
          pair?.lock();
          pair = undefined;
          externalSigner = undefined;
        },
      };
    },
    build: (prepared) => {
      return buildSwapCall((...args) => walletApi.api.tx.liquidityProxy.swap(...args), prepared.quote);
    },
    receipt: async (order, candidateBlockHash, policy) => {
      if (!order.txHash || order.signedAtBlock === undefined || !order.signedEnvelopeDigest || !order.signedCallHex)
        return null;
      const signedAtBlock = order.signedAtBlock;
      const client = walletApi.api;
      const network = client.genesisHash.toHex();
      if (!client.isConnected || network !== order.network) throw new Error('bots.errors.network');
      let active = true;
      /** Fence late replies before further reads or accounting without claiming to abort an in-flight RPC. */
      const readWhileActive = async <T>(request: () => Promise<T>): Promise<T> => {
        if (!active) throw new Error('bots.errors.pending');
        let result: T;
        try {
          result = await request();
        } catch {
          // The node did not answer. That says nothing about the order, unlike a check of the app that fails.
          throw new Error('bots.errors.network');
        }
        if (!active) throw new Error('bots.errors.pending');
        return result;
      };
      /**
       * Whether this block is final and canonical, asked again after everything was read from it. A node reached by
       * a reconnect in between may be behind, or may have answered from a short fork. So the node that names this
       * block must also name the finalized head at the head's own height: a finalized block is on the best chain of
       * every synced node, and stays there while finality moves on.
       */
      const stillFinal = async (height: number, blockHash: string | undefined): Promise<boolean> => {
        const anchor = await readWhileActive(() => client.rpc.chain.getFinalizedHead());
        // A header never changes, so it can be read together with the next answer. That saves a round trip.
        const [header, canonical] = await Promise.all([
          readWhileActive(() => client.rpc.chain.getHeader(anchor)),
          readWhileActive(() => client.rpc.chain.getBlockHash(height)),
        ]);
        const anchored = header.number.toNumber();
        const named = (await readWhileActive(() => client.rpc.chain.getBlockHash(anchored))).toHex();
        if (client !== walletApi.api || !client.isConnected || client.genesisHash.toHex() !== network)
          throw new Error('bots.errors.session');
        return (
          anchored >= height &&
          canonical.toHex() === blockHash &&
          named === anchor.toHex() &&
          (anchored > height || named === blockHash)
        );
      };
      const work = async (): Promise<BotSettlement | null> => {
        const head = await readWhileActive(() => client.rpc.chain.getFinalizedHead());
        const finalized = (await readWhileActive(() => client.rpc.chain.getHeader(head))).number.toNumber();
        // The whole era is read only once that can prove expiry. Until then the usual short scan is enough.
        const window = botOrderExpiryWindow(order);
        const start = candidateBlockHash
          ? (await readWhileActive(() => client.rpc.chain.getHeader(candidateBlockHash))).number.toNumber()
          : window && finalized >= window.through
            ? window.from
            : Math.max(1, signedAtBlock - BOT_RECEIPT_SCAN_LEAD_BLOCKS);
        const last = candidateBlockHash
          ? start
          : Math.min(finalized, window?.through ?? signedAtBlock + BOT_LEGACY_EXPIRY_BLOCKS);
        if (start > finalized || start < 1) return null;
        const readBlock = async (height: number) => {
          const hash = await readWhileActive(() => client.rpc.chain.getBlockHash(height));
          const blockHash = hash.toHex();
          // The node names another block at the hint's height, or none: it is behind, or the hint came from a fork.
          if (candidateBlockHash && blockHash !== candidateBlockHash) return undefined;
          const block = await readWhileActive(() => client.rpc.chain.getBlock(hash));
          // A node without the block's body answers null, which decodes as block 0. That is no answer, and never a
          // block without the order.
          if (block.block.header.number.toNumber() === 0) throw new Error('bots.errors.network');
          return { hash, blockHash, block };
        };
        const reads = new Map<number, ReturnType<typeof readBlock>>();
        let previousHash: string | undefined;
        let linked = true;
        for (let height = start; height <= last; height++) {
          if (!client.isConnected || client !== walletApi.api || client.genesisHash.toHex() !== network)
            throw new Error('bots.errors.session');
          if (!reads.has(height)) {
            reads.clear();
            for (let next = height; next <= Math.min(last, height + RECEIPT_SCAN_CHUNK - 1); next++) {
              const read = readBlock(next);
              // Each failure is raised when its height is judged, so it cannot hide an earlier match.
              read.catch(() => undefined);
              reads.set(next, read);
            }
          }
          const read = await reads.get(height)!;
          // The order stays pending and is looked for again without the hint.
          if (!read) return null;
          const { hash, blockHash, block } = read;
          if (block.block.header.number.toNumber() !== height || block.block.header.hash.toHex() !== blockHash)
            throw new Error('bots.errors.receipt');
          const matches = block.block.extrinsics
            .map((tx, index) => ({ tx, index }))
            .filter(({ tx }) => tx.hash.toHex() === order.txHash);
          if (matches.length > 1) throw new Error('bots.errors.receipt');
          if (!matches.length) {
            if (previousHash !== undefined && block.block.header.parentHash.toHex() !== previousHash) linked = false;
            previousHash = blockHash;
            continue;
          }
          const { tx, index } = matches[0];
          const signedHex = tx.toHex();
          if (
            !tx.isSigned ||
            !sameBotAccount(tx.signer.toString(), order.account) ||
            tx.method.toHex() !== order.signedCallHex ||
            botSignedEnvelopeDigest(signedHex) !== order.signedEnvelopeDigest ||
            blake2AsHex(hexToU8a(signedHex), 256) !== order.txHash
          )
            throw new Error('bots.errors.receipt');
          const at = await readWhileActive(() => client.at(hash));
          const events = await readWhileActive(() => at.query.system.events());
          const effects = parseBotReceipt(order, Array.from(events), index);
          // Recovery may happen hours later. Only the verified inclusion block establishes
          // trade time. If a required timestamp is unavailable, leave the order pending.
          let blockTimestamp: number | undefined;
          if (recordsTradeTime(policy, order.inputAsset === XOR.address) && effects.success) {
            const raw = (await readWhileActive(() => at.query.timestamp.now())).toString();
            blockTimestamp = Number(raw);
            if (!/^[1-9]\d{0,15}$/.test(raw) || !Number.isSafeInteger(blockTimestamp))
              throw new Error('bots.errors.receipt');
          }
          if (client !== walletApi.api || !client.isConnected || client.genesisHash.toHex() !== network)
            throw new Error('bots.errors.session');
          // Not final on a second look: the order stays pending and is looked for again.
          if (!(await stillFinal(height, blockHash))) return null;
          return {
            ...effects,
            finalized: {
              blockHash,
              blockNumber: height,
              extrinsicIndex: index,
              ...(blockTimestamp === undefined ? {} : { blockTimestamp }),
              txHash: order.txHash,
              signedEnvelopeDigest: order.signedEnvelopeDigest,
            },
          };
        }
        // An order that is not found stays pending. Only one complete, linked scan of every finalized
        // block its era allowed shows that it expired; anything less proves nothing.
        const expired = { finalizedBlock: finalized, scannedFrom: start, scannedThrough: last };
        if (candidateBlockHash || !linked || !provesBotOrderExpired(order, expired)) return null;
        // The links join the scanned blocks to each other. Read finality again to show that the last one is
        // final too: a node reached by a reconnect during the scan may have answered from a short fork.
        if (!(await stillFinal(last, previousHash))) return null;
        return { success: false, outputCodec: '0', actualFeeCodec: '0', expired };
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          work(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              active = false;
              reject(new Error('bots.errors.pending'));
            }, 30_000);
          }),
        ]);
      } finally {
        active = false;
        if (timer) clearTimeout(timer);
      }
    },
  };
}

/** The settings that only an edit changes, in one comparable form. */
const editableSettings = (bot: BotDefinition): string => {
  const { name, mode, assetIn, assetOut, strategy, policy, goal, provider, model, endpoint } = bot;
  return canonicalizeAgentIntent({ name, mode, assetIn, assetOut, strategy, policy, goal, provider, model, endpoint });
};

/**
 * Whether the stored bot still has the settings that a start was asked for. The scheduler's own changes are allowed:
 * the wallet's account and network for a bot that was a paper bot, another address format of the same account, a new
 * allocation and the state of a goal. Settings that cannot be compared count as changed.
 */
function sameSettings(saved: BotDefinition, bot: BotDefinition): boolean {
  try {
    return (
      (saved.account === 'paper' || sameBotAccount(saved.account, bot.account)) &&
      editableSettings(saved) === editableSettings(bot)
    );
  } catch {
    return false;
  }
}

/** Scoped same-wallet execution with durable reservations, pre-broadcast hashes and finalized settlement. */
export function createBotLiveExecutor(
  storage: BotStorage,
  agentApi?: PolkaswapAgentApi,
  overrides: Partial<BotLiveDependencies> = {}
): BotLiveExecutor {
  const deps = { ...createBotLiveDependencies(storage, agentApi ?? createPolkaswapAgentApi()), ...overrides };
  const sessions = new Map<string, PrivateSession>();
  const campaignControl =
    typeof globalThis.BroadcastChannel === 'function'
      ? new BroadcastChannel('polkaswap-bot-campaign-control-v1')
      : undefined;
  const generations = new Map<string, number>();
  const leases = new Map<string, () => void>();
  /** Accounts with a start or a reconciliation in progress. `exclusive` runs one of them at a time per account. */
  const working = new Set<string>();
  const queues = new Map<string, Promise<unknown>>();
  const keyFor = (bot: Pick<BotDefinition, 'account' | 'network'>) => `${bot.network}:${botAccountKey(bot.account)}`;
  let disposed = false;
  let goalExecutor: GoalLiveExecutor | undefined;
  let goalLoading:
    Promise<[typeof import('./goal-live'), typeof import('@/features/agent-trading/goal-preparation')]> | undefined;
  const goalIds = new Set<string>();
  const goalGenerations = new Map<string, number>();
  const goalManaged = new Set<string>();
  const goalStorage = (): GoalEnabledBotStorage => {
    const goals = Object.getOwnPropertyDescriptor(storage, 'goals');
    if (!goals || !('value' in goals) || !goals.value || typeof goals.value.pause !== 'function')
      throw new Error('bots.errors.storage');
    return storage as GoalEnabledBotStorage;
  };
  const campaignStorage = (): DiscoveryCampaignStorage => {
    if (
      !storage.createCampaign ||
      !storage.listCampaigns ||
      !storage.grantCampaign ||
      !storage.pauseCampaign ||
      !storage.closeCampaign ||
      !storage.recordCampaignMark
    )
      throw new Error('bots.errors.storage');
    return storage as DiscoveryCampaignStorage;
  };
  const loadGoal = async (assertCurrent: () => void): Promise<GoalLiveExecutor> => {
    assertCurrent();
    if (goalExecutor) return goalExecutor;
    const config = deps.goal;
    const fields = config && Object.getOwnPropertyDescriptors(config);
    if (
      !fields ||
      !fields.qualification ||
      !('value' in fields.qualification) ||
      typeof fields.qualification.value !== 'function' ||
      Reflect.ownKeys(fields).some((key) => typeof key !== 'string' || !['qualification', 'client'].includes(key)) ||
      (fields.client && (!('value' in fields.client) || typeof fields.client.value !== 'function'))
    )
      return Promise.reject(new Error('bots.errors.research'));
    const goals = goalStorage();
    const qualification = fields.qualification.value as GoalLiveDependencies['qualification'];
    const client = (fields.client?.value ?? (() => walletApi.api)) as GoalLiveDependencies['client'];
    goalLoading ??= Promise.all([import('./goal-live'), import('@/features/agent-trading/goal-preparation')]);
    const [{ createGoalLiveExecutor }, { prepareOwnedGoalSwap }] = await goalLoading;
    assertCurrent();
    goalExecutor ??= createGoalLiveExecutor(goals, {
      qualification,
      client,
      prepare: (request) => prepareOwnedGoalSwap(deps.agent, request),
      signer: deps.signer,
      build: deps.build,
      balances: deps.balances,
      acquire: deps.acquire,
      now: deps.now,
      status: () => deps.agent.status(),
    });
    return goalExecutor;
  };
  const dispatchGoal = async <T>(
    supplied: BotDefinition,
    action: (executor: GoalLiveExecutor, bot: GoalExecutionBot) => Promise<T>,
    ownsSession = false
  ): Promise<T> => {
    if (!deps.goal) assertLegacyGoalRecords(supplied);
    const bot = readGoalExecutionBot(supplied);
    goalIds.add(bot.id);
    const generation = goalGenerations.get(bot.id) ?? 0;
    const assertCurrent = () => {
      if (disposed || generation !== (goalGenerations.get(bot.id) ?? 0)) throw new Error('bots.errors.session');
    };
    const executor = await loadGoal(assertCurrent);
    assertCurrent();
    if (ownsSession) goalManaged.add(bot.id);
    const result = await action(executor, bot);
    assertCurrent();
    return result;
  };
  const pauseUnenteredGoal = async (botId: string): Promise<void> => {
    const raw = (await storage.listBots()).find((bot) => bot.id === botId);
    if (!raw || !hasGoalExecutionMarker(raw)) return;
    const bot = readGoalExecutionBot(raw);
    await goalStorage().goals.pause({
      botId,
      expected: { goalId: bot.goalExecution.goalId, controlRevision: bot.goalControl.revision },
    });
  };
  const exclusive = async <T>(key: string, action: () => Promise<T>): Promise<T> => {
    const previous = queues.get(key) ?? Promise.resolve();
    const result = previous.catch(() => undefined).then(action);
    queues.set(key, result);
    try {
      return await result;
    } finally {
      if (queues.get(key) === result) queues.delete(key);
    }
  };
  /** Give an account's lease back, once no session and no start or reconciliation in progress relies on it. */
  const releaseLease = (key: string): void => {
    if (working.has(key) || [...sessions.values()].some((s) => keyFor(s) === key)) return;
    leases.get(key)?.();
    leases.delete(key);
  };
  const stop = (botId: string): void => {
    generations.set(botId, (generations.get(botId) ?? 0) + 1);
    const session = sessions.get(botId);
    if (!session) return;
    clearTimeout(session.timer);
    session.signer.lock();
    sessions.delete(botId);
    releaseLease(keyFor(session));
  };
  campaignControl?.addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (
      !data ||
      typeof data !== 'object' ||
      !('campaignId' in data) ||
      !('type' in data) ||
      data.type !== 'revoke' ||
      typeof data.campaignId !== 'string' ||
      data.campaignId.length > 80
    )
      return;
    const grantId = 'grantId' in data ? data.grantId : undefined;
    if (grantId !== undefined && (typeof grantId !== 'string' || grantId.length > 80)) return;
    for (const session of sessions.values())
      if (session.campaignId === data.campaignId && (grantId === undefined || session.campaignGrantId === grantId))
        stop(session.botId);
  });
  const notifyCampaignPaused = (campaignId: string, grantId?: string): void => {
    try {
      campaignControl?.postMessage({ type: 'revoke', campaignId, ...(grantId === undefined ? {} : { grantId }) });
    } catch {
      /* Durable pause still fences signing when browser channel delivery fails. */
    }
  };
  const guard = async (botId: string): Promise<BotDefinition> => {
    const bot = (await readTwice(() => storage.listBots())).find((b) => b.id === botId);
    const session = sessions.get(botId);
    if (!bot || !session || disposed) throw new Error('bots.errors.session');
    assertLegacyGoalRecords(bot);
    assertSession(bot, session, deps.agent.status(), deps.now());
    if (session.identity !== consentIdentity(bot) || session.source !== deps.agent.status().wallet.source) {
      stop(botId);
      throw new Error('bots.errors.session');
    }
    if (bot.discoveryCampaignId) {
      const campaigns = await readTwice(() => campaignStorage().listCampaigns());
      const campaign = campaigns.find((item) => item.id === bot.discoveryCampaignId);
      if (
        !campaign ||
        campaign.status !== 'running' ||
        !campaign.grant ||
        campaign.grant.id !== session.campaignGrantId ||
        campaign.grant.expiresAt !== session.expiresAt ||
        campaign.progress[bot.id]?.outcome !== 'active' ||
        campaign.consent[bot.id] !== consentIdentity(bot)
      ) {
        stop(botId);
        throw new Error('bots.errors.session');
      }
    }
    return bot;
  };
  /** Bind each wallet and broadcast boundary to a fresh finalized chain and denomination. */
  const assertSmartChain = async (bot: BotDefinition) => {
    const identity = await deps.identity();
    identity.assertCurrent();
    if (identity.genesisHash !== bot.network || identity.currentDenominator !== bot.smartDenominator)
      throw new Error('bots.errors.denomination');
    const now = deps.now();
    if (
      !Number.isSafeInteger(identity.finalizedAt) ||
      identity.finalizedAt! > now + 30_000 ||
      now - identity.finalizedAt! > 300_000
    )
      throw new Error('bots.errors.stale');
    return identity;
  };
  /**
   * A controller proposal alone cannot authorize a Smart trade. Rebuild its reference from the
   * completed pool history and a fresh maximum-size quote, using the authoritative ledger.
   * The consumed close is already durable. Re-evaluate it once inside this grant without
   * clearing the ledger's marker or treating the refreshed market price as a signal.
   */
  const smartDecision = async (bot: BotDefinition) => {
    const session = sessions.get(bot.id);
    const close = bot.state.lastRuleObservationAt;
    const hour = 3_600_000;
    if (
      !session ||
      close !== Math.floor(deps.now() / hour) * hour ||
      close <= (session.lastSmartClose ?? 0) ||
      bot.state.lastEvaluatedAt < close
    )
      throw new Error('bots.errors.stale');
    session.lastSmartClose = close;
    // A v5 repeat compares two overlapping windows. Fetch exactly the extra hour ending at the
    // consumed close, keeping the seven-day request for openings, exits and prior reviews.
    const required = requiredSmartCloses(bot);
    const range = required === 168 ? { days: 7 } : { startAt: close - required * hour, endAt: close };
    const history = await deps.history(bot, { ...range, interval: 'hour', basis: 'xor-pool' });
    if (
      !history.denominationVerified ||
      history.identity?.genesisHash !== bot.network ||
      history.identity.denominator !== bot.smartDenominator
    )
      throw new Error('bots.errors.denomination');
    // Always request the full window again. Only a verified internal gap permits the separate exit check.
    const resumedSale = canResumePairSale(bot, history.candles, close, history.missing);
    if (
      history.candles.length + history.missing !== required ||
      (resumedSale
        ? history.candles.some((candle) => candle.timestamp < close - (required - 1) * hour)
        : history.missing !== 0 ||
          history.candles.some((candle, i) => candle.timestamp !== close - (required - 1 - i) * hour))
    )
      throw new Error('bots.errors.history');
    if (close !== Math.floor(deps.now() / hour) * hour) throw new Error('bots.errors.stale');
    const market = await deps.market(deps.agent, bot, deps.now());
    const state = { ...bot.state };
    delete state.lastRuleObservationAt;
    return evaluateStrategy(
      { ...bot, state },
      history.candles,
      deps.now(),
      undefined,
      market.guardedImpactPercent,
      market.pool,
      history.missing
    );
  };
  /**
   * Store observed goal progress before a trade. A write that fails is a fault. So is one that is refused although
   * the record still follows the same active goal period and lacks the observation: a loss limit that was reached
   * must not go unrecorded. A goal that was removed, reset or completed, or a higher stored peak, only makes the
   * observation stale.
   */
  const saveTradeGoal = async (id: string, goal: BotGoal, state: BotGoalState): Promise<void> => {
    let saved: boolean;
    try {
      saved = await storage.saveGoalProgress(id, goal, state);
    } catch {
      throw new BotFault('bots.errors.storage');
    }
    if (saved) return;
    const stored = (await readTwice(() => storage.listBots())).find((item) => item.id === id);
    const held = stored?.goalState;
    if (
      held?.outcome === 'active' &&
      JSON.stringify(stored?.goal) === JSON.stringify(goal) &&
      held.startedAt === state.startedAt &&
      held.baselineValue === state.baselineValue &&
      !new FPNumber(held.peakValue ?? '0', 36).gt(new FPNumber(state.peakValue ?? '0', 36)) &&
      JSON.stringify(held) !== JSON.stringify(state)
    )
      throw new BotFault('bots.errors.stale');
    throw new Error('bots.errors.stale');
  };
  /** Check the signed minimum against current balances. Only actual observations can move the goal's peak. */
  const checkTradeLimits = async (id: string, fill: PaperFill, candle?: BotCandle): Promise<BotCandle | undefined> => {
    const before = await guard(id);
    if (fill.inputAsset === before.assetOut.address && !acceptsSaleMinimum(before, fill))
      throw new BotOrderDeclined('bots.events.breakEven');
    if (before.goal?.lossMetric !== 'drawdown') return undefined;
    const observation = candle ?? (await deps.market(deps.agent, before, deps.now()));
    const current = await guard(id);
    const assessment = assessGoalTradeAdmission(current, fill, observation, deps.now());
    if (assessment.goalState && JSON.stringify(assessment.goalState) !== JSON.stringify(current.goalState))
      await saveTradeGoal(id, current.goal!, assessment.goalState);
    if (assessment.rejection) throw new Error(assessment.rejection);
    // Stop, a changed consent, or a higher durable peak may arrive during the IndexedDB write.
    const latest = await guard(id);
    const final = assessGoalTradeAdmission(latest, fill, observation, deps.now());
    if (final.rejection) {
      if (final.rejection === 'bots.errors.goalComplete' && final.goalState)
        // A record that changed meanwhile refuses this write. That is no fault: the trade is refused all the same.
        await saveTradeGoal(id, latest.goal!, final.goalState).catch((failure: unknown) => {
          if (failure instanceof BotFault) throw failure;
        });
      throw new Error(final.rejection);
    }
    return observation;
  };
  const reconcile = async (bot: BotDefinition): Promise<void> =>
    exclusive(keyFor(bot), async () => {
      assertLegacyGoalRecords(
        bot,
        (await storage.listBots()).find((item) => item.id === bot.id)
      );
      const key = keyFor(bot);
      working.add(key);
      try {
        if (!leases.has(key)) leases.set(key, await deps.acquire(key));
        const status = deps.agent.status();
        if (!status.node.connected || status.node.genesisHash !== bot.network) throw new Error('bots.errors.network');
        const orders = (await storage.listOrders(bot.id)).filter(pendingOrder);
        assertLegacyGoalRecords(...orders);
        for (const order of orders) {
          if (order.status === 'reserved' || order.status === 'signed') {
            // The app cannot call send before markSubmitted commits; these reservations were never broadcast.
            await storage.settle(order.id, {
              success: false,
              outputCodec: '0',
              actualFeeCodec: '0',
              unbroadcast: true,
            });
          } else {
            const receipt = await deps.receipt(order, undefined, bot.strategy.quotePolicy);
            if (receipt) await storage.settle(order.id, receipt);
          }
        }
      } finally {
        working.delete(key);
        releaseLease(key);
      }
    });
  /** Read transferable balances minus other active bot budgets, without locks, allocation, or a signer. */
  const previewAllocation = async (bot: BotDefinition): Promise<BotFundingPreview> => {
    assertLegacyGoalRecords(bot);
    validatePolicy(bot);
    const status = deps.agent.status();
    if (
      !status.wallet.connected ||
      !sameBotAccount(bot.account, status.wallet.address) ||
      !status.node.connected ||
      bot.network !== status.node.genesisHash
    )
      throw new Error('bots.errors.session');
    const balances = await deps.balances(bot);
    const storedBots = await storage.listBots();
    assertLegacyGoalRecords(storedBots.find((item) => item.id === bot.id));
    const otherBots = storedBots.filter(
      (item) =>
        item.id !== bot.id &&
        item.mode === 'live' &&
        sameBotAccount(item.account, bot.account) &&
        item.network === bot.network &&
        !['idle', 'stopped'].includes(item.status)
    );
    const assets = [bot.assetIn, bot.assetOut, bot.policy.feeAsset]
      .filter((asset, index, all) => all.findIndex((item) => item.address === asset.address) === index)
      .map((asset) => {
        const allocated = otherBots.reduce(
          (sum, item) => sum + codec(item.portfolio.holdings[asset.address] ?? '0'),
          0n
        );
        const available = codec(balances[asset.address] ?? '0') - allocated;
        return {
          asset: { ...asset },
          availableCodec: (available > 0n ? available : 0n).toString(),
          requiredCodec: codec(bot.portfolio.holdings[asset.address] ?? '0').toString(),
        };
      });
    const current = deps.agent.status();
    if (
      !sameBotAccount(current.wallet.address, bot.account) ||
      current.node.genesisHash !== bot.network ||
      !current.wallet.connected ||
      !current.node.connected
    )
      throw new Error('bots.errors.session');
    return { assets, sufficient: assets.every((item) => codec(item.availableCodec) >= codec(item.requiredCodec)) };
  };
  const authorize = async (
    bot: BotDefinition,
    password?: string,
    campaignGrant?: NonNullable<DiscoveryCampaign['grant']>,
    campaignSigner?: SessionSigner,
    endsAt?: number
  ): Promise<void> => {
    // A start can wait behind another order of the account. A Pause or Stop during that wait must refuse it.
    const requested = generations.get(bot.id);
    return exclusive(keyFor(bot), async () => {
      if (generations.get(bot.id) !== requested) throw new Error('bots.errors.session');
      // New-protocol records require their own qualification and exact-ledger executor before wallet access.
      const saved = (await storage.listBots()).find((item) => item.id === bot.id);
      // The same during that read: `stop` below would replace the generation that says so. Every caller starts a
      // stored bot, so a missing record was deleted by another tab, and a start must not bring it back.
      if (generations.get(bot.id) !== requested || !saved) throw new Error('bots.errors.session');
      assertLegacyGoalRecords(bot, saved);
      validatePolicy(bot);
      // The user paused or stopped the stored bot after the caller read it, for example in another tab. Or a fault
      // flagged it meanwhile: a start would store `running` over the reason. Resume of a flagged bot supplies one.
      // Settings that were edited meanwhile must not be replaced by the older ones that this start was asked for.
      // A new start must find the status that the caller read, and a continued run must still be open until the same
      // time: after a stop the goal may have been reset, and the caller's copy would bring the old one back.
      if (
        (pausedByUser(saved) && manualPauseId(saved) !== manualPauseId(bot)) ||
        (endsAt === undefined && saved.sessionExpiresAt !== bot.sessionExpiresAt) ||
        (endsAt === undefined
          ? saved.status !== bot.status
          : !['paused', 'running', 'attention'].includes(saved.status) ||
            (saved.status === 'attention' && bot.status !== 'attention') ||
            saved.sessionExpiresAt !== endsAt) ||
        !sameSettings(saved, bot)
      )
        throw new Error('bots.errors.session');
      if (
        isLiveSmart(bot) &&
        (saved.status !== bot.status ||
          pausedByUser(saved) !== pausedByUser(bot) ||
          (bot.portfolio.stressedExit && !codec(bot.portfolio.holdings[bot.assetOut.address])) ||
          consentIdentity(saved) !== consentIdentity(bot) ||
          JSON.stringify(saved.portfolio) !== JSON.stringify(bot.portfolio) ||
          JSON.stringify(saved.state) !== JSON.stringify(bot.state) ||
          (endsAt === undefined && (saved.status !== 'idle' || saved.sessionExpiresAt !== 0)))
      )
        throw new Error('bots.errors.session');
      if (Boolean(bot.discoveryCampaignId) !== Boolean(campaignGrant)) throw new Error('bots.errors.policy');
      if (disposed || bot.mode !== 'live' || bot.policy.feeAsset.address !== XOR.address)
        throw new Error('bots.errors.policy');
      const key = keyFor(bot);
      working.add(key);
      stop(bot.id);
      const generation = generations.get(bot.id);
      let signer: SessionSigner | undefined;
      try {
        if (!leases.has(key)) leases.set(key, await deps.acquire(key));
        const source = deps.agent.status().wallet.source;
        const next = JSON.parse(JSON.stringify(bot)) as BotDefinition;
        next.status = 'running';
        const fresh = deps.now() + bot.policy.sessionDurationMs;
        if (endsAt !== undefined && (!Number.isSafeInteger(endsAt) || endsAt <= deps.now()))
          throw new Error('bots.errors.session');
        // A continued run keeps its saved end, never later than a fresh grant would allow.
        next.sessionExpiresAt = campaignGrant?.expiresAt ?? (endsAt === undefined ? fresh : Math.min(endsAt, fresh));
        const sessionBase: BotSession = {
          botId: bot.id,
          account: bot.account,
          network: bot.network,
          expiresAt: next.sessionExpiresAt,
        };
        assertSession(next, sessionBase, deps.agent.status(), deps.now());
        if (isLiveSmart(next)) {
          await assertSmartChain(next);
          if (disposed || generations.get(bot.id) !== generation) throw new Error('bots.errors.session');
          if (endsAt === undefined && next.research!.feeObservation!.queriedAt + 300_000 <= deps.now())
            throw new Error('bots.errors.stale');
          assertSession(next, sessionBase, deps.agent.status(), deps.now());
        }
        signer = campaignSigner ?? (await deps.signer(next, password));
        if (source !== deps.agent.status().wallet.source) throw new Error('bots.errors.session');
        assertSession(next, sessionBase, deps.agent.status(), deps.now());
        if (disposed || generations.get(bot.id) !== generation) throw new Error('bots.errors.session');
        sessions.set(bot.id, {
          ...sessionBase,
          identity: consentIdentity(next),
          source,
          signer,
          ...(isLiveSmart(next) ? { lastSmartClose: next.state.lastRuleObservationAt } : {}),
          ...(campaignGrant ? { campaignGrantId: campaignGrant.id } : {}),
          ...(bot.discoveryCampaignId ? { campaignId: bot.discoveryCampaignId } : {}),
          timer: setTimeout(() => stop(bot.id), Math.max(0, next.sessionExpiresAt - deps.now())),
        });
        const balances = await deps.balances(next);
        if (isLiveSmart(next)) {
          // A slow wallet prompt must not restore a stopped run or replace a newly settled lot.
          const identity = await assertSmartChain(next);
          const current = (await storage.listBots()).find((item) => item.id === next.id);
          identity.assertCurrent();
          if (JSON.stringify(current) !== JSON.stringify(saved)) throw new Error('bots.errors.session');
          if (endsAt === undefined && next.research!.feeObservation!.queriedAt + 300_000 <= deps.now())
            throw new Error('bots.errors.stale');
        }
        if (disposed || generations.get(bot.id) !== generation) throw new Error('bots.errors.session');
        assertSession(next, sessionBase, deps.agent.status(), deps.now());
        // The ledger refuses a record whose control state changed since `saved` was read: a pause, a stop or a flag
        // that another tab stored while the wallet was asked.
        await storage.allocate(next, balances, saved);
        if (disposed || generations.get(bot.id) !== generation) throw new Error('bots.errors.session');
      } catch (error) {
        stop(bot.id);
        signer?.lock();
        throw error;
      } finally {
        working.delete(key);
        releaseLease(key);
      }
    });
  };
  const authorizeCampaign = async (campaignId: string, password: string): Promise<void> => {
    if (!password || disposed) throw new Error('bots.errors.wallet');
    const source = deps.agent.status().wallet.source;
    if (!isInternalSource(source as AppWallet)) throw new Error('bots.errors.wallet');
    const managed = campaignStorage();
    const campaign = (await managed.listCampaigns()).find((item) => item.id === campaignId);
    if (!campaign || campaign.status !== 'paused') throw new Error('bots.errors.policy');
    const storedBots = await storage.listBots();
    const selected = campaign.botIds.map((id) => storedBots.find((bot) => bot.id === id));
    if (selected.some((bot) => !bot)) throw new Error('bots.errors.storage');
    const bots = selected as BotDefinition[];
    validateDiscoveryCampaign(campaign, bots);
    if (bots.some((bot) => bot.policy.sessionDurationMs !== 14 * 24 * 60 * 60_000))
      throw new Error('bots.errors.policy');
    for (const bot of bots) await reconcile(bot);
    const grant = (await managed.grantCampaign(campaignId, deps.now())).grant;
    if (!grant) throw new Error('bots.errors.storage');
    let master: SessionSigner | undefined;
    let users = 0;
    const memberSigner = (): SessionSigner => {
      if (!master) throw new Error('bots.errors.session');
      users++;
      let closed = false;
      return {
        sign: (tx, beforeSigning) => {
          if (closed || !master) throw new Error('bots.errors.session');
          return master.sign(tx, beforeSigning);
        },
        lock: () => {
          if (closed) return;
          closed = true;
          if (--users === 0) {
            master?.lock();
            master = undefined;
          }
        },
      };
    };
    try {
      // Decode the built-in wallet once; each bot receives a revocable view of one grant.
      master = await deps.signer(bots[0], password);
      for (const bot of bots) {
        if (campaign.progress[bot.id].outcome !== 'active') continue;
        await authorize(bot, undefined, grant, memberSigner());
      }
    } catch (error) {
      for (const bot of bots) stop(bot.id);
      master?.lock();
      master = undefined;
      await managed.pauseCampaign(campaignId);
      throw error;
    }
  };
  const stopCampaign = async (campaignId: string): Promise<void> => {
    for (const session of sessions.values()) if (session.campaignId === campaignId) stop(session.botId);
    notifyCampaignPaused(campaignId);
    const managed = campaignStorage();
    const campaign = (await managed.listCampaigns()).find((item) => item.id === campaignId);
    if (!campaign) throw new Error('bots.errors.policy');
    for (const id of campaign.botIds) stop(id);
    await managed.pauseCampaign(campaignId);
  };
  /** Revalue the approved allocation at a fresh finalized head before an order gains authority. */
  const checkCampaignTradeAdmission = async (botId: string, admissionOrderId?: string): Promise<void> => {
    const bot = await guard(botId);
    if (!bot.discoveryCampaignId) return;
    const campaignId = bot.discoveryCampaignId;
    let updated: DiscoveryCampaign;
    try {
      const managed = campaignStorage();
      const campaign = (await readTwice(() => managed.listCampaigns())).find((item) => item.id === campaignId);
      if (!campaign || campaign.status !== 'running' || !campaign.grant) throw new Error('bots.errors.session');
      const stored = await readTwice(() => storage.listBots());
      const members = campaign.botIds.map((id) => stored.find((item) => item.id === id));
      if (members.some((item) => !item)) throw new Error('bots.errors.storage');
      const portfolios = Object.fromEntries((members as BotDefinition[]).map((item) => [item.id, item.portfolio]));
      let timer: ReturnType<typeof setTimeout> | undefined;
      let mark: DiscoveryCampaignMark;
      try {
        mark = await Promise.race([
          deps.campaignMark(members as BotDefinition[], deps.now(), false),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('bots.errors.stale')), 25_000);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      const now = deps.now();
      if (
        !Number.isSafeInteger(now) ||
        !Number.isSafeInteger(mark.timestampMs) ||
        mark.timestampMs < campaign.grant.startedAt ||
        now - mark.timestampMs > 60_000 ||
        mark.timestampMs > now + 30_000
      )
        throw new Error('bots.errors.stale');
      updated = await managed.recordCampaignMark(campaignId, mark, portfolios, admissionOrderId);
    } catch (error) {
      // No trusted mark means no permission to sign; revoke the shared grant durably.
      await stopCampaign(campaignId).catch(() => stop(botId));
      throw error;
    }
    if (updated.status !== 'running' || updated.progress[botId]?.outcome !== 'active') {
      stop(botId);
      throw new Error('bots.errors.goalComplete');
    }
    await guard(botId);
  };
  /**
   * Release an order that was never sent, in at most two tries. `declined` logs it as a refused quote; otherwise it
   * is logged with the pause that withdrew it. The stored order is read before each try and after the last one: one
   * that is no longer pending is released already and is not settled again, and a submitted one goes only through
   * `cancelUnbroadcastSubmitted`, which knows whether this page may still take it back. `unknown` means that the
   * order could not be read, so nothing is known about its reservation.
   */
  const releaseUnsent = async (
    { id, botId }: BotOrder,
    declined: boolean
  ): Promise<'released' | 'pending' | 'unknown'> => {
    for (let tries = 2; ; tries--) {
      let stored: BotOrder | undefined;
      try {
        stored = (await storage.listOrders(botId)).find((item) => item.id === id);
      } catch {
        stored = undefined;
      }
      if (stored && !pendingOrder(stored)) return 'released';
      if (!tries) return stored ? 'pending' : 'unknown';
      if (!stored) continue;
      try {
        if (stored.status === 'submitted') await storage.cancelUnbroadcastSubmitted?.(id, declined);
        else
          await storage.settle(id, {
            success: false,
            outputCodec: '0',
            actualFeeCodec: '0',
            unbroadcast: true,
            ...(declined ? { declined: true } : {}),
          });
      } catch {
        /* The next read tells what is stored. */
      }
    }
  };
  /**
   * Write one step of an order. A ledger that cannot take it is a fault, unless the stored order is no longer
   * pending: another tab has then released it, for example while this one slept.
   */
  const writeOrder = async ({ id, botId }: BotOrder, written: Promise<void>): Promise<void> => {
    try {
      await written;
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'bots.errors.storage') throw error;
      const orders = await storage.listOrders(botId).catch(() => []);
      const stored = orders.find((item) => item.id === id);
      throw stored && !pendingOrder(stored) ? error : new BotFault(error.message);
    }
  };
  /** Check what the wallet returned. Whatever is wrong with it is a fault: the order is not the reviewed one. */
  const checkSigned = <T>(check: () => T): T => {
    try {
      return check();
    } catch {
      throw new BotFault('bots.errors.intent');
    }
  };
  /** Flag a live bot with a full save. False, with nothing written, for a paper, paused, stopped or missing record. */
  const saveAttention = async (botId: string): Promise<boolean> => {
    const latest = (await storage.listBots()).find((item) => item.id === botId);
    if (!latest) return false;
    assertLegacyGoalRecords(latest);
    if (latest.mode !== 'live' || ['paused', 'stopped'].includes(latest.status)) return false;
    latest.status = 'attention';
    await storage.saveBot(latest);
    return true;
  };
  /** Flag a bot in one transaction, which keeps a pause by the user and a stop. Undefined if that is not possible. */
  const flagInLedger = async (
    botId: string,
    reason: string,
    options?: BotFlagOptions
  ): Promise<BotFlagResult | undefined> => {
    try {
      return await storage.flagBot?.(botId, reason, options);
    } catch {
      return undefined;
    }
  };
  /**
   * The error that tells the scheduler of a reason after `flagInLedger`. Where that was not possible, the bot is
   * flagged as for a run that still stands, and the scheduler has to add the reason.
   */
  const flaggedError = async (botId: string, reason: string, result?: BotFlagResult): Promise<BotFlagged> => {
    // If this save fails as well, the scheduler still has to hear of the fault, not of the failed save.
    if (!result) await saveAttention(botId).catch(() => false);
    return new BotFlagged(reason, result !== undefined);
  };
  /** Store a fault of a run that has ended, and return the error that tells the scheduler so. */
  const storeFault = async (botId: string, reason: string): Promise<BotFlagged> =>
    flaggedError(botId, reason, await flagInLedger(botId, reason));
  /**
   * Store why an order keeps its reservation. Undefined, with nothing written, for an order that was finished
   * meanwhile, for example by another tab: there is nothing to report then. An order that is gone from the ledger
   * blocks nothing any more, so the bot itself is flagged, or it would trade again.
   */
  const storeOrderFault = async ({ id, botId }: BotOrder, reason: string): Promise<BotFlagged | undefined> => {
    const result = await flagInLedger(botId, reason, { pendingOrderId: id });
    if (result === 'unchanged') {
      // The ledger answers the same for an open order whose reason is logged already. Only a read tells them apart.
      const orders = await storage.listOrders(botId).catch(() => undefined);
      const stored = orders?.find((item) => item.id === id);
      if (stored && !pendingOrder(stored)) return undefined;
      if (orders && !stored) return storeFault(botId, reason);
    }
    return flaggedError(botId, reason, result);
  };
  /** Store that an order which was never sent keeps its reservation. Undefined when there is nothing to report. */
  const storeKept = async (
    order: BotOrder,
    release: Awaited<ReturnType<typeof releaseUnsent>>
  ): Promise<BotFlagged | undefined> => {
    if (release === 'released') return undefined;
    if (release === 'pending') return storeOrderFault(order, 'bots.errors.pending');
    return storeFault(order.botId, 'bots.errors.storage');
  };
  /**
   * Flag a bot for an ordinary failure before sending, in one transaction and only while its record is running: a
   * pause or a stop that another tab stored meanwhile stays. Returns what the scheduler has to hear, which is the
   * failure itself when nothing was stored, also because the save failed. A completed goal is left to the
   * scheduler, which finishes it.
   */
  const storeFailure = async (botId: string, failure: unknown): Promise<unknown> => {
    const reason = faultReason(failure);
    const result =
      reason === 'bots.errors.goalComplete' ? undefined : await flagInLedger(botId, reason, { onlyRunning: true });
    if (result) return result === 'unchanged' ? failure : new BotFlagged(reason, true);
    if (!(await saveAttention(botId).catch(() => false))) return failure;
    return new BotFlagged(failure instanceof Error ? failure.message : reason, false);
  };
  /** This sent order as it is stored now. Undefined when it is missing, has another hash or cannot be read. */
  const readSent = async ({ id, botId, txHash }: BotOrder): Promise<BotOrder | undefined> => {
    const orders = await storage.listOrders(botId).catch(() => []);
    return orders.find((item) => item.id === id && txHash !== undefined && item.txHash === txHash);
  };
  /**
   * Whether this sent order is finished in the ledger with the evidence for it: a finalized receipt, or a proof
   * that it expired. Another tab may have found it. An order that cannot be read counts as not finished.
   */
  const finishedElsewhere = async (order: BotOrder): Promise<boolean> => {
    const stored = await readSent(order);
    return (
      stored !== undefined &&
      !pendingOrder(stored) &&
      (stored.finalized !== undefined || provesBotOrderExpired(stored, stored.expired))
    );
  };
  /**
   * Book a verified receipt. `pending` when the ledger could not store it and the order is still open there: the
   * scheduler's next check books it. The ledger names a missing order with the same key as a failed write, so
   * without a look at the order the failure stays one.
   */
  const bookReceipt = async (order: BotOrder, receipt: BotSettlement): Promise<'settled' | 'pending'> => {
    try {
      await storage.settle(order.id, receipt);
      return 'settled';
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'bots.errors.storage') throw error;
      const stored = await readSent(order);
      if (!stored || !pendingOrder(stored)) throw error;
      return 'pending';
    }
  };
  const execute = async (
    supplied: BotDefinition,
    proposal: TradeProposal,
    watch?: BotExecutionWatch
  ): Promise<void> => {
    // The session that this order belongs to. A failure may end only this one, never a run that replaced it.
    const session = sessions.get(supplied.id);
    const progress = (): void => {
      try {
        watch?.progress?.();
      } catch {
        /* A notification never decides about an order. */
      }
    };
    return exclusive(keyFor(session ?? supplied), async () => {
      assertLegacyGoalRecords(supplied);
      let order: BotOrder | undefined;
      let broadcastAttempted = false;
      let reserved = false;
      try {
        const bot = await guard(supplied.id);
        const decision = isLiveSmart(bot) ? await smartDecision(bot) : undefined;
        if (decision) {
          // Fresh depth can reduce or cancel a purchase. Never silently resize an order after signalling.
          // The one exception is a purchase of a pair policy, whose size depends on the exact pool state: this decision,
          // made here from the stored bot and a verified quote, sets it. The approved limits and the reservation apply.
          const resizes = proposal.action === 'buy' && isPairPolicy(bot.strategy.quotePolicy);
          if (
            proposal.action !== decision.proposal.action ||
            (!resizes && proposal.amount !== decision.proposal.amount)
          )
            return;
          proposal = decision.proposal;
          await guard(bot.id);
        }
        // Callers can request only a whole sale. The executor sizes each fallback from a fresh whole quote.
        const split = decision && proposal.action === 'sell' && canSplitSale(bot);
        const fullRequest = {
          assetIn: { address: bot.assetOut.address },
          assetOut: { address: bot.assetIn.address },
          amount: proposal.amount,
          side: 'input' as const,
          slippageTolerance: bot.policy.slippagePercent,
          quoteTimeoutMs: 5000,
        };
        let fullSaleImpactPercent: string | undefined;
        let fullPlan = split ? await deps.agent.planSwap(fullRequest) : undefined;
        if (fullPlan) {
          if (maySplitPlan(bot, fullPlan, deps.agent.status().node, deps.now())) {
            fullSaleImpactPercent = fullPlan.quote.priceImpact.replace(/^-/, '');
            const portion = partialInput(bot, fullSaleImpactPercent);
            proposal = {
              ...proposal,
              amount: fromCodec(portion.toString(), bot.assetOut.decimals),
              fullSaleImpactPercent,
            };
          }
          await guard(bot.id);
        }
        const { input, output, inputCodec } = proposalInput(bot, proposal);
        const request = {
          assetIn: { address: input.address },
          assetOut: { address: output.address },
          amount: proposal.amount,
          side: 'input' as const,
          slippageTolerance: bot.policy.slippagePercent,
        };
        const prepared = await deps.agent.prepareSwap(request);
        // The reads since the hand-over can outlast a sleep, and the 30-second rule counts only from this prepared
        // order. When the scheduler answers yes it has ended the run: reserve and sign nothing.
        if (watch?.withdrawn()) return;
        if (decision && !passesPaperQuotePolicy(bot, proposal, prepared.quote)) return;
        await assertPrepared(bot, proposal, prepared, deps.agent.status(), deps.now());
        const tx = deps.build(prepared);
        if (tx.method.section !== 'liquidityProxy' || tx.method.method !== 'swap')
          throw new BotFault('bots.errors.intent');
        const callHex = tx.method.toHex();
        const payment = await tx.paymentInfo(bot.account);
        const estimatedFee = codec(payment.partialFee.toString());
        const ceiling = prepared.envelope.feeCeilings.find((f) => f.assetAddress === bot.policy.feeAsset.address);
        if (!ceiling || estimatedFee > codec(ceiling.amountCodec)) throw new Error('bots.errors.feeBudget');
        if (decision) {
          const fee = prepared.fees[0];
          if (
            !estimatedFee ||
            prepared.envelope.feeCeilings.length !== 1 ||
            prepared.fees.length !== 1 ||
            fee.source !== 'payment-info' ||
            fee.asset.address !== XOR.address ||
            fee.asset.decimals !== XOR.decimals ||
            fee.amountCodec !== ceiling.amountCodec ||
            toCodec(fee.amount, XOR.decimals) !== ceiling.amountCodec ||
            prepared.warnings.some((warning) => warning.severity === 'critical')
          )
            throw new Error('bots.errors.quote');
        }
        const reserveFee = codec(ceiling.amountCodec);
        const saleImpact =
          usesStagedExits(bot.strategy.quotePolicy) && proposal.action === 'sell'
            ? prepared.quote.priceImpact.replace(/^-/, '')
            : undefined;
        order = {
          id: crypto.randomUUID(),
          botId: bot.id,
          account: bot.account,
          network: bot.network,
          intentId: prepared.intentId,
          status: 'reserved',
          inputAsset: input.address,
          inputCodec,
          outputAsset: output.address,
          minOutputCodec: prepared.quote.minMaxCodec,
          ...(saleImpact === undefined ? {} : { smartSaleImpactPercent: saleImpact }),
          ...(fullSaleImpactPercent === undefined ? {} : { fullSaleImpactPercent }),
          feeAsset: bot.policy.feeAsset.address,
          feeCodec: reserveFee.toString(),
          createdAt: deps.now(),
        };
        const projectedFill: PaperFill = {
          inputAsset: order.inputAsset,
          inputCodec: order.inputCodec,
          outputAsset: order.outputAsset,
          outputCodec: order.minOutputCodec,
          feeAsset: order.feeAsset,
          feeCodec: order.feeCodec,
          ...(fullSaleImpactPercent === undefined ? {} : { fullSaleImpactPercent }),
        };
        /**
         * Keep the signed minimum for the strategy check, even when the later quote improves.
         * Re-read mutable state independently of consent before every signing/broadcast boundary.
         */
        const acceptsSmart = (current: BotDefinition, quote: AgentSwapQuote, fee = projectedFill.feeCodec) => {
          if (!decision) return true;
          if (
            current.sessionExpiresAt !== bot.sessionExpiresAt ||
            JSON.stringify(current.portfolio) !== JSON.stringify(bot.portfolio) ||
            JSON.stringify(current.state) !== JSON.stringify(bot.state)
          )
            throw new Error('bots.errors.stale');
          if (!passesPaperQuotePolicy(current, proposal, quote)) return false;
          if (
            fullSaleImpactPercent !== undefined &&
            (!fullPlan ||
              !maySplitPlan(current, fullPlan, deps.agent.status().node, deps.now()) ||
              partialInput(current, fullPlan.quote.priceImpact.replace(/^-/, '')).toString() !== inputCodec)
          )
            return false;
          if (
            saleImpact !== undefined &&
            saleBand(current, saleImpact) === 'ordinary' &&
            saleBand(current, quote.priceImpact.replace(/^-/, '')) !== 'ordinary'
          )
            return false;
          return acceptsPaperQuote(
            current,
            { ...projectedFill, feeCodec: fee, priceImpactPercent: quote.priceImpact.replace(/^-/, '') },
            decision.quoteReference,
            undefined,
            {
              at: deps.now(),
              expiresAt: current.sessionExpiresAt,
              saleTrend: decision.saleTrend,
              recoveredDip: decision.recoveredDip,
              reboundRoom: decision.reboundRoom,
              openingDayWide: decision.openingDayWide,
            }
          );
        };
        if (decision && !acceptsSmart(await guard(bot.id), prepared.quote)) return;
        const beforeSigning = await checkTradeLimits(bot.id, projectedFill);
        await checkCampaignTradeAdmission(bot.id);
        assertPreparedContext(bot, prepared, deps.agent.status(), deps.now());
        const funds = await deps.balances(bot);
        await writeOrder(order, storage.reserve(order, funds));
        reserved = true;
        progress();
        assertTradeFunds(await guard(bot.id), input.address, inputCodec, order.feeCodec);
        await assertPrepared(bot, proposal, prepared, deps.agent.status(), deps.now());
        order.signedAtBlock = await deps.block();
        await checkTradeLimits(bot.id, projectedFill, beforeSigning);
        if (decision) {
          const identity = await assertSmartChain(bot);
          if (!acceptsSmart(await guard(bot.id), prepared.quote)) throw new BotOrderDeclined('bots.errors.stale');
          identity.assertCurrent();
        }
        // Once more, right before the signature. The order is reserved by now: release it as one that was not sent.
        const assertNotWithdrawn = () => {
          if (watch?.withdrawn()) throw new BotOrderWithdrawn('bots.errors.session');
          const deadline = decision?.quoteReference?.pair?.validUntil;
          const now = deps.now();
          if (deadline !== undefined && now >= deadline) throw new BotOrderDeclined('bots.errors.stale');
          assertPreparedContext(bot, prepared, deps.agent.status(), now);
        };
        assertNotWithdrawn();
        const signer = sessions.get(bot.id)?.signer;
        if (!signer) throw new Error('bots.errors.session');
        progress();
        // The signer reads the account's nonce first, so it asks again as it turns to the wallet. The session
        // can also have ended or run out in the executor alone meanwhile, which the scheduler does not see.
        const signed = await signer.sign(tx, () => {
          assertNotWithdrawn();
          if (sessions.get(bot.id)?.signer !== signer || deps.now() >= bot.sessionExpiresAt)
            throw new Error('bots.errors.session');
        });
        progress();
        const era = checkSigned(() => {
          if (
            signed.method.toHex() !== callHex ||
            !signed.isSigned ||
            !signed.era.isMortalEra ||
            signed.era.asMortalEra.period.toNumber() < 4 ||
            signed.era.asMortalEra.period.toNumber() > 64 ||
            !sameBotAccount(signed.signer.toString(), bot.account)
          )
            throw new Error('bots.errors.intent');
          const { period, phase } = signed.era.asMortalEra;
          return { period: period.toNumber(), phase: phase.toNumber() };
        });
        // Read the height again. A node that is catching up can sign on a header far above `signedAtBlock`,
        // and an era end derived from the older height would then be too early.
        const signedHeight = Math.max(order.signedAtBlock, await deps.block());
        order.expiresAtBlock = checkSigned(() => botOrderEraEnd(era, signedHeight));
        order.txHash = signed.hash.toHex();
        order.signedEnvelopeDigest = checkSigned(() => botSignedEnvelopeDigest(signed.toHex()));
        order.signedCallHex = callHex;
        await writeOrder(
          order,
          storage.markSigned(
            order.id,
            order.txHash,
            order.signedAtBlock,
            order.signedEnvelopeDigest,
            callHex,
            order.expiresAtBlock
          )
        );
        // Recheck the SDK fee estimate after persisting the hash. The finalized receipt records actual cost.
        const signedPayment = await signed.paymentInfo(bot.account);
        const signedFee = codec(signedPayment.partialFee.toString());
        const afterSigning = await guard(bot.id);
        assertPreparedContext(afterSigning, prepared, deps.agent.status(), deps.now());
        if (signedFee === 0n || signedFee > codec(order.feeCodec)) throw new Error('bots.errors.feeBudget');
        if (decision && !acceptsSmart(afterSigning, prepared.quote, signedFee.toString()))
          throw new BotOrderDeclined('bots.errors.policy');
        assertTradeFunds(afterSigning, input.address, inputCodec, signedFee.toString());
        // External-wallet prompts may take time: fresh quote and chain context are mandatory after signing too.
        if (fullSaleImpactPercent !== undefined) {
          fullPlan = await deps.agent.planSwap(fullRequest);
          if (
            !maySplitPlan(bot, fullPlan, deps.agent.status().node, deps.now()) ||
            partialInput(bot, fullPlan.quote.priceImpact.replace(/^-/, '')).toString() !== inputCodec
          )
            throw new BotOrderDeclined('bots.errors.stale');
        }
        const quote = await deps.agent.quoteSwap(request);
        if (decision && !passesPaperQuotePolicy(bot, proposal, quote)) throw new BotOrderDeclined('bots.errors.policy');
        assertQuote(bot, proposal, quote);
        // Other strategies would retry at every evaluation, so for them a lower minimum still ends the session.
        if (codec(quote.minMaxCodec) < codec(order.minOutputCodec))
          throw decision ? new BotOrderDeclined('bots.errors.policy') : new Error('bots.errors.policy');
        await assertPrepared(bot, proposal, prepared, deps.agent.status(), deps.now());
        const balances = await deps.balances(bot);
        const stored = await readTwice(() => storage.listBots());
        assertAllocations(
          stored.filter((b) => sameBotAccount(b.account, bot.account) && b.network === bot.network),
          balances
        );
        // Retain the signed minimum, even when the refreshed executable quote improves.
        const beforeBroadcast = await checkTradeLimits(bot.id, projectedFill);
        await checkCampaignTradeAdmission(bot.id, order.id);
        assertTradeFunds(await guard(bot.id), input.address, inputCodec, order.feeCodec);
        await checkTradeLimits(bot.id, projectedFill, beforeBroadcast);
        const chain = decision ? await assertSmartChain(bot) : undefined;
        if (decision) {
          const current = await guard(bot.id);
          if (!acceptsSmart(current, quote) || !acceptsSmart(current, quote, signedFee.toString()))
            throw new BotOrderDeclined('bots.errors.policy');
        }
        assertPreparedContext(bot, prepared, deps.agent.status(), deps.now());
        const activeSigner = sessions.get(bot.id)?.signer;
        if (activeSigner !== signer) throw new Error('bots.errors.session');
        await writeOrder(order, storage.markSubmitted(order.id));
        progress();
        // Tab pause, balance changes or a higher durable goal peak may arrive during this write.
        // The storage instance can undo this submitted state only until send is called.
        assertTradeFunds(await guard(bot.id), input.address, inputCodec, order.feeCodec);
        await checkTradeLimits(bot.id, projectedFill, beforeBroadcast);
        if (decision) {
          const current = await guard(bot.id);
          if (!acceptsSmart(current, quote) || !acceptsSmart(current, quote, signedFee.toString()))
            throw new BotOrderDeclined('bots.errors.policy');
        }
        if (sessions.get(bot.id)?.signer !== activeSigner || deps.now() >= bot.sessionExpiresAt)
          throw new Error('bots.errors.session');
        chain?.assertCurrent();
        // The last look. Until here the order can be taken back; once sending starts it cannot.
        assertNotWithdrawn();
        storage.markBroadcastAttempted?.(order.id);
        broadcastAttempted = true;
        progress();
        const sentOrder = order;
        const outcome = await new Promise<'settled' | 'pending'>((resolve, reject) => {
          let unsubscribe: (() => void) | undefined;
          let finished = false;
          let verifying = false;
          let sendFailure: BotSendRefused | undefined;
          const timer = setTimeout(() => {
            // A running verification may still write the ledger. It ends by its own 30 s limit and decides. A refused
            // send is decided by the ledger read that judges it, which has a limit as well.
            if (!verifying && !sendFailure) finish('pending');
          }, BOT_FINALITY_WAIT_MS);
          /** Best effort: a subscription that cannot be closed must not hold back what happened to the order. */
          const closeSubscription = (): void => {
            try {
              unsubscribe?.();
            } catch {
              /* The connection is gone, or the subscription is. */
            }
          };
          const close = (): boolean => {
            if (finished) return false;
            finished = true;
            clearTimeout(timer);
            closeSubscription();
            return true;
          };
          const finish = (result: 'settled' | 'pending'): void => {
            if (close()) resolve(result);
          };
          const fail = (error: unknown): void => {
            if (close()) reject(error);
          };
          /**
           * Report a refused send, unless the ledger shows that the order was found on the chain all the same. A read
           * that fails or stays silent shows nothing, so the refusal stands: the order keeps its reservation and the
           * bot is flagged.
           */
          const judgeRefusal = async (refused: BotSendRefused): Promise<void> => {
            if (await withinReadLimit(finishedElsewhere(sentOrder)).catch(() => false)) finish('settled');
            else fail(refused);
          };
          /** Settle from an independent canonical read. Nothing else ends the wait until this has returned. */
          const verify = async (candidate: string): Promise<'settled' | 'pending'> => {
            progress();
            try {
              const receipt = await deps
                .receipt(sentOrder, candidate, bot.strategy.quotePolicy)
                .catch((error: unknown) => {
                  if (error instanceof Error && UNANSWERED_RECEIPTS.has(error.message)) return null;
                  throw error;
                });
              return receipt ? await bookReceipt(sentOrder, receipt) : 'pending';
            } finally {
              progress();
            }
          };
          /** Called right behind the last look, without a pause. A send that throws at once is refused as well. */
          const send = async () =>
            signed.send((result) => {
              if (finished || verifying || sendFailure || !result.status.isFinalized) return;
              const candidate = result.status.asFinalized?.toHex();
              if (!candidate || !/^0x[0-9a-f]{64}$/i.test(candidate)) {
                finish('pending');
                return;
              }
              // The callback is a hint. Only a separate canonical finalized read can settle the ledger.
              verifying = true;
              void verify(candidate).then((result) => {
                // A booked settlement stands, whatever became of the send. Without one the refusal is reported.
                if (result === 'pending' && sendFailure) void judgeRefusal(sendFailure);
                else finish(result);
              }, fail);
            });
          void send().then(
            (unsub) => {
              unsubscribe = unsub;
              if (finished) closeSubscription();
            },
            (error: unknown) => {
              sendFailure = new BotSendRefused(error);
              if (!verifying) void judgeRefusal(sendFailure);
            }
          );
        });
        // Late is not failed. The order stays submitted and reserved until `reconcile` proves what happened.
        if (outcome === 'pending') return;
        // A successful final exit ends the grant even if the controller is no longer polling this tab.
        if (
          saleImpact !== undefined &&
          fullSaleImpactPercent === undefined &&
          (bot.portfolio.stressedExit || saleBand(bot, saleImpact) === 'stressed')
        ) {
          // The order is booked, so a failed read is no failure of it. The scheduler ends a run that shows as stopped.
          const stored = await storage.listBots().catch(() => []);
          const settled = stored.find((item) => item.id === bot.id);
          if (settled?.portfolio.stressedExit && !codec(settled.portfolio.holdings[bot.assetOut.address])) stop(bot.id);
        }
      } catch (error) {
        const fault = error instanceof BotFault ? error : undefined;
        // A step failed before anything was sent. If the scheduler has ended the run, or ends it on this call for
        // a sleep, whoever ended the run stores the status, and an ordinary failure is its consequence or no longer
        // matters. A failed wait for a sent order never ends here.
        const withdrawn = !broadcastAttempted && (error instanceof BotOrderWithdrawn || Boolean(watch?.withdrawn()));
        const unsent = order && reserved && !broadcastAttempted ? order : undefined;
        const endRun = (): void => {
          if (session && sessions.get(supplied.id) === session) stop(supplied.id);
        };
        if (withdrawn) {
          const release = unsent ? await releaseUnsent(unsent, false) : 'released';
          if (release === 'released' && !fault) return;
          endRun();
          // A reservation that stays blocks the account, so it is logged next to a fault and not instead of it.
          const kept = unsent && (await storeKept(unsent, release));
          if (fault) throw await storeFault(supplied.id, fault.message);
          if (kept) throw kept;
          // Another tab finished the order after the last look at it, so it is released after all.
          return;
        }
        if (broadcastAttempted && order) {
          endRun();
          // The order may be on its way: it stays reserved, and the ledger says why unless it was finished meanwhile.
          const sent = await storeOrderFault(order, faultReason(error));
          if (sent) throw sent;
          throw error instanceof BotSendRefused ? error.failure : error;
        }
        if (error instanceof BotOrderDeclined) {
          if (!unsent) return;
          const kept = await storeKept(unsent, await releaseUnsent(unsent, true));
          // Released, or finished by another tab after the last try: a refused quote ends no run.
          if (!kept) return;
          endRun();
          throw kept;
        }
        endRun();
        const release = unsent ? await releaseUnsent(unsent, false) : 'released';
        const storeReservation = async () => unsent && (await storeKept(unsent, release));
        if (fault) {
          // The record may have been paused or stopped during the release. A fault is stored all the same, and last.
          await storeReservation();
          throw await storeFault(supplied.id, fault.message);
        }
        if (faultReason(error) === 'bots.errors.goalComplete') {
          // The scheduler finishes the goal when it hears of it, so the reservation is only logged.
          await storeReservation();
          throw await storeFailure(supplied.id, error);
        }
        const failure = await storeFailure(supplied.id, error);
        // A reservation that stays blocks the account: it is logged last, and the scheduler hears of it.
        throw (await storeReservation()) ?? failure;
      }
    });
  };
  // Account/network changes and tab disposal revoke memory-only signing material independently of UI polling.
  const watchdog = setInterval(() => {
    for (const session of sessions.values()) {
      const status = deps.agent.status();
      if (
        !status.wallet.connected ||
        !status.node.connected ||
        status.wallet.address !== session.account ||
        status.wallet.source !== session.source ||
        status.node.genesisHash !== session.network ||
        deps.now() >= session.expiresAt
      ) {
        stop(session.botId);
      }
    }
  }, 1000);
  const dispose = (): void => {
    disposed = true;
    clearInterval(watchdog);
    for (const id of [...generations.keys()]) stop(id);
    campaignControl?.close();
    globalThis.removeEventListener?.('pagehide', revokeAll);
  };
  function revokeAll(): void {
    for (const id of [...generations.keys()]) stop(id);
  }
  globalThis.addEventListener?.('pagehide', revokeAll);
  const stopDispatched = (botId: string): void | Promise<void> => {
    goalGenerations.set(botId, (goalGenerations.get(botId) ?? 0) + 1);
    // Keep revocation synchronous even if the durable pause below must await storage or lazy setup.
    stop(botId);
    if (goalIds.has(botId)) {
      if (goalExecutor) {
        goalManaged.add(botId);
        return goalExecutor.stop(botId);
      }
      return pauseUnenteredGoal(botId);
    }
    if (deps.goal) return pauseUnenteredGoal(botId);
  };
  const revokeGoalDispatches = () => {
    for (const id of goalIds) {
      goalGenerations.set(id, (goalGenerations.get(id) ?? 0) + 1);
      if (!goalManaged.has(id)) void pauseUnenteredGoal(id).catch(() => undefined);
    }
  };
  globalThis.addEventListener?.('pagehide', revokeGoalDispatches);
  return {
    previewAllocation: (bot) =>
      hasGoalExecutionMarker(bot)
        ? dispatchGoal(bot, (executor, valid) => executor.previewAllocation(valid))
        : previewAllocation(bot),
    authorize: (bot, password, options) =>
      hasGoalExecutionMarker(bot)
        ? dispatchGoal(bot, (executor, valid) => executor.authorize(valid, password), true)
        : authorize(bot, password, undefined, undefined, options?.endsAt),
    authorizeCampaign,
    stopCampaign,
    notifyCampaignPaused,
    execute: async (bot, proposal, watch) => {
      if (!hasGoalExecutionMarker(bot)) return execute(bot, proposal, watch);
      const snapshot = copyGoalStorageData(proposal);
      return dispatchGoal(bot, (executor, valid) => executor.execute(valid, snapshot));
    },
    reconcile: (bot, candidateBlockHash) =>
      hasGoalExecutionMarker(bot)
        ? dispatchGoal(bot, (executor, valid) => executor.reconcile(valid, candidateBlockHash))
        : reconcile(bot),
    stop: stopDispatched,
    dispose: () => {
      if (disposed) return;
      // Mark disposed first; a late import cannot construct an executor or unlock a signer.
      disposed = true;
      revokeGoalDispatches();
      globalThis.removeEventListener?.('pagehide', revokeGoalDispatches);
      try {
        goalExecutor?.dispose();
      } finally {
        dispose();
      }
    },
  };
}
