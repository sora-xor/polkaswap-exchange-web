/** Extend the prior synthetic controls without loading archived ledgers. */
import { previous as prior } from './smart-surge-family';
export { syntheticEvidence } from './smart-surge-family';

export const previous = [...prior, 'surgeEntry', 'surgeRisk', 'surge'] as const;
