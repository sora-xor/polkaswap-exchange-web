import { mount } from '@vue/test-utils';
import { defineComponent, nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';

import { FPNumber } from '@/lib/substrate/math';
import ExploreCollaterals from '@/modules/vault/components/ExploreCollaterals.vue';
import exploreCollateralsSource from '@/modules/vault/components/ExploreCollaterals.vue?raw';

vi.mock('@/stores/assets', () => ({
  useAssetsStore: () => ({
    assetDataByAddress: (address: string) => ({ address, symbol: address.toUpperCase() }),
  }),
}));
vi.mock('@/stores/settings', () => ({ useSettingsStore: () => ({ menuCollapsed: false }) }));
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ isLoggedIn: false }) }));
vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/composables/useFormattedAmount', () => ({
  useFormattedAmount: () => ({ getFPNumberFiatAmountByFPNumber: () => null }),
}));
vi.mock('@/stores/vault', () => ({
  useVaultStore: () => ({
    collaterals: Array.from({ length: 11 }, (_, index) => ({
      lockedAssetId: `asset-${index}`,
      debtAssetId: 'debt',
      riskParams: { stabilityFeeAnnual: FPNumber.ZERO, liquidationRatioReversed: 50, hardCap: FPNumber.HUNDRED },
      totalLocked: FPNumber.ONE,
      debtSupply: new FPNumber(String(index)),
    })),
  }),
}));

it('paginates sorted collateral rows and returns to the first page for a new search', async () => {
  const table = defineComponent({ props: ['data'], template: '<div>{{ data.map(row => row.name).join(",") }}</div>' });
  const pagination = defineComponent({ props: ['currentPage', 'total'], template: '<div />' });
  const wrapper = mount(ExploreCollaterals, {
    props: { exploreQuery: '' },
    global: {
      stubs: { 's-table': table, 's-table-column': true, SearchInput: true, HistoryPagination: pagination },
    },
  });

  const controls = wrapper.getComponent(pagination);
  expect(controls.props()).toMatchObject({ currentPage: 1, total: 11 });
  expect(wrapper.getComponent(table).text().split(',')[0]).toBe('DEBT/ASSET-10');
  controls.vm.$emit('pagination-click', 'next');
  await nextTick();
  expect(wrapper.getComponent(table).text()).toBe('DEBT/ASSET-0');
  await wrapper.setProps({ exploreQuery: ' ' });
  expect(controls.props()).toMatchObject({ currentPage: 1, total: 11 });
  expect(wrapper.getComponent(table).text().split(',')[0]).toBe('DEBT/ASSET-10');
  controls.vm.$emit('pagination-click', 'next');
  await nextTick();

  await wrapper.setProps({ exploreQuery: '  asset-5  ' });
  expect(controls.props()).toMatchObject({ currentPage: 1, total: 1 });
  expect(wrapper.getComponent(table).text()).toBe('DEBT/ASSET-5');
  wrapper.unmount();
});

describe('ExploreCollaterals source', () => {
  it('uses direct shared imports instead of the vault lazy registry', () => {
    expect(exploreCollateralsSource).not.toContain('lazyComponent(');
    expect(exploreCollateralsSource).not.toContain('Components.');
    expect(exploreCollateralsSource).not.toContain("from '@/router'");
    expect(exploreCollateralsSource).toContain("import PairTokenLogo from '@/components/shared/PairTokenLogo.vue';");
    expect(exploreCollateralsSource).toContain("import SortButton from '@/components/shared/Button/SortButton.vue';");
  });

  it('keeps the Kensetsu noir search field aligned with production surface tokens', () => {
    expect(exploreCollateralsSource).toContain('padding: 8px 16px;');
    expect(exploreCollateralsSource).toContain('display: flex;');
    expect(exploreCollateralsSource).toContain('border: 0 solid var(--s-color-base-border-primary);');
    expect(exploreCollateralsSource).toContain('background-color: var(--s-color-base-background);');
    expect(exploreCollateralsSource).toContain(
      ":global(:root[design-system-theme='dark'] .collaterals-search > .search.search-input)"
    );
    expect(exploreCollateralsSource).toContain(
      ":global(.sora-theme-provider[design-system-theme='dark'] .collaterals-search > .search.search-input)"
    );
    expect(exploreCollateralsSource).toContain('background-color: var(--s-color-base-dark-background);');
    expect(exploreCollateralsSource).toContain('border-color: var(--s-color-base-border-primary);');
    expect(exploreCollateralsSource).toContain('box-shadow: var(--s-shadow-element);');
    expect(exploreCollateralsSource).toContain('height: 21px;');
    expect(exploreCollateralsSource).toContain('width: 100%;');
    expect(exploreCollateralsSource).toContain('gap: 0;');
    expect(exploreCollateralsSource).toContain('border: 0 none var(--s-color-base-content-primary);');
    expect(exploreCollateralsSource).toContain('> :deep(.search.search-input .s-input__prefix) {');
    expect(exploreCollateralsSource).toContain('position: absolute;');
    expect(exploreCollateralsSource).not.toContain('background-color: var(--s-color-utility-surface);');
  });

  it('keeps the search icon inside the input text gutter without repeating the outer padding', () => {
    expect(exploreCollateralsSource).toMatch(/\.s-input__prefix\)\s*\{[^}]*left: 0;[^}]*top: 50%;/);
    expect(exploreCollateralsSource).toMatch(/\.el-input__inner\)\s*\{[^}]*padding: 0 26px;/);
  });

  it('hides insignificant decimals in collateral table token amounts', () => {
    expect(exploreCollateralsSource).toContain(':integer-only="isAmountValueIntegerOnly(row.totalLocked)"');
    expect(exploreCollateralsSource).toContain(':integer-only="isAmountValueIntegerOnly(row.totalDebt)"');
    expect(exploreCollateralsSource).toContain(':integer-only="isAmountValueIntegerOnly(row.availableToBorrow)"');
  });

  it('keeps Kensetsu rows sortable while fiat prices are hydrating', () => {
    expect(exploreCollateralsSource).toContain(
      "import { getKensetsuAmountSortValue, getKensetsuFiatAmount } from '@/modules/vault/utils/fiat';"
    );
    expect(exploreCollateralsSource).toContain(
      'const totalDebtValue = getKensetsuAmountSortValue(collateral.debtSupply, totalDebtFiatFp);'
    );
    expect(exploreCollateralsSource).toContain('const totalDebtFiat = totalDebtFiatFp?.toLocaleString(2);');
    expect(exploreCollateralsSource).not.toContain('const totalDebtFiatFp = getFPNumberFiatAmountByFPNumber');
  });
});
