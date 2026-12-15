# Polkaswap UI and UX refinements

Light and Noir retain their canvas colors, pink accent and rounded surfaces. Light adds depth with a single key light, plum-tinted shadows and a brand-pink bounce on primary actions; see [Light theme lighting](light-theme-lighting.md). Swap stays first in navigation. The next links remain Trade, Bots, Polkamarkt and Bridge, followed by visible Account & tools, Earn & borrow and Explore sections. Feature flags and routes are unchanged. Announcements retain their existing destinations and use manual previous/next buttons instead of a rotation timer.

## Readable controls

The Language dialog uses a dim overlay without live blur to reduce flashing during fast scrolling. Only the list scrolls. At either end, scrolling stops without moving the search field or the page underneath. Radio buttons stay centered beside both lines of text, including when a language name wraps.

In Pool → Add liquidity, **Show All** opens the category filter inside the token picker. Choosing a category closes the menu so you can see the matches. **Reset** restores all eligible tokens. The first token must be a supported pool base asset, so **Custom** is available only for the second token.

Secondary/tertiary text uses `#6e6168` / `#716269` in Light and `#dcc2d4` / `#ccb0cc` in Noir. Separate semantic text, action-fill and status-text variables provide readable small controls without changing the brand palette or canvas. Token inputs and token selectors use the original neumorphic bevel shadows without painted outlines. Disabled controls use muted fills. Keyboard focus outlines are 2px with a 2px offset. Controls use 125ms transitions; reduced-motion preferences suppress animations and smooth scrolling.

The form and dialogs retain soft depth; chart and route panels use a lighter shadow. The narrow-screen chart disclosure uses the original neumorphic bevel without a painted outline. The phone header exposes the page customization and trading settings actions without wrapping into multiple control rows. The selected market remains available in trading settings.

In Explore and Vaults, click or tap the current tab to open the compact menu. Moving the pointer from the heading to the list keeps it open. Select a tab to switch views, or press Escape or click outside to dismiss the menu. In Explore → Tokens, row numbers and logos stay aligned with the header when long names wrap in either reading direction. Asset IDs always read left to right. The table reserves space for sub-cent prices. On narrow screens, scroll the table horizontally to see the remaining columns.

Explore → Tokens opens with the highest TVL first. Row numbers follow the current sort across pages. Select **#** to list native tokens by ascending asset ID, followed by other tokens in symbol order. The header tooltip explains this action, and the order appears beside the asset filter until you select another column.

Swap header actions use matching 44px icon buttons. Page customization keeps its localized tooltip and accessible name, and exposes whether its menu is open. The market label collapses based on the form widget's available width, including narrow desktop columns. Focusing either amount editor highlights the complete rounded token field; the inner text input does not draw a second rectangular outline. The amount and token selector retain a 12px gutter.

Transactions pair each amount with its token under Input or Output. Narrow cards move the date, account and explorer menu below the amounts so every field remains available without horizontal scrolling. The empty state uses the localized “No transactions found” message, and pagination appears only when transactions exist.

The widget grid receives the first content measurement on every mount, including a return to Swap with fonts already loaded. Toggling optional widgets preserves the form's measured height, so showing Transactions cannot restore an undersized default layout and clip the form. Automatic sizing alone still does not write a saved layout.

## Navigation and control motion

`AppShellLayout` reveals the incoming page after Vue Router commits a navigation. The scroll area returns to the top unless the destination specifies an anchor. Changing token pairs, filters or query values keeps the current view and scroll position. Each Bots workspace has its own path and uses a fade to keep fixed overlays anchored to the viewport. Swap and Bridge animate their own surfaces, and purchase checkout skips the page effect.

For sibling routes that share controls, wrap just the nested `router-view` in a stable `<div data-route-panel>`, as in Explore and Rewards. This keeps the tab strip and search field in place. Keep the router view unkeyed so editing a URL parameter preserves the form. Another navigation or a change to reduced motion cancels an in-progress reveal. Browsers without Web Animations show the destination immediately.

The sidebar marker starts at its current position even when a second selection interrupts the first. The mobile drawer releases pointer input as soon as dismissal starts. The route loading mask intercepts pointer input immediately and fades in only if the import takes more than 120 ms. Announcements move only on manual navigation and follow the direction of the controls.

