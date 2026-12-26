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

const fillRequiredNftFields = (exposed: any) => {
  exposed.tokenSymbol.value = 'NFT';
  exposed.tokenName.value = 'Collectible';
  exposed.tokenDescription.value = 'Test NFT';
  exposed.tokenSupply.value = '1';
};

beforeEach(() => {
  formatterMocks.formatStringValue.mockClear();
  formatterMocks.getCorrectSupply.mockClear();
  walletStoreMocks.nftStorage = null;
  walletStoreMocks.createNftStorageInstance.mockClear();
  walletApiMocks.registerAsset.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CreateNftToken.vue', () => {
  it('computes disabled state and formats supply', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    expect(exposed.isCreateDisabled.value).toBe(true);

    exposed.tokenContentLink.value = 'https://ipfs.io/ipfs/QmToken/nft.png';
    exposed.tokenContentIpfsParsed.value = 'QmToken/nft.png';
    exposed.tokenSymbol.value = 'NFT';
    exposed.tokenName.value = 'Collectible';
    exposed.tokenDescription.value = 'Test NFT';
    exposed.tokenSupply.value = '1';

    await flushPromises();

    expect(exposed.isCreateDisabled.value).toBe(false);
    expect(exposed.formattedTokenSupply.value).toBe('formatted-1');
  });

  it('registers NFT metadata with indivisible supply by default', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    exposed.tokenContentLink.value = 'https://ipfs.io/ipfs/QmToken/nft.png';
    exposed.tokenContentIpfsParsed.value = 'QmToken/nft.png';
    exposed.tokenSymbol.value = 'NFT';
    exposed.tokenName.value = ' Collectible ';
    exposed.tokenDescription.value = ' Test NFT ';
    exposed.tokenSupply.value = '1';
    exposed.extensibleSupply.value = true;

    await flushPromises();
    await exposed.registerAsset();

    expect(formatterMocks.getCorrectSupply).toHaveBeenCalledWith('1', 0);
    expect(walletApiMocks.registerAsset).toHaveBeenCalledWith('NFT', 'Collectible', 'correct-1', true, true, {
      content: 'QmToken/nft.png',
      description: 'Test NFT',
    });
  });

  it('registers subdomain gateway NFT image links with the CID preserved', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    stubImageFetch();

    exposed.handleInputLinkChange('https://bafybeigdyrzt.ipfs.dweb.link/logo.png');
    fillRequiredNftFields(exposed);

    await flushPromises();
    await exposed.registerAsset();

    expect(exposed.badSource.value).toBe(false);
    expect(walletApiMocks.registerAsset).toHaveBeenCalledWith('NFT', 'Collectible', 'correct-1', false, true, {
      content: 'bafybeigdyrzt/logo.png',
      description: 'Test NFT',
    });
  });

  it('rejects image links that are not supported IPFS URL formats', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    stubImageFetch();

    exposed.handleInputLinkChange('https://example.com/logo.png');
    fillRequiredNftFields(exposed);

    await flushPromises();
    await exposed.registerAsset();

    expect(exposed.badSource.value).toBe(true);
    expect(exposed.tokenContentIpfsParsed.value).toBe('');
    expect(exposed.isCreateDisabled.value).toBe(true);
    expect(walletApiMocks.registerAsset).not.toHaveBeenCalled();
  });

  it.each(['https://ipfs.io/ipfs//logo.png', 'javascript:alert(1)'])(
    'rejects fetched image links that cannot produce a supported IPFS path: %s',
    async (url) => {
      const wrapper = mountComponent();
      const exposed = (wrapper.vm as any).$?.exposed!;

      stubImageFetch();

      exposed.handleInputLinkChange(url);
      fillRequiredNftFields(exposed);

      await flushPromises();
      await exposed.registerAsset();

      expect(exposed.badSource.value).toBe(true);
      expect(exposed.contentSrcLink.value).toBe('');
      expect(exposed.tokenContentIpfsParsed.value).toBe('');
      expect(walletApiMocks.registerAsset).not.toHaveBeenCalled();
    }
  );

  it('clears previously parsed content when a replacement image link fails IPFS parsing', async () => {
    const wrapper = mountComponent();
    const exposed = (wrapper.vm as any).$?.exposed!;

    stubImageFetch();

    exposed.handleInputLinkChange('https://bafybeigdyrzt.ipfs.dweb.link/logo.png');

    await flushPromises();

    expect(exposed.badSource.value).toBe(false);
    expect(exposed.tokenContentIpfsParsed.value).toBe('bafybeigdyrzt/logo.png');

    exposed.handleInputLinkChange('https://ipfs.io/ipfs//replacement.png');
    fillRequiredNftFields(exposed);

    await flushPromises();
    await exposed.registerAsset();

    expect(exposed.badSource.value).toBe(true);
    expect(exposed.contentSrcLink.value).toBe('');
    expect(exposed.tokenContentIpfsParsed.value).toBe('');
    expect(walletApiMocks.registerAsset).not.toHaveBeenCalled();
  });

  it('keeps the latest validated image and registration path when the older check finishes last', async () => {
    const wrapper = mountComponent();
    const vm = wrapper.vm as unknown as {
      handleInputLinkChange(url: string): Promise<void>;
      contentSrcLink: string;
      tokenContentIpfsParsed: string;
      imageLoading: boolean;
      registerAsset(): Promise<void>;
    };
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
    fillRequiredNftFields(wrapper.vm.$.exposed);
    await vm.registerAsset();
    expect(walletApiMocks.registerAsset).toHaveBeenCalledWith('NFT', 'Collectible', 'correct-1', false, true, {
      content: 'current/image.png',
      description: 'Test NFT',
    });
  });

  it('withdraws cleared or failed previews even if an image body arrives', async () => {
    const vm = mountComponent().vm as unknown as {
      handleInputLinkChange(url: string): void;
      clear(): void;
      contentSrcLink: string;
      tokenContentIpfsParsed: string;
      badSource: boolean;
    };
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
    const vm = mountComponent().vm as unknown as {
      tokenContentLink: string;
      tokenContentIpfsParsed: string;
      tokenSymbol: string;
      tokenName: string;
      tokenDescription: string;
      tokenSupply: string;
      registerAsset(): Promise<void>;
    };
    Object.assign(vm, {
      tokenContentLink: 'https://example.test/ipfs/current/image.png',
      tokenContentIpfsParsed: 'current/image.png',
      tokenSymbol: 'NFT',
      tokenName: 'Name',
      tokenDescription: 'Image',
      tokenSupply: '1.25',
    });
    await vm.registerAsset();
    expect(walletApiMocks.registerAsset).not.toHaveBeenCalled();
  });
});
