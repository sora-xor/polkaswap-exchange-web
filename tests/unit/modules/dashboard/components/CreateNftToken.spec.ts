import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const formatterMocks = vi.hoisted(() => ({
  formatStringValue: vi.fn((value: string) => `formatted-${value}`),
  getCorrectSupply: vi.fn((value: string) => `correct-${value}`),
}));

const walletStoreMocks = vi.hoisted(() => ({
  nftStorage: null,
  createNftStorageInstance: vi.fn(async () => undefined),
}));

const walletApiMocks = vi.hoisted(() => ({
  registerAsset: vi.fn(async () => undefined),
}));

vi.mock('@/composables/useTranslation', () => ({
  __esModule: true,
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('@/composables/useNumberFormatter', () => ({
  __esModule: true,
  useNumberFormatter: () => formatterMocks,
}));

vi.mock('@/stores/wallet', () => ({
  useWalletStore: () => walletStoreMocks,
}));

vi.mock('@/lib/soraneo-wallet/src/api', () => ({
  api: {
    assets: {
      register: walletApiMocks.registerAsset,
    },
  },
}));

vi.mock('@/lib/soraneo-wallet/src/components/FileUploader.vue', () => ({
  default: {
    name: 'FileUploader',
    template: '<div class="file-uploader"><slot /></div>',
  },
}));

import CreateNftToken from '@/modules/dashboard/components/CreateNftToken.vue';

const mountComponent = () =>
  mount(CreateNftToken, {
    global: {
      stubs: {
        's-input': {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            '<div class="s-input"><input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" /><slot name="suffix" /></div>',
        },
        's-float-input': {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            '<input class="s-float-input" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
        's-switch': {
          props: ['modelValue'],
          emits: ['update:modelValue', 'change'],
          template:
            '<input type="checkbox" class="s-switch" :checked="modelValue" @change="$emit(\'update:modelValue\', $event.target.checked); $emit(\'change\', $event.target.checked)" />',
        },
        's-tooltip': {
          template: '<span><slot /></span>',
        },
        's-icon': {
          template: '<i />',
        },
        's-button': {
          template: '<button><slot /></button>',
        },
      },
      directives: {
        loading: () => undefined,
        maska: () => undefined,
      },
    },
  });

const stubImageFetch = () => {
  const fetchMock = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) }));

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
};

const requiredFields = {
  tokenSymbol: 'NFT',
  tokenName: 'Collectible',
  tokenDescription: 'Test NFT',
  tokenSupply: '1',
};
const imageFields = {
  tokenContentLink: 'https://example.test/ipfs/QmToken/nft.png',
  tokenContentIpfsParsed: 'QmToken/nft.png',
};

