# SORA Nexus Soratopia points ownership

Both point pages require `soratopiaPointOwnership` before showing scores. Missing schema, a failed request, incomplete recovery projection, malformed ownership data, retired accounts and extinguished attacker claims produce the existing localized **No data** state. They do not display a zero as an actual migrated total. Account changes clear the admission immediately; old responses cannot restore a prior account's score.

The indexer owns recovery verification. The frontend checks the returned canonical account, policy hash, checkpoint hash/number and bounded historical address intervals. It preserves the actual observed address spellings. Recovery history is split at block 28,191,817 inclusively; later history begins at 28,191,818. Duplicate intervals, crossed boundaries and contradictory owners are rejected. These checks do not independently certify the chain or replace the indexer's finalized replay and projection verification.

V2 reads ownership and account metadata through the same selected explorer. The metadata account and `recoveryPolicyHash` must match the admitted owner and policy. Original creation metadata and the existing category/level formulas remain unchanged. Recovery referral rewards use the ownership endpoint's `referralRewardsCodec`, a canonical unsigned raw XOR total of at most 80 digits, converted with the same `FPNumber.fromCodecValue(..., XOR.decimals)` used by the legacy referral query. This amount is already projected to the effective owner. The recovery page never adds the old referral query or lets its reactive updates alter that amount. Legacy ownership continues to use the existing referral query and score formulas.

If account metadata is missing or its request fails, V2 remains unavailable. The current metadata helper cannot distinguish those outcomes, so it does not fabricate a creation date or a partial total for a referral-only record. The indexer's separate referral ledger retains that entitlement; this display restriction does not extinguish it.

V1 remains available for explicitly admitted legacy ownership. All recovery ownership is unavailable in V1: its raw history and burn/RPC fallback are not a complete authenticated recovery history reader. Enabling V1 later requires canonical burn receipts without RPC fallback and exactly-once joins across the admitted old-through-checkpoint and new-after-checkpoint history intervals. This change deliberately does not infer those proofs from an address mapping.

The page guards also cover live wallet balances, liquidity, referrals and fiat-price watchers. They cannot populate visible cards while ownership or metadata is unavailable. No score rates, denominations, tier thresholds, payout destinations or claims are changed here.

Deploy the compatible ownership endpoint and metadata fields before publishing this frontend. An older endpoint fails closed. This source candidate changes no service and contains no publication or deployment action.

Required validation after integration:

```sh
yarn test:unit tests/unit/indexer/queries/pointOwnership.spec.ts tests/unit/indexer/queries/pointSystem.spec.ts tests/unit/views/PointSystem.spec.ts tests/unit/views/PointSystemV2.spec.ts tests/unit/views/PointSystemV2.source.spec.ts
yarn test:unit
yarn test:translation
yarn build
```
