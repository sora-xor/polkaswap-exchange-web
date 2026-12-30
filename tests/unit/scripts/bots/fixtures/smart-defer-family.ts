/** Extend the prior synthetic controls without loading archived ledgers. */
import { previous as prior } from './smart-shock-family';
export { syntheticEvidence } from './smart-shock-family';

export const previous = [...prior, 'shockEntry', 'shockRisk', 'shock'] as const;
