import { PriceVariant } from '@/lib/substrate/liquidity-proxy';
import type { SubmittableExtrinsic } from '@polkadot/api-base/types';
import { u8aToHex } from '@polkadot/util';

import { ApiAccount } from './apiAccount';
import { DexId } from './dex/consts';
import { XOR } from './assets/consts';
import { MAX_TIMESTAMP } from './orderBook/consts';
import { Operation } from './types';
import { formatStakingBondParams } from './staking/helpers';

import type { NetworkFeesObject } from './types';

// We don't need to know real account address for checking network fees
const mockAccountAddress = 'cnRuw2R6EVgQW3e4h8XeiFym2iU17fNsms15zRGcg9YEJndAs';

// Matches the maximum JSON remark bytes BurnDialog can submit for a Nexus recipient.
const SORA_NEXUS_BURN_REMARK_JSON_OVERHEAD_BYTES = 55;
const SORA_NEXUS_RECIPIENT_INPUT_MAX_LENGTH = 128;
const SORA_NEXUS_RECIPIENT_MAX_UTF8_BYTES_PER_CHAR = 3;
const SORA_NEXUS_XOR_BURN_REMARK_MAX_BYTES =
  SORA_NEXUS_BURN_REMARK_JSON_OVERHEAD_BYTES +
  SORA_NEXUS_RECIPIENT_INPUT_MAX_LENGTH * SORA_NEXUS_RECIPIENT_MAX_UTF8_BYTES_PER_CHAR;

// These forms require a real quote, including an explicit zero, before allowing submission.
const requiredFeeQuotes = new Set<Operation>([
  Operation.Mint,
  Operation.Burn,
  Operation.RegisterAsset,
  Operation.ReferralReserveXor,
  Operation.ReferralUnreserveXor,
  Operation.ReferralSetInvitedUser,
  Operation.StakingBondExtra,
  Operation.StakingUnbond,
  Operation.StakingWithdrawUnbonded,
  Operation.DemeterFarmingDepositLiquidity,
  Operation.DemeterFarmingWithdrawLiquidity,
  Operation.DemeterFarmingStakeToken,
  Operation.DemeterFarmingUnstakeToken,
]);

export class BaseApi<T = void> extends ApiAccount<T> {
  /**
   * Network fee values which can be used right after `calcStaticNetworkFees` method.
   *
   * Each value is represented as `CodecString`
   */
  public NetworkFee = {
    [Operation.AddLiquidity]: '0',
    [Operation.BatchAll]: '0',
    [Operation.CreatePair]: '0',
    [Operation.EthBridgeIncoming]: '0',
    [Operation.EthBridgeOutgoing]: '0',
    [Operation.EvmIncoming]: '0',
    [Operation.EvmOutgoing]: '0',
    [Operation.SubstrateIncoming]: '0',
    [Operation.SubstrateOutgoing]: '0',
    [Operation.RemoveLiquidity]: '0',
    [Operation.Swap]: '0',
    [Operation.SwapAndSend]: '0',
    [Operation.SwapTransferBatch]: '0',
    [Operation.ClaimVestedRewards]: '0',
    [Operation.ClaimCrowdloanRewards]: '0',
    [Operation.ClaimLiquidityProvisionRewards]: '0',
    [Operation.ClaimExternalRewards]: '0',
    [Operation.ReferralReserveXor]: '0',
    [Operation.ReferralUnreserveXor]: '0',
    [Operation.ReferralSetInvitedUser]: '0',
    [Operation.DemeterFarmingDepositLiquidity]: '0',
    [Operation.DemeterFarmingWithdrawLiquidity]: '0',
    [Operation.DemeterFarmingStakeToken]: '0',
    [Operation.DemeterFarmingUnstakeToken]: '0',
    [Operation.DemeterFarmingGetRewards]: '0',
    [Operation.CeresLiquidityLockerLockLiquidity]: '0',
    [Operation.StakingBond]: '0',
    [Operation.StakingBondAndNominate]: '0', // Min network fee
    [Operation.StakingBondExtra]: '0',
    [Operation.StakingRebond]: '0',
    [Operation.StakingUnbond]: '0',
    [Operation.StakingWithdrawUnbonded]: '0',
    [Operation.StakingChill]: '0',
    [Operation.StakingSetPayee]: '0',
    [Operation.StakingSetController]: '0',
    [Operation.StakingPayout]: '0',
    [Operation.RegisterAsset]: '0',
    [Operation.Transfer]: '0',
    [Operation.XorlessTransfer]: '0',
    [Operation.Mint]: '0',
    [Operation.Burn]: '0',
    [Operation.BurnWithRemark]: '0',
    [Operation.OrderBookPlaceLimitOrder]: '0',
    [Operation.CreateVault]: '0',
    [Operation.CloseVault]: '0',
    [Operation.RepayVaultDebt]: '0',
    [Operation.DepositCollateral]: '0',
    [Operation.BorrowVaultDebt]: '0',
    [Operation.PolkamarktCreateCondition]: '0',
    [Operation.PolkamarktCreateMarket]: '0',
    [Operation.PolkamarktBuy]: '0',
    [Operation.PolkamarktSell]: '0',
    [Operation.PolkamarktReportEarlyResolution]: '0',
    [Operation.PolkamarktClaimMarket]: '0',
    [Operation.PolkamarktClaimMarkets]: '0',
    [Operation.PolkamarktClaimCreatorFees]: '0',
    [Operation.SetAccessExpiration]: '0',
    [Operation.RegulateAsset]: '0',
    [Operation.RegisterAndRegulateAsset]: '0',
    [Operation.BindRegulatedAsset]: '0',
    [Operation.IssueSoulBoundToken]: '0',
    [Operation.Checkin]: '0',
  } as NetworkFeesObject;

