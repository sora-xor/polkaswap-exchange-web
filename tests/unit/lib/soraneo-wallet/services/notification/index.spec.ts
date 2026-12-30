import { expect, it, vi } from 'vitest';

import wallet, { type NotificationSeverity } from '@/lib/soraneo-wallet/src/services/notification';
import app from '@/services/notification';

it('keeps pending and live wallet notifications separate from the app', () => {
  const appToast = vi.fn();
  const walletToast = vi.fn();
  const appAlert = vi.fn();
  const walletAlert = vi.fn();

  wallet.notify({ message: 'wallet toast', severity: 'custom' as NotificationSeverity });
  app.alert({ message: 'app alert' });
  const removeAppToast = app.registerToastHandler(appToast);
  const removeWalletAlert = wallet.registerAlertHandler(walletAlert);
  expect(appToast).not.toHaveBeenCalled();
  expect(walletAlert).not.toHaveBeenCalled();

  const removeWalletToast = wallet.registerToastHandler(walletToast);
  const removeAppAlert = app.registerAlertHandler(appAlert);
  expect(walletToast).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ message: 'wallet toast', status: 'custom' })
  );
  expect(appAlert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'app alert' }));

  app.notify({ message: 'app toast' });
  wallet.alert({ message: 'wallet alert' });
  expect(appToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'app toast' }));
  expect(walletAlert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'wallet alert' }));
  expect(walletToast).toHaveBeenCalledOnce();
  expect(appAlert).toHaveBeenCalledOnce();

  removeAppToast();
  removeWalletToast();
  removeAppAlert();
  removeWalletAlert();
});
