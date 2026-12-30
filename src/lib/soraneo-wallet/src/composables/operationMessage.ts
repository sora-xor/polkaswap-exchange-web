import { Operation, TransactionStatus, type History } from '@/lib/substrate/sdk/types';

import { HiddenValue, accountIdBasedOperations } from '../consts';
import { formatAddress, groupRewardsByAssetsList } from '../util';

import type { NumberFormatterComposable } from '@/composables/useNumberFormatter';
import type { TranslationComposable } from '@/composables/useTranslation';
import type { LimitOrderHistory } from '@/lib/substrate/sdk/orderBook/types';
import type { RewardClaimHistory } from '@/lib/substrate/sdk/rewards/types';
import type { Ref } from 'vue';

const twoAssetOperations = [
  Operation.AddLiquidity,
  Operation.CreatePair,
  Operation.RemoveLiquidity,
  Operation.Swap,
  Operation.SwapAndSend,
  Operation.DemeterFarmingDepositLiquidity,
  Operation.DemeterFarmingWithdrawLiquidity,
];

const amountOperations = [
  ...twoAssetOperations,
  Operation.Burn,
  Operation.Mint,
  Operation.Transfer,
  Operation.VestedTransfer,
  Operation.SwapTransferBatch,
  Operation.DemeterFarmingGetRewards,
  Operation.DemeterFarmingStakeToken,
  Operation.DemeterFarmingUnstakeToken,
  Operation.EthBridgeIncoming,
  Operation.EthBridgeOutgoing,
  Operation.ReferralReserveXor,
  Operation.ReferralUnreserveXor,
];

const orderBookOperations = [
  Operation.OrderBookPlaceLimitOrder,
  Operation.OrderBookCancelLimitOrder,
  Operation.OrderBookCancelLimitOrders,
];

/** Bind messages to the current account and locale. The host can add its own amount-bearing operations. */
export function createOperationMessageFormatter(
  account: Readonly<Ref<{ address: string }>>,
  t: TranslationComposable['t'],
  formatStringValue: NumberFormatterComposable['formatStringValue'],
  extraAmountOperations: Operation[] = []
) {
  return (value?: History, hideAmountValues = false): string => {
    if (!value || !Object.values(Operation).includes(value.type)) return '';

    const { type, amount, amount2 } = value;
    const params: Record<string, unknown> = { ...value };

    if (accountIdBasedOperations.includes(type)) {
      const isRecipient = account.value.address === value.to;
      const address = isRecipient ? value.from : value.to;
      params.address = address ? formatAddress(address, 10) : '';
      params.direction = t(isRecipient ? 'transaction.from' : 'transaction.to');
      params.action = t(isRecipient ? 'receivedText' : 'sentText');
    }

    if (amountOperations.includes(type) || extraAmountOperations.includes(type)) {
      params.amount = amount ? formatStringValue(amount, value.decimals) : '';
    }
    if (twoAssetOperations.includes(type)) {
      params.amount2 = amount2 ? formatStringValue(amount2, value.decimals2) : '';
    }

    if (type === Operation.ClaimRewards) {
      const { rewards = [] }: RewardClaimHistory = value;
      params.rewards = groupRewardsByAssetsList(rewards)
        .map(({ amount, asset }) => `${hideAmountValues ? HiddenValue : formatStringValue(amount)} ${asset.symbol}`)
        .join(` ${t('operations.andText')} `);
    }

    if (type === Operation.ReferralSetInvitedUser) {
      const invited = account.value.address === value.from;
      const address = invited ? value.to : value.from;
      params.role = t(invited ? 'transaction.referrer' : 'transaction.referral');
      params.address = address ? formatAddress(address, 10) : '';
    }

    if (orderBookOperations.includes(type)) {
      const { side }: LimitOrderHistory = value;
      params.side = side?.toUpperCase();
    }

    if (hideAmountValues) {
      params.amount = HiddenValue;
      params.amount2 = HiddenValue;
    }

    const failed =
      value.status === TransactionStatus.Invalid ||
      value.status === TransactionStatus.Usurped ||
      value.status === TransactionStatus.Error;
    const status = failed ? TransactionStatus.Error : TransactionStatus.Finalized;
    return t(`operations.${status}.${type}`, params);
  };
}
