import { describe, expect, it } from 'vitest';

import stakingSource from '@/features/staking/pages/StakingPage.vue?raw';

describe('Staking.vue source', () => {
  it('keeps the SORA chevron at the trailing edge independently of the badge width', () => {
    const card = stakingSource.match(/<s-card class="staking-sora-card">[\s\S]*?<\/s-card>/)?.[0] ?? '';

    expect(card).toContain("t('soraStaking.overview.title')");
    expect(card).toMatch(/staking-info-title[\s\S]*staking-sora-arrow[\s\S]*staking-info-badges/);
    expect(stakingSource).toContain('grid-template-columns: auto 1fr auto;');
    expect(stakingSource).toMatch(/\.staking-info-badges \{\s*grid-column: 2 \/ -1;/);
  });

  it('mirrors only the SORA chevron glyph in RTL', () => {
    expect(stakingSource).toMatch(/&-arrow \{[^}]*html\[dir='rtl'\] &::before \{[^}]*transform: scaleX\(-1\);/);
  });

  it('wires calculator actions through the Demeter page helper', () => {
    expect(stakingSource).toContain('@calculator="showPoolCalculator"');
    expect(stakingSource).toContain('const showPoolCalculator = base.showPoolCalculator;');
  });

  it('unwraps Demeter dialog refs before passing them into modal bindings', () => {
    expect(stakingSource).toContain('v-model:visible="showStakeDialog"');
    expect(stakingSource).toContain('v-model:visible="showClaimDialog"');
    expect(stakingSource).toContain('v-model:visible="showCalculatorDialog"');
    expect(stakingSource).toContain('v-bind="selectedDerivedPool"');
    expect(stakingSource).not.toContain('v-model:visible="page.showStakeDialog"');
    expect(stakingSource).not.toContain('v-model:visible="page.showClaimDialog"');
    expect(stakingSource).not.toContain('v-model:visible="base.showCalculatorDialog"');
    expect(stakingSource).not.toContain('v-bind="page.selectedDerivedPool"');
  });

  it('uses explicit feature-local async component exports instead of legacy lazy-component registries', () => {
    expect(stakingSource).not.toContain('demeterStakingLazyComponent(');
    expect(stakingSource).not.toContain('soraStakingLazyComponent(');
    expect(stakingSource).not.toContain('DemeterStakingComponents.');
    expect(stakingSource).not.toContain('SoraStakingComponents.');
  });
});
