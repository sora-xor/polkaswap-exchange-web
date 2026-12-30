# Private SORA chains for the local-chain tests

`chain.sh` starts small private SORA chains on this computer. Several can run side by side. They use public development keys only and never talk to another machine.

Everything below was seen on running chains on 23 December 2026, unless it is marked "from source".

## Build the node

You need Rust (the repository pins `nightly-2026-10-23`), Homebrew `llvm` and `jq`. Work in your own clone of `sora2-network`.

```sh
git clone --branch 4.8.15 <sora2-network repository> src
cd src
export CARGO_TARGET_DIR=<folder for the build>
sh scripts/with_llvm_env.sh cargo build --release --locked --offline -p framenode --features private-net
```

- `with_llvm_env.sh` belongs to that repository. Without it the build of RocksDB stops because `libclang.dylib` is not found.
- Drop `--offline` if crates are missing. Here none were.
- It took 12 min 36 s on a busy 16-core Mac. The build folder is 4.4 GB, the binary 138 MB.
- The source was not changed: tag 4.8.15, commit `20815e43b2bd5bdad0b6693e8ac5d7a875a00e27`.
- SHA-256 of the binary: `8d782394cbbc0c1e94f28f1a53d163003d00fd1e6b3ca92c797977291d4a1af6`. A build in another folder may give another hash.

The newest tag is 4.8.18, with spec version 143. In the runtime and pallets it differs from 4.8.15 only in the version numbers and the Ethereum bridge. Swaps, fees and pools are the same code.

## Use `chain.sh`

```sh
export CHAIN_TESTS_HOME=<folder for data and logs>
export CHAIN_TESTS_BIN=<path of framenode>

scripts/chain-tests/chain.sh start 0      # returns when the chain finalizes blocks
scripts/chain-tests/chain.sh status 0
scripts/chain-tests/chain.sh cutoff 0     # the observer loses its only connection
scripts/chain-tests/chain.sh reconnect 0  # returns when it has caught up
scripts/chain-tests/chain.sh stop 0       # keeps the data; start continues the same chain
scripts/chain-tests/chain.sh reset 0      # stops and deletes the data
scripts/chain-tests/chain.sh help         # all commands
```

The default folder is the scratch folder of the session that wrote this. It can be deleted at any time, so set both variables for later use.

Each instance has two nodes:

| Node      | Role                                                     | RPC of instance `n` | Peer port of instance `n` |
| --------- | -------------------------------------------------------- | ------------------- | ------------------------- |
| validator | The only block producer                                  | `19944 + 100 × n`   | `31333 + 100 × n`         |
| observer  | A full node. Can be cut off from the validator and back. | `19945 + 100 × n`   | `31334 + 100 × n`         |

- Connect with `ws://127.0.0.1:<RPC port>`. The same port also answers HTTP.
- To hold an order back, run `cutoff`, send the order to the observer, and run `reconnect` when it may continue. Restarting an instance also reconnects the observer.
- The cut-off observer sees no new blocks. It receives the missed ones after `reconnect`.
- Use a different number for each person or script. Two `start` calls for the same number at the same moment are not guarded.
- Every instance starts from the same genesis, so a transaction signed for one instance is also valid on another. Use different accounts if that matters.
- The log repeats "Failed to get spot price … UnavailableExchangePath" in every block until pools exist. This is harmless.

### Safety

- All ports listen on 127.0.0.1. `chain.sh sockets <n>` lists them.
- No telemetry, metrics, mDNS or boot nodes. On macOS a sandbox also refuses every connection to another machine. Elsewhere only the flags protect.
- Offchain workers are off (`--offchain-worker never`). Blocks are produced and finalized without them, and they could make web requests.
- The observer allows unsafe RPC methods, because `cutoff` and `reconnect` need two of them. The validator refuses them.
- **WebSocket connections are accepted from any web page**, although the `cors` flag names only local pages. Never put a real key or real data on these chains, and stop them after use.

## The one change at genesis: a sudo key

The tests need root to set the fee multiplier. No chain in the 4.8.15 binary has a sudo key: `testnet_genesis` writes `key: None`. So `chain.sh` exports the raw specification of the `docker-local` chain and adds one storage entry:

