import type { AggregatedItemData, DataCenter } from './types'

/** A region aggregate may contain a listing or purchase from outside that region. */
export function filterRegionAggregates(
  items: ReadonlyMap<number, AggregatedItemData>,
  region: string,
  dataCenters: readonly DataCenter[],
): Map<number, AggregatedItemData> {
  const worldIds = new Set(dataCenters.filter(dc => dc.region === region).flatMap(dc => dc.worlds))

  function filterQuality(quality: AggregatedItemData['nq']): AggregatedItemData['nq'] {
    const { minListingPrice, minListingWorldId, recentPurchasePrice, recentPurchaseTimestamp,
      recentPurchaseWorldId, ...regionStats } = quality
    // Hide the price as well as its label: a foreign minimum is not a regional minimum.
    // Missing metadata or unknown world IDs do not establish membership.
    return {
      ...regionStats,
      ...(minListingWorldId != null && worldIds.has(minListingWorldId)
        ? { minListingPrice, minListingWorldId } : {}),
      ...(recentPurchaseWorldId != null && worldIds.has(recentPurchaseWorldId)
        ? { recentPurchasePrice, recentPurchaseTimestamp, recentPurchaseWorldId } : {}),
    }
  }

  return new Map(Array.from(items, ([id, item]) => [
    id, { ...item, nq: filterQuality(item.nq), hq: filterQuality(item.hq) },
  ]))
}
