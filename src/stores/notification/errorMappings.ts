import { ref } from 'vue';

export interface ErrorMapping {
  pattern: string;
  translationKey: string;
}

const DEFAULT_ERROR_KEY = 'unknownErrorText';

/** Create fresh mappings for each Pinia store. The wallet plugin permits an intentionally empty key. */
export function useErrorMappings(scope: 'app' | 'wallet') {
  const defaultErrorTranslationKey = ref(DEFAULT_ERROR_KEY);
  const errorMappings = ref<ErrorMapping[]>([
    { pattern: 'Invalid decoded address', translationKey: 'walletSend.errorAddress' },
    { pattern: 'Invalid bip39 mnemonic specified', translationKey: 'desktop.errorMessages.mnemonic' },
    { pattern: 'Unable to decode using the supplied passphrase', translationKey: 'desktop.errorMessages.password' },
    { pattern: 'is not allowed to interact with this extension', translationKey: 'polkadotjs.noSigner' },
  ]);

  /** Set the fallback used when neither a translation nor a pattern matches. */
  function setDefaultErrorTranslationKey(key: string) {
    defaultErrorTranslationKey.value = scope === 'app' ? key || DEFAULT_ERROR_KEY : key;
  }

  /** Keep the first registration of each pattern. */
  function registerErrorMapping(mapping: ErrorMapping) {
    if (!errorMappings.value.some((item) => item.pattern === mapping.pattern)) {
      errorMappings.value = [...errorMappings.value, mapping];
    }
  }

  /** Copy the caller's list so subsequent array edits stay local. */
  function replaceErrorMappings(mappings: ErrorMapping[]) {
    errorMappings.value = [...mappings];
  }

  /** Match patterns in registration order. */
  function resolveErrorMapping(message?: string): ErrorMapping | undefined {
    if (message == null || (!message && scope === 'app')) return undefined;
    return errorMappings.value.find((item) => message.includes(item.pattern));
  }

  return {
    defaultErrorTranslationKey,
    errorMappings,
    setDefaultErrorTranslationKey,
    registerErrorMapping,
    replaceErrorMappings,
    resolveErrorMapping,
  };
}
