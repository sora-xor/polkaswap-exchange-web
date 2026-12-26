import type { PolkamarktMarket, TicketOutcome } from '../types';

/** The confirmed result of a market, or undefined while it is open, cancelled or unknown. */
export function resolvedOutcome(market?: Pick<PolkamarktMarket, 'resolutionOutcome'>): TicketOutcome | undefined {
  const outcome = market?.resolutionOutcome?.trim().toUpperCase();
  return outcome === 'YES' || outcome === 'NO' ? outcome : undefined;
}

/** The YES chance to draw: once the result is known, every future ends there. Display only. */
export function drawnProbability(
  market?: Pick<PolkamarktMarket, 'resolutionOutcome' | 'probability'>
): number | undefined {
  const outcome = resolvedOutcome(market);
  if (outcome) return outcome === 'YES' ? 100 : 0;
  return market?.probability;
}
