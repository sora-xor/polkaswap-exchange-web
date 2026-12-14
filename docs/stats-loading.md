# Network Statistics loading

On the December 13 release, the two mainnet account creation queries started together. The [live WebKit trace](../output/playwright/hashi-deploy-20261213/live/stats-2-timing.json) shows one returning after about 9 seconds and the other after about 19 seconds. The widget waited for both periods and both active-account reads before showing any counters. A separate indexer capability request reached its 15-second deadline during that wait. The trace shows overlapping requests and does not establish how the indexer schedules them.

## Loading order

The [Network Statistics widget](../src/features/misc/components/stats/NetworkStats.vue) fixes the current and preceding time ranges together at the start of each refresh. On SORA v2 mainnet it starts the current period first, allowing other requests to reach the indexer before the comparison. It displays transaction, creation and bridge counts when the current period is ready. It requests the previous period only if a current count can be compared. Networks using participation counts keep their parallel reads.

Only the active accounts card waits for the separate activity result. Its value also requires complete retained transaction coverage for the same period. Archived totals alone cannot establish this coverage. While a value is pending, the card shows a spinner. Failed reads and incomplete coverage keep the corresponding value unavailable. The widget shows a percentage only when both periods have a verified value for that metric.

Changing a filter, network or indexer invalidates earlier results. Leaving the page prevents delayed activity or comparison responses from updating it. The sidebar still checks TONSWAP eligibility on its own schedule. The 15-second deadline, recovery policy checks and freshness requirements remain unchanged. A slow or unavailable endpoint can still cause a timeout.

## Verification

Run `yarn test:unit --project unit tests/unit/components/pages/Stats/NetworkStats.spec.ts tests/unit/indexer/queries/network tests/unit/features/misc/useTonswapCampaignStatus.spec.ts tests/unit/indexer/queries/capabilities.spec.ts` for the component, coverage and capability checks. In a browser, check that the current mainnet creation request finishes before the previous period starts, and that the current counters appear while the comparison is still pending. Record any failed requests separately from the time to display the counters.
