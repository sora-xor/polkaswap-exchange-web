import { mount } from '@vue/test-utils';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import BaseWidget from '@/components/shared/Widget/Base.vue';
import baseWidgetSource from '@/components/shared/Widget/Base.vue?raw';

const observeMock = vi.fn();
const disconnectMock = vi.fn();
const cancelAnimationFrameMock = vi.fn();
const requestAnimationFrameMock = vi.fn<(callback: FrameRequestCallback) => number>();
let resize: ResizeObserverCallback;

/** Run the single queued measurement, as a browser would on the next paint. */
function flushAnimationFrame(): void {
  requestAnimationFrameMock.mock.lastCall?.[0](0);
}

/** Open a test window whose native pagehide event can be dispatched separately. */
function mockPictureInPicture() {
  const pip = Object.assign(new EventTarget(), {
    document: document.implementation.createHTMLDocument('pip'),
    close: vi.fn(),
  });
  const requestWindow = vi.fn().mockResolvedValue(pip);
  vi.stubGlobal('documentPictureInPicture', { requestWindow });
  return { pip, requestWindow };
}

const SCardStub = {
  name: 'SCardStub',
  props: ['size', 'primary', 'shadow'],
  template: '<div class="s-card-stub"><slot name="header" /><slot /></div>',
};

const SButtonStub = {
  name: 'SButtonStub',
  emits: ['click'],
  template:
    '<button class="s-button-stub" @click="$emit(\'click\')"><span class="icon-slot"><slot name="icon"></slot></span><span class="default-slot"><slot></slot></span></button>',
};

const STooltipStub = {
  name: 'STooltipStub',
  props: ['content'],
  template: '<span class="s-tooltip-stub"><slot /></span>',
};

const SIconStub = {
  name: 'SIconStub',
  props: ['name'],
  template: '<i class="s-icon-stub" :data-name="name"></i>',
};

