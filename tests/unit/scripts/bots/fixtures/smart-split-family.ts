/** Extend the prior synthetic controls without loading archived ledgers. */
import { previous as prior } from './smart-next-family';
export { syntheticEvidence } from './smart-next-family';

export const previous = [...prior, 'nextEntry', 'nextRisk', 'next'] as const;
