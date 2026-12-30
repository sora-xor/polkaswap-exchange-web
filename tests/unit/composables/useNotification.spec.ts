import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNotification } from '@/composables/useNotification';
import { useNotification as useWalletNotification } from '@/lib/soraneo-wallet/src/composables/useNotification';
import notificationService from '@/services/notification';
import { useNotificationStore } from '@/stores/notification';
import { AppError } from '@/util';
import { reloadPage } from '@/utils/window';

const translation = vi.hoisted(() => ({
  t: (key: string, payload?: Record<string, unknown>) => (payload ? `${key}:${JSON.stringify(payload)}` : key),
  te: vi.fn((key: string) => key === 'translated.message'),
}));

vi.mock('@/composables/useTranslation', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/soraneo-wallet/src/composables/useWalletTranslation', () => ({
  useWalletTranslation: () => translation,
}));
vi.mock('@/utils/window', () => ({ reloadPage: vi.fn() }));

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(notificationService, 'notify').mockImplementation(() => {});
  vi.spyOn(notificationService, 'alert').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe.each([
  ['app', useNotification],
  ['wallet', useWalletNotification],
] as const)('%s notification actions', (_, useActions) => {
  it('translates AppErrors with payload metadata', () => {
    const error = new AppError({ key: 'errors.custom', payload: { code: 42 } });
    expect(useActions().getErrorMessage(error)).toBe('errors.custom:{"code":42}');
  });

  it('prioritizes translations over registered patterns and observes changes to mappings', () => {
    const actions = useActions();
    actions.replaceErrorMappings([{ pattern: 'message', translationKey: 'errors.mapped' }]);
    actions.registerErrorMapping({ pattern: 'Insufficient', translationKey: 'errors.insufficient' });
    expect(actions.getErrorMessage(new Error('translated.message'))).toBe('translated.message');
    expect(actions.getErrorMessage(new Error('another message'))).toBe('errors.mapped');
    expect(actions.getErrorMessage(new Error('Insufficient balance'))).toBe('errors.insufficient');
  });

  it('logs unexpected values and reads the current default error key', () => {
    const actions = useActions();
    expect(actions.getErrorMessage('mystery')).toBe('unknownErrorText');
    expect(console.error).toHaveBeenCalledWith('mystery');
    actions.setDefaultErrorTranslationKey('errors.custom');
    expect(actions.getErrorMessage('mystery')).toBe('errors.custom');
  });

  it('reports toast failures and can rethrow the original error', async () => {
    const { withAppNotification } = useActions();
    const failure = new Error('boom');
    const fail = () => Promise.reject(failure);
    await withAppNotification(fail);
    expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith({
      message: 'unknownErrorText',
      severity: 'error',
    });
    await expect(withAppNotification(fail, true)).rejects.toBe(failure);
  });

  it('reloads only when a fatal alert is confirmed and preserves the rejection on request', async () => {
    const { withAppAlert } = useActions();
    const failure = new Error('fatal');
    const fail = () => Promise.reject(failure);
    await withAppAlert(fail);
    const [alert] = vi.mocked(notificationService.alert).mock.calls[0];
    expect(alert).toMatchObject({
      message: 'unknownErrorText',
      title: 'errorText',
      cancelText: 'cancelText',
      confirmText: 'provider.messages.reloadPage',
    });
    expect(reloadPage).not.toHaveBeenCalled();
    alert.onConfirm?.();
    expect(reloadPage).toHaveBeenCalledOnce();
    await expect(withAppAlert(fail, true)).rejects.toBe(failure);
  });

  it('runs successful tasks once without showing any errors', async () => {
    const actions = useActions();
    const task = vi.fn(async () => undefined);
    await actions.withAppAlert(task);
    await actions.withAppNotification(task, true);
    expect(task).toHaveBeenCalledTimes(2);
    expect(notificationService.notify).not.toHaveBeenCalled();
    expect(notificationService.alert).not.toHaveBeenCalled();
  });

  it('exposes direct notification helpers', () => {
    const actions = useActions();
    actions.showAppNotification('hello', 'success');
    actions.showAppAlert('alert message', 'title');
    expect(notificationService.notify).toHaveBeenCalledExactlyOnceWith({ message: 'hello', severity: 'success' });
    expect(notificationService.alert).toHaveBeenCalledExactlyOnceWith({ message: 'alert message', title: 'title' });
  });
});

it('keeps the wallet translation helpers and distinguishes a blank fallback from the app default', () => {
  useNotificationStore().defaultErrorTranslationKey = '';
  const wallet = useWalletNotification();
  expect(wallet.t).toBe(translation.t);
  expect(useNotification().getErrorMessage(new Error(''))).toBe('unknownErrorText');
  expect(translation.te).not.toHaveBeenCalled();
  expect(wallet.getErrorMessage(new Error(''))).toBe('');
  expect(translation.te).toHaveBeenCalledWith('');
});
