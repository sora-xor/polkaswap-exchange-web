# MOF RPC recovery — 17 October 2026

The production `wss://ws.mof.sora.org` endpoint stopped importing blocks after
the host previously ran out of disk space. Its process remained alive and
served stale chain state. Recovery uses the existing SORA Nexus mainnet
database and the existing launchd service; no frontend release or database
replacement is involved.

Times below are UTC unless explicitly labeled. The repair occurred on
17 October in Bangkok time.

## Diagnosis

- The public endpoint's finalized block was **28,047,644**, timestamp
  **2026-10-14 21:34:36 UTC**, with zero connected peers in the initial probes.
- The approved MOF host had approximately **200 GiB available** when inspected.
  Nevertheless, process **10694**, owned by `administrator`, repeatedly logged
  `Database error: IO error: No space left on device` while importing blocks.
- The failing WAL append named
  `db/chains/sora-substrate-main-net/db/full/504088.log`.
- The process command, working directory, database path, runner and launchd
  ownership matched the established `org.sora.mof-framenode` runbook.

## Recovery

At **2026-10-16 17:02:20 UTC**, the operator sent `SIGTERM` only to the verified
framenode process. It exited with status zero. The existing `KeepAlive` service
started replacement process **30829** at **17:02:39 UTC**, retaining its runner,
binary, database, pruning mode and configuration.

The replacement resumed block imports, discovered peers and began catching up
at approximately 120 blocks per second. No unrelated processes, databases,
IPFS pins, nginx configuration or frontend deployment were changed.

By **17:06:12 UTC**, the public endpoint was fully caught up, with 16 peers and
`isSyncing: false`. At **17:07:09 UTC**, independent verification found
**17 peers**, finalized block **28,071,360** matching Pi's finalized height,
and a finalized timestamp only **27 seconds old**. Consecutive samples showed
new blocks and advancing finality. Host verification found **zero new ENOSPC
messages and zero database errors** after the replacement process started.
Available disk space after catch-up was approximately **198 GiB**.

## Production validation

All required endpoint and browser checks passed:

- The repository's `ops:mof:check` returned success: CORS preflight **200**,
  health **200**, peers present, `isSyncing: false`, eight repeated healthy
  requests, structured invalid-method/malformed-JSON errors, and WebSocket
  upgrade **101**. No endpoint fallback was used.
- The explicit CORS preflight and browser-origin JSON-RPC health requests
  both returned **200**.
- The official WebKit checker reached **Swap - Polkaswap** with mounted Swap
  UI, no bootstrap loader, and the connected footer selecting the exact
  approved `wss://ws.mof.sora.org` endpoint. Its live socket correlated the
  mainnet genesis response and remained active at the final observation.
- WebKit reported **zero failed requests** and **zero console errors**.
  Its screenshot was inspected; the legal notice remained unaccepted and
  no wallet or transaction action was taken.

Commands used the pinned Yarn runner because `yarn` was not on PATH:

```sh
node .yarn/releases/yarn-4.10.3.cjs ops:mof:check
IPFS_CHECK_SETTLE_MS=30000 node scripts/ipfs/check-browser.js --url 'https://polkaswap.io/#/swap' --no-spawn-gateway --browser=webkit
```

Evidence: [initial diagnosis](../../output/mof-rpc-recovery-20261017/remote-detail.log),
[restart](../../output/mof-rpc-recovery-20261017/restart.log),
[host after catch-up](../../output/mof-rpc-recovery-20261017/final-host.log),
[final public freshness](../../output/mof-rpc-recovery-20261017/verification/post-check-freshness.json),
[RPC checks](../../output/mof-rpc-recovery-20261017/verification/ops-mof-check.log),
[WebKit result](../../output/mof-rpc-recovery-20261017/verification/official-webkit.json),
and [production screenshot](../../output/mof-rpc-recovery-20261017/verification/production-swap.png).

## Indexer coverage audit

The separate public Pi indexer reported ready/running with approximately one
block of lag. Across **12–16 October**, the audit found **65,346 consecutive
BLOCK records**, heights **28,005,962–28,071,307**, through
**2026-10-16 17:00:06 UTC**. Daily record counts matched their inclusive height
spans, and adjacent days had adjacent height boundaries.

All **113 completed hourly buckets** from **12 October 00:00** through
**16 October 17:00 UTC** were verified and pool-usable for XOR, VAL, PSWAP and
DAI. Network hourly buckets were also present. This initial presence audit
missed missing stock values inside existing network aggregate records. The
user's Statistics-page follow-up identified **33 hourly TVL observations**
whose liquidity fields were null. The chart filters those rows out, producing
a real visible gap despite continuous bucket IDs. The separate
[Statistics TVL repair report](statistics-tvl-repair-2026-10-17.md) records the
subsequent value-level diagnosis and repair. The RPC recovery above did not
itself repair those indexer values.

Evidence: [daily block audit](../../output/mof-rpc-recovery-20261017/gap-audit/block-continuity-counts.json),
[12–13 October block audit](../../output/mof-rpc-recovery-20261017/gap-audit/block-counts-hours-oct12-13.json),
and [major-token hourly coverage](../../output/mof-rpc-recovery-20261017/gap-audit/major-assets-hourly-coverage.json).

After a disk-full incident, restoring free space alone may leave a running
node unable to import. Verify advancing finality and current block timestamps,
not merely an HTTP response, a running process, or `isSyncing: false`.
