import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { useNftContent } from '@/lib/soraneo-wallet/src/composables/useNftContent';
import { IpfsStorage } from '@/lib/soraneo-wallet/src/util/ipfsStorage';

const store = vi.hoisted(() => vi.fn());
vi.mock('@/stores/wallet', () => ({ useWalletStore: () => ({ nftStorage: { store } }) }));
vi.mock('nft.storage', () => ({ File }));

const image = new File(['image'], 'a.png', { type: 'image/png' });
const path = 'current/photo.png';
const link = 'https://example.test/ipfs/' + path;

describe('NFT image selection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    store.mockReset();
  });
  it('keeps the latest link when an older file finishes loading and rejects stale size-limit previews', async () => {
    const vm = useNftContent();
    const read = Promise.withResolvers<string>();
    vi.spyOn(IpfsStorage, 'fileToBase64').mockReturnValueOnce(read.promise);
    const upload = vm.upload(image);
    expect(vm.hasContent.value).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => image }));
    await vm.handleInputLinkChange(link);
    read.resolve('old preview');
    await upload;
    expect(vm.file.value).toBeNull();
    expect(vm.contentSrcLink.value).toBe(link);
    expect(await vm.resolveContentPath('image')).toBe(path);
    vm.showLimit();
    expect(vm.fileExceedsLimit.value).toBe(true);
    expect(vm.hasContent.value).toBe(false);
    vm.hideLimit();
    expect(vm.fileExceedsLimit.value).toBe(false);
    expect(vm.tokenContentIpfsParsed.value).toBe('');
  });

  it('does not reuse the previous image on failed file or storage reads', async () => {
    const vm = useNftContent();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => image }));
    await vm.handleInputLinkChange(link);
    vi.spyOn(IpfsStorage, 'fileToBase64').mockRejectedValueOnce(new Error('read')).mockResolvedValue('preview');
    await vm.upload(image);
    expect(vm.hasContent.value).toBe(false);
    expect(vm.imageLoading.value).toBe(false);
    expect(vm.badSource.value).toBe(true);
    expect(vm.tokenContentIpfsParsed.value).toBe('');
    await vm.upload(image);
    expect(vm.hasContent.value).toBe(true);
    vi.spyOn(IpfsStorage, 'fileToBuffer').mockResolvedValue(new ArrayBuffer(1));
    store
      .mockRejectedValueOnce(new Error('failed storage'))
      .mockResolvedValueOnce({ embed: () => ({ image: { href: 'ipfs://new/image.png' } }) });
    await expect(vm.resolveContentPath('description')).rejects.toThrow('failed storage');
    expect(vm.tokenContentIpfsParsed.value).toBe('');
    expect(await vm.resolveContentPath('description')).toBe('new/image.png');
  });

  it('cancels a pending image body when the owner is disposed', async () => {
    const scope = effectScope();
    const vm = scope.run(useNftContent)!;
    const body = Promise.withResolvers<Blob>();
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: () => body.promise });
    vi.stubGlobal('fetch', fetch);
    const active = vm.handleInputLinkChange(link);
    await Promise.resolve();
    expect(vm.imageLoading.value).toBe(true);
    expect(vm.hasContent.value).toBe(false);
    scope.stop();
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    body.resolve(image);
    await active;
    expect(vm.tokenContentIpfsParsed.value).toBe('');
    expect(vm.imageLoading.value).toBe(false);
  });
});
