import { flushPromises, mount } from '@vue/test-utils';
import { computed, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const activeEraRef = ref<number | null>(10);
const activeEraStartRef = ref<number | null>(Date.now());

vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  __esModule: true,
  useSoraStaking: () => ({
    activeEra: computed(() => activeEraRef.value),
    activeEraStart: computed(() => activeEraStartRef.value),
  }),
}));

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({ t: (key: string) => key, language: ref('en') }),
}));

import EraCountdown from '@/modules/staking/sora/components/EraCountdown.vue';

describe('EraCountdown.vue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T00:00:00Z'));
    activeEraRef.value = 10;
    activeEraStartRef.value = Date.now();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('never implies withdrawal readiness when the time estimate has elapsed', async () => {
    const wrapper = mount(EraCountdown, {
      props: {
        targetEra: 10,
      },
    });

    await flushPromises();

    expect(wrapper.text().trim()).toBe('soraStaking.info.unstaking');

    wrapper.unmount();
  });

  it('updates compact estimates and omits units with zero values', async () => {
    const wrapper = mount(EraCountdown, { props: { targetEra: 15, translationKey: 'left' } });
    expect(wrapper.text()).toBe('≈ 1 day 6 hr left');
    await vi.advanceTimersByTimeAsync(6 * 3_600_000);
    expect(wrapper.text()).toBe('≈ 1 day left');
    activeEraStartRef.value = null;
    await flushPromises();
    expect(wrapper.text()).toBe('soraStaking.info.unstaking');
    wrapper.unmount();
  });

  it('computes days, hours, minutes for future era and clears interval on unmount', async () => {
    const clearSpy = vi.spyOn(global, 'clearInterval');
    const wrapper = mount(EraCountdown, {
      props: {
        targetEra: 12,
      },
    });

    await flushPromises();

    expect(wrapper.text().trim()).toBe('≈ 12 hr');

    wrapper.unmount();
    expect(clearSpy).toHaveBeenCalled();
  });
});
