import notificationService, { type NotificationSeverity } from '@/services/notification';
import { useNotificationStore } from '@/stores/notification';
import { AppError } from '@/util';
import { reloadPage } from '@/utils/window';

import type { useTranslation } from './useTranslation';

export type AsyncFnWithoutArgs = () => Promise<unknown>;

type Translation = Pick<ReturnType<typeof useTranslation>, 't' | 'te'>;

/** Bind the app notification channel to the translation helpers of the calling UI. */
export function useNotificationActions({ t, te }: Translation, scope: 'app' | 'wallet') {
  const store = useNotificationStore();

  /** Prefer an explicit error key, then a translated message or a registered mapping. */
  function getErrorMessage(error: unknown): string {
    if (error instanceof AppError) return t(error.key, error.payload);

    if (error instanceof Error && (error.message || scope === 'wallet')) {
      if (te(error.message)) return t(error.message);
      const mapping = store.resolveErrorMapping(error.message);
      if (mapping) return t(mapping.translationKey);
    }

    console.error(error);
    const key = store.defaultErrorTranslationKey;
    return t(scope === 'app' ? key || 'unknownErrorText' : key);
  }

  /** Show a plain alert without a reload prompt. */
  function showAppAlert(message: string, title = ''): void {
    notificationService.alert({ message, title });
  }

  /** Dispatch a toast using the requested severity. */
  function showAppNotification(message: string, severity?: NotificationSeverity): void {
    notificationService.notify({ message, severity });
  }

  /** Run a task, showing its error once and preserving the original rejection when requested. */
  function withErrorHandler(report: (message: string) => void) {
    return async (task: AsyncFnWithoutArgs, throwable = false): Promise<void> => {
      try {
        await task();
      } catch (error) {
        report(getErrorMessage(error));
        if (throwable) throw error;
      }
    };
  }

  const withAppNotification = withErrorHandler((message) => showAppNotification(message, 'error'));
  const withAppAlert = withErrorHandler((message) => {
    notificationService.alert({
      message,
      title: t('errorText'),
      cancelText: t('cancelText'),
      confirmText: t('provider.messages.reloadPage'),
      onConfirm: reloadPage,
    });
  });

  return {
    getErrorMessage,
    showAppAlert,
    showAppNotification,
    withAppNotification,
    withAppAlert,
    setDefaultErrorTranslationKey: store.setDefaultErrorTranslationKey,
    registerErrorMapping: store.registerErrorMapping,
    replaceErrorMappings: store.replaceErrorMappings,
  };
}