| Entry       | Value                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------- |
| `Sudo::Key` | `0x5c0d1176a568c1f92944340dbfed9e9c530ebca703c85910e7164cb7d1c9e47b`                                       |
| value       | `0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d` (`//Alice`, a public development key) |

- The script stops if anything else in the specification differs. `chain.sh spec` prints the file and its hashes.
- The runtime code is unchanged. The hash of the `:code` entry is `4edaf37e2b2fc28cd4ec52c139e1c27e5a903ffa51d0fe2b3a92aa6efb5e7be3` before and after.
- SHA-256 of the edited file: `e8c7962cf3ff0d04b401a75f4375262433a0e442ca388da072d096518f5fc379`. A second run in another folder gave the same file.
- Resulting genesis hash: `0xea0fd5f14e999507bd69b9c1b055ee934b4610a5910f87c91993f21eef57a597`.
- `//Alice` is also the only validator and holds 1,000,000,000 XOR. This does not matter for the tests as long as she is not used as trader, seller or price mover.
- A successful sudo call is free, but Alice must hold the fee for a moment.

## Facts for the tests

**Chain.** `system_chain` is "SORA-local Testnet". Spec version 142, transaction version 134, address prefix 69. Existential deposit 0. The chain remembers 250 block hashes.

**Funded accounts.** 1,000,000,000 XOR each: `//Alice`, `//Relayer`, `//Relayer//1` and `//Relayer//4` were read. From source also `//Relayer//2` and `//Relayer//3`. `//Alice//stash` has the same amount, but staked. `//Bob` has nothing.

**Assets.** All have 18 decimals and can be minted.

| Asset                       | Id                                                                   |
| --------------------------- | -------------------------------------------------------------------- |
| XOR                         | `0x0200000000000000000000000000000000000000000000000000000000000000` |
| VAL                         | `0x0200040000000000000000000000000000000000000000000000000000000000` |
| PSWAP                       | `0x0200050000000000000000000000000000000000000000000000000000000000` |
| DAI                         | `0x0200060000000000000000000000000000000000000000000000000000000000` |
| ETH                         | `0x0200070000000000000000000000000000000000000000000000000000000000` |
| XSTUSD                      | `0x0200080000000000000000000000000000000000000000000000000000000000` |
| XST                         | `0x0200090000000000000000000000000000000000000000000000000000000000` |
| TBCD                        | `0x02000a0000000000000000000000000000000000000000000000000000000000` |
| KEN, KUSD, KGOLD            | `0x02000b…`, `0x02000c…`, `0x02000d…` (filled with zeros)            |
| KXOR, KARMA                 | `0x02000e…`, `0x02000f…` (filled with zeros)                         |
| VXOR, CERES, HMX and APOLLO | also exist; read them with `assets.assetInfosV2`                     |

DAI and ETH exist, but nobody holds any at genesis.

**Exchanges and pools.** DEX 0 (base XOR), 1 (XSTUSD), 2 (KUSD) and 3 (VXOR) exist. On DEX 0, XOR is paired with DAI, VAL, PSWAP, ETH, XST and TBCD. **There is no XYK pool at genesis.** The pair XOR/DAI already has the bonding curve as a source. A swap with an empty source list and filter `Disabled` was split between the pool and the curve. To use the pool only, pass `['XYKPool']` with `AllowSelected`.

**Calls that help.** Wrap root calls in `sudo.sudo`, signed by `//Alice`.

| Purpose                           | Call                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Set the fee multiplier (root)     | `xorFee.updateMultiplier('142856875128153322858')`                                                                             |
| Mint any asset, also XOR (root)   | `assets.forceMint(asset, account, amount)`                                                                                     |
| Create and fill a pool (root)     | `qaTools.xykInitialize(owner, [{ dexId: 0, assetA: XOR, assetB: DAI, price, maybeAssetAReserves }])`, `price` = DAI per XOR    |
| Create a pool as a normal account | from source: `poolXYK.initializePool`, then `poolXYK.depositLiquidity`                                                         |
| Transfer                          | `assets.transfer(asset, account, amount)`. The `balances` pallet offers no calls.                                              |
| Free test tokens                  | `faucet.transfer(asset, account, amount)`: no fee, up to 5 each of XOR, VAL, PSWAP, CERES, HMX and APOLLO. **DAI is refused.** |

