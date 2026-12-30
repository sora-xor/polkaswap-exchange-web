import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import BlockRibbon from '@/components/shared/BlockRibbon.vue';
import { handoffDuration, ribbonDuration, ribbonStrands } from '@/components/shared/blockRibbon';

describe('Block ribbon motion', () => {
  it('paces the track and light from the measured gap within readable limits', () => {
    expect(handoffDuration(-1)).toBe(0);
    expect(handoffDuration(0)).toBe(0);
    expect(handoffDuration(Infinity)).toBe(0);
    expect(handoffDuration(150)).toBe(720);
    expect(handoffDuration(3000)).toBe(1050);
    expect(handoffDuration(6000)).toBe(2100);
    expect(handoffDuration(17800)).toBe(2400);
  });

  it('paces the fold by the observed interval, bounding bursts and pauses', () => {
    expect(ribbonDuration(0)).toBe(0);
    expect(ribbonDuration(-1)).toBe(0);
    expect(ribbonDuration(Infinity)).toBe(0);
    expect(ribbonDuration(NaN)).toBe(0);
    expect(ribbonDuration(200)).toBe(2400);
    expect(ribbonDuration(3123.5)).toBe(4685.25);
    expect(ribbonDuration(6000)).toBe(9000);
    expect(ribbonDuration(23000)).toBe(12000);
  });

  it.each([false, true])(
    'preserves both endpoints and tangents and ends on the resting path (compact %s)',
    (compact) => {
      for (const flipped of [false, true]) {
        const still = ribbonStrands(compact, flipped, false);
        expect(still.every((strand) => !strand.frames)).toBe(true);
        const strands = ribbonStrands(compact, flipped, true);
        for (const [index, strand] of strands.entries()) {
          const frames = strand.frames!.split(';');
          const path = still[index].path;
          expect(frames.at(-1)).toBe(path);
          expect(new Set(frames).size).toBeGreaterThan(1);
          const start = path.split(' ').slice(0, 4).join(' ') + ' ';
          const end = path.slice(path.indexOf(' S'));
          expect(start).toMatch(/^M0 50 C(14|20) /);
          expect(end).toMatch(/ 100 50$/);
          expect(frames.every((frame) => frame.startsWith(start) && frame.endsWith(end))).toBe(true);
        }
      }
    }
  );

  it('mirrors each resting curve through its midpoint so neighboring strands meet with the same slope', () => {
    const odd = ribbonStrands(false, false, true);
    const even = ribbonStrands(false, true, true);
    expect(odd[0].frames).not.toEqual(even[0].frames);
    for (const [index, strand] of odd.entries()) {
      const a = strand.path.replace(/[MCS]/g, '').split(' ').map(Number);
      const b = even[index].path.replace(/[MCS]/g, '').split(' ').map(Number);
      expect(a[2] + b[8]).toBe(100);
      expect(a[3] + b[9]).toBeCloseTo(100);
      expect(a[6] + b[6]).toBeCloseTo(100);
      expect(a[7] + b[7]).toBeCloseTo(100);
    }
  });

  it('stops both effects on reduced motion and never restarts them for an existing block', async () => {
    const ribbon = mount(BlockRibbon, { props: { height: 52, arriving: true, elapsedMs: 5_000 } });
    expect(ribbon.get('path animate').attributes('dur')).toBe('7500ms');
    expect(ribbon.get('animate[attributeName="stroke-opacity"]').attributes('dur')).toBe('2362.5ms');
    expect(ribbon.find('.block-ribbon__light').exists()).toBe(true);
    await ribbon.setProps({ elapsedMs: 0 });
    expect(ribbon.find('animate').exists()).toBe(false);
    await ribbon.setProps({ elapsedMs: 5_000 });
    expect(ribbon.find('animate').exists()).toBe(false);
    expect(ribbon.find('.block-ribbon__light').exists()).toBe(false);
    ribbon.unmount();
  });
});
