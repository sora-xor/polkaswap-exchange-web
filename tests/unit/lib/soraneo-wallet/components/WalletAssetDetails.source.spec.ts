import { parse } from '@vue/compiler-sfc';
import { compileString } from 'sass';
import { describe, expect, it } from 'vitest';

import walletAssetDetailsSource from '@/lib/soraneo-wallet/src/components/WalletAssetDetails.vue?raw';

describe('WalletAssetDetails source', () => {
  it('names icon-only asset actions for assistive technology', () => {
    expect(walletAssetDetailsSource).toContain("{{ t('asset.hide') }}");
    expect(walletAssetDetailsSource).toContain(':aria-label="getOperationTooltip(operation)"');
    expect(walletAssetDetailsSource).toContain(':aria-label="t(\'code.receive\')"');
  });

  it('exposes the expandable balance breakdown state to assistive technology', () => {
    expect(walletAssetDetailsSource).toContain(':aria-expanded="wasBalanceDetailsClicked"');
    expect(walletAssetDetailsSource).toContain('aria-controls="asset-balance-breakdown"');
    expect(walletAssetDetailsSource).toContain('id="asset-balance-breakdown"');
  });

  it('collapses the whole panel, including its spacing, at both ends of the Vue transition', () => {
    const scss = parse(walletAssetDetailsSource).descriptor.styles[0].content;
    const style = document.createElement('style');
    style.textContent = compileString(`@use "lib/soraneo-wallet/src/styles/global-imports" as *;\n${scss}`, {
      loadPaths: ['src'],
    }).css;
    const panel = document.createElement('div');
    document.head.append(style);
    document.body.append(panel);
    try {
      for (const name of ['asset-details-breakdown', 'asset-details-nft-container']) {
        panel.className = name;
        expect(getComputedStyle(panel).gridTemplateRows).toBe('minmax(0, 1fr)');
        for (const [phase, edge] of Object.entries({ enter: 'from', leave: 'to' })) {
          panel.className = `${name} fadeHeight-${phase}-active fadeHeight-${phase}-${edge}`;
          const closed = getComputedStyle(panel);
          expect(closed.gridTemplateRows).toBe('minmax(0, 0fr)');
          expect(closed.transition).toContain('grid-template-rows');
          expect(closed.overflow).toBe('hidden');
          expect(['', '0px']).toContain(closed.marginTop);
        }
      }
    } finally {
      panel.remove();
      style.remove();
    }
  });

  it('explains when owned XOR is fully restricted and cannot be sent', () => {
    expect(walletAssetDetailsSource).toContain('v-if="isXorFullyRestricted"');
    expect(walletAssetDetailsSource).toContain('class="asset-details-restriction-note');
    expect(walletAssetDetailsSource).toContain('role="note"');
    expect(walletAssetDetailsSource).toContain("t('assets.balance.xorFullyRestricted'");
  });

  it('keeps restricted balance text readable in Noir, where the warning fill equals the warning colour', () => {
    const restrictedChip = walletAssetDetailsSource.match(/&--restricted\s*\{[^}]*\}/)?.[0] ?? '';
    const restrictionNote = walletAssetDetailsSource.match(/&-restriction-note\s*\{[^}]*/)?.[0] ?? '';

    for (const block of [restrictedChip, restrictionNote]) {
      expect(block).toContain('color: var(--s-color-status-warning-text);');
      expect(block).not.toContain('var(--s-color-status-warning-background)');
    }
  });

  it('uses total ownership for the headline and fiat value without duplicating locked balance', () => {
    expect(walletAssetDetailsSource).toContain(':value="getSafeFiatBalance(BalanceType.Total)"');
    expect(walletAssetDetailsSource).toContain('BalanceType.Total');
    expect(walletAssetDetailsSource).toContain('BalanceType.Free');
  });
});
