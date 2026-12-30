import { compile } from 'sass';
import { describe, expect, it } from 'vitest';

import selectSubAccountSource from '@/features/bridge/components/SelectSubAccount.vue?raw';
import selectSoraAccountSource from '@/components/shared/Dialog/SelectSoraAccount.vue?raw';

const css = compile('src/components/shared/Dialog/accountSelectDialog.scss').css;

describe('account select dialog styles', () => {
  it.each([
    ['wallet', selectSoraAccountSource],
    ['bridge', selectSubAccountSource],
  ])('uses the shared layout for the %s selector', (_name, source) => {
    expect(source).toContain("import '@/components/shared/Dialog/accountSelectDialog.scss'");
    expect(source).toContain('wrapper-class="account-select-dialog"');
    expect(source).not.toContain('.account-select-dialog.dialog-wrapper');
  });

  it('keeps the selector title clear of header controls and wraps it on mobile', () => {
    expect(css).toContain('.dialog-card .base-title.base-title--center');
    expect(css).toContain('padding-left: calc(var(--s-size-medium) + 8px)');
    expect(css).toContain('padding-right: calc(var(--s-size-medium) + 8px)');
    expect(css).toMatch(/\.dialog-card \.base-title_text\s*\{\s*min-width: 0;/);
    expect(css).toMatch(/@media \(max-width: 480px\)[\s\S]*\.base-title_text\s*\{\s*white-space: normal;/);
  });

  it('keeps long provider lists scrollable within the viewport', () => {
    const style = document.createElement('style');
    style.textContent = css;
    const dialog = document.createElement('div');
    dialog.className = 'account-select-dialog dialog-wrapper';
    const card = document.createElement('div');
    card.className = 'dialog-card el-dialog';
    const body = document.createElement('div');
    body.className = 'dialog-card__content el-dialog__body';
    card.append(body);
    dialog.append(card);
    document.head.append(style);
    document.body.append(dialog);
    try {
      const content = getComputedStyle(body);
      expect(content.minHeight).toBe('0');
      expect(content.overflowY).toBe('auto');
      expect(content.overscrollBehavior).toBe('contain');
      expect(css).toContain('max-height: calc(100vh - 48px)');
      expect(css).toContain('max-height: calc(100dvh - 48px)');
    } finally {
      dialog.remove();
      style.remove();
    }
  });
});
