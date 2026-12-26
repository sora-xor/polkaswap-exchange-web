import { ValidatorsListMode } from '@/modules/staking/sora/consts';
import { ValidatorsFilter } from '@/modules/staking/sora/types';

import type { FPNumber } from '@/lib/substrate/math';
import type { CodecString } from '@/lib/substrate/sdk';
import type {
  ValidatorInfo,
  StashNominatorsInfo,
  AccountStakingLedger,
  MyStakingInfo,
  NominatorReward,
} from '@/lib/substrate/sdk/staking/types';
import type { Subscription } from 'rxjs';

export declare type StakingRewardToken = {
  assetId: string;
  tokenPerBlock: FPNumber;
  x;
  farmsTotalMultiplier: number;
  stakingTotalMultiplier: number;
  farmsAllocation: FPNumber;
  stakingAllocation: FPNumber;
  teamAllocation: FPNumber;
};

export type StakingState = {
  stakeAmount: string;
  newStakeValidatorsMode: Nullable<ValidatorsListMode.RECOMMENDED | ValidatorsListMode.SELECT>;
  validatorsFilter: ValidatorsFilter;
  showValidatorsFilterDialog: boolean;
  wannabeValidators: readonly ValidatorInfo[];
  validatorsInfo: readonly ValidatorInfo[];
  selectedValidators: readonly ValidatorInfo[];
  pendingRewards: Nullable<NominatorReward>;
  minNominatorBond: Nullable<CodecString>;
  unbondPeriod: Nullable<number>;
  maxNominations: Nullable<number>;
  historyDepth: Nullable<number>;
  totalNominators: Nullable<number>;
  activeEra: Nullable<number>;
  activeEraUpdates: Nullable<Subscription>;
  activeEraStart: Nullable<number>;
  currentEra: Nullable<number>;
  currentEraUpdates: Nullable<Subscription>;
  currentEraTotalStake: Nullable<string>;
  currentEraTotalStakeUpdates: Nullable<Subscription>;
  stakingInfo: Nullable<MyStakingInfo>;
  bondSubmitted: boolean;
  controller: Nullable<string>;
  controllerUpdates: Nullable<Subscription>;
  payee: Nullable<string>;
  payeeUpdates: Nullable<Subscription>;
  nominations: Nullable<StashNominatorsInfo>;
  nominationsUpdates: Nullable<Subscription>;
  accountLedger: Nullable<AccountStakingLedger>;
  accountLedgerUpdates: Nullable<Subscription>;
};