  /** Keep the complete operation list even when the last run had unavailable quotes. */
  public readonly staticNetworkFeeDefaults = Object.freeze({ ...this.NetworkFee });
  private staticFeeRevision = 0;

  /**
   * Builds the static staking.bond fee call for the runtime metadata version in use.
   */
  private getEmptyStakingBondExtrinsic(): SubmittableExtrinsic<'promise'> {
    const params = formatStakingBondParams(this.api.tx.staking.bond, mockAccountAddress, 0, {
      Account: mockAccountAddress,
    });
    const bond = this.api.tx.staking.bond as unknown as (...params: unknown[]) => SubmittableExtrinsic<'promise'>;

    return bond(...params);
  }

  /**
   * Returns an extrinsic with the default or empty params.
   *
   * Actually, network fee value doesn't depend on extrinsic params, so, we can use empty/default values
   * @param operation
   */
  private getEmptyExtrinsic(operation: Operation): SubmittableExtrinsic<'promise'> | null {
    try {
      // prettier-ignore
      switch (operation) { // NOSONAR
        case Operation.AddLiquidity:
          return this.api.tx.poolXYK.depositLiquidity(DexId.XOR, '', '', 0, 0, 0, 0);
        case Operation.BatchAll:
          return this.api.tx.utility.batchAll([]);
        case Operation.CreatePair:
          return this.api.tx.utility.batchAll([
            this.api.tx.tradingPair.register(DexId.XOR, '', ''),
            this.api.tx.poolXYK.initializePool(DexId.XOR, '', ''),
            this.api.tx.poolXYK.depositLiquidity(DexId.XOR, '', '', 0, 0, 0, 0),
          ]);
        case Operation.EthBridgeOutgoing:
          return this.api.tx.ethBridge.transferToSidechain('', '', 0, 0);
        case Operation.RemoveLiquidity:
          return this.api.tx.poolXYK.withdrawLiquidity(DexId.XOR, '', '', 0, 0, 0);
        case Operation.Swap:
          return this.api.tx.liquidityProxy.swap(
            DexId.XOR,
            '',
            '',
            { WithDesiredInput: { desiredAmountIn: '0', minAmountOut: '0' } },
            [],
            'Disabled'
          );
        case Operation.SwapAndSend:
          return this.api.tx.liquidityProxy.swapTransfer(
            '',
            DexId.XOR,
            '',
            '',
            { WithDesiredInput: { desiredAmountIn: '0', minAmountOut: '0' } },
            [],
            'Disabled'
          );
        case Operation.SwapTransferBatch:
          return this.api.tx.liquidityProxy.swapTransferBatch([], '', '', [], 'Disabled', null);
        case Operation.ClaimVestedRewards:
          return this.api.tx.vestedRewards.claimRewards();
        case Operation.ClaimCrowdloanRewards:
          return this.api.tx.vestedRewards.claimCrowdloanRewards(XOR.address);
        case Operation.ClaimLiquidityProvisionRewards:
          return this.api.tx.pswapDistribution.claimIncentive();
        case Operation.ClaimExternalRewards:
          return this.api.tx.rewards.claim(
            '0xa8811ca9a2f65a4e21bd82a1e121f2a7f0f94006d0d4bcacf50016aef0b67765692bb7a06367365f13a521ec129c260451a682e658048729ff514e77e4cdffab1b'
          ); // signature mock
        case Operation.ReferralReserveXor:
          return this.api.tx.referrals.reserve(0);
        case Operation.ReferralUnreserveXor:
          return this.api.tx.referrals.unreserve(0);
        case Operation.ReferralSetInvitedUser:
          return this.api.tx.referrals.setReferrer(mockAccountAddress);
        case Operation.DemeterFarmingDepositLiquidity:
          return this.api.tx.demeterFarmingPlatform.deposit(XOR.address, XOR.address, XOR.address, true, 0);
        case Operation.DemeterFarmingWithdrawLiquidity:
          return this.api.tx.demeterFarmingPlatform.withdraw(XOR.address, XOR.address, XOR.address, 0, true);
        case Operation.DemeterFarmingStakeToken:
          return this.api.tx.demeterFarmingPlatform.deposit(XOR.address, XOR.address, XOR.address, false, 0);
        case Operation.DemeterFarmingUnstakeToken:
          return this.api.tx.demeterFarmingPlatform.withdraw(XOR.address, XOR.address, XOR.address, 0, false);
        case Operation.DemeterFarmingGetRewards:
          return this.api.tx.demeterFarmingPlatform.getRewards(XOR.address, XOR.address, XOR.address, true);
        case Operation.CeresLiquidityLockerLockLiquidity:
          return this.api.tx.ceresLiquidityLocker.lockLiquidity(XOR.address, XOR.address, 0, 100, false);
        case Operation.StakingBond:
          return this.getEmptyStakingBondExtrinsic();
        case Operation.StakingBondAndNominate:
          return this.api.tx.utility.batchAll([
            this.getEmptyStakingBondExtrinsic(),
            this.api.tx.staking.nominate([mockAccountAddress]),
          ]);
        case Operation.StakingBondExtra:
          return this.api.tx.staking.bondExtra(0);
        case Operation.StakingRebond:
          return this.api.tx.staking.rebond(0);
        case Operation.StakingUnbond:
          return this.api.tx.staking.unbond(0);
        case Operation.StakingWithdrawUnbonded:
          return this.api.tx.staking.withdrawUnbonded(0);
        case Operation.StakingChill:
          return this.api.tx.staking.chill();
        case Operation.StakingSetPayee:
          return this.api.tx.staking.setPayee({ Account: mockAccountAddress });
        case Operation.StakingSetController:
          return this.api.tx.staking.setController(mockAccountAddress);
        case Operation.StakingPayout:
          return this.api.tx.staking.payoutStakers(mockAccountAddress, 3449);
        case Operation.RegisterAsset:
          return this.api.tx.assets.register('', '', 0, false, false, null, null);
        case Operation.Transfer:
          return this.api.tx.assets.transfer('', '', 0);
        case Operation.XorlessTransfer:
          return this.api.tx.liquidityProxy.xorlessTransfer(DexId.XOR, '', '', 0, 0, 0, [], 'Disabled', null);
        case Operation.Mint:
          return this.api.tx.assets.mint(XOR.address, mockAccountAddress, 0);
        case Operation.Burn:
          return this.api.tx.assets.burn(XOR.address, 0);
        case Operation.BurnWithRemark:
          return this.api.tx.utility.batchAll([
            this.api.tx.assets.burn('', 0),
            this.api.tx.system.remark(u8aToHex(new Uint8Array(SORA_NEXUS_XOR_BURN_REMARK_MAX_BYTES))),
          ]);
        case Operation.OrderBookPlaceLimitOrder:
          return this.api.tx.orderBook.placeLimitOrder(
            { dexId: DexId.XOR, base: XOR.address, quote: XOR.address },
            0,
            0,
            PriceVariant.Buy,
            MAX_TIMESTAMP
          );
        case Operation.CreateVault:
          return this.api.tx.kensetsu.createCdp('', 0, '', 0, 0, 'Type2');
        case Operation.CloseVault:
          return this.api.tx.kensetsu.closeCdp(0);
        case Operation.RepayVaultDebt:
          return this.api.tx.kensetsu.repayDebt(0, 0);
        case Operation.DepositCollateral:
          return this.api.tx.kensetsu.depositCollateral(0, 0);
        case Operation.BorrowVaultDebt:
          return this.api.tx.kensetsu.borrow(0, 0, 0);
        case Operation.PolkamarktCreateCondition:
          return (this.api.tx as any).polkamarkt?.createCondition?.({
            question: [81, 117, 101, 115, 116, 105, 111, 110, 32, 109, 111, 99, 107],
            oracle: [71, 111, 118, 101, 114, 110, 97, 110, 99, 101],
            resolutionSource: [82, 111, 111, 116],
          }) ?? (this.api.tx as any).polkamarkt?.create_condition?.({
            question: [81, 117, 101, 115, 116, 105, 111, 110, 32, 109, 111, 99, 107],
            oracle: [71, 111, 118, 101, 114, 110, 97, 110, 99, 101],
            resolutionSource: [82, 111, 111, 116],
          }) ?? null;
        case Operation.PolkamarktCreateMarket: {
          const conditionInput = {
            question: [81, 117, 101, 115, 116, 105, 111, 110, 32, 109, 111, 99, 107],
            oracle: [71, 111, 118, 101, 114, 110, 97, 110, 99, 101],
            resolutionSource: [82, 111, 111, 116],
          };
          const conditionDetails = {
            category: [67, 114, 121, 112, 116, 111],
            tags: [],
            metadataUri: [],
            metadataHash: null,
            rulesUri: [],
          };
          const polkamarkt = (this.api.tx as any).polkamarkt ?? {};
          const conditionTx =
            polkamarkt.createConditionWithDetails?.(conditionInput, conditionDetails) ??
            polkamarkt.create_condition_with_details?.(conditionInput, conditionDetails) ??
            polkamarkt.createCondition?.(conditionInput) ??
            polkamarkt.create_condition?.(conditionInput);
          const marketTx = polkamarkt.createMarket?.(0, 7200) ?? polkamarkt.create_market?.(0, 7200);

          return conditionTx && marketTx ? this.api.tx.utility.batchAll([conditionTx, marketTx]) : null;
        }
        case Operation.PolkamarktBuy:
          return (this.api.tx as any).polkamarkt?.buy?.(0, 'Yes', '1', '0') ?? null;
        case Operation.PolkamarktSell:
          return (this.api.tx as any).polkamarkt?.sell?.(0, 'Yes', '1', '0') ?? null;
        case Operation.PolkamarktReportEarlyResolution:
          return (this.api.tx as any).polkamarkt?.reportEarlyResolution?.(0, 'Yes', {
            uri: [105, 112, 102, 115, 58, 47, 47, 101, 97, 114, 108, 121],
            hash: null,
          }) ?? (this.api.tx as any).polkamarkt?.report_early_resolution?.(0, 'Yes', {
            uri: [105, 112, 102, 115, 58, 47, 47, 101, 97, 114, 108, 121],
            hash: null,
          }) ?? null;
        case Operation.PolkamarktClaimMarket:
          return (this.api.tx as any).polkamarkt?.claimMarket?.(0) ?? (this.api.tx as any).polkamarkt?.claim_market?.(0) ?? null;
        case Operation.PolkamarktClaimMarkets:
          return (this.api.tx as any).polkamarkt?.claimMarkets?.([0]) ?? (this.api.tx as any).polkamarkt?.claim_markets?.([0]) ?? null;
        case Operation.PolkamarktClaimCreatorFees:
          return (this.api.tx as any).polkamarkt?.claimCreatorFees?.(0) ?? (this.api.tx as any).polkamarkt?.claim_creator_fees?.(0) ?? null;
        case Operation.SetAccessExpiration:
          return this.api.tx.extendedAssets.setSbtExpiration('', '', 0);
        case Operation.RegulateAsset:
          return this.api.tx.extendedAssets.regulateAsset('');
        case Operation.RegisterAndRegulateAsset:
          return  this.api.tx.extendedAssets.registerRegulatedAsset('', '', 0, false, false, null, null);
        case Operation.BindRegulatedAsset:
          return this.api.tx.extendedAssets.bindRegulatedAssetToSbt('', '');
        case Operation.IssueSoulBoundToken:
          return this.api.tx.extendedAssets.issueSbt('', '', '', '', '');
        case Operation.Checkin:
          return this.api.tx.soratopia.checkIn();
        default:
          return null;
      }
    } catch {
      return null;
    }
  }

  /**
   * Publish one fee snapshot after all payment queries settle. An unavailable
   * quote is omitted and retried on the next run. The optional guard lets the
   * subscriber revoke a calculation on disconnect or a newer cached result.
   */
  public async calcStaticNetworkFees(isCurrent: () => boolean = () => true): Promise<void> {
    const revision = ++this.staticFeeRevision;
    const chain = this.connection?.api;
    const operations = Object.keys(this.staticNetworkFeeDefaults) as Operation[];
    const fees = {} as NetworkFeesObject;

    await Promise.allSettled(
      operations.map(async (operation) => {
        const extrinsic = this.getEmptyExtrinsic(operation);
        if (!extrinsic && requiredFeeQuotes.has(operation)) return;

        fees[operation] = extrinsic
          ? await this.getTransactionFee(extrinsic, { strict: true })
          : this.staticNetworkFeeDefaults[operation];
      })
    );

    if (revision === this.staticFeeRevision && chain === this.connection?.api && isCurrent()) {
      this.NetworkFee = fees;
    }
  }
}
