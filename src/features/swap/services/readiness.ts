/** Independent quote and route states prevent service failures from masquerading as unsupported pairs. */
export type SwapPathStatus = 'idle' | 'loading' | 'available' | 'unavailable' | 'error';
export type SwapQuoteStatus = 'idle' | 'loading' | 'ready' | 'error';
export type SwapBlockReason =
  | 'disconnected'
  | 'selectTokens'
  | 'checking'
  | 'pathError'
  | 'noRoute'
  | 'enterAmount'
  | 'quoteError'
  | 'insufficientLiquidity'
  | 'insufficientToken'
  | 'insufficientFee'
  | 'checkingFee'
  | 'reviewChanged';
export type SwapReadiness = { ready: true } | { ready: false; reason: SwapBlockReason; retryable: boolean };

/**
 * One DEX can verify a route immediately. Only unanimous negative replies prove its absence.
 * The caller bounds the group with a single timeout in case a check never settles.
 */
export function resolveSwapPathStatus(checks: readonly Promise<boolean>[]): Promise<SwapPathStatus> {
  if (!checks.length) return Promise.resolve('error');
  return new Promise((resolve) => {
    let remaining = checks.length;
    let failed = false;

    /** Keep observing all failures even after another DEX has verified the route. */
    function settle(available?: boolean) {
      if (available === true) {
        resolve('available');
        return;
      }
      if (available !== false) failed = true;
      if (--remaining === 0) resolve(failed ? 'error' : 'unavailable');
    }

    for (const check of checks) void check.then(settle, () => settle());
  });
}

/** Derives the same blocking reason for the form and its review dialog. */
export function resolveSwapReadiness(input: {
  connected: boolean;
  tokensSelected: boolean;
  path: SwapPathStatus;
  quote: SwapQuoteStatus;
  hasAmount: boolean;
  hasOutput: boolean;
  loggedIn: boolean;
  insufficientToken: boolean;
  fee: 'unknown' | 'covered' | 'shortfall';
}): SwapReadiness {
  const blocked = (reason: SwapBlockReason, retryable = false): SwapReadiness => ({ ready: false, reason, retryable });
  if (!input.tokensSelected) return blocked('selectTokens');
  if (!input.connected) return blocked('disconnected');
  if (input.path === 'error') return blocked('pathError', true);
  if (input.path === 'unavailable') return blocked('noRoute');
  if (input.quote === 'error') return blocked('quoteError', true);
  if (input.path !== 'available' || input.quote === 'loading') return blocked('checking');
  if (!input.hasAmount) return blocked('enterAmount');
  if (input.quote !== 'ready') return blocked('quoteError', true);
  if (!input.hasOutput) return blocked('insufficientLiquidity');
  if (input.loggedIn && input.fee === 'unknown') return blocked('checkingFee');
  if (input.loggedIn && input.fee === 'shortfall') return blocked('insufficientFee');
  if (input.loggedIn && input.insufficientToken) return blocked('insufficientToken');
  return { ready: true };
}
