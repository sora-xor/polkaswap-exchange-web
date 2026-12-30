/**
 * Setup and calibration of a private chain. Run it before the tests:
 *
 *   node --import "$PWD/scripts/bots/smart-viability-guard.mjs" --import tsx scripts/chain-tests/calibrate.ts \
 *     --endpoint ws://127.0.0.1:<port> --run <k> --out docs/reports/smart-chain-tests/evidence/calibration-run<k>.json
 *
 * It measures one swap of 208 bytes at the plan's multiplier, the same swap in a live bot's envelope, and the first
 * swap again at the multiplier that mainnet has now. The plan's multiplier is restored at the end.
 */
import { DAI, XOR } from './lib/amounts';
import { calibrateAppOrder, mainnetCalibrationFee } from './lib/calibration';
import { CALIBRATION, MAINNET_MULTIPLIER, PLAN_MULTIPLIER } from './lib/fee';
import { buildSwap, include, signOrder, type Tx } from './lib/orders';
import { runTest } from './lib/script';
import { ANY_OUTPUT, asRoot, LOT } from './lib/setup';
import { equal } from './lib/verdict';

void runTest('calibration', async ({ api, fixture, evidence }) => {
  await calibrateAppOrder(fixture, evidence);

  const setMultiplier = (value: bigint) => asRoot(api, fixture.sudo, [api.tx.xorFee.updateMultiplier(value) as Tx]);
  await setMultiplier(MAINNET_MULTIPLIER);
  const purchase = buildSwap(api, { assetIn: XOR, assetOut: DAI, amount: { exactIn: LOT, minOut: ANY_OUTPUT } });
  const order = await signOrder(api, purchase, fixture.trader, { period: 0 });
  const { submission, inclusion } = await include(api, fixture.trader.address, order);
  await setMultiplier(PLAN_MULTIPLIER);
  evidence.step('mainnet-multiplier', {
    title: 'The calibration swap at the multiplier of mainnet block 28,834,335',
    expected: `The same fee, because both products round down to the same integer: ${mainnetCalibrationFee()}`,
    observed: `${inclusion.bytes} bytes, fee ${inclusion.balanceFee}, multiplier ${inclusion.multiplier}`,
    checks: [
      equal('multiplier in force', MAINNET_MULTIPLIER, inclusion.multiplier),
      equal('encoded bytes', CALIBRATION.bytes, inclusion.bytes),
      equal('fee from the balance', mainnetCalibrationFee(), inclusion.balanceFee),
      equal('fee from the event', [mainnetCalibrationFee()], inclusion.feeWithdrawn),
    ],
    order,
    statuses: submission.statuses,
    inclusion,
  });
});
