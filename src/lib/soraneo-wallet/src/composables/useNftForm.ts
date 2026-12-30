import { computed, ref } from 'vue';

import { FPNumber } from '@/lib/substrate/sdk';
import { MaxTotalSupply } from '@/lib/substrate/sdk/assets/consts';

import { parseTokenSupply } from '../util/assetAmount';

import { useNftContent } from './useNftContent';

/**
 * Own the editable NFT fields for one wallet or dashboard form. Include the draft
 * in submission checks and let the caller choose when to normalize and register.
 */
export function useNftForm(getCorrectSupply: (value: string, decimals: number) => string) {
  const { hasContent, resolveContentPath, ...content } = useNftContent();
  const tokenSymbol = ref('');
  const tokenName = ref('');
  const tokenDescription = ref('');
  const tokenSupply = ref('');
  const extensibleSupply = ref(false);
  const divisible = ref(false);
  const decimals = computed(() => (divisible.value ? FPNumber.DEFAULT_PRECISION : 0));
  const supply = computed(() => parseTokenSupply(tokenSupply.value, decimals.value));
  const isCreateDisabled = computed(
    () =>
      !(
        hasContent.value &&
        tokenSymbol.value.trim() &&
        tokenName.value.trim() &&
        tokenDescription.value.trim() &&
        supply.value
      )
  );
  const draft = computed(() => [
    tokenSymbol.value,
    tokenName.value,
    tokenSupply.value,
    extensibleSupply.value,
    divisible.value,
    tokenDescription.value,
    content.tokenContentLink.value,
    content.tokenContentIpfsParsed.value,
    content.file.value,
  ]);

  /** Switching back to indivisible units discards fractional supply. */
  function handleChangeDivisible(value: boolean): void {
    if (!value && tokenSupply.value) tokenSupply.value = getCorrectSupply(tokenSupply.value, 0);
  }

  /** Restrict description keypresses to characters supported by the chain. */
  function handleTextAreaInput(event: KeyboardEvent): boolean | void {
    if (/^[A-Za-z0-9 _',.#]+$/.test(event.key)) return true;
    event.preventDefault();
  }

  const fields = {
    ...content,
    tokenSymbol,
    tokenName,
    tokenDescription,
    tokenSupply,
    extensibleSupply,
    divisible,
    decimals,
    handleChangeDivisible,
    handleTextAreaInput,
    tokenSymbolMask: 'AAAAAAA',
    tokenNameMask: { mask: 'Z*', tokens: { Z: { pattern: /[0-9a-zA-Z ]/ } } },
    maxTotalSupply: MaxTotalSupply,
    delimiters: FPNumber.DELIMITERS_CONFIG,
    FILE_SIZE_LIMIT: 100,
  };

  return { fields, draft, supply, isCreateDisabled, hasContent, resolveContentPath };
}
