import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import { describe, expect, it } from 'vitest';

import DialogBase from '@/lib/soraneo-wallet/src/components/DialogBase.vue';
import dialogBaseSource from '@/lib/soraneo-wallet/src/components/DialogBase.vue?raw';
import { WALLET_CONNECT_Z_INDEX } from '@/lib/soraneo-wallet/src/services/walletconnect/config';

const serializeClass = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value
      .flatMap((item) => serializeClass(item).split(' '))
      .filter(Boolean)
      .join(' ');
  }

  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([className]) => className)
      .join(' ');
  }

  return typeof value === 'string' ? value : '';
};

const SModalStub = defineComponent({
  name: 'SModal',
  emits: ['after-open'],
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    modalClass: {
      type: [String, Array, Object],
      default: '',
    },
    rootClass: {
      type: [String, Array, Object],
      default: '',
    },
    overlayClass: {
      type: [String, Array, Object],
      default: '',
    },
    lockScroll: {
      type: Boolean,
      default: false,
    },
    closeOnOverlayClick: {
      type: Boolean,
      default: true,
    },
    closeOnEsc: {
      type: Boolean,
      default: true,
    },
    teleportTo: {
      type: [String, Object],
      default: 'body',
    },
  },
  template: `
    <div
      class="s-modal-stub"
      :data-show="String(show)"
      :data-root-class="serializeClass(rootClass)"
      :data-modal-class="serializeClass(modalClass)"
      :data-overlay-class="serializeClass(overlayClass)"
      :data-lock-scroll="String(lockScroll)"
      :data-close-on-overlay-click="String(closeOnOverlayClick)"
      :data-close-on-esc="String(closeOnEsc)"
      :data-teleport-to="teleportTo === null ? 'inline' : 'body'"
    >
      <slot />
    </div>
  `,
  setup() {
    return { serializeClass };
  },
});

describe('DialogBase', () => {
  it('clips header and content painting to the rounded dialog surface', () => {
    expect(dialogBaseSource).toMatch(/\.dialog-card\s*\{[\s\S]*overflow:\s*hidden;/);
  });

  it('stays below the WalletConnect windows it opens', async () => {
    const layoutSource = await readFile(path.resolve(__dirname, '../../../../../src/styles/_layout.scss'), 'utf8');
    const dialogLayer = Number(layoutSource.match(/\$app-dialog-layer:\s*(\d+);/)?.[1]);

    expect(dialogBaseSource).toMatch(/\.dialog-wrapper__root\s*\{\s*z-index:\s*\$app-dialog-layer;/);
    expect(dialogLayer).toBeGreaterThan(0);
    expect(WALLET_CONNECT_Z_INDEX).toBeGreaterThan(dialogLayer);
  });

  it('defines the shared compact modal header treatment', () => {
    expect(dialogBaseSource).toMatch(/\.dialog-card__header\s*\{[\s\S]*border-bottom:\s*1px solid/);
    expect(dialogBaseSource).toMatch(/\.dialog-card__header\s*\{[\s\S]*box-shadow:\s*none;/);
    expect(dialogBaseSource).toMatch(/\.dialog-card__title-text\s*\{[\s\S]*font-size:\s*24px;/);
    expect(dialogBaseSource).toMatch(/\.dialog-card__title-text\s*\{[\s\S]*white-space:\s*nowrap;/);
    expect(dialogBaseSource).toMatch(/\.dialog-card__close\.el-button\s*\{[\s\S]*border-radius:\s*50%;/);
  });

  it('maps legacy dialog attrs onto the compatibility modal shell', () => {
    const wrapper = mount(DialogBase, {
      props: {
        visible: true,
        title: 'Dialog title',
        closeOnClickModal: false,
        closeOnEsc: false,
      },
      attrs: {
        class: 'popup browser-notification',
      },
      global: {
        stubs: {
          SModal: SModalStub,
          SButton: {
            template: '<button type="button"><slot /></button>',
          },
          SIcon: true,
          STooltip: {
            template: '<span><slot /></span>',
          },
        },
      },
      slots: {
        footer: '<span>Footer</span>',
      },
    });

    const modal = wrapper.get('.s-modal-stub');
    const rootClasses = modal.attributes('data-root-class');
    const modalClasses = modal.attributes('data-modal-class');

    expect(rootClasses).toContain('dialog-wrapper__root');
    expect(modalClasses).toContain('dialog-wrapper');
    expect(modalClasses).toContain('dialog-wrapper__modal');
    expect(modalClasses).toContain('el-dialog__wrapper');
    expect(modalClasses).toContain('popup');
    expect(modalClasses).toContain('browser-notification');
    expect(modal.attributes('data-close-on-overlay-click')).toBe('false');
    expect(modal.attributes('data-close-on-esc')).toBe('false');

    expect(wrapper.get('.dialog-card').classes()).toContain('el-dialog');
    expect(wrapper.get('.dialog-card__header').classes()).toContain('el-dialog__header');
    expect(wrapper.get('.dialog-card__title-text').classes()).toContain('el-dialog__title');
    expect(wrapper.get('.dialog-card__content').classes()).toContain('el-dialog__body');
    expect(wrapper.get('.dialog-card__footer').classes()).toContain('el-dialog__footer');
    expect(wrapper.get('.el-dialog__headerbtn .el-dialog__close').exists()).toBe(true);
  });

  it('renders non-appended dialogs in place for floating widget frames', () => {
    const wrapper = mount(DialogBase, {
      props: {
        visible: true,
        appendToBody: false,
      },
      global: {
        stubs: {
          SModal: SModalStub,
          SButton: {
            template: '<button type="button"><slot /></button>',
          },
          SIcon: true,
          STooltip: {
            template: '<span><slot /></span>',
          },
        },
      },
    });

    expect(wrapper.get('.s-modal-stub').attributes('data-teleport-to')).toBe('inline');
  });

  it('can disable backdrop blur without removing the overlay or its close behavior', async () => {
    const wrapper = mount(DialogBase, {
      props: { visible: true },
      global: {
        stubs: { SModal: SModalStub, SButton: true, SIcon: true },
      },
    });
    const modal = wrapper.get('.s-modal-stub');
    expect(modal.attributes('data-overlay-class')).toBe('dialog-wrapper__overlay');

    await wrapper.setProps({ blurOverlay: false });
    expect(modal.attributes('data-overlay-class')).toBe('dialog-wrapper__overlay dialog-wrapper__overlay--unblurred');
    expect(modal.attributes('data-show')).toBe('true');
    expect(modal.attributes('data-close-on-overlay-click')).toBe('true');
    expect(dialogBaseSource).toMatch(/&--unblurred\s*\{\s*backdrop-filter:\s*none;\s*-webkit-backdrop-filter:\s*none;/);
    wrapper.unmount();
  });

  it('forwards the modal after-open event for dialog focus restoration', async () => {
    const wrapper = mount(DialogBase, {
      props: {
        visible: true,
      },
      global: {
        stubs: {
          SModal: SModalStub,
          SButton: {
            template: '<button type="button"><slot /></button>',
          },
          SIcon: true,
          STooltip: {
            template: '<span><slot /></span>',
          },
        },
      },
    });

    wrapper.getComponent(SModalStub).vm.$emit('after-open');

    expect(wrapper.emitted('after-open')).toHaveLength(1);
  });
});
