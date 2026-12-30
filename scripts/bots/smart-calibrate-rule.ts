/** Paper-only first proposal. All subsequent decisions return to ordinary Screen. */
import assert from 'node:assert/strict';
import { calibratedDepth, screenExamples, trainingBlocks } from './smart-calibrate-model';
import type { CalibrateMode } from './smart-calibrate-validation';
import { splitOpening } from './smart-split-rule';
import { HOUR } from './smart-window-model';

type Choice = Pick<ReturnType<typeof calibratedDepth>, 'enter' | 'wait'>;

/** Both liquidity cases must agree before changing a reviewed bid. */
export function calibratedChoice(
  mode: CalibrateMode,
  admitted: boolean,
  enabled: boolean,
  supported: boolean,
  full: Choice,
  half: Choice
) {
  assert(['calibrate', 'calibrateSale', 'calibrateEntry'].includes(mode));
  const active = enabled && mode !== 'calibrateSale';
  return {
    add: active && !admitted && supported && full.enter && half.enter,
    veto: active && admitted && full.wait && half.wait,
  };
}

/** Use the approval start, never the current proposal time, to cut off training history. */
export function calibrateOpening(
  mode: CalibrateMode,
  offer: Parameters<typeof splitOpening>[1],
  xs: readonly bigint[],
  ts: readonly bigint[],
  terms: Parameters<typeof splitOpening>[4]
) {
  const result = splitOpening('splitBoth', offer, xs, ts, terms);
  if (!('split' in result)) return offer;
  const { split: raw } = result;
  const start = offer.at + terms.remainingMs - 336 * HOUR;
  const model = (d: 'full' | 'half') =>
    calibratedDepth(
      raw,
      d,
      trainingBlocks(
        screenExamples(),
        start,
        offer.admitted,
        raw.later.fillBps >= 5000,
        d === 'full' ? 'delay' : 'delayHalf'
      ),
      offer.estimateMs,
      terms.costs.sellFee
    );
  const full = model('full'),
    half = model('half');
  const { original, active, supported, rapid, hourBps } = raw;
  const { add, veto } = calibratedChoice(mode, original, active, supported, full, half);
  return {
    ...offer,
    admitted: add || (original && !veto),
    calibrate: {
      mode,
      original,
      active,
      supported,
      rapid,
      hourBps,
      add,
      veto,
      full,
      half,
      raw: {
        nowFill: raw.now.fillBps,
        laterFill: raw.later.fillBps,
        sign: 10000 - raw.later.unsignedBps,
        fullWin: raw.full.now.winBps,
        halfWin: raw.half.now.winBps,
        add: raw.add,
        veto: raw.veto,
      },
    },
  };
}