Shared CSS uses `--ps-motion-panel` (240 ms) and `--ps-motion-ease` for panels and `--ps-motion-fast` (140 ms) for short fades and exits. Rounded tabs in Explore, settings and token selection move one measured highlight behind the labels. The token picker retains its fade-only entrance. Inline transaction details expand to their content height, reverse in place and stop accepting focus on close. In a dialog, the expanded card scrolls into view after it settles. Reduced motion skips the movement and removes transition delays.

## Exchange motion

Swap and Bridge use `DirectionSwitch` between the amount fields. Pass the localized accessible label, disabled state and click handler to the component. The same native button keeps focus across reversals. Its icon turns and the button emits a ring. The click reaches the form immediately, so no action depends on animation timing.

The waves show SORA v2 block arrivals in this browser. Each dot marks an observed head, with the newest on the right. The distance between dots is proportional to the elapsed time between updates. Network and browser delays affect these readings. They cannot establish block production time, finality, trade volume or transaction confirmation.

Each completed interval triggers one sweep of light and a traveling fold. The fold slows for longer gaps and settles over 1.5 times the measured interval, bounded to 2.4–12 seconds. This timing is a visual effect. It does not predict the next block. The ribbon stays still once the motion ends. Color and vertical curvature carry no price or performance signal.

`BlockArrivalWave` shifts a single track by the distance from the previous head. The shift takes 35% of the measured gap, bounded to 720–2,400 ms. During inspection it matches the 1,050 ms pan. Overlapping arrivals add their shifts so adjacent ribbons stay joined. Curves leaving the 24-second window scroll out with the track and disappear as soon as travel ends. They never extend the history list. On a reset or a switch to reduced motion, the view cancels the shifts immediately.

`BlockRibbon` uses the block height for orientation and `elapsedMs` for pacing. Key each ribbon by height so an older bend can finish while a new one arrives. The browser interpolates the curves generated by `blockRibbon.ts`. Each strand keeps both endpoints and endpoint tangents fixed. Omit `elapsedMs` for static thumbnails. Enabling reduced motion settles the curves immediately, and switching it off leaves existing intervals at rest.

Open **Block arrivals** beside the reverse button to compare up to four recent intervals. Each row shows the block number, local receipt time and gap from the preceding arrival. The longest gap fills the row's available chart width. Clock corrections affect the local timestamps. A monotonic clock measures all gaps.

Hover over or tap a row to light up both ends of the interval. On desktop, the backdrop pans to bring the entire selection beside the form, even if its first dot lies just outside the normal window. It scales all visible gaps together to fit the widest one and labels the selection where space permits. The compact trace keeps its fixed time axis throughout inspection. Up and Down move between rows, Home and End jump to the newest and oldest, and Escape returns to the trigger. Selection follows the chosen height until it leaves the displayed list. The view then follows new arrivals again.

`AppShellLayout` calls `useBlockArrivals` on the existing block number stream and provides one `blockTimeline` to the compact chart and `ExchangeBackdrop`. The timeline covers 24 seconds ending at the latest arrival and retains at most 12 observations, including an anchor for the left edge. A single observation shows a dot with no interval. The trace clears on skipped or reversed heights, node or network changes, disconnection, tab visibility changes, leaving the exchange, or 24 seconds without another update. Checkout and transaction screens omit it. No additional network subscription or wallet connection is required.

Reversals, focus and hover leave the measured trace intact. Token and network icons animate when the selection changes. Balance updates leave the selected token logo in place. The sidebar and header flower also respond to keyboard focus. The chart updates instantly with reduced motion enabled. Animations run only with `prefers-reduced-motion: no-preference`.

## Amounts and transaction recovery

Token inputs preserve their canonical decimal string while formatting the unfocused display with digit grouping. Focus restores the editable canonical value. A selectable, wrapping exact-value line appears only when the main amount does not fit its field; fully visible amounts are not repeated. Phone token selectors have their own row. Changing the display currency cannot clear or reinterpret an unfocused token draft. Token, fiat and custom-slippage inputs carry separate localized native accessible names and decimal keyboard hints.

The expanded slippage control shows the allowed range in the custom field while a preset is selected. The field keeps its full 32px height and wraps below the presets in narrow forms. Entering a custom percentage clears the preset highlight. The header always shows the current percentage.

Fees and trade details stay expanded above 1024px, including network and liquidity-provider fees. At 1024px and below, the section retains its disclosure control.

Fiat inputs keep their exact decimal value separately from the blurred display. `fiatDecimals` controls display precision (two decimal places by default); focusing restores the full value, and editing accepts at least the token's precision. Grouping, display rounding and focus/blur do not emit a replacement token amount. Fiat conversions continue to use `FPNumber`.