`sudo.Sudid` must say `Ok`. The outer transaction succeeds even if the inner call fails.

**Fees.** The multiplier at genesis is 600,000 and does not change by itself. After setting it to 142.856875128153322858, two ordinary swaps cost exactly what the test plan expects:

| Encoded bytes | Fee paid, base units | Expected           |
| ------------: | -------------------- | ------------------ |
|           210 | 100020812589707326   | 100020812589707326 |
|           209 | 100020712589707326   | 100020712589707326 |

**Transaction pool.** The default "fork-aware" pool is used. A transaction found invalid is banned by its hash for 1,800 s. `--tx-ban-seconds` would change that; `chain.sh` leaves the default. From source: a waiting transaction is checked again at new blocks, and waiting ones in the outer pool only when their last check is more than 10 blocks behind the finalized block. So a drop can come some blocks late.

**`run_script.sh`** of the node repository uses `--ws-port`, which this binary rejects. Its `local` chain has three validators, not six. `docker-local` with one is enough here.

## What was verified

| Check                              | Result                                                                                                                                                                                                                |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Block time                         | 6.0 s on average over 45 blocks                                                                                                                                                                                       |
| Finality                           | 2 to 3 blocks behind the best block, 12.9 to 15.7 s after it (mean 13.6 s, 12-block sample)                                                                                                                           |
| Fresh start until ready            | 16 to 18 s alone, 33 and 38 s when two started together                                                                                                                                                               |
| Side by side                       | Three instances ran together. Separate ports, and each node had only its own partner as peer                                                                                                                          |
| Restart                            | `stop` and `start` continued the same chain, in 35 s                                                                                                                                                                  |
| Memory and disk                    | about 0.4 GB of memory per node, about 14 MB of disk per instance after 50 blocks                                                                                                                                     |
| Root                               | `sudo.key` is `//Alice`. Setting the multiplier and minting 123 DAI worked and were read back. The same call from `//Relayer` failed with `sudo.RequireSudo`                                                          |
| Cut-off, order without expiry      | Sent at block 12. The validator went on to block 22 without it, the observer stayed at 12. Included in block 23, one block after reconnection                                                                         |
| Cut-off, order with a 64-block era | Sent at block 12, valid until 76. Reconnected at block 79, after 402 s. Status `Invalid` 4.5 s later, never included, nonce and balance unchanged. The validator then refused the same bytes with error 1012 (banned) |
| Change of epoch                    | One instance ran to block 815 (final block 813). The epoch and the session changed at block 600 and blocks went on as before                                                                                          |

Each of these was done once, not three times.

## Run the tests

Results and what they mean are in the [report](../../docs/reports/smart-chain-tests/README.md). The plans are in [chain-tests.md](../../docs/reports/smart-prospect/chain-tests.md).

Every script runs under the guard of the Smart research, which refuses any connection that is not to this computer. The scripts also refuse a node whose chain is not "SORA-local Testnet" with the genesis hash above.

```sh
GUARD="$PWD/scripts/bots/smart-viability-guard.mjs"
OUT=docs/reports/smart-chain-tests/evidence

scripts/chain-tests/chain.sh reset 1 && scripts/chain-tests/chain.sh start 1
node --import "$GUARD" --import tsx scripts/chain-tests/calibrate.ts --endpoint ws://127.0.0.1:20044 --run 2 --out $OUT/calibration-run2.json
scripts/chain-tests/chain.sh stop 1
```

| Script         | Test                       | Extra options                                                              | Time on a fresh chain |
| -------------- | -------------------------- | -------------------------------------------------------------------------- | --------------------- |
| `calibrate.ts` | Setup and the 208-byte fee |                                                                            | about 3 min           |
| `test-a.ts`    | a, an order that expires   | `--observer ws://127.0.0.1:<port + 1>`, optional `--birth-phase <0 to 63>` | 10 to 14 min          |
| `test-b.ts`    | b, a sale without XOR      |                                                                            | about 7 min           |
| `test-c.ts`    | c, fee and length          |                                                                            | about 10 min          |
| `test-d.ts`    | d, two swaps in one batch  |                                                                            | about 7 min           |

