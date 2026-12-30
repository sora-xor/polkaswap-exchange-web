/** Extend the prior synthetic controls without loading archived ledgers. */
import { previous as prior } from './smart-split-family';
export { syntheticEvidence } from './smart-split-family';

export const previous = [...prior, 'splitEntry', 'splitRisk', 'splitBoth'] as const;
