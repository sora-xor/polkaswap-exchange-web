/** Extend the prior synthetic controls without loading archived ledgers. */
import { previous as prior } from './smart-defer-family';
export { syntheticEvidence } from './smart-defer-family';

export const previous = [...prior, 'deferEntry', 'deferRisk', 'defer'] as const;
