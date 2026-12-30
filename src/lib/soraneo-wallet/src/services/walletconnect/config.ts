/**
 * Layer for the WalletConnect windows. It must stay above `$app-dialog-layer`
 * (`src/styles/_layout.scss`), because a wallet picker dialog stays open while
 * its QR code is on screen.
 */
export const WALLET_CONNECT_Z_INDEX = 20100;

let walletConnectProjectId = '';

/**
 * Persists the WalletConnect project identifier without forcing the heavy
 * provider implementation into the initial application bundle.
 */
export const setWalletConnectProjectId = (projectId = ''): void => {
  walletConnectProjectId = projectId;
};

/**
 * Returns the WalletConnect project identifier configured for the current app.
 */
export const getWalletConnectProjectId = (): string => {
  return walletConnectProjectId;
};
