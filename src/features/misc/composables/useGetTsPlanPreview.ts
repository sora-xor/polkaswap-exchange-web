import { computed, onBeforeUnmount, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import { FPNumber } from '@/lib/substrate/sdk';
import { Operation } from '@/lib/substrate/sdk/types';
import { useSettingsStore } from '@/stores/settings';
import type { GetTsPurpose, GetTsSource } from '@/features/misc/lib/getTsFlow';
import { findGetTsAmountSuggestion, type GetTsAmountSuggestion } from '@/features/misc/lib/getTsAmountSuggestion';
import {
  emptyGetTsPlan,
  getTsPlanAssets,
  isGetTsPlanAmount,
  requestGetTsPlanPreview,
  type GetTsPaymentAsset,
  type GetTsPlanPreviewResult,
} from '@/features/misc/lib/getTsPlanQuote';

export interface GetTsPlanPreviewOptions {
  source: MaybeRefOrGetter<GetTsSource>;
  amount: MaybeRefOrGetter<string>;
  paymentAsset: MaybeRefOrGetter<GetTsPaymentAsset | undefined>;
  purpose: MaybeRefOrGetter<GetTsPurpose>;
  /** Receives every result synchronously, including the revocation published when the input changes. */
  onPreview: (result: GetTsPlanPreviewResult) => void;
  /** Called when the selected asset is not supported by the source and falls back to its first asset. */
  onPaymentAsset: (asset: GetTsPaymentAsset) => void;
}

/** Rounding is display-only; emitted calculations keep their original fixed-point strings. */
export function displayGetTsAmount(value: string, decimals = 6): string {
  const exact = new FPNumber(value);
  const rounded = exact.dp(decimals, 3);
  return exact.gt(FPNumber.ZERO) && rounded.isZero()
    ? `<${FPNumber.ONE.div(new FPNumber('10').pow(decimals)).toString()}`
    : rounded.toString();
}

/**
 * Amount-first public estimates shared by the Get TS plan preview and the Buy XOR start screen.
 * Debounces input, aborts stale provider reads, refreshes expiring results and never touches a wallet.
 * Call it from a component's `setup`: it registers watchers and an unmount cleanup.
 */
export function useGetTsPlanPreview(options: GetTsPlanPreviewOptions) {
  const settings = useSettingsStore();
  const assets = computed(() => getTsPlanAssets(toValue(options.source)));
  const asset = computed(() => {
    const selected = toValue(options.paymentAsset);
    return selected && assets.value.includes(selected) ? selected : assets.value[0];
  });
  // Watch the same inputs we send to the provider, including the burn fee only for TS.
  const inputs = computed(() => {
    const purpose = toValue(options.purpose);
    return {
      request: { source: toValue(options.source), amount: toValue(options.amount), paymentAsset: asset.value, purpose },
      fees: {
        swapFeeCodec: settings.networkFees?.[Operation.Swap],
        burnFeeCodec: purpose === 'ts' ? settings.networkFees?.[Operation.BurnWithRemark] : undefined,
        slippageTolerance: settings.slippageTolerance,
      },
      moonpayPublicKey: settings.moonpayApiKey,
    };
  });
  const result = ref<GetTsPlanPreviewResult>(emptyGetTsPlan(inputs.value.request));
  const suggestion = ref<GetTsAmountSuggestion | null>(null);
  const findingAmount = ref(false);
  const canSuggest = computed(() =>
    ['price-impact', 'conversion-impact', 'cap-exceeded'].includes(result.value.reason ?? '')
  );
  const canUseMinimum = computed(
    () => result.value.reason === 'card-minimum' && isGetTsPlanAmount(result.value.providerMinimumUsd ?? '', 'USD')
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let disposed = false;

  /** Cancel the debounce or expiry timer and invalidate any result still in flight. */
  function cancel(): void {
    clearTimeout(timer);
    controller?.abort();
  }

  /** Search only within the active preview. Selecting a suggestion starts a fresh preview. */
  async function findAmount(): Promise<void> {
    const signal = controller?.signal;
    if (!signal || signal.aborted || !canSuggest.value || findingAmount.value) return;
    const { request, ...dependencies } = inputs.value;
    findingAmount.value = true;
    suggestion.value = null;
    const value = await findGetTsAmountSuggestion(
      request,
      (candidate) => requestGetTsPlanPreview(candidate, { ...dependencies, signal }),
      signal
    );
    if (signal.aborted) return;
    findingAmount.value = false;
    suggestion.value = value;
  }

  /** Publish revocation synchronously so changing input can never retain old affordability evidence. */
  function publish(value: GetTsPlanPreviewResult): void {
    result.value = value;
    options.onPreview(value);
  }

  /** Revoke the previous result immediately and refresh successful quotes at their expiry. */
  function restart(delay = 650): void {
    if (disposed) return;
    cancel();
    findingAmount.value = false;
    suggestion.value = null;
    const { request, ...dependencies } = inputs.value;
    if (!request.amount) return publish(emptyGetTsPlan(request));
    if (!isGetTsPlanAmount(request.amount, request.paymentAsset)) {
      return publish({ ...emptyGetTsPlan(request, 'blocked'), feasible: false, reason: 'invalid-amount' });
    }

    controller = new AbortController();
    const { signal } = controller;
    timer = setTimeout(async () => {
      const value = await requestGetTsPlanPreview(request, { ...dependencies, signal }).catch(() => ({
        ...emptyGetTsPlan(request, 'unavailable'),
        reason: 'liquidity-unavailable' as const,
      }));
      if (signal.aborted) return;
      if (value.state === 'ready') {
        const remaining = (value.expiresAt ?? 0) - Date.now();
        if (!Number.isFinite(remaining) || remaining <= 0) {
          return publish({ ...emptyGetTsPlan(request, 'unavailable'), reason: 'expired' });
        }
        timer = setTimeout(() => restart(0), remaining);
      }
      publish(value);
    }, delay);
    publish(emptyGetTsPlan(request, 'loading'));
  }

  watch(
    asset,
    (value) => {
      if (value !== toValue(options.paymentAsset)) options.onPaymentAsset(value);
    },
    { immediate: true }
  );
  watch([inputs, () => settings.nodeIsConnected, () => settings.soraNetwork], () => restart(), {
    immediate: true,
    flush: 'sync',
  });
  onBeforeUnmount(() => {
    disposed = true;
    cancel();
  });
  return { assets, asset, result, suggestion, findingAmount, canSuggest, canUseMinimum, findAmount, restart };
}