- Each script prepares its chain itself: fee multiplier, pool, accounts T, S and P. Start it on a fresh instance.
- `--run <k>` and `--out <file>` name the evidence. A script never overwrites an evidence file.
- A step that differs from the plan is recorded as `deviates`. The script still exits with 0. It exits with 1 only if it could not finish.

Test e runs the app's own order code against a chain. It starts and stops its instance itself:

```sh
node --import "$GUARD" --import tsx scripts/chain-tests/app/build.ts <bundle folder> worktree   # or: head
node --import "$GUARD" --import tsx scripts/chain-tests/app/runs.ts <run> <instance> <pass> <bundle folder>
```

`<run>` is `never-included`, `never-included-built-in`, `reload`, `unreadable`, `late` or `second-bot`. The bundle is built with the repository's `vite.config.mjs` and no app module is replaced. Replaced are only the browser's parts: globals, storage, the wallet extension (it signs with a development key) and the server of `whitelist.json`. There is no page and no indexer.

### Smart's pair rule

`app/pairs.ts` runs Smart on XOR/DAI, XOR/KUSD, XOR/VAL and XOR/ETH: the app's own review, start, decisions, orders and books. Results are in [the pairs report](../../docs/reports/smart-pairs/README.md#on-a-private-chain).

```sh
export CHAIN_TESTS_APP_HOME=<folder for ledgers and app logs>
node --import "$GUARD" --import tsx scripts/chain-tests/app/build.ts <bundle folder> pairs
node --import "$GUARD" --import tsx scripts/chain-tests/app/pairs.ts <run> <instance> <pass> <bundle folder>
```

| Run           | What happens                                                           | Full hours crossed |
| ------------- | ---------------------------------------------------------------------- | ------------------ |
| `pairs`       | Four bots on one account buy, the tab is closed and reopened, all sell | 1                  |
| `failed-buy`  | The price moves before the purchase is in a block                      | 2                  |
| `failed-sale` | The same for the sale                                                  | 2                  |
| `waits`       | The price is still too low after an hour                               | 2                  |

- A bot decides once per completed hour, and the clocks are real. Start at least ten minutes before a full hour. The runs can go side by side on different instances. On a laptop, keep the computer awake (`caffeinate -i -w <process id>`).
- **Made up:** the four pools, their prices, and the 384 hourly closes from before the chain existed. `app/indexer.ts` serves them on this computer in the form of the public indexer. Later closes are read from the chain.
- **Changed in the bundle:** Smart accepts only the genesis hash of SORA mainnet. `pairs` replaces it with the one of the private chain in `engine.ts` and `smart-launch.ts`. The manifest names both files. The app also gets `wss:` instead of `ws:` as the name of its node in the saved review, because a review refuses an unencrypted node.
- The chain itself buys VAL with collected network fees at irregular moments (`xorFee.ValStakingRewardRecorded`). If that happens during setup, the run stops with "Pool of VAL changed during setup" before a bot starts. Start it again.
- The runner deletes the data of its instance first and refuses one that is running.

Unit tests of the scripts, 125 in 13 files:

```sh
NODE_OPTIONS="--import=$PWD/scripts/bots/smart-viability-guard.mjs" node node_modules/vitest/vitest.mjs run --project unit-scripts \
  tests/unit/scripts/chain-tests/chain-harness.spec.ts tests/unit/scripts/chain-tests/chain-money.spec.ts \
  tests/unit/scripts/chain-tests/chain-orders.spec.ts tests/unit/scripts/chain-tests/chain-setup.spec.ts \
  tests/unit/scripts/chain-tests/chain-verdicts.spec.ts tests/unit/scripts/chain-tests/app-browser.spec.ts \
  tests/unit/scripts/chain-tests/app-checks.spec.ts tests/unit/scripts/chain-tests/app-proxy.spec.ts \
  tests/unit/scripts/chain-tests/app-runs.spec.ts tests/unit/scripts/chain-tests/app-wallet.spec.ts \
  tests/unit/scripts/chain-tests/app-indexer.spec.ts tests/unit/scripts/chain-tests/app-pair-checks.spec.ts \
  tests/unit/scripts/chain-tests/app-pairs.spec.ts
```
