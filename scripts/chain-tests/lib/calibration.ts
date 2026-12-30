/** One ordinary swap whose fee is known to the last base unit. If it is off, the setup is wrong. */
import { DAI, XOR } from './amounts';
import { sourcesOf } from './blocks';
import { CALIBRATION, MAINNET_MULTIPLIER, planFee, swapFee } from './fee';
import type { Evidence } from './evidence';
import { buildSwap, include, signLikeApp, signOrder, type SignedOrder } from './orders';
import { ANY_OUTPUT, LOT, type ChainFixture } from './setup';
import { equal, type Verdict } from './verdict';

const purchase = ({ api }: ChainFixture) =>
  buildSwap(api, { assetIn: XOR, assetOut: DAI, amount: { exactIn: LOT, minOut: ANY_OUTPUT } });

async function measure(
  id: string,
  title: string,
  expected: string,
  fee: bigint,
  order: SignedOrder,
  { api, trader }: ChainFixture,
  evidence: Evidence,
  bytes: number
): Promise<Verdict> {
  const { submission, inclusion } = await include(api, trader.address, order);
  return evidence.step(id, {
    title,
    expected,
    observed: `${inclusion.bytes} bytes, fee ${inclusion.balanceFee}, filled by ${sourcesOf(inclusion).join(' and ')}`,
    checks: [
      equal('encoded bytes', bytes, inclusion.bytes),
      equal('swap succeeded', true, inclusion.success),
      equal('fee from the balance', fee, inclusion.balanceFee),
      equal('fee from the event', [fee], inclusion.feeWithdrawn),
      equal('fee computed from the multiplier in force', swapFee(inclusion), fee),
    ],
    order,
    statuses: submission.statuses,
    inclusion,
  });
}

/**
 * The calibration of the plan: a swap of 208 bytes costs exactly 100020612589707326 base units. That length belongs
 * to a transaction without an expiry, which is what the app's fee estimate assumes.
 */
export async function calibrate(fixture: ChainFixture, evidence: Evidence): Promise<void> {
  const order = await signOrder(fixture.api, purchase(fixture), fixture.trader, { period: 0 });
  const verdict = await measure(
    'calibration',
    'One ordinary purchase without an expiry',
    `${CALIBRATION.bytes} bytes cost exactly ${CALIBRATION.fee} base units`,
    CALIBRATION.fee,
    order,
    fixture,
    evidence,
    CALIBRATION.bytes
  );
  if (verdict !== 'as expected') throw new Error('The calibration is not exact. Fix the setup before any test');
}

/** The same purchase in the envelope that a live bot signs. Its expiry adds one byte. */
export async function calibrateAppOrder(fixture: ChainFixture, evidence: Evidence): Promise<Verdict> {
  const order = await signLikeApp(fixture.api, purchase(fixture), fixture.trader);
  const bytes = CALIBRATION.bytes + 1;
  return measure(
    'app-order',
    'The same purchase signed like a live bot, with an era of 64 blocks',
    `One byte more than the calibration: ${bytes} bytes cost ${planFee(bytes)}`,
    planFee(bytes),
    order,
    fixture,
    evidence,
    bytes
  );
}

/** Fee of the calibration swap under the multiplier that mainnet has now. Computed, not measured. */
export const mainnetCalibrationFee = (): bigint =>
  swapFee({ multiplier: MAINNET_MULTIPLIER, bytes: CALIBRATION.bytes });
