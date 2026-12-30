import { onBeforeUnmount, ref } from 'vue';

import type { TranslationComposable } from '@/composables/useTranslation';

interface CopyOptions {
  t: TranslationComposable['t'];
  copyToClipboard: (text: string) => Promise<void>;
  delay: (ms: number) => Promise<void>;
  captureTarget: (event: MouseEvent | PointerEvent) => EventTarget | null;
}

/** Share translated copy feedback while each host chooses its clipboard and eligible targets. */
export function useCopyFeedback({ t, copyToClipboard, delay, captureTarget }: CopyOptions) {
  const wasAddressCopied = ref(false);
  let target: EventTarget | null = null;
  let active = true;

  /** Release only the listener belonging to this target. */
  function detach(element = target): void {
    element?.removeEventListener?.('mouseleave', onLeave);
    if (target === element) target = null;
  }

  /** An earlier target may finish its delay after another copy or unmount. */
  async function onLeave(event?: Event): Promise<void> {
    const element = event?.currentTarget ?? target;
    await delay(500);
    detach(element);
    if (active && !target) wasAddressCopied.value = false;
  }

  /** Copy with the host's clipboard helper and wait one second before resolving. */
  async function handleCopyAddress(address: string, event?: MouseEvent | PointerEvent): Promise<void> {
    detach();
    target = event ? captureTarget(event) : null;
    target?.addEventListener('mouseleave', onLeave);
    await copyToClipboard(address);
    wasAddressCopied.value = true;
    await delay(1000);
  }

  /** Translate the optional label at render time so locale changes update the tooltip. */
  function copyTooltip(value?: string): string {
    if (value) return wasAddressCopied.value ? t('copiedWithValue', { value }) : t('copyWithValue', { value });
    return wasAddressCopied.value ? t('assets.copied') : t('assets.receive');
  }

  onBeforeUnmount(() => {
    active = false;
    detach();
  });

  return { wasAddressCopied, handleCopyAddress, copyTooltip };
}
