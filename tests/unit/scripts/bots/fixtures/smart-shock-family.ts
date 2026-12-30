/** Extend the prior synthetic controls without loading archived ledgers. */
import { previous as prior } from './smart-refresh-family';
export { syntheticEvidence } from './smart-refresh-family';

export const previous = [...prior, 'refreshEntry', 'refreshRisk', 'refresh'] as const;
