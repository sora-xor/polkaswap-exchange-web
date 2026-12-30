import { mount } from '@vue/test-utils';
import { nextTick, ref, type DirectiveBinding } from 'vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SelectValidators from '@/features/staking/pages/SoraSelectValidatorsPage.vue';
import { SoraStakingPageNames, ValidatorsListMode } from '@/modules/staking/sora/consts';

type Validator = { address: string };

const mode = ref(ValidatorsListMode.RECOMMENDED);
const validators = ref<Validator[]>([]);
const selectedValidators = ref<Validator[]>([]);
const selectValidators = vi.fn((rows: Validator[]) => {
  selectedValidators.value = rows;
});
const push = vi.fn();

vi.mock('@/composables/useTranslation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/modules/staking/sora/composables/useSoraStaking', () => ({
  useSoraStaking: () => ({ newStakeValidatorsMode: mode, validators, selectedValidators, selectValidators }),
}));
vi.mock('@/modules/staking/sora/components/StakingHeader.vue', () => ({
  default: { template: '<header><slot /></header>' },
}));
vi.mock('@/modules/staking/sora/components/ValidatorsList.vue', () => ({
  default: {
    name: 'ValidatorsList',
    props: { showSelectionControls: Boolean, validators: Array, selectedValidators: Array },
    emits: ['update:selected'],
    template: '<div />',
  },
}));
vi.mock('@/modules/staking/sora/components/StakeDialog.vue', () => ({
  default: {
    name: 'StakeDialog',
    props: { visible: Boolean, parentLoading: Boolean },
    emits: ['update:visible', 'confirm'],
    template: '<div />',
  },
}));

/** Observe the container loading directive independently of the stake dialog. */
const mountPage = (parentLoading = false) =>
  mount(SelectValidators, {
    props: { parentLoading },
    global: {
      directives: {
        loading: (el: HTMLElement, { value }: DirectiveBinding<boolean>) => el.toggleAttribute('aria-busy', value),
      },
    },
  });

describe('SoraSelectValidatorsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mode.value = ValidatorsListMode.RECOMMENDED;
    validators.value = [{ address: 'A' }, { address: 'B' }];
    selectedValidators.value = [];
  });

  it('renders recommended mode and disables confirmation without selection', () => {
    const wrapper = mountPage();
    expect(wrapper.get('header').text()).toBe('soraStaking.validators.recommended');
    expect(wrapper.get('.confirm').text()).toBe('soraStaking.validators.next');
    expect(wrapper.get('button').element.disabled).toBe(true);
    expect(wrapper.classes()).toContain('container--validator-select');
    expect(wrapper.getComponent({ name: 'ValidatorsList' }).props('showSelectionControls')).toBe(true);
  });

  it('updates manual selection counts and disables confirmation after clearing', async () => {
    mode.value = ValidatorsListMode.SELECT;
    const wrapper = mountPage();
    const list = wrapper.getComponent({ name: 'ValidatorsList' });
    const button = wrapper.get('button');
    expect(wrapper.get('header').text()).toBe('soraStaking.validators.select');
    expect(button.text()).toBe('soraStaking.validators.selected:{"selected":0,"total":2}');
    expect(button.element.disabled).toBe(true);

    list.vm.$emit('update:selected', [{ address: 'A' }]);
    await nextTick();
    expect(selectValidators).toHaveBeenCalledWith([{ address: 'A' }]);
    expect(button.text()).toBe('soraStaking.validators.selected:{"selected":1,"total":2}');
    expect(button.element.disabled).toBe(false);

    list.vm.$emit('update:selected', []);
    await nextTick();
    expect(selectValidators).toHaveBeenLastCalledWith([]);
    expect(button.text()).toBe('soraStaking.validators.selected:{"selected":0,"total":2}');
    expect(button.element.disabled).toBe(true);
  });

  it.each([
    { input: null, expected: [] },
    { input: [null, { address: '' }, { address: 12 }, {}, { address: 'A' }, { address: 'B' }], expected: ['A', 'B'] },
    { input: [{ address: 'B' }, { address: 'stale' }, { address: 'B' }, { address: 'A' }], expected: ['B', 'A'] },
  ])('accepts only unique, current addresses from $input', async ({ input, expected }) => {
    mode.value = ValidatorsListMode.SELECT;
    selectedValidators.value = [{ address: 'A' }];
    const wrapper = mountPage();
    wrapper.getComponent({ name: 'ValidatorsList' }).vm.$emit('update:selected', input);
    await nextTick();

    expect(selectValidators).toHaveBeenCalledExactlyOnceWith(expected.map((address) => ({ address })));
    expect(wrapper.get('button').element.disabled).toBe(expected.length === 0);
  });

  it('keeps the list usable while parent subscriptions refresh existing validators', async () => {
    const wrapper = mountPage(true);
    expect(wrapper.element.hasAttribute('aria-busy')).toBe(false);
    validators.value = [];
    await nextTick();
    expect(wrapper.element.hasAttribute('aria-busy')).toBe(true);
  });

  it('forwards loading state to the stake dialog and navigates on confirmation', async () => {
    selectedValidators.value = [{ address: 'A' }];
    const wrapper = mountPage(true);
    const dialog = wrapper.getComponent({ name: 'StakeDialog' });
    await wrapper.get('button').trigger('click');
    expect(dialog.props('visible')).toBe(true);
    expect(dialog.props('parentLoading')).toBe(true);
    await wrapper.setProps({ parentLoading: false });
    expect(dialog.props('parentLoading')).toBe(false);

    dialog.vm.$emit('confirm');
    await nextTick();
    expect(push).toHaveBeenCalledExactlyOnceWith({ name: SoraStakingPageNames.Overview });
    expect(dialog.props('visible')).toBe(false);
  });
});
