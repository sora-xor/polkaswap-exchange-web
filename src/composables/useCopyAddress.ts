import { useCopyFeedback } from '@/composables/useCopyFeedback';
import { useTranslation } from '@/composables/useTranslation';
import { copyToClipboard, delay } from '@/utils';

/** Copy from any app target, including the SVG inside an address button. */
export function useCopyAddress() {
  const { t } = useTranslation();
  const { handleCopyAddress, copyTooltip } = useCopyFeedback({
    t,
    copyToClipboard,
    delay,
    captureTarget(event) {
      event.stopImmediatePropagation?.();
      return event.target;
    },
  });

  return { handleCopyAddress, copyTooltip };
}

export type CopyAddressComposable = ReturnType<typeof useCopyAddress>;
