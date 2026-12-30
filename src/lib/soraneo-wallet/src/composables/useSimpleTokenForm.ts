import { computed, ref } from 'vue';

import { FPNumber } from '@/lib/substrate/sdk';
import { MaxTotalSupply } from '@/lib/substrate/sdk/assets/consts';

import { parseTokenSupply } from '../util/assetAmount';

/** Track the raw draft for submission checks. Each caller chooses when to normalize the supply. */
export function useSimpleTokenForm() {
  const tokenSymbol = ref('');
  const tokenName = ref('');
  const tokenSupply = ref('');
  const extensibleSupply = ref(false);
  const decimals = FPNumber.DEFAULT_PRECISION;
  const supply = computed(() => parseTokenSupply(tokenSupply.value, decimals));
  const isCreateDisabled = computed(() => !(tokenSymbol.value.trim() && tokenName.value.trim() && supply.value));
  const draft = computed(() => [tokenSymbol.value, tokenName.value, tokenSupply.value, extensibleSupply.value]);

  const fields = {
    tokenSymbol,
    tokenName,
    tokenSupply,
    extensibleSupply,
    decimals,
    delimiters: FPNumber.DELIMITERS_CONFIG,
    maxTotalSupply: MaxTotalSupply,
    tokenSymbolMask: 'AAAAAAA',
    tokenNameMask: { mask: 'Z*', tokens: { Z: { pattern: /[0-9a-zA-Z ]/ } } },
  };

  return { fields, draft, supply, isCreateDisabled };
}
