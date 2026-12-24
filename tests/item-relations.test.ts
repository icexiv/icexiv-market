import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  buildItemRelationsIndex,
  computeRecipeCost,
  createDefaultRecipeSelections,
  decodeMarketProfileRelations,
  getItemExtraUses,
  getItemNpcShopPrice,
  getItemProductUses,
  getItemRecipes,
  getItemSources,
  isCrystalItem,
  mergeRecipesForDisplay,
  setItemRelationsData,
  type CompactRecipe,
  type ItemSources,
} from '../packages/shared/src/item-relations'
import type { AggregatedItemData } from '../packages/shared/src/types'

const SAMPLE_RECIPES: Record<string, readonly CompactRecipe[]> = {
  5057: [
    { id: 43, job: 1, level: 16, yield: 1, ingredients: [[5111, 3], [2, 1]] },
    { id: 189, job: 2, level: 16, yield: 1, ingredients: [[5111, 3], [3, 1]] },
  ],
  1754: [
    { id: 48, job: 1, level: 16, yield: 1, ingredients: [[5057, 2], [5364, 1], [2, 1], [5, 1]] },
  ],
  21800: [
    { id: 30305, job: 0, level: 15, yield: 1, ingredients: [[7671, 1], [5365, 2], [10, 1], [9, 1]] },
    { id: 30312, job: 1, level: 15, yield: 1, ingredients: [[7671, 1], [5058, 2], [8, 1], [11, 1]] },
    { id: 30319, job: 2, level: 15, yield: 1, ingredients: [[7671, 1], [5093, 2], [9, 1], [11, 1]] },
    { id: 30326, job: 3, level: 15, yield: 1, ingredients: [[7671, 1], [5063, 2], [10, 1], [8, 1]] },
    { id: 30333, job: 4, level: 15, yield: 1, ingredients: [[7671, 1], [5280, 2], [11, 1], [10, 1]] },
    { id: 30340, job: 5, level: 15, yield: 1, ingredients: [[7671, 1], [5334, 2], [12, 1], [10, 1]] },
    { id: 30347, job: 6, level: 15, yield: 1, ingredients: [[7671, 1], [4624, 2], [13, 1], [12, 1]] },
  ],
}

const SAMPLE_SOURCES: Record<string, ItemSources> = {
  5057: { gilShop: { price: 68 } },
  5111: { gilShop: { price: 18 } },
  21800: {
    exchanges: [
      { currencyKey: 'gc-seal', currencyItemId: 20, currencyLabel: '军票', cost: 200 },
      { currencyKey: 'item:26807', currencyItemId: 26807, currencyLabel: '双色宝石', cost: 2 },
      { currencyKey: 'item:25', currencyItemId: 25, currencyLabel: '狼印', cost: 100 },
    ],
  },
}

