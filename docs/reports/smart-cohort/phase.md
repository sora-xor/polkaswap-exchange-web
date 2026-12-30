# Hourly confirmation diagnostic

This exploratory extension was specified after the original run began and early control results were visible. It cannot qualify a policy for promotion. Keep both original arms, inputs, comparisons and the [decision criteria](protocol.md) intact.

The [existing confirmation rule](../../../scripts/bots/smart-recheck-rule.ts) requires the next observation exactly one hour later. An independent offset each hour can inadvertently disable confirmation. Give each wallet its first scheduled Spread offset for the entire 336-hour grant. Redraw at the next grant. The first offset is determined by seed, wallet and grant opening hour with no knowledge of market activity, inclusion delay or other wallets. Keep the same paired inclusion delays and tie priorities.

Repeat all 81 comparisons and separately report changes against Sync and Spread. On the 24 primary schedules, replay the original arms with observation enabled, verify identical signed orders and fees, and count watches, comparisons, confirmations and subsequent approvals. Keep all original starts and exclude the holdout. Fixed offsets may concentrate priority on the same wallet throughout the grant, so check wallet-level losses and the effect of removing the largest gain.
