import { computed, getCurrentScope, onScopeDispose, ref } from 'vue';

import { useWalletStore } from '@/stores/wallet';
import { toIpfsGatewayUrl } from '@/utils/ipfs';

import { IMAGE_MIME_TYPES } from '../util/image';
import { IpfsStorage } from '../util/ipfsStorage';

import type { NFTStorage } from 'nft.storage';

/** Manage one current NFT preview and its registration path for either creation form. */
export function useNftContent() {
  const wallet = useWalletStore();
  const uploader = ref<{ resetFileInput?: () => void }>();
  const imageLoading = ref(false);
  const fileExceedsLimit = ref(false);
  const badSource = ref(false);
  const contentSrcLink = ref('');
  const tokenContentIpfsParsed = ref('');
  const tokenContentLink = ref('');
  const file = ref<File | null>(null);
  const hasContent = computed(
    () =>
      !imageLoading.value &&
      !badSource.value &&
      !fileExceedsLimit.value &&
      !!(file.value || (tokenContentLink.value.trim() && tokenContentIpfsParsed.value))
  );
  let pending: AbortController | undefined;

  /** A pending URL, blob or file read must never overwrite its successor. */
  function clear(): void {
    pending?.abort();
    pending = undefined;
    imageLoading.value = false;
    badSource.value = false;
    fileExceedsLimit.value = false;
    file.value = null;
    tokenContentLink.value = '';
    tokenContentIpfsParsed.value = '';
    contentSrcLink.value = '';
  }
  if (getCurrentScope()) onScopeDispose(clear);

  /** Clear the previous selection before showing the uploader's size warning. */
  function showLimit(): void {
    clear();
    fileExceedsLimit.value = true;
  }
  /** Dismiss the size warning without discarding an unchanged selection. */
  function hideLimit(): void {
    fileExceedsLimit.value = false;
  }

  /** Decode a local image without retaining the path of a previous link. */
  async function upload(image: File): Promise<void> {
    clear();
    const request = (pending = new AbortController());
    imageLoading.value = true;
    try {
      const preview = await IpfsStorage.fileToBase64(image);
      if (request.signal.aborted) return;
      contentSrcLink.value = preview;
      file.value = image;
    } catch {
      if (request.signal.aborted) return;
      badSource.value = true;
      uploader.value?.resetFileInput?.();
    } finally {
      if (!request.signal.aborted) imageLoading.value = false;
    }
  }

  /** Resolve a supported IPFS link and publish its path only after a successful image response. */
  async function handleInputLinkChange(input: string): Promise<void> {
    clear();
    uploader.value?.resetFileInput?.();
    tokenContentLink.value = input;
    const link = input.trim();
    if (!link) return;
    const request = (pending = new AbortController());
    imageLoading.value = true;
    try {
      const path = IpfsStorage.getIpfsPath(link);
      const url = toIpfsGatewayUrl(link);
      if (!path || !url || !/^https?:/i.test(url)) {
        badSource.value = true;
        return;
      }
      const response = await fetch(url, { signal: request.signal });
      if (request.signal.aborted) return;
      const image = response.ok ? await response.blob() : null;
      if (request.signal.aborted) return;
      if (!image?.size || !Object.values(IMAGE_MIME_TYPES).includes(image.type)) {
        badSource.value = true;
        return;
      }
      contentSrcLink.value = url;
      tokenContentIpfsParsed.value = path;
    } catch {
      if (!request.signal.aborted) badSource.value = true;
    } finally {
      if (!request.signal.aborted) imageLoading.value = false;
    }
  }

  /** Upload the selected file once per attempt. Never fall back to a path from another upload. */
  async function resolveContentPath(description: string, assertCurrent?: () => void): Promise<string> {
    const image = file.value;
    if (!image) return tokenContentIpfsParsed.value.trim();
    const buffer = await IpfsStorage.fileToBuffer(image);
    const { File: StorageFile } = await import('nft.storage');
    assertCurrent?.();
    if (!wallet.nftStorage) await wallet.createNftStorageInstance();
    assertCurrent?.();
    if (!buffer || !wallet.nftStorage) throw new Error('IPFS Token issue');
    const metadata = await (wallet.nftStorage as NFTStorage).store({
      name: image.name,
      description,
      image: new StorageFile([buffer], image.name, { type: image.type }),
    });
    return IpfsStorage.getIpfsPath(metadata.embed().image.href);
  }

  return {
    uploader,
    imageLoading,
    fileExceedsLimit,
    badSource,
    contentSrcLink,
    tokenContentIpfsParsed,
    tokenContentLink,
    file,
    hasContent,
    upload,
    showLimit,
    hideLimit,
    handleInputLinkChange,
    clear,
    resolveContentPath,
  };
}
