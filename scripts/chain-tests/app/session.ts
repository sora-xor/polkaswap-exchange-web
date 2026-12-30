/**
 * The app, reduced to what runs a bot: its own stores, node connection, wallet login, agent service, order
 * ledger, live executor, controller and run host. Nothing here decides, signs, settles or releases anything;
 * it repeats the steps that `useAppShell.ts` and `bootstrap.ts` take before a user can start a bot, and then
 * calls the same functions as the Bots page.
 *
 * `build.ts` bundles this file. `process.ts` installs the browser stand-ins first and then imports the bundle.
 */
import { watch } from 'vue';

// The stores come first, as in the app: the wallet modules import each other in a circle.
import { useSettingsStore } from '@/stores/settings';
import { useWalletStore } from '@/stores/wallet';

import { useBotTrading } from '@/features/bot-trading/controller';
import { fetchBotHistory } from '@/features/bot-trading/history';
import { PAIR_ASSETS } from '@/features/bot-trading/pair-policy';
import { STUDIO_SMART_RECIPE } from '@/features/bot-trading/quant-studio';
import { createResearchFeeLoader } from '@/features/bot-trading/research-fees';
import { useBotRuns } from '@/features/bot-trading/runs';
import { prepareLaunch } from '@/features/bot-trading/smart-launch';
import { api, connection } from '@/lib/soraneo-wallet/src/api';
import { waitForCore } from '@/lib/soraneo-wallet/src/bootstrap';
import { AppWallet, IndexerType } from '@/lib/soraneo-wallet/src/consts';
import { initializeWallets } from '@/lib/soraneo-wallet/src/services/wallet';
import { createAccount } from '@/lib/soraneo-wallet/src/util/account';
import { DAI, XOR } from '@/lib/substrate/sdk/assets/consts';
import { resolveGlobalPinia } from '@/plugins/pinia';

import type { PairLaunch, SessionOptions, SessionSnapshot, TestBot } from './protocol';
import type { TestExtension } from './wallet';

/** Genesis of the public SORA network, checked again here so this process can never trade on it. */
const MAINNET_GENESIS = '0x7e4e32d0feafd4f9c9414b0be86373f9a1efa904809b683453a9af6856d38ad5';

