import { describe, expect, it } from 'vitest';

import appFooterSource from '@/components/App/Footer/AppFooter.vue?raw';

describe('AppFooter source', () => {
  it('uses app-owned async shell imports instead of the global component registry', () => {
    expect(appFooterSource).toContain("import { SelectNodeDialog } from '@/app/shell/components';");
    expect(appFooterSource).not.toContain("import { lazyComponent } from '@/router';");
    expect(appFooterSource).not.toContain('Components.SelectNodeDialog');
    expect(appFooterSource).not.toContain('Components.StatisticsDialog');
  });

  it('keeps the latency reading clear of the button in resting and pressed states', () => {
    const row = appFooterSource.match(/\.node-extras\s*\{([^}]+)\}/)?.[1];

    expect(row).toContain('display: flex;');
    expect(row).toContain('flex-wrap: wrap;');
    expect(row).toContain('gap: $inner-spacing-mini;');
    expect(row).toContain('--s-shadow-element-pressed: none;');
    expect(row).toContain('--s-shadow-element: none;');
  });

  it('renders the Polkaswap indexer block as a static footer message', () => {
    expect(appFooterSource).toContain('class="app-status__item indexer-block s-flex"');
    expect(appFooterSource).not.toContain(':title="indexerBlockText"');
    expect(appFooterSource).toMatch(/\.indexer-block\s*\{\s*@include app-status-item\(\$interactive: false\);/);
    expect(appFooterSource).toContain("import('@/indexer/queries/latestIndexedBlock')");
    expect(appFooterSource).toContain('loadLatestIndexedBlockModule');
    expect(appFooterSource).not.toContain(`const ${'displayed'}IndexedBlock = computed`);
    expect(appFooterSource).not.toContain(`${'fallback'}IndexedBlock`);
    expect(appFooterSource).not.toContain('<statistics-dialog');
    expect(appFooterSource).not.toContain('setSelectIndexerDialogVisibility');
  });
});
