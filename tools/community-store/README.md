# Polkaswap Community Store operator tools

This standalone Node 26 package reproduces the tea catalog, merchant settings and frozen shipping prices from September 2026. Sora Pay provides payment, relay, exact pricing and carrier APIs. The static website builds separately.

**All three merchant examples are disabled historical snapshots.** The September 27 worldwide example covers 203 destinations. The [October 13 Store review](../../docs/community-store.md) records 194 configured destinations after nine removals. Use the examples for offline reproduction only. Check the latest merchant decisions, carrier acceptance and paperwork before dispatch.

The tools run locally without deploying, contacting carriers, sending notifications or signing payments. Keep operational secrets and customer records outside this directory.

## Install and test

Run these commands from this directory.

```sh
node ../../.yarn/releases/yarn-4.18.1.cjs install --immutable
node ../../.yarn/releases/yarn-4.18.1.cjs test
```

This package uses the committed `vendor/sora-pay/sora-pay-0.2.5.tgz` archive and its own lockfile. When updating dependencies, keep its Polkadot packages, RPC subscription patch and Nodemailer resolution aligned with the root project.

The tests use synthetic orders in memory. They check quotes for all 203 historical destinations and the Taiwan pilot limits. They also verify the original bytes of the three shipping inputs and each merchant JSON. For merchant JSON, the test removes the added `storageResumeFreeBytes` field before checking the original hash.

## Reproduce the September 27 catalog

Choose a new output file. The builder refuses to overwrite an existing file.

```sh
node build-catalog.mjs \
  --base config/merchant.polkaswap-worldwide.json.example \
  --output /absolute/path/to/new-merchant.json
```

The builder preserves merchant, payment, exchange rate and refund settings. It reconstructs shipping from `shipping/tea-destinations.json`, `shipping/japan-post-rates.json` and `shipping/japan-post-availability.json`. Rebuilding the worldwide example reproduces the disabled configuration.

`shipping-rates.ts` groups tariffs and packs two tea bags per Letter Pack envelope. Product limits and carrier service exclusions belong in this package. Record the evidence and update the expected hashes if the frozen inputs change.