See [Swap interaction](swap-interaction.md) for route and quote state handling, timeouts, fee recovery, frozen review terms, duplicate submission protection and saved-layout migration. Quote retries never retry a transaction. The Receive XOR dialog keeps the draft mounted and displays the current SORA account address and QR code.

## First use and connection

Wallet choices are grouped as Built-in wallets and Browser and mobile wallets. Each offered provider describes where the account is stored or where the connection must be approved; provider availability and selection behavior are preserved. Bridge connection buttons identify the selected network independently for each direction, and long network names wrap.

The Wallet asset view shows a loading state while the first account balance fetch is pending. It does not label a funded account as `$0` before that fetch settles; an empty account displays `$0` only after hydration. A same-account refresh keeps the previous balance snapshot visible until replacement data is ready.

In **Account → Assets**, click a row or focus it and press Enter or Space to open its details. Send, Swap, Pin, the drag handle, the balance tooltip and copying an asset ID keep their own actions.

Select the crossed-out eye on a row or **Hide asset** in its details. To bring it back, expand **Hidden assets** below the list and select **Show**. The usual list filters still apply. Hiding only changes which rows appear on this browser for the current account and network. Balances keep updating and still count toward the total. XOR stays visible as the network fee asset.

On the asset details page, select an icon or its caption to use Send, Swap, Add liquidity, Bridge, Scan QR or Receive. Each available action shows the same localized name on hover and keyboard focus. The actions wrap to three columns on narrow screens. Scan QR opens a menu where you can import an image or scan with the camera. Press Escape to return to the button.

The disclaimer is at most 640px wide with 16px body text and 1.6 line height. It includes a short risk summary followed by the complete prior terms, links and fiat notice. A short mark beside the text shows when the terms have keyboard focus. Forced colors mode retains the full focus outline. The acknowledgement footer stays within the viewport. Users must check the box to accept. Stored approval and route visibility rules remain unchanged.

After acceptance, **Show Disclaimer** reopens the terms in a separate scrollable panel outside Swap. The panel sits beside the wallet when the sidebar and both cards fit, and above the page otherwise. The wallet and its loading mask stay within their own scroll area. On short screens, the heading scrolls with the terms.

## Internal interfaces

- `DropdownChip` wraps a native `select` in Buy XOR and Bots. Use `kind="token"` for Swap-style symbols and `kind="select"` for other labels. As the first child of `details`, `kind="disclosure"` renders the native `summary` used by Polkamarkt Filters. The chip reserves an 8px gap, an 18px chevron and a 10px inset at the trailing edge in either writing direction. Fixed payment units have no chevron.
- `WidgetsGrid.migrateStoredLayouts` optionally transforms loaded geometry. Swap also opts into persistence only after user edits.
- `CustomiseWidget.compact` places its existing widget toggles and Reset action in the form's `header-actions` slot.
- `BridgeAccountPanel.networkName` is optional and preserves the generic fallback label.
- Confirmation receives captured review terms, readiness and submission state from its form.

No external API, agent API or endpoint contract was changed. Everything builds to static assets and retains root and IPFS-prefixed routing. Production deployment is excluded.

## Validation and screenshots

Behavioral unit tests cover route evidence, stale requests, 15-second timeouts, retry, fee bounds, hidden balances, confirmation invalidation, rejected signing, duplicate submission, exact decimal amounts and layout migration. Chromium scenarios exercise both themes at 320, 390, 768, 1024 and 1440px, chart disclosure, persistence, keyboard focus, acknowledgement, wallet guidance, long translations and RTL. A 720px CSS viewport models the reflow available at 200% browser zoom on a 1440px display; this is distinct from applying CSS `zoom` without changing media queries.

`TokenInput.spec.ts` exercises real amount inputs and exact arithmetic at a unit fiat rate, covering a large value with 18 fractional digits and a one-wei value through editing and repeated focus/blur. Its native Max regression uses the real fee-and-margin calculation, preserves the resulting `123456789012345678.023455789012345678` in the token model, shows a two-decimal fiat display, and restores the exact value for fiat re-editing. `SFloatInputCompat.spec.ts` separately checks bounds differing by one wei and locale formatting without model changes.

Original review screenshots are under `output/playwright/ux-critique-*.png`. Inspected revised screens and browser reports are under `output/playwright/ux-implementation/`. Networked browser smoke checks report external-service errors separately from local asset and UI failures. Final command results are recorded in `output/playwright/ux-implementation/validation.md`.
