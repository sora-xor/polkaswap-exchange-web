import { computed, getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue';

import { FPNumber } from '@/lib/substrate/math';
import type { Operation } from '@/lib/substrate/sdk';
import { XOR } from '@/lib/substrate/sdk/assets/consts';
import { useWalletStore } from '@/stores/wallet';

import { api } from '../api';
import { AppError } from '../util';
import { isBalanceCodec } from '../util/assetAmount';

type Notify = (submit: () => Promise<void>) => Promise<{ submitted: boolean }>;

/**
 * Share exact fee checks and a single in-flight submission across the asset forms.
 * The draft must read every field affecting the call, including the active dialog or step.
 */
export function useAssetSubmission(operation: Operation, readDraft: () => unknown) {
  const wallet = useWalletStore();
  const submitting = ref(false);
  const networkFee = computed(() => {
    const raw = wallet.networkFees?.[operation];
    return isBalanceCodec(raw) ? raw : null;
  });
  const fee = computed(() =>
    networkFee.value === null ? null : FPNumber.fromCodecValue(networkFee.value, XOR.decimals)
  );
  const isInsufficientXorForFee = computed(() => {
    const balance = wallet.accountAssetsAddressTable?.[XOR.address]?.balance?.transferable;
    return (
      fee.value !== null &&
      (!isBalanceCodec(balance) || FPNumber.lt(FPNumber.fromCodecValue(balance, XOR.decimals), fee.value))
    );
  });
  const unavailable = computed(
    () => !wallet.address || !wallet.soraNetwork || !fee.value || isInsufficientXorForFee.value
  );
  const terms = computed(() => ({
    address: wallet.address,
    network: wallet.soraNetwork,
    fee: networkFee.value,
  }));
  const review = computed(() => ({ terms: terms.value, draft: readDraft() }));
  const confirmedTerms = shallowRef<typeof terms.value>();
  const reviewChanged = computed(() => !!confirmedTerms.value && terms.value !== confirmedTerms.value);

  /** Bind the wallet's fee warning and confirmation steps to the account and quote shown on entry. */
  function beginReview(): void {
    confirmedTerms.value = terms.value;
  }
  let disposed = false;
  if (getCurrentScope())
    onScopeDispose(() => {
      disposed = true;
    });

  /** Recheck the reviewed terms after wallet preparation and any asynchronous NFT upload. */
  async function submitAsset(
    notify: Notify,
    valid: () => boolean,
    send: (assertCurrent: () => void) => Promise<void>
  ): Promise<boolean> {
    if (disposed || submitting.value || unavailable.value || reviewChanged.value || !valid()) return false;
    submitting.value = true;
    const original = review.value;
    const chain = api.connection?.api;
    const isCurrent = () => !disposed && review.value === original;
    const assertCurrent = () => {
      if (
        !isCurrent() ||
        chain !== api.connection?.api ||
        api.address !== original.terms.address ||
        unavailable.value ||
        !valid()
      )
        throw new AppError({ key: 'ux.swap.status.reviewChanged' });
    };
    try {
      const result = await notify(async () => {
        assertCurrent();
        await send(assertCurrent);
      });
      return result.submitted && isCurrent();
    } finally {
      submitting.value = false;
    }
  }

  return { networkFee, fee, isInsufficientXorForFee, unavailable, submitting, submitAsset, beginReview, reviewChanged };
}
