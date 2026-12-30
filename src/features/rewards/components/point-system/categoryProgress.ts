import { computed, ref } from 'vue';

import type { CalculateCategoryPointResult } from '@/types/pointSystem';

/** Both cards pass the same category and score to their task dialog. */
export interface CategoryProps {
  categoryName: string;
  pointsForCategory: CalculateCategoryPointResult;
}

/** Fill both the card ring and the dialog bar up to the next threshold. */
export function progressPercentage({ currentProgress, minimumAmountForNextLevel }: CalculateCategoryPointResult) {
  return minimumAmountForNextLevel ? Math.min((currentProgress / minimumAmountForNextLevel) * 100, 100) : 0;
}

/** Open the task details only while this activity has a next threshold. */
export function useTaskDialog(props: CategoryProps) {
  const isDialogVisible = ref(false);
  const isCompleted = computed(() => !props.pointsForCategory.minimumAmountForNextLevel);

  /** Completed activities stay inert when clicked. */
  function openDialog() {
    if (!isCompleted.value) isDialogVisible.value = true;
  }

  return { isDialogVisible, isCompleted, openDialog };
}
