import { computed, shallowReactive } from 'vue';

const openOverlays = shallowReactive(new Set<string>());

/**
 * True while a third-party window, such as the WalletConnect QR code, is open
 * on top of the application. These windows render outside our dialogs and
 * manage their own focus, so a dialog underneath must stop trapping focus,
 * cancelling outside clicks and reacting to Escape until they close.
 */
export const externalOverlayOpen = computed(() => openOverlays.size > 0);

/**
 * Records whether a third-party window is open.
 *
 * @param id - Stable name of the window, so several can be tracked at once
 * @param open - Current state reported by the library that owns the window
 */
export function setExternalOverlayOpen(id: string, open: boolean): void {
  if (open) openOverlays.add(id);
  else openOverlays.delete(id);
}
