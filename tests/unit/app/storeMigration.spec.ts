// @vitest-environment node
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/** Read the runtime entry point directly so the check also catches removed modules. */
function readSource(file: string) {
  return readFile(path.resolve(__dirname, '../../../src', file), 'utf8');
}

const storeImports = {
  'App.vue': [],
  'app/bootstrap/index.ts': [],
  'lib/soraneo-wallet/src/services/currency/index.ts': ['wallet'],
  'services/currency/rates.ts': [],
  'adapters/wallet/referrals.ts': ['referrals'],
  'indexer/queries/asset/supply.ts': ['settings'],
  'consts/pointSystem.ts': [],
  'features/rewards/components/point-system/PointIcon.vue': ['assets'],
  'composables/useInternalConnect.ts': ['web3', 'wallet'],
  'composables/useMoonpayBridge.ts': ['moonpay', 'web3'],
  'composables/useTransaction.ts': ['wallet'],
  'plugins/wallet.ts': [],
  'utils/telegram.ts': ['settings', 'wallet', 'referrals'],
  'utils/bridge/eth/index.ts': ['bridge'],
  'utils/bridge/evm/index.ts': ['bridge'],
  'utils/bridge/sub/index.ts': ['bridge'],
  'styles/index.ts': [],
};

describe('app-level store migration', () => {
  it.each(Object.entries(storeImports))('keeps %s on its Pinia facades', async (file, stores) => {
    const source = await readSource(file);
    expect(source).not.toContain("from '@/store'");
    expect(source).not.toContain('import store from');
    expect(source).not.toContain("from '@/utils/app-store'");
    expect(source).not.toContain("from '@/store/moonpay/types'");
    for (const store of stores) expect(source).toContain(`from '@/stores/${store}'`);
  });

  it('keeps Points configuration independent of the wallet store', async () => {
    const constants = await readSource('consts/pointSystem.ts');
    expect(constants).not.toContain('@/stores/');
    expect(constants).not.toContain('@/plugins/pinia');
  });

  it('uses the shared currency rates module through the wallet service', async () => {
    const wallet = await readSource('stores/wallet/index.ts');
    const service = await readSource('lib/soraneo-wallet/src/services/currency/index.ts');
    expect(wallet).toContain("import('@/lib/soraneo-wallet/src/services/currency')");
    expect(service).toContain("from '@/services/currency/rates'");
  });

  it('keeps wallet compatibility code and styles out of the app plugins', async () => {
    const plugin = await readSource('plugins/wallet.ts');
    expect(plugin).not.toContain("from '@/stores/wallet/compat'");
    expect(plugin).not.toContain('isWalletStoreLike');
    expect(plugin).not.toContain('createWalletCompatAdapter');
    for (const source of [plugin, await readSource('styles/index.ts')]) {
      expect(source).not.toContain('@/lib/soraneo-wallet/lib/soraneo-wallet-web.css');
    }
  });

  it('keeps the app shell and startup imports lazy', async () => {
    const appSource = await readSource('App.vue');
    const bootstrapSource = await readSource('app/bootstrap/index.ts');
    for (const source of [appSource, bootstrapSource]) {
      expect(source).not.toContain("from '@/lib/soraneo-wallet/src/api'");
      expect(source).not.toContain("from '@/lib/soraneo-wallet/src/bootstrap'");
      expect(source).not.toContain("from '@/lib/soraneo-wallet/src/services/alerts'");
      expect(source).not.toContain("from '@tests/stubs/walletRuntime'");
    }
    expect(appSource).toContain("from '@/app/shell/AppShell.vue'");
    expect(appSource).not.toContain("from '@/stores/");
    expect(appSource).not.toContain("from '@/shims/");
    expect(appSource).not.toContain('./store/settings/types');
    expect(appSource).not.toContain('./store/web3/types');
    expect(bootstrapSource).toContain("from '@/plugins'");
    for (const path of [
      '@/plugins/pinia',
      '@/lang',
      '@/app/router',
      '@/app/shell/AppShell.vue',
      '@/features/agent-trading',
    ]) {
      expect(bootstrapSource).not.toContain(`from '${path}'`);
      expect(bootstrapSource).toContain(`startupImport(() => import('${path}'))`);
    }
    expect(bootstrapSource).toContain('const AppShell = createAsyncComponent(loadAppShell);');
    expect(bootstrapSource).toContain('setI18nLocale(getLocale() as SupportedLocale)');
  });

  it('keeps the app bootstrap routed through the app-owned bootstrap module', async () => {
    const mainSource = await readSource('main.ts');
    const bootstrapSource = await readSource('app/bootstrap/index.ts');
    expect(mainSource).not.toContain("import store from './store'");
    expect(mainSource).not.toContain('app.use(store.original)');
    expect(mainSource).not.toContain('store: store.original');
    expect(mainSource).toContain("from '@/app/bootstrap'");
    expect(mainSource).toContain('void mountApp()');
    expect(mainSource).not.toContain('await router.isReady()');
    expect(bootstrapSource).toContain('installStartupPlugins()');
    expect(bootstrapSource).toContain('installRuntimePlugins(app, { pinia })');
    expect(bootstrapSource).toContain('void router');
    expect(bootstrapSource).toContain('.isReady()');
    expect(bootstrapSource).toContain('.then(() => updateDocumentTitle())');
    expect(bootstrapSource).toContain('.catch((error) =>');
  });
});
