// @vitest-environment node
import tokensSource from '@/features/explore/pages/ExploreTokensPage.vue?raw';
import { describe, expect, it } from 'vitest';

describe('Explore Tokens source', () => {
  it('formats velocity values without preserving insignificant trailing zeros', () => {
    expect(tokensSource).toContain('const velocityFormatter = new Intl.NumberFormat(undefined, {');
    expect(tokensSource).toContain('maximumFractionDigits: 2');
    expect(tokensSource).toContain('minimumFractionDigits: 0');
    expect(tokensSource).toContain(
      'const formatVelocity = (value: FPNumber): string => velocityFormatter.format(Number(value.toFixed(2)))'
    );
    expect(tokensSource).toContain(
      ':integer-only="!row.velocityFormatted.includes(FPNumber.DELIMITERS_CONFIG.decimal)"'
    );
    expect(tokensSource).not.toContain('velocityFormatted: String(tokenData.velocity.toNumber(2))');
    expect(tokensSource).not.toContain('velocityFormatted: String(zero.toNumber(2))');
  });
  it('only displays token statistics when the market query supplies them', () => {
    expect(tokensSource).toContain('Object.entries(tokensData.value)');
    expect(tokensSource).not.toContain('getAssetFiatPrice(asset) ?? ZeroStringValue');
    expect(tokensSource).not.toContain('formatAmountWithSuffix(zero)');
  });

  it('aligns the rank and logo with the header from the start edge in either direction', () => {
    expect(tokensSource).toContain('class-name="explore-table__identity"');
    for (const cell of ['.s-table__header-cell', '.s-table-cell-default__content']) {
      const selector = `:deep(.explore-table__identity ${cell})`;
      const layout = tokensSource.split('}').find((rule) => rule.includes(selector));
      expect(layout, selector).toBeDefined();
      expect(layout).toContain('display: flex;');
      expect(layout).toContain('align-items: center;');
      expect(layout).toContain('text-align: start;');
    }
    expect(tokensSource).toMatch(/\.explore-table-item-index,\s*\.explore-table-item-logo\s*\{[^}]*flex-shrink: 0;/);
  });

  it('centers the artwork inside the wider logo slot in the header and rows', () => {
    expect(tokensSource).toMatch(/\.explore-table-item-logo\s*\{[^}]*display: grid;[^}]*place-items: center;/);
  });

  it('lets long token names wrap beside the logo while keeping hexadecimal IDs left to right', () => {
    expect(tokensSource).toMatch(/\.explore-table-item-info--body\s*\{[^}]*min-width: 0;/);
    expect(tokensSource).toMatch(/\.explore-table__token-name[^{]*\{[^}]*overflow-wrap: anywhere;/);
    expect(tokensSource).toMatch(/<token-address\s[^>]*dir="ltr"/);
  });

  it('reserves space for sub-cent prices and allows longer amounts to wrap inside the cell', () => {
    expect(tokensSource).toContain('key="price" width="240"');
    expect(tokensSource).toMatch(
      /\.explore-table-item-price\s*\{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/
    );
  });

  it('gives both price-change columns the same compact spacing', () => {
    expect(tokensSource.match(/class-name="explore-table__change"/g)).toHaveLength(2);
    expect(tokensSource).toMatch(/\.explore-table__change \.s-table-cell-default\)\s*\{[^}]*padding-inline:/);
  });
});
