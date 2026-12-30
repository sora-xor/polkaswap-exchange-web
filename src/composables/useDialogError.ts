import { getCurrentInstance } from 'vue';

import { useTranslation } from '@/composables/useTranslation';

/** Show validation errors through the dialog's optional alert handler, using the current locale. */
export function useDialogError() {
  const { t } = useTranslation();
  const proxy = getCurrentInstance()?.proxy as {
    $alert?: (message: string, options: { title: string }) => void;
  } | null;
  return (message: string) => proxy?.$alert?.(message, { title: t('errorText') });
}
