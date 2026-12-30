/** Extend the prior synthetic controls without loading archived ledgers. */
import { previous as prior } from './smart-calibrate-family';
export { syntheticEvidence } from './smart-calibrate-family';

export const previous = [...prior, 'calibrateEntry', 'calibrateSale', 'calibrate'] as const;
