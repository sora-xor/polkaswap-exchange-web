import { describe, expect, it } from 'vitest';

import firstTxCardSource from '@/features/rewards/components/point-system/FirstTxCard.vue?raw';
import pointCardSource from '@/features/rewards/components/point-system/PointCard.vue?raw';
import progressCardSource from '@/features/rewards/components/point-system/ProgressCard.vue?raw';
import taskCardSource from '@/features/rewards/components/point-system/TaskCard.vue?raw';
import taskDialogSource from '@/features/rewards/components/point-system/TaskDialog.vue?raw';
import pointSystemPageSource from '@/features/rewards/pages/PointSystemV2Page.vue?raw';

describe('rewards point-system component migration', () => {
  it('keeps the live point-system components inside the rewards feature boundary', () => {
    expect(pointCardSource).toContain("import ProgressCard from './ProgressCard.vue';");
    expect(pointCardSource).toContain("import TaskDialog from './TaskDialog.vue';");
    expect(pointCardSource).toContain("name: 'PointCard'");
    expect(pointCardSource).not.toContain('lazyComponent(');
    expect(pointCardSource).not.toContain('Components.');

    expect(taskCardSource).toContain("import TaskDialog from './TaskDialog.vue';");
    expect(taskCardSource).toContain("name: 'TaskCard'");
    expect(taskCardSource).not.toContain('lazyComponent(');
    expect(taskCardSource).not.toContain('Components.');

    expect(taskDialogSource).toContain("name: 'TaskDialog'");
    expect(progressCardSource).toContain("name: 'ProgressCard'");
    expect(firstTxCardSource).toContain("name: 'FirstTxCard'");
  });

  it.each(['FirstTxCard', 'PointCard', 'TaskCard'])('imports %s directly on the points page', (name) => {
    expect(pointSystemPageSource).toContain(`from '@/features/rewards/components/point-system/${name}.vue'`);
  });
});
