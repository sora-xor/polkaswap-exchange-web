# SORA Nexus burn recovery

Burn statistics consume canonical indexer receipts identified by block hash and event index.
Historical `address` records the actual burner; `claimOwner` identifies the replacement
owner of recovered entitlements. Account queries, TS allocations, SS statistics and
receipt exports preserve that distinction. Attacker receipts remain in the historical
TS cap and rate calculation, but their claimable reward is zero.

Queries extending past checkpoint block 28,191,817 require recovery policy evidence.
The SOLSWAP query rejects unavailable or mixed-policy canonical receipts without
falling back to call history, optimistic entries or unconfigured RPC scans. The TS
snapshot also requires a post-fork identity anchor and pins its identity across pages.
The indexer independently validates that anchor against finalized recovery history.

Only an actual Burn event may supply authoritative recovery amounts. Multiple events
in one transaction remain separate. Optimistic transaction rows are removed when
canonical receipts for that transaction arrive. Conflicting receipts fail closed.

`recipient-confirmation-required` preserves a mapped account's linked SORA Nexus XOR
reservation but does not authorize payout to the old remark recipient. The separate
claim service must obtain the replacement owner's fork-bound authorization. These
changes do not create TS/SS claim contracts or distribution websites.

The release still requires the reviewed signed mapping, canonical checkpoint capture,
execution metadata witnesses and policy/manifest commitments. No production mapping,
post-fork anchor or distribution authorization is embedded as a guessed value.