/** Connect, log in and load the saved bots, as opening the site does. Interrupted runs continue by themselves. */
export async function openSession(options: SessionOptions, extension: TestExtension) {
  if (!/^ws:\/\/127\.0\.0\.1:\d+$/.test(options.endpoint)) throw new Error('Only a node on this machine is allowed');
  if (options.indexer !== undefined && !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(options.indexer))
    throw new Error('Only a price server on this machine is allowed');
  const pinia = resolveGlobalPinia();
  const settings = useSettingsStore(pinia);
  const wallet = useWalletStore(pinia);
  Object.assign(window, { injectedWeb3: { [AppWallet.PolkadotJS]: extension } });
  // Set before the saved bots load, because a continued bot reads its hourly closes at once.
  if (options.indexer) wallet.setIndexerEndpoint({ indexer: IndexerType.POLKASWAP, endpoint: options.indexer });
  initializeWallets('Polkaswap');
  await waitForCore();

  const node = { chain: 'Private test chain', name: 'Local', address: options.endpoint };
  settings.appConnection.setDefaultNodes([node]);
  // The app shell renews these subscriptions after every reconnect.
  watch(
    () => settings.nodeIsConnected,
    (connected) => {
      if (!connected) void wallet.resetNetworkSubscriptions();
      else if (settings.isWalletLoaded) void wallet.activateNetworkSubscriptions();
    }
  );
  await settings.appConnection.connect({ onError: (error: unknown) => console.error('[node]', error) });
  const genesis = connection.api?.genesisHash.toString();
  if (!genesis || genesis === MAINNET_GENESIS) throw new Error('Not a private chain');

  await wallet.getWhitelist();
  const { address, builtIn } = options;
  // The app's own form creates the account the same way, with a new phrase in place of the development key.
  if (builtIn)
    createAccount(api, { seed: builtIn.uri, name: 'Chain test', password: builtIn.password, saveAccount: true });
  await wallet.loginAccount({ address, name: 'Chain test', source: builtIn ? AppWallet.Sora : AppWallet.PolkadotJS });
  await api.initialize(false);
  wallet.setWalletLoaded(true);
  await wallet.activateNetworkSubscriptions();

  const trading = useBotTrading();
  const runs = useBotRuns();
  await runs.initializing;

  return {
    /** Create a scheduled XOR purchase of DAI and switch it to live, as the Bots page does. Returns its ID. */
    async createBot(settings: TestBot): Promise<string> {
      await trading.createBot({
        name: settings.name,
        assetInAddress: XOR.address,
        assetOutAddress: DAI.address,
        allocation: settings.allocation,
        feeBudget: settings.feeBudget,
        strategyKind: 'dca',
      });
      const bot = trading.bots.value.find((item) => item.id === trading.selectedId.value);
      if (!bot) throw new Error('The bot was not saved');
      const edited = JSON.parse(JSON.stringify(bot)) as typeof bot;
      edited.mode = 'live';
      edited.strategy.amount = settings.amount;
      edited.strategy.intervalMs = settings.intervalMs;
      edited.policy.sessionDurationMs = settings.sessionDurationMs;
      await trading.updateBot(edited);
      return bot.id;
    },
    /**
     * Launch Smart on XOR and one token with the functions that the Bots page calls, in its order: the review of the
     * Smart card, the unsigned draft, the funding check, the consent and the start.
     */
    async launchPair(symbol: string): Promise<PairLaunch> {
      const token = PAIR_ASSETS.find((asset) => asset.symbol === symbol);
      if (!token) throw new Error(`Smart does not trade ${symbol}`);
      const { bot, research, denomination, sessionDurationMs } = await prepareLaunch(
        STUDIO_SMART_RECIPE,
        `Smart · XOR/${symbol}`,
        {
          assets: trading.assets.value,
          history: () => Promise.reject(new Error('Smart pairs do not use the bundled archive')),
          closes: fetchBotHistory,
          fees: async (template, settings) => {
            const fees = await createResearchFeeLoader().load(template, settings);
            // A saved review names a secure node address and the private node has none. The address is only a label.
            return { ...fees, endpoint: fees.endpoint.replace(/^ws:/, 'wss:') };
          },
          now: Date.now,
        },
        token
      );
      const connection = trading.readConnectionIdentity();
      const draft = await trading.prepareLiveBot(bot, research, denomination, { sessionDurationMs });
      if (!(await trading.previewLiveFunding(draft.id)).sufficient) throw new Error('bots.errors.balance');
      const id = await trading.saveLiveBot(draft);
      await trading.startBot(id, { expectedConnection: connection });
      return {
        id,
        networkFeeXor: research.networkFeeXor!,
        sellNetworkFeeXor: research.sellNetworkFeeXor!,
        swapFeePercent: research.swapFeePercent!,
        replayTrades: research.trades,
        replayReturnPercent: research.returnPercent,
      };
    },
    startBot: (id: string, password?: string) => trading.startBot(id, password ? { password } : {}),
    async resumeBot(id: string, password?: string): Promise<string | null> {
      return (await runs.resume(id, password)) ? null : (runs.failure.value?.message ?? 'unknown');
    },
    stopBot: (id: string) => trading.stopBot(id),
    snapshot: (): SessionSnapshot => ({
      connected: settings.nodeIsConnected,
      block: wallet.blockNumber,
      account: wallet.address,
      assets: trading.assets.value.map((asset) => asset.symbol),
      assetsError: trading.assetsError.value,
      error: String(trading.error.value ?? ''),
      activeIds: [...trading.sessionActiveIds.value],
      runs: runs.items.value.map(({ id, name, state, needsPassword }) => ({ id, name, state, needsPassword })),
    }),
  };
}

export type AppSession = Awaited<ReturnType<typeof openSession>>;
