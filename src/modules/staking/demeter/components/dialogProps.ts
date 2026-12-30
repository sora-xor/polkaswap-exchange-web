import type { PropType } from 'vue';

import type { DemeterAsset } from '../types';
import type { DemeterAccountPool, DemeterPool } from '@/lib/substrate/sdk/demeterFarming/types';
import type { AccountLiquidity } from '@/lib/substrate/sdk/poolXyk/types';
import type { Nullable } from '@/types/common';

/** Pass the reactive dialog props directly to useDemeterPoolStatus as pool data arrives. */
export const demeterDialogProps = {
  parentLoading: { type: Boolean, default: false },
  liquidity: { type: Object as PropType<Nullable<AccountLiquidity>>, default: null },
  pool: { type: Object as PropType<Nullable<DemeterPool>>, default: null },
  accountPool: { type: Object as PropType<Nullable<DemeterAccountPool>>, default: null },
  poolAsset: { type: Object as PropType<Nullable<DemeterAsset>>, default: null },
  rewardAsset: { type: Object as PropType<Nullable<DemeterAsset>>, default: null },
};

/** Only amount entry needs the second asset shown in a farm pair. */
export const demeterAmountDialogProps = {
  ...demeterDialogProps,
  baseAsset: { type: Object as PropType<Nullable<DemeterAsset>>, default: null },
};