describe('item-relations', () => {
  beforeEach(() => {
    setItemRelationsData(SAMPLE_RECIPES, SAMPLE_SOURCES)
  })
  test('identifies shard/crystal/cluster item ids accurately', () => {
    expect(isCrystalItem(1)).toBe(false)
    expect(isCrystalItem(2)).toBe(true)
    expect(isCrystalItem(19)).toBe(true)
    expect(isCrystalItem(20)).toBe(false)
  })

  test('merges recipes that differ only in crystals while keeping distinct recipes separate', () => {
    const mergedIngot = mergeRecipesForDisplay(getItemRecipes(5057))
    expect(mergedIngot).toHaveLength(1)
    expect(mergedIngot[0].jobs).toEqual([1, 2])
    expect(mergedIngot[0].ingredients.filter((i) => !i.isCrystal)).toEqual([
      { itemId: 5111, quantity: 3, isCrystal: false },
    ])
    const crystals = mergedIngot[0].ingredients.filter((i) => i.isCrystal)
    expect(crystals.map((c) => c.itemId)).toEqual([2, 3])
    expect(crystals.every((c) => c.optionalCrystal)).toBe(true)

    // 幻象棱晶：7 职业材料组合不同，保留 7 组
    const mergedPrism = mergeRecipesForDisplay(getItemRecipes(21800))
    expect(mergedPrism).toHaveLength(7)
  })

  test('builds deduplicated reverse product-uses index across multiple recipes', () => {
    const index = buildItemRelationsIndex(
      {
        5057: [
          { id: 43, job: 1, level: 16, yield: 1, ingredients: [[5111, 3], [2, 1]] },
          { id: 189, job: 2, level: 16, yield: 1, ingredients: [[5111, 3], [3, 1]] },
        ],
      },
      {
        5111: { gilShop: { price: 18 }, gathering: [{ job: 'min', level: 15 }] },
      },
    )
    const oreUses = index.usesByIngredient.get(5111) ?? []
    expect(oreUses).toHaveLength(1)
    expect(oreUses[0]).toEqual({ resultItemId: 5057, quantity: 3, jobs: [1, 2] })
  })

  test('exposes local seed sources and npc shop prices', () => {
    expect(getItemNpcShopPrice(5057)).toBe(68)
    expect(getItemNpcShopPrice(5111)).toBe(18)
    expect(getItemNpcShopPrice(21800)).toBeNull()
    expect(getItemSources(21800)?.exchanges?.length).toBe(3)
    expect(getItemProductUses(5057).some((u) => u.resultItemId === 1754)).toBe(true)
  })

  test('sums per-job recipe costs with default NQ, custom HQ selection, and unchecked exclusions', () => {
    const ingotRecipes = getItemRecipes(5057)
    expect(ingotRecipes).toHaveLength(2)

    const bsmDefaults = createDefaultRecipeSelections(ingotRecipes[0])
    expect(bsmDefaults.get(5111)).toEqual({ enabled: true, quality: 'nq' })
    expect(bsmDefaults.get(2)).toEqual({ enabled: true, quality: 'nq' })
    expect(bsmDefaults.has(3)).toBe(false)

    const prices = new Map<number, AggregatedItemData>([
      [5111, { itemId: 5111, nq: { minListingPrice: 45 }, hq: {} }],
      [2, { itemId: 2, nq: { minListingPrice: 38 }, hq: {} }],
      [3, { itemId: 3, nq: { minListingPrice: 42 }, hq: {} }],
    ])
    const bsmCost = computeRecipeCost(ingotRecipes[0], bsmDefaults, prices, () => false)
    expect(bsmCost).toEqual({
      total: 45 * 3 + 38 * 1,
      perUnit: 173,
      selectedCount: 2,
      missingCount: 0,
      ready: true,
    })

    // 切换某材料为 HQ 并取消勾选某材料
    const axeRecipe = getItemRecipes(1754)[0]
    const axeSel = createDefaultRecipeSelections(axeRecipe)
    axeSel.set(5057, { enabled: true, quality: 'hq' })
    axeSel.set(2, { enabled: false, quality: 'nq' })
    axeSel.set(5, { enabled: false, quality: 'nq' })
    const axePrices = new Map<number, AggregatedItemData>([
      [5057, { itemId: 5057, nq: { minListingPrice: 95 }, hq: { minListingPrice: 380 } }],
      [5364, { itemId: 5364, nq: { minListingPrice: 120 }, hq: { minListingPrice: 400 } }],
    ])
    const axeCost = computeRecipeCost(axeRecipe, axeSel, axePrices, (id) => id === 5057 || id === 5364)
    expect(axeCost).toEqual({
      total: 380 * 2 + 120 * 1,
      perUnit: 880,
      selectedCount: 2,
      missingCount: 0,
      ready: true,
    })
  })

  test('decodes extended market.json profile while remaining compatible with legacy payloads', () => {
    const legacy = decodeMarketProfileRelations({
      5057: {},
      5111: {},
    })
    expect(legacy.hasData).toBe(false)
    expect(legacy.recipesByResult.size).toBe(0)
    expect(legacy.sourcesByItem.size).toBe(0)

    const extended = decodeMarketProfileRelations({
      5057: {
        r: [[43, 1, 16, 1, [[5111, 3], [2, 1]]]],
        s: { g: [68, 1], q: 2, ga: 1, fi: 1, rt: 1, lv: 1, cc: 1, v: 3 },
        u: { lv: 4, q: 2, e: 1, mo: 1, cc: 2 },
      },
      21800: {
        r: [[44, 1, 100, 2, [[5057, 1]], 3]],
        s: {
          e: [['gc_seal', 200], ['fc_credits', 300, 2], [25, 100]],
        },
      },
      5111: {
        s: { g: 18 },
      },
    })
    expect(extended.hasData).toBe(true)
    expect(extended.recipesByResult.get(5057)).toEqual([
      { id: 43, job: 1, level: 16, yield: 1, ingredients: [[5111, 3], [2, 1]] },
    ])
    expect(extended.recipesByResult.get(21800)).toEqual([
      { id: 44, job: 1, level: 100, stars: 3, yield: 2, ingredients: [[5057, 1]] },
    ])
    expect(extended.sourcesByItem.get(5057)).toEqual({
      gilShop: { price: 68, restricted: true },
      questCount: 2,
      hasGathering: true,
      hasFishing: true,
      hasRetainer: true,
      leveCount: 1,
      hasCompanyCraft: true,
      extra: [{ key: 'v', count: 3 }],
    })
    expect(extended.extraUsesByItem.get(5057)).toEqual([
      { key: 'lv', count: 4 },
      { key: 'q', count: 2 },
      { key: 'e' },
      { key: 'mo' },
      { key: 'cc', count: 2 },
    ])
    expect(extended.sourcesByItem.get(5111)).toEqual({
      gilShop: { price: 18 },
    })
    expect(extended.sourcesByItem.get(21800)).toEqual({
      exchanges: [
        { currencyKey: 'gc-seal', currencyItemId: 20, currencyLabel: '军票', cost: 200 },
        { currencyKey: 'fc-credits', currencyLabel: '部队战绩', cost: 300, receive: 2 },
        { currencyKey: 'item:25', currencyItemId: 25, cost: 100 },
      ],
    })

    // setItemRelationsData 支持透传 extraUses 并通过 getItemExtraUses 查询
    setItemRelationsData(SAMPLE_RECIPES, SAMPLE_SOURCES, { 5057: [{ key: 'lv', count: 3 }] })
    expect(getItemExtraUses(5057)).toEqual([{ key: 'lv', count: 3 }])
    expect(getItemExtraUses(21800)).toEqual([])
  })

  test('relation rows place CopyButton outside link navigation and share CopyButton with report header', () => {
    const panelSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-tree-panel.tsx', import.meta.url),
      'utf-8',
    )
    const viewSrc = readFileSync(
      new URL('../packages/ui/src/item-report/view.tsx', import.meta.url),
      'utf-8',
    )

    expect(viewSrc).toContain("import { CopyButton } from '../copy-button'")
    expect(panelSrc).toContain("import { CopyButton } from '../copy-button'")
    expect(panelSrc).toContain('<CopyButton')

    // CopyButton must sit as a sibling after </A>, never nested inside <A>...</A>
    const linkMatches = [...panelSrc.matchAll(/<A\b[\s\S]*?<\/A>/g)]
    expect(linkMatches.length).toBeGreaterThan(0)
    for (const match of linkMatches) {
      expect(match[0]).not.toContain('<CopyButton')
    }
    expect(panelSrc).toMatch(/<\/A>\s*<CopyButton\b/)
  })
})
