import { describe, expect, it, vi } from 'vitest';

import { closeVisibleDialog, resolveOverlayTeardown } from '@/app/shell/dialogVisibility';

describe('app shell overlay teardown', () => {
  it.each([
    ['/swap', 'mobile', false, false],
    [undefined, 'mobile', false, false],
    ['', 'mobile', false, false],
    ['/bridge', 'mobile', true, true],
    ['/swap', 'desktop', true, true],
    ['/bridge', 'desktop', true, true],
    ['/swap', undefined, false, true],
  ] as const)('handles navigation to %s at breakpoint %s', (path, breakpoint, menu, dialogs) => {
    expect(resolveOverlayTeardown([path, breakpoint], ['/swap', 'mobile'])).toEqual({ menu, dialogs });
  });

  it('only calls a visibility setter for a visible dialog', () => {
    const setVisibility = vi.fn();
    closeVisibleDialog(false, setVisibility);
    closeVisibleDialog(true, undefined);
    expect(setVisibility).not.toHaveBeenCalled();
    closeVisibleDialog(true, setVisibility);
    expect(setVisibility).toHaveBeenCalledExactlyOnceWith(false);
  });
});
