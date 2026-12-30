/** Keep the wallet's drag order within each group, checking each address at most once. */
export function groupPinnedAssets<T extends { address: string }>(
  assets: readonly T[],
  pinnedAddresses: ReadonlySet<string>
): T[] {
  if (!pinnedAddresses.size) return [...assets];

  const pinned: T[] = [];
  const unpinned: T[] = [];
  for (const asset of assets) {
    if (pinnedAddresses.has(asset.address)) pinned.push(asset);
    else unpinned.push(asset);
  }
  return pinned.concat(unpinned);
}

/**
 * Reapplies a reordered visible asset subset to the full wallet asset order.
 * Hidden assets keep their current slots so filter changes do not create visual
 * gaps or reorder assets that were not part of the drag interaction.
 */
export function mergeVisibleAssetOrder<T>(
  currentAssets: T[],
  sortedVisibleAssets: T[],
  isVisible: (asset: T) => boolean
): T[] {
  if (!sortedVisibleAssets.length) {
    return currentAssets;
  }

  let visibleIndex = 0;

  return currentAssets.map((asset) => (isVisible(asset) ? (sortedVisibleAssets[visibleIndex++] ?? asset) : asset));
}