describe('BaseWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback;
        }
        observe = observeMock;
        disconnect = disconnectMock;
      }
    );
    vi.stubGlobal('requestAnimationFrame', requestAnimationFrameMock.mockReturnValue(1));
    vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrameMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const mountComponent = (props?: Record<string, unknown>, slots?: Record<string, string>) =>
    mount(BaseWidget, {
      props,
      slots,
      global: {
        stubs: {
          's-card': SCardStub,
          's-button': SButtonStub,
          's-tooltip': STooltipStub,
          's-icon': SIconStub,
        },
        directives: {
          loading: {
            mounted: () => undefined,
          },
        },
      },
    });

  /** Set the visible bounds independently of scroll and client dimensions. */
  const mockRect = (element: Element, { top, left, width, height }: Partial<DOMRect>): void => {
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, width, height));
  };

  it('renders title slot and applies capitalize', () => {
    const wrapper = mountComponent({ title: 'overview' }, { default: '<div class="content">Body</div>' });

    expect(wrapper.find('.base-widget-title').text()).toContain('Overview');
  });

  it('adds layout modifiers when props provided', () => {
    const wrapper = mountComponent({ full: true, flat: true, delimeter: true }, { default: 'content' });

    const container = wrapper.find('.base-widget');
    expect(container.classes()).toEqual(expect.arrayContaining(['full', 'flat', 'delimeter']));
  });

  it('keeps full widgets at live-site min-height', () => {
    expect(baseWidgetSource).toMatch(/&\.full \{[\s\S]*min-height: 100%;/);
  });

  it('keeps widget PiP icon buttons on the live-site small button metrics', () => {
    expect(baseWidgetSource).toMatch(/&-pip \{[\s\S]*display: block;[\s\S]*font-size: 12px;[\s\S]*line-height: 12px;/);
  });

  it('keeps widget header action toolbars on the right edge in RTL', () => {
    expect(baseWidgetSource).toContain("html[dir='rtl']");
    expect(baseWidgetSource).toMatch(/\.base-widget-filters \{[\s\S]*order: -3;/);
    expect(baseWidgetSource).toMatch(/\.base-widget-types \{[\s\S]*order: -2;/);
    expect(baseWidgetSource).toMatch(/\.base-widget-pip \{[\s\S]*order: -1;/);
  });

  it('hides pip control when disabled', () => {
    mockPictureInPicture();
    const wrapper = mountComponent({ pipDisabled: true, title: 'details' }, { default: 'content' });

    expect(wrapper.find('.base-widget-pip').exists()).toBe(false);
  });

  it('renders pip icon when picture-in-picture is available', () => {
    mockPictureInPicture();

    const wrapper = mountComponent({ title: 'details' }, { default: 'content' });

    expect(wrapper.find('.base-widget-pip').exists()).toBe(true);
    expect(wrapper.find('.base-widget-pip .s-icon-stub[data-name="finance-receive-24"]').exists()).toBe(true);
  });

  it.each(['pagehide', 'close', 'unmount'])('restores the card and closes its PiP window on %s', async (action) => {
    const { pip } = mockPictureInPicture();
    const wrapper = mountComponent({ title: 'details' }, { default: 'content' });
    const card = wrapper.get('.s-card-stub').element;
    const parent = card.parentNode;

    await wrapper.vm.openPip();

    expect(pip.document.body.contains(card)).toBe(true);
    expect(pip.document.body.querySelector('[data-widget-pip-overlay-root]')).not.toBeNull();
    expect(wrapper.vm.pipOpened).toBe(true);
    if (action === 'unmount') wrapper.unmount();
    else {
      if (action === 'pagehide') pip.dispatchEvent(new Event('pagehide'));
      else wrapper.vm.closePip();
      expect(card.parentNode).toBe(parent);
      expect(wrapper.vm.pipOpened).toBe(false);
      wrapper.unmount();
    }
    expect(pip.close).toHaveBeenCalledOnce();
    expect(pip.document.body.contains(card)).toBe(false);
  });

  it('closes a pending PiP request that resolves after unmount', async () => {
    const { pip, requestWindow } = mockPictureInPicture();
    const wrapper = mountComponent({ title: 'details' });
    const opening = wrapper.vm.openPip();
    void wrapper.vm.openPip();
    wrapper.unmount();
    await opening;
    expect(requestWindow).toHaveBeenCalledOnce();
    expect(pip.close).toHaveBeenCalledOnce();
    expect(pip.document.body.children).toHaveLength(0);
  });

  it('cancels an outstanding frame and observer on unmount', () => {
    const wrapper = mountComponent({}, { default: 'content' });
    wrapper.unmount();
    expect(disconnectMock).toHaveBeenCalledOnce();
    expect(cancelAnimationFrameMock).toHaveBeenCalledWith(1);
  });

  it('reports a settled form on return to Swap even when the initial observer reading never changes', () => {
    const onResize = vi.fn();
    const wrapper = mountComponent({ id: 'swapForm', onResize }, { default: '<div class="fees">Fees</div>' });
    mockRect(wrapper.get('.s-card-stub').element, { width: 585, height: 504 });
    mockRect(wrapper.get('.base-widget-content').element, { top: 68, height: 714 });
    mockRect(wrapper.get('.fees').element, { top: 68, height: 714 });
    flushAnimationFrame();
    expect(onResize).toHaveBeenCalledWith('swapForm', { width: 585, height: 782 });
    resize([], {} as ResizeObserver);
    flushAnimationFrame();
    expect(onResize).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('batches repeated observations and reports the expanded content height in one frame', () => {
    const onResize = vi.fn();
    const wrapper = mountComponent({ id: 'swapForm', onResize }, { default: '<div class="content">Body</div>' });
    mockRect(wrapper.get('.s-card-stub').element, { width: 320, height: 504 });
    mockRect(wrapper.get('.base-widget-content').element, { top: 56, height: 516 });
    mockRect(wrapper.get('.content').element, { top: 56, height: 516 });

    resize([], {} as ResizeObserver);
    resize([], {} as ResizeObserver);
    expect(requestAnimationFrameMock).toHaveBeenCalledOnce();
    flushAnimationFrame();
    expect(onResize).toHaveBeenCalledOnce();
    expect(onResize).toHaveBeenCalledWith('swapForm', { width: 320, height: 572 });
    wrapper.unmount();
  });

  it.each([
    [32.09375, 471.90625],
    [32.90625, 471.09375],
    // WebKit can report a bottom edge just above 504px during the entry transition.
    [32.171875, 471.82814025878906],
  ])(
    'keeps Swap history at its current height when a %spx pagination bar fits exactly',
    (paginationHeight, paginationTop) => {
      const onResize = vi.fn();
      const wrapper = mountComponent(
        { id: 'swapTransactions', full: true, extensive: true, onResize },
        { default: '<div class="table"></div><div class="pagination"></div>' }
      );
      const pagination = wrapper.get('.pagination').element;
      const height = 504;
      const header = 56.25;
      mockRect(wrapper.get('.s-card-stub').element, { width: 610, height });
      mockRect(wrapper.get('.base-widget-content').element, { top: header, height: height - header });
      mockRect(wrapper.get('.table').element, { top: header, height: height - header - 20 - paginationHeight });
      mockRect(pagination, { top: paginationTop, height: paginationHeight });
      Object.defineProperties(pagination, {
        clientHeight: { value: Math.round(paginationHeight) },
        scrollHeight: { value: Math.round(paginationHeight) },
      });

      resize([], {} as ResizeObserver);
      flushAnimationFrame();

      expect(onResize).toHaveBeenCalledWith('swapTransactions', { width: 610, height });
      wrapper.unmount();
    }
  );

  it('includes real scroll overflow when measuring a constrained child', () => {
    const onResize = vi.fn();
    const wrapper = mountComponent({ id: 'swapForm', onResize }, { default: '<div class="content"></div>' });
    const child = wrapper.get('.content').element;
    mockRect(wrapper.get('.s-card-stub').element, { width: 320, height: 504 });
    mockRect(wrapper.get('.base-widget-content').element, { top: 56, height: 448 });
    mockRect(child, { top: 56, height: 448 });
    Object.defineProperties(child, { clientHeight: { value: 448 }, scrollHeight: { value: 516 } });

    resize([], {} as ResizeObserver);
    flushAnimationFrame();

    expect(onResize).toHaveBeenCalledWith('swapForm', { width: 320, height: 572 });
    wrapper.unmount();
  });

  it('observes direct content children so nested layout changes can trigger resize updates', () => {
    const wrapper = mountComponent({ id: 'swapForm' }, { default: '<div class="content">Body</div>' });

    const contentEl = wrapper.find('.base-widget-content').element;
    const childEl = wrapper.find('.content').element;

    expect(observeMock).toHaveBeenCalledWith(contentEl);
    expect(observeMock).toHaveBeenCalledWith(childEl);
  });
});
