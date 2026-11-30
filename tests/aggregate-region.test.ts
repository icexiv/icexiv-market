import { describe, expect, test } from 'bun:test'
import { filterRegionAggregates } from '../packages/shared/src/aggregate-region'
import type { AggregatedItemData, DataCenter } from '../packages/shared/src/types'

const dataCenters: DataCenter[] = [
  { name: '陆行鸟', region: '中国', worlds: [1044] },
  { name: '猫小胖', region: '中国', worlds: [1179] },
  { name: 'Primal', region: 'North-America', worlds: [78] },
]

describe('filterRegionAggregates', () => {
  test('drops cross-region and unknown listing prices but keeps valid regional listings', () => {
    const items = new Map<number, AggregatedItemData>([
      [5691, { itemId: 5691, nq: { minListingPrice: 58, minListingWorldId: 78 }, hq: {} }],
      [5685, { itemId: 5685, nq: { minListingPrice: 132276, minListingWorldId: 1058608 }, hq: {} }],
      [5696, { itemId: 5696, nq: { minListingPrice: 120, minListingWorldId: 1044 }, hq: {} }],
    ])
    const china = filterRegionAggregates(items, '中国', dataCenters)
    expect(china.get(5691)?.nq).toEqual({})
    expect(china.get(5685)?.nq).toEqual({})
    expect(china.get(5696)?.nq).toEqual(items.get(5696)?.nq)
    expect(filterRegionAggregates(items, 'North-America', dataCenters).get(5691)?.nq)
      .toEqual({ minListingPrice: 58, minListingWorldId: 78 })
  })

  test('validates purchases and HQ independently without changing region-only statistics', () => {
    const nq = { recentPurchasePrice: 935, recentPurchaseWorldId: 78, recentPurchaseTimestamp: 1000, averageSalePrice: 872 }
    const hq = { recentPurchasePrice: 1500, recentPurchaseWorldId: 1179, recentPurchaseTimestamp: 2000, minListingPrice: 1200 }
    const items = new Map([[1, { itemId: 1, nq, hq }]])
    expect(filterRegionAggregates(items, '中国', dataCenters).get(1)).toEqual({
      itemId: 1,
      nq: { averageSalePrice: 872 },
      hq: { recentPurchasePrice: 1500, recentPurchaseWorldId: 1179, recentPurchaseTimestamp: 2000 },
    })
    expect(filterRegionAggregates(items, '中国', []).get(1)?.hq).toEqual({})
  })
})
