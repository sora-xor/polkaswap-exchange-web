# Polkaswap dependency security release, 18 November 2026

This release carries the 18 November dependency updates and Picomatch remediation onto the November 11 New Accounts production source. It preserves Store, Bots, Burn, Stats, the entitlement guards and both network configurations. The dependency review records the updated packages, tool patches and compatibility constraints. [Dependency review](dependency-security-2026-11-18.md) · [Picomatch remediation](../security-dependencies.md#picomatch-remediation)

| Network    | Previous CIDv1                                                | Release CIDv1                                                 |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| Production | `bafybeidalmpedv6tpwjcu6kuimrg5ulwiwniib6m2izzbxyqzcehoavazq` | `bafybeihnslpkcg6t47hrjigpwgshzarduwslwpb5bxdvsbkowzgqgnwsjy` |
| Testnet    | `bafybeigodxgspk5f76xxri52vfhj5or4mq22l2owel2chi25g2cn3vpaiq` | `bafybeif3d6jtccn2ohe22jptdfv74ubr2jbrk4fb4syz5i4lrx6w67y6le` |

## Source and checks

All 13,155 predecessor file hashes matched the deployed source manifest. The scoped overlay modified 67 source files and added 22. The immutable Yarn install also regenerated its tracked install state. An independent reconstruction matched all 13,177 final source files. The two 933-file builds differ only in `env.json`. Their network configurations match the preceding deployment byte for byte.

The full and production-only dependency audits, all 11,184 application tests, 459 focused script tests and 13 translation tests passed on the isolated release. The 469 focused Burn, Stats, wallet and bridge tests also passed separately and overlap the full application count. The isolated script run covered the security, build and IPFS suites. The complete shared-checkout script run is recorded in the dependency review. The static publisher checked the feature sources before pinning. The web and Electron builds passed, including the renderer dependency checks and production Content Security Policy.

The approved Pi origin received separate production and testnet CARs. Both new roots have recursive pins. Full pin verification passed for all 63 retained roots. Pi also retained the source reconstruction chain at `/srv/services/pi-ipfs/releases/20261118-picomatch-security/source-chain.tar.gz`, SHA-256 `002995fcd196dc6a8c5f637fb113dee3cebf176316bbd8e23a32305de0c197e4`. The release receipts and reconstruction tools are in [the release evidence directory](../../output/playwright/dependency-security-release-20261118).

## Production switch

All 36 required complete origin responses across both networks matched their built bytes without redirects. All nine candidate WebKit routes passed. Earlier Store and Stats runs recorded a cancelled Pi GraphQL read. The Stats read also exceeded the same deadline on the preceding public build. The passing Stats run completed both capability reads within the original deadline. All attempts are retained.

Bunny verified the identity of the `polkaswap` zone (5860217), the prior origin, TLS verification, cache settings and both required edge rules before the switch. It saved and confirmed the new origin at `https://pi.soramitsu.io/ipfs/bafybeihnslpkcg6t47hrjigpwgshzarduwslwpb5bxdvsbkowzgqgnwsjy` with the `pi.soramitsu.io` Host header. The edge-rule hashes matched before and after the update. Bunny accepted the purge at 00:48 UTC. The first public root check returned the new CID and the expected HTML SHA-256 `0055534476ad97ed6f098cbb466455b2e19c67770149ec828e36b2db713d175d`.

All 374 observed Swap resources warmed sequentially without a retry. Across the full public build, 935 final responses matched the expected bytes, covering all 933 files and two additional root reads. One lazy validators-page chunk initially returned HTTP 504. Warming its raw CID, pinned origin path and public path recovered the file, and its complete public response matched the expected SHA-256.

Swap, Bots, Store, Buy XOR, Get TS, Wallet, Stats, Burn and Points each mounted on the requested route and served the new production CID. Each passing official WebKit run recorded zero failed requests and zero console errors. Two earlier live Stats checks reached the same 15-second capability-read deadline previously observed on the predecessor. The third passed on the public site after asset verification finished. The original deadlines were used throughout.

At 00:57:59 UTC the separate final Swap check returned HTTP 200 with the production CID, mounted `/swap`, reached `Swap - Polkaswap`, verified the official RPC and recorded zero failed requests and console errors. [Deployment receipt](../../output/playwright/dependency-security-release-20261118/deployment-completed.json) · [Final WebKit receipt](../../output/playwright/dependency-security-release-20261118/final-title-verification.json)

Approved Pi verified the 12 members of `/srv/services/pi-ipfs/releases/20261118-picomatch-security/final-evidence.tar.gz` by readback. Its SHA-256 is `11b705aeaa4b1aa08a2eb1b2d7a1b9347d2d16280954a7b10b4273b2d8453246`. [Retention receipt](../../output/playwright/dependency-security-release-20261118/final-evidence-retention.json)
