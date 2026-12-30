import { categoriesPointSystem, POINTS_PER_PERCENT } from '@/consts/pointSystem';
import type { CalculateCategoryPointResult, CategoryValues, Level } from '@/types/pointSystem';

/** Use the same whole-point rounding for the current reward and the next milestone. */
function levelPoints(level: Level, maxPercentage: number): number {
  return Number((level.multiplier * maxPercentage * POINTS_PER_PERCENT).toFixed(0));
}

/** Return the level covering the current progress, preserving the terminal fallback. */
function scoreCategory(name: string, currentProgress: number): CalculateCategoryPointResult {
  const category = categoriesPointSystem[name];
  if (!category) throw new Error(`Category "${name}" was not found.`);

  const { levels, maxPercentage, titleProgress, titleTask, descriptionTask, imageName } = category;
  const match = levels.findIndex(
    ({ threshold }, index) =>
      currentProgress >= threshold && currentProgress < (levels[index + 1]?.threshold ?? Infinity)
  );
  const index = match === -1 ? levels.length - 1 : match;
  const level = levels[index];
  const next = levels[index + 1];

  return {
    levelCurrent: index + 1,
    threshold: level.threshold,
    points: levelPoints(level, maxPercentage),
    nextLevelRewardPoints: next ? levelPoints(next, maxPercentage) : null,
    currentProgress,
    minimumAmountForNextLevel: next?.threshold ?? null,
    titleProgress,
    titleTask,
    descriptionTask,
    imageName,
  };
}

export const pointsService = {
  /** The first era contributes half of each activity's progress. */
  getEraCoefficient(era: number): number {
    return era === 1 ? 0.5 : 1;
  },

  /** Keep the date card last without changing the order of the other activities. */
  calculateCategoryPoints(values: CategoryValues): Record<string, CalculateCategoryPointResult> {
    const { firstTxAccount, ...activities } = values;
    const cards: Record<string, CalculateCategoryPointResult> = {};
    for (const [name, value] of Object.entries(activities)) {
      cards[name] = scoreCategory(name, value);
    }
    if (firstTxAccount !== undefined) cards.firstTxAccount = scoreCategory('firstTxAccount', firstTxAccount);
    return cards;
  },
};
