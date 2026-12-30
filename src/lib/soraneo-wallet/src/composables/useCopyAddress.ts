import { useCopyFeedback } from '@/composables/useCopyFeedback';
import { copyToClipboard, delay } from '@/util';

import { useTranslation } from './useTranslation';

/** Expose the wallet's copied state and track mouseleave only on HTML elements. */
export function useCopyAddress() {
  const { t } = useTranslation();
  return useCopyFeedback({
    t,
    copyToClipboard,
    delay,
    captureTarget(event) {
      event.stopImmediatePropagation();
      return event.target instanceof HTMLElement ? event.target : null;
    },
  });
}
