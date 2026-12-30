type ShellLocation = readonly [fullPath: string | undefined, breakpoint: string | undefined];

/**
 * Close route-scoped overlays on navigation. A breakpoint reset also invalidates
 * dialogs, but the menu waits for a known destination layout.
 */
export function resolveOverlayTeardown([path, layout]: ShellLocation, [oldPath, oldLayout]: ShellLocation) {
  const navigated = Boolean(path && path !== oldPath);
  const resized = layout !== oldLayout;
  return {
    menu: navigated || (resized && Boolean(layout)),
    dialogs: navigated || resized,
  };
}

/** Skip hidden dialogs and optional store actions that are unavailable during teardown. */
export function closeVisibleDialog(visible: boolean, setVisible?: (value: boolean) => void): void {
  if (visible && typeof setVisible === 'function') setVisible(false);
}
