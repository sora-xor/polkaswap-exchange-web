# Fiat reference rates

Both the exchange and embedded wallet use `src/services/currency/rates.ts`
for daily DAI-relative fiat reference rates. The static IPFS application fetches
[the currency-api DAI snapshot](https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/dai.min.json)
from jsDelivr with CORS enabled. These are daily indicative conversions for
fiat displays, not live execution quotes. DAI/USD is the published rate; it is
not assumed to equal one. SORA prices and swap quotes retain their existing
indexer and chain sources.

The previous direct CoinGecko request intermittently returned HTTP 429 without
`Access-Control-Allow-Origin`, causing browser CORS failures. On 2026-09-15 the
replacement served HTTP 200 with `Access-Control-Allow-Origin: *` and covered
all 49 selectable currencies other than chain-local XOR, including VEF, XAG,
and XAU. There is no credential, proxy, new server runtime, or dependency.

## Display currency

Settings, the wallet and the amount formatter use the lowercase codes in
`src/lib/soraneo-wallet/src/types/currency.ts`. Each picker row has a unique
code that also identifies its rate. The wallet accepts older uppercase choices
on load and defaults to `dai` for unknown codes. DAI and USD both use `$`.
XOR uses the inverse of its token price.

Changing the display currency recalculates the fiat balance and the fiat value
of a draft from its token amount. This also applies when the fiat field has
focus. Only editing the field converts a new fiat amount back into tokens.

## Refresh and failure behavior

- The wallet checks the stored snapshot every 15 seconds and refreshes rates
  for both the wallet and the exchange after 15 minutes. A subscription parses
  an unchanged valid snapshot once and still checks both ages on each tick.
  It publishes changes to values or timestamps, including corrections from
  another tab. Concurrent refreshes share one request. Detached subscriptions
  ignore both successful and failed replies.
- The shared `fetchBoundedJson` reader in `src/services/fetchBoundedJson.ts`
  takes a caller-selected URL, a static source label, a byte limit and a
  deadline. Callers validate the returned JSON. The fiat feed allows 256 KiB,
  including when the response is compressed, and ten seconds through the last
  chunk. Requests omit credentials and referrer information and reject
  redirects. Failed requests retain the one-minute retry backoff.
- Each refresh revalidates the browser cache: the provider's `@latest` URL can
  advertise a seven-day browser TTL. CDN freshness is checked separately through
  the payload's UTC date; snapshots more than three calendar days old or dated
  in the future are rejected.
- Both the feed and saved snapshots require a positive finite USD conversion.
  Only positive finite rates with three lowercase letters are copied. DAI
  must equal one. Legacy caches without publication metadata may omit DAI,
  which the wallet supplies at one. Saved strings longer than 262,144 code
  units are ignored before parsing. No token-amount arithmetic is performed here.
- A failed refresh can reuse cached rates fetched within three days. It keeps
  their original fetch timestamp and provider publication timestamp rather than
  marking stale values as refreshed. Both age limits must pass, so a recently
  fetched snapshot cannot outlive the provider's publication-age limit. Legacy
  caches without source metadata retain the fetch-age bound. Both ages
  are checked again when the request fails, including across UTC midnight.
  A cache outside this bound follows the existing DAI-only display fallback.

## Verification

`tests/unit/components/App/Settings/SelectCurrencyDialog.spec.ts` clicks the
real picker rows and checks the saved choice, symbol and converted amount
against fixed rates. Only the selected row has a filled dot and
`aria-checked="true"`. Filtering out that row hides the dot until the row
returns. `TokenInput.spec.ts` checks draft preservation.

`tests/unit/services/currency/rates.spec.ts` covers payload validation, real
DAI-relative values, concurrency, HTTP failure/backoff, timeout, and recovery.
`tests/unit/lib/soraneo-wallet/services/currency.spec.ts` covers polling, cache
age and fallback behavior. The IPFS browser
checker treats CoinGecko CORS and request failures as errors; they are no longer
exempted from release validation.

Source and delivery documentation:
[currency-api](https://github.com/fawazahmed0/exchange-api),
[publishing script](https://github.com/fawazahmed0/exchange-api/blob/main/currscript.js),
[jsDelivr caching](https://github.com/jsdelivr/jsdelivr#caching).
