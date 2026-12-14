import { describe, expect, it } from 'vitest';

import { blockTimeline } from '@/components/shared/blockTimeline';

describe('blockTimeline', () => {
  it('requires an observation, then shows only a dot until the next arrival', () => {
    expect(blockTimeline([], 'en', 'Blocks', 'Key')).toBeNull();
    const first = blockTimeline([{ at: 300, height: 1 }], 'en', 'Blocks', 'Key');
    expect(first?.latest).toEqual({ height: 1, elapsedMs: 0, offset: 0, width: 0, time: '', clock: '' });
  });

  it('scales every interval to exactly the same 24-second axis, clipping the oldest segment', () => {
    const timeline = blockTimeline(
      [
        { at: 200, height: 51 },
        { at: 12200, height: 52 },
        { at: 21200, height: 53 },
        { at: 27200, height: 54 },
      ],
      'en',
      'Blocks',
      'Key'
    );
    expect(timeline?.points).toEqual([
      { height: 51, elapsedMs: 0, offset: -112.5, width: 0, time: '', clock: '' },
      { height: 52, elapsedMs: 12_000, offset: -62.5, width: 50, time: '12s', clock: '' },
      { height: 53, elapsedMs: 9_000, offset: -25, width: 37.5, time: '9s', clock: '' },
      { height: 54, elapsedMs: 6_000, offset: 0, width: 25, time: '6s', clock: '' },
    ]);
  });

  it('uses local 24-hour clock readings without letting wall clock corrections alter spacing', () => {
    const timeline = blockTimeline(
      [
        { at: 0, height: 51, receivedAt: new Date(2026, 11, 13, 0, 0, 3).getTime() },
        { at: 6_000, height: 52, receivedAt: new Date(2026, 11, 12, 23, 59, 57).getTime() },
      ],
      'en-US',
      'Blocks',
      'Key'
    );
    expect(timeline?.points).toEqual([
      { height: 51, elapsedMs: 0, offset: -25, width: 0, time: '', clock: '00:00:03' },
      { height: 52, elapsedMs: 6_000, offset: 0, width: 25, time: '6s', clock: '23:59:57' },
    ]);
  });

  it('treats a Unix epoch of zero as a real receipt time', () => {
    const timeline = blockTimeline([{ at: 700, height: 1, receivedAt: 0 }], 'en-GB', 'Blocks', 'Key');
    expect(timeline?.latest.clock).toBe(new Date(0).toTimeString().slice(0, 8));
  });

  it('formats seconds and subsecond arrivals in the interface language', () => {
    const timeline = blockTimeline(
      [
        { at: 0, height: 1 },
        { at: 500, height: 2 },
        { at: 6750, height: 3 },
      ],
      'de',
      'Blöcke',
      'Key'
    );
    expect(timeline?.points[1].time).toMatch(/500\s*ms/);
    expect(timeline?.latest.time).toContain('6,25');
  });
});
