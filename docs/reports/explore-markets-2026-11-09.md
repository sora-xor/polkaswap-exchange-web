# Explore market data on 9 November 2026

The previous site first loaded 14 built-in assets and then sent a 273-ID whitelist to an API that accepts at most 100 IDs per filter. Pools and Order Books went empty after that refresh. Tokens kept the wallet price and showed zeros for missing market statistics. [Previous public browser results](explore-markets-2026-11-09/previous-public-markets.json)

The new client deduplicates and sorts each selection, loads every page of each disjoint batch, then applies the table’s existing sort and pagination to the complete result. A rejected or stalled page invalidates the batch. A temporary core refresh retries against the current indexer endpoint. The token table now waits for actual market statistics.

| Public table | Selected assets | API rows across all pages | Visible first-page rows |
| --- | ---: | ---: | ---: |
| Tokens | 273 | 108 | 10 |
| Pools | 273 | 191 | 10 |
| Books | 273 | 18 | 10 |

The browser compared all requested IDs with the intersection of the shipped whitelist and the current asset update, matched the displayed rows to successful API responses and checked the mounted routes. The release sample returned positive USD quotes for 17 of 108 tokens. Pi returned zero for the remaining quotes. Its price-discovery policy requires at least $100 of anchored liquidity and formats USD to eight decimals, so zero in that feed does not establish a token’s economic value. The corresponding pre-switch candidate also passed. [Candidate product readback](explore-markets-2026-11-09/candidate-browser.json) · [Public product readback](explore-markets-2026-11-09/live-browser.json)

The separate read-only wallet sample matched XOR, VAL, PSWAP and KUSD spot prices across asset records and the latest price stream. XOR/KUSD pool reserves and three hourly pool observations were returned. The owner-filtered wallet query returned four records and two sampled transaction IDs matched the recorded block hashes and extrinsics on the mainnet RPC. Only public chain observations were read. [Wallet and market sample](explore-markets-2026-11-09/wallet-market-sample.json)

The verified 24-hour Stats window displayed 53 transactions and 14 active accounts. The public Burn page matched 1 direct burn event totalling 10 XOR from block 28,194,044 through 28,298,229. The Points directory displayed 13 activities and its Wallet link and connection dialog worked.

| Network | Previous CIDv1 | New CIDv1 |
| --- | --- | --- |
| Production | `bafybeibkodbx4s6xw4gycg2lrbwuyprz2tabjocdlun3tyxfzwtjqlz5wa` | `bafybeiakyout2ldrsdixne5pquxa3jwvqf7mbhmcscwogqxsqa6txosasa` |
| Testnet | `bafybeiaftve34ibfujzia4coyyo42hzmxjxto4zfiyimkzr45crwjh3gym` | `bafybeien34ub5ohaa2ks7h4mhnqdmxdrdnnv77wxukrdjyqvmsdk56lmpa` |

Separate production and testnet CARs were imported and pinned on the dedicated OVH origin. All 45 recursive pins passed integrity verification. All 36 selected origin bodies, the public root, entry assets, 374 sequentially warmed Swap assets and all 930 production files matched the built bytes. Bunny was saved, read back and purged. All nine official WebKit routes passed on candidate and public, and Tokens, Pools and Books passed separate browser product checks. Earlier attempts are retained, including transient cancelled requests and an origin connection that closed before a response. A public asset audit encountered a 502 on one icon. The local CID, raw origin, origin path and public body were verified, then the complete public audit was rerun. [Production receipts](explore-markets-2026-11-09/publication.json)

The exact source is `/private/tmp/ps-explore-data-release-20261109`, based on the full prior production release `/private/tmp/ps-data-integrity-20261109`. The verified patch includes the browser-compatible Bots receipt test fixture. The full unit run passed 11,089 tests in 1,100 suites. The shared-checkout targeted run passed 35 tests, and 13 translation checks passed. [Source patch](explore-markets-2026-11-09/frontend.patch.gz) · [Source inventory](explore-markets-2026-11-09/source.json) · [Regression results](explore-markets-2026-11-09/tests.json)

To roll back, restore the previous production CID and the same origin Host header, read the configuration back, purge, then verify the root, assets and mounted routes. The previous frontend has the oversized-filter defect. The Kasumi service can continue using its existing database.