beforeEach(() => {
  vi.clearAllMocks();
  walletStoreMocks.nftStorage = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CreateNftToken.vue', () => {
  it('computes disabled state and formats supply', () => {
    const { vm } = mountComponent();
    expect(vm.isCreateDisabled).toBe(true);
    Object.assign(vm, requiredFields, imageFields);
    expect(vm.isCreateDisabled).toBe(false);
    expect(vm.formattedTokenSupply).toBe('formatted-1');
  });

  it('keeps the draft in sync with divisibility and resets the content and fields together', async () => {
    const wrapper = mountComponent();
    const { vm } = wrapper;
    Object.assign(vm, requiredFields, imageFields, { tokenSupply: '1.25' });
    expect(vm.isCreateDisabled).toBe(true);
    const [, divisible] = wrapper.findAll('input.s-switch');
    await divisible.setValue(true);
    expect(vm.decimals).toBe(18);
    expect(vm.isCreateDisabled).toBe(false);
    expect(vm.draft).toEqual([
      'NFT',
      'Collectible',
      '1.25',
      false,
      true,
      'Test NFT',
      imageFields.tokenContentLink,
      imageFields.tokenContentIpfsParsed,
      null,
    ]);
    await divisible.setValue(false);
    expect(formatterMocks.getCorrectSupply).toHaveBeenCalledExactlyOnceWith('1.25', 0);
    expect(vm.decimals).toBe(0);
    vm.resetForm();
    expect(vm.draft).toEqual(['', '', '', false, false, '', '', '', null]);
    expect(vm.buttonTitle).toBe('createToken.provideContent');
  });

  it('accepts description punctuation and prevents unsupported keypresses', () => {
    const { vm } = mountComponent();
    const accepted = new KeyboardEvent('keypress', { key: '#', cancelable: true });
    const rejected = new KeyboardEvent('keypress', { key: '<', cancelable: true });
    vm.handleTextAreaInput(accepted);
    vm.handleTextAreaInput(rejected);
    expect(accepted.defaultPrevented).toBe(false);
    expect(rejected.defaultPrevented).toBe(true);
  });

  it('registers NFT metadata with indivisible supply by default', async () => {
    const { vm } = mountComponent();
    Object.assign(vm, requiredFields, imageFields, {
      tokenName: ' Collectible ',
      tokenDescription: ' Test NFT ',
      extensibleSupply: true,
    });
    await vm.registerAsset();

    expect(formatterMocks.getCorrectSupply).toHaveBeenCalledWith('1', 0);
    expect(walletApiMocks.registerAsset).toHaveBeenCalledWith('NFT', 'Collectible', 'correct-1', true, true, {
      content: 'QmToken/nft.png',
      description: 'Test NFT',
    });
  });

  it('registers subdomain gateway NFT image links with the CID preserved', async () => {
    const { vm } = mountComponent();
    stubImageFetch();
    Object.assign(vm, requiredFields);
    await vm.handleInputLinkChange('https://bafybeigdyrzt.ipfs.example.test/logo.png');
    await vm.registerAsset();

    expect(vm.badSource).toBe(false);
    expect(walletApiMocks.registerAsset).toHaveBeenCalledWith('NFT', 'Collectible', 'correct-1', false, true, {
      content: 'bafybeigdyrzt/logo.png',
      description: 'Test NFT',
    });
  });

  it.each(['https://example.com/logo.png', 'https://example.test/ipfs//logo.png', 'javascript:alert(1)'])(
    'rejects image links that cannot produce a supported IPFS path %s',
    async (url) => {
      const { vm } = mountComponent();
      stubImageFetch();
      Object.assign(vm, requiredFields);
      await vm.handleInputLinkChange(url);
      await vm.registerAsset();
      expect(vm.badSource).toBe(true);
      expect(vm.contentSrcLink).toBe('');
      expect(vm.tokenContentIpfsParsed).toBe('');
      expect(vm.isCreateDisabled).toBe(true);
      expect(walletApiMocks.registerAsset).not.toHaveBeenCalled();
    }
  );

  it('clears previously parsed content when a replacement image link fails IPFS parsing', async () => {
    const { vm } = mountComponent();
    stubImageFetch();
    await vm.handleInputLinkChange('https://bafybeigdyrzt.ipfs.example.test/logo.png');
    expect(vm.badSource).toBe(false);
    expect(vm.tokenContentIpfsParsed).toBe('bafybeigdyrzt/logo.png');

    Object.assign(vm, requiredFields);
    await vm.handleInputLinkChange('https://example.test/ipfs//replacement.png');
    await vm.registerAsset();

    expect(vm.badSource).toBe(true);
    expect(vm.contentSrcLink).toBe('');
    expect(vm.tokenContentIpfsParsed).toBe('');
    expect(walletApiMocks.registerAsset).not.toHaveBeenCalled();
  });

  it('keeps the latest validated image and registration path when the older check finishes last', async () => {
    const { vm } = mountComponent();
    const response = () => ({ ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) });
    const old = Promise.withResolvers<ReturnType<typeof response>>();
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(response()));
    const previous = vm.handleInputLinkChange('https://example.test/ipfs/old/image.png');
    await vm.handleInputLinkChange('https://example.test/ipfs/current/image.png');
    old.resolve(response());
    await previous;
    expect(vm.imageLoading).toBe(false);
    expect(vm.contentSrcLink).toBe('https://example.test/ipfs/current/image.png');
    expect(vm.tokenContentIpfsParsed).toBe('current/image.png');
    Object.assign(vm, requiredFields);
    await vm.registerAsset();
    expect(walletApiMocks.registerAsset).toHaveBeenCalledWith('NFT', 'Collectible', 'correct-1', false, true, {
      content: 'current/image.png',
      description: 'Test NFT',
    });
  });

  it('withdraws cleared or failed previews even if an image body arrives', async () => {
    const { vm } = mountComponent();
    const request = Promise.withResolvers<Response>();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockReturnValueOnce(request.promise)
        .mockResolvedValueOnce(new Response(new Blob(['png'], { type: 'image/png' }), { status: 404 }))
    );
    vm.handleInputLinkChange('https://example.test/ipfs/old/image.png');
    vm.clear();
    request.resolve(new Response(new Blob(['png'], { type: 'image/png' })));
    await flushPromises();
    expect(vm.contentSrcLink).toBe('');
    expect(vm.tokenContentIpfsParsed).toBe('');
    vm.handleInputLinkChange('https://example.test/ipfs/failure/image.png');
    await flushPromises();
    expect(vm.badSource).toBe(true);
    expect(vm.tokenContentIpfsParsed).toBe('');
  });

  it('cannot submit a fractional supply for an indivisible NFT', async () => {
    const { vm } = mountComponent();
    Object.assign(vm, requiredFields, imageFields, { tokenSupply: '1.25' });
    await vm.registerAsset();
    expect(walletApiMocks.registerAsset).not.toHaveBeenCalled();
  });
});
