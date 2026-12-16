# Recovery-dependent balances and estimates

The Points page lists activity descriptions and links before connecting a wallet and while
account history is unavailable. The directory uses the local category definitions. Personal
scores, levels and progress appear only after the configured indexer verifies account data.

The frontend requires a fresh `indexerCapabilities` response before reading points,
referral rewards, burn claims, TONSWAP allocations or Get TS campaign estimates.
`statsReady`, `historyReady`, `currentViewsReady`, and worker health cannot authorize
these calculations. The backend must explicitly report `entitlementsReady: true`.
Currently all backend modes report false while complete-history certification is
absent. This frontend change therefore shows the existing localized “Statistics
unavailable” state for those surfaces.

`src/indexer/queries/capabilities.ts` validates schema version, chain identity,
policy identity, field types, and a nonzero indexed block hash. Recovered mainnet
requires `full-recovery`, the reviewed policy
`0x1f4e11427a9c0a61a4868af40c9e0bdf263bb44a9ee59886a537c52164f3cdbb`, and an
indexed height at least 28,194,043. A legacy response can only be admitted for a
different genesis matching the already connected chain. Unknown connection
identity defaults to mainnet restrictions. Missing old schemas fail closed on
testnet too; compatibility requires an explicit affirmative capability response.
A frontend policy pin is a necessary identity check, not a certificate of complete
history or a claim that the present indexer is fully recovered.

The explorer captures its exact client and configured endpoint. Admission and
protected reads use `network-only` and uncached JSON POST, never partial GraphQL data, stale urql cache,
or a retry that changes transport. Endpoint/client changes invalidate the session. Explicit JSON content negotiation keeps
an older schema's GraphQL error unavailable without turning it into an HTTP validation error.
Multi-query page refreshes recheck admission before publishing results; V2 wallet
balance changes recheck before scoring cached metadata. Previous claims, totals,
reservation previews and sidebar summaries are withdrawn on failure. On recovered
mainnet, raw historical calls, local optimistic burns and legacy hints cannot
substitute for mapped ownership. V1 points remain unavailable for recovery owners
because the old formula has no certified recovery mapping.

The Burn page also shows finalized public XOR burn events, including the
TONSWAP-marked subset. Its `publicBurnActivity` query returns event counts and
exact natural XOR amounts for the displayed inclusive block range. A usable
response requires the configured endpoint’s mainnet identity, Stats and history
readiness, and a recent covered block matching the indexer cursor. Missing or
expired observations display an unavailable state. These aggregate amounts
supply the public activity table only. Wallet claim history, allocation totals
and rate estimates retain their entitlement checks.

The Burn page also reads `publicTonswapCampaignActivity` independently of the
live query. The historical table starts at the TONSWAP campaign’s first block,
27,720,478, and labels its own inclusive final block. Its counts and exact XOR
totals include the marked subset for that interval. An older finalized timestamp
is valid for this table. The response must come from the configured mainnet
Stats endpoint and end at or before both the indexed head and the recovery
checkpoint. An absent historical field leaves the separate live table usable.
Reward estimates and personal claims continue to require entitlement admission.

TONSWAP HTTP reads capture one configured endpoint. Every snapshot page must match
the approved policy and finalized anchor 28,194,043 /
`0xe7c02d6f6990bc6c0f6356833db98ccdf3ed07fb628631e45236935470774e7c`.
Each burn needs its block/event receipt identity, original account, claim owner,
claim status and matching policy. Pagination cannot change recovery identity.
The query checks capability and current endpoint again before publishing. The
allocator retains extinguished burns in the historical rate curve while excluding
their entitlement, and account views use the mapped owner.

Ordinary on-chain burn submission remains available when display statistics are
absent. The burn dialogs hide unavailable reward estimates; they do not invent
zero allocations. Wallet balances, network fees, recipient validation and signing
checks remain part of the existing transaction flow. Get XOR-only conversion
quotes do not depend on campaign entitlements.

Network trading statistics remain separate. A null account count (or explicit
`accountCountAvailable: false`) renders as unavailable and propagates through the
account-count comparison; volume, transactions and other numeric fields retain
their existing behavior. The client keeps the older stats query compatible by
using the backend's nullable `accounts` field rather than requiring a new field.

Tests use explicit hypothetical affirmative legacy/full-recovery fixtures only to
exercise allowed paths. They do not certify the current backend. Negative tests
cover unknown/malformed/denied capabilities, stale clients, changed endpoints,
revocation during reads, missing/mismatched receipts, blocked raw/RPC/local/cache
fallbacks, stale display withdrawal, and ordinary burn submission without an
estimate. No test calls external services.


Network Statistics totals use the same disjoint calendar intervals and finalized
block coverage as Volume and Fees. If the indexer cannot establish the full
selected period, the affected cards display “Statistics unavailable”. A
reported count of zero remains visible. Each comparison requires a usable
observation in both periods. Active accounts come from the indexer's exact
unique-account query. The current indexer cannot certify that count independently, so the card also requires transaction coverage for the same period.

Explore Tokens, Pools and Order Books read the selected asset list in disjoint groups of at most 100 IDs. The client follows each group's complete pagination before combining the results for the table's existing sort and pagination. It retries a temporarily unreconciled core view at the configured endpoint. Token statistics appear once the indexer has supplied the rows.

### Current market quotes

Explore uses the indexer's nullable exact current asset and pool USD prices and native order-book last prices. A decimal zero is a sourced value. A missing price leaves the quoted price and its dependent figures unavailable. The pool total uses the indexer's valuation of both reserves. A token's raw reserves use that token's chain precision. Native amounts and reported volume remain independently visible.

The wallet replaces its price map with each complete exact stream projection, including removal of assets that have lost their qualified pricing route. Older indexers can still supply positive compatibility prices. Their zero sentinel cannot establish a quote.
