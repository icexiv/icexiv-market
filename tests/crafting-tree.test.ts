import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  applyMarketBuyerTax,
  buildBulkQualityOverrides,
  buildCollapseAllOverrides,
  buildCraftingGraph,
  classifyNodeRecipes,
  collectCraftingPrefetchIds,
  computeCraftingNodeTotalSavings,
  computeCraftingRootComparison,
  computeMarketBuyerTax,
  computeNodeDirectBuyTotal,
  CRAFTING_TREE_MAX_DEPTH,
  CRAFTING_TREE_MAX_NODES,
  DEFAULT_SHOPPING_GROUP_BY_WORLD,
  evaluateCraftingTree,
  formatShoppingListText,
  getNextToggleCraftMode,
  groupCraftingShoppingList,
  isCraftingNodeExpanded,
  resolveScopedMarketQualityQuote,
  solveCrossWorldPurchasePlans,
  type CraftingDataProvider,
  type CraftingNodeOverride,
} from '../packages/shared/src/crafting-tree'
import type { CompactRecipe, ItemSources } from '../packages/shared/src/item-relations'
import type { AggregatedItemData, WorldQualityMinPrices } from '../packages/shared/src/types'

function makePrice(
  itemId: number,
  nqPrice?: number,
  opts?: {
    hqPrice?: number
    nqWorld?: number
    hqWorld?: number
    worldPrices?: Record<number, WorldQualityMinPrices>
  },
): [number, AggregatedItemData] {
  const wp = opts?.worldPrices
    ? new Map<number, WorldQualityMinPrices>(
        Object.entries(opts.worldPrices).map(([k, v]) => [Number(k), v]),
      )
    : undefined
  return [
    itemId,
    {
      itemId,
      nq: {
        ...(nqPrice !== undefined ? { minListingPrice: nqPrice } : {}),
        ...(opts?.nqWorld !== undefined ? { minListingWorldId: opts.nqWorld } : {}),
      },
      hq: {
        ...(opts?.hqPrice !== undefined ? { minListingPrice: opts.hqPrice } : {}),
        ...(opts?.hqWorld !== undefined ? { minListingWorldId: opts.hqWorld } : {}),
      },
      ...(wp ? { worldPrices: wp } : {}),
    },
  ]
}

function makeProvider(
  recipes: Record<number, readonly CompactRecipe[]>,
  sources: Record<number, ItemSources> = {},
  nonHqIds: ReadonlySet<number> = new Set(),
): CraftingDataProvider {
  return {
    getRecipes: (id) => recipes[id] ?? [],
    getSources: (id) => sources[id] ?? null,
    canItemBeHq: (id) => !nonHqIds.has(id) && !(id >= 2 && id <= 19),
  }
}

describe('crafting-tree engine', () => {
  test('preserves multiple recipes of the same job and classifies crystal-only vs multi-material groups', () => {
    const crystalOnly: CompactRecipe[] = [
      { id: 10, job: 1, level: 50, yield: 1, ingredients: [[100, 3], [2, 2]] },
      { id: 11, job: 2, level: 50, yield: 1, ingredients: [[100, 3], [3, 2]] },
    ]
    const classifiedCrystal = classifyNodeRecipes(crystalOnly)
    expect(classifiedCrystal.kind).toBe('crystal-only')
    expect(classifiedCrystal.groups).toHaveLength(1)
    expect(classifiedCrystal.groups[0]!.recipes.map((r) => r.id)).toEqual([10, 11])

    // 同职业多配方（以前会被 job 去重丢弃）
    const sameJobMulti: CompactRecipe[] = [
      { id: 201, job: 1, level: 50, yield: 1, ingredients: [[100, 2], [2, 1]] },
      { id: 202, job: 1, level: 50, yield: 1, ingredients: [[101, 2], [2, 1]] },
    ]
    const classifiedSameJob = classifyNodeRecipes(sameJobMulti)
    expect(classifiedSameJob.kind).toBe('multi-material')
    expect(classifiedSameJob.groups).toHaveLength(2)

    const provider = makeProvider({ 500: sameJobMulti })
    const prices = new Map([
      makePrice(500, 1000),
      makePrice(100, 300),
      makePrice(101, 100),
      makePrice(2, 10),
    ])
    const res = evaluateCraftingTree(500, prices, { includeCrystals: true, includeTax: false }, provider)
    expect(res.root.evaluatedRecipes).toHaveLength(2)
    expect(res.root.bestRecipe?.recipe.id).toBe(202)
    expect(res.root.craftUnitPrice).toBe(210)
    expect(res.root.autoDecision).toBe('craft')
  })

  test('detects cycles in DFS and truncates cyclic edges to direct buy without infinite recursion', () => {
    // 环: 1000 -> 1001 -> 1002 -> 1000，外加自环 1002 -> 1002
    const provider = makeProvider({
      1000: [{ id: 1, job: 0, level: 10, yield: 1, ingredients: [[1001, 1], [2, 1]] }],
      1001: [{ id: 2, job: 0, level: 10, yield: 1, ingredients: [[1002, 2]] }],
      1002: [{ id: 3, job: 0, level: 10, yield: 1, ingredients: [[1000, 1], [1002, 1]] }],
    })
    const graph = buildCraftingGraph(1000, provider.getRecipes)
    expect(graph.hasCycles).toBe(true)
    const node1002 = graph.nodes.get(1002)!
    expect(node1002.recipes[0]!.hasCycleEdge).toBe(true)
    expect(node1002.recipes[0]!.edges.every((e) => e.isCycle)).toBe(true)

    const prices = new Map([
      makePrice(1000, 500),
      makePrice(1001, 400),
      makePrice(1002, 50),
      makePrice(2, 10),
    ])
    const res = evaluateCraftingTree(1000, prices, { includeCrystals: true, includeTax: false }, provider)
    // 1002 环边截断为直购（1000=500 + 1002=50 = 550 > 50），因此 1002 选择直购 50
    expect(res.nodes.get(1002)!.decision).toBe('buy')
    // 1001 自搓成本 2*50 = 100 < 400 -> 自搓
    expect(res.nodes.get(1001)!.decision).toBe('craft')
    expect(res.root.craftUnitPrice).toBe(110)
    expect(res.craftingSteps.map((s) => s.itemId)).toEqual([1001, 1000])
  })

  test('enforces MAX_DEPTH and MAX_NODES guardrails cleanly', () => {
    const recipes: Record<number, CompactRecipe[]> = {}
    for (let i = 1; i <= 12; i++) {
      recipes[i] = [{ id: i, job: 0, level: 1, yield: 1, ingredients: [[i + 1, 1]] }]
    }
    const graphDepth = buildCraftingGraph(1, (id) => recipes[id] ?? [])
    expect(graphDepth.maxDepth).toBe(CRAFTING_TREE_MAX_DEPTH)
    expect(graphDepth.truncatedByDepth).toBe(true)
    // 深度 0..6 共 7 个节点，深度 6 的节点被截断为叶子
    expect(graphDepth.nodes.get(7)?.truncatedByDepth).toBe(true)
    expect(graphDepth.nodes.get(7)?.recipes).toHaveLength(0)

    // MAX_NODES 限制
    const wideRecipes: Record<number, CompactRecipe[]> = {
      1: [
        {
          id: 1,
          job: 0,
          level: 1,
          yield: 1,
          ingredients: Array.from({ length: 30 }, (_, idx) => [100 + idx, 1] as const),
        },
      ],
    }
    const graphNodes = buildCraftingGraph(1, (id) => wideRecipes[id] ?? [], { maxNodes: 10 })
    expect(graphNodes.maxNodes).toBe(10)
    expect(graphNodes.nodes.size).toBe(10)
    expect(graphNodes.truncatedByNodes).toBe(true)
    expect(CRAFTING_TREE_MAX_NODES).toBe(200)
  })

  test('topologically merges shared DAG intermediates with yield > 1 to avoid double-rounding', () => {
    // 成品 1 需要: 1× 分支A (2) + 1× 分支B (3)
    // 分支A 需要: 2× 共享半成品M (4)
    // 分支B 需要: 1× 共享半成品M (4)
    // 共享半成品M 每次产出 yield = 3，需要 2× 原料R (5) + 1× 火水晶 (2)
    // 总需求 D(M) = 2 + 1 = 3 -> 仅需制作 ceil(3/3) = 1 次，余料 0，原料R 仅需 2 个（而非各算一次变成 4 个）
    const provider = makeProvider({
      1: [{ id: 1, job: 1, level: 90, yield: 1, ingredients: [[20, 1], [30, 1]] }],
      20: [{ id: 2, job: 1, level: 85, yield: 1, ingredients: [[40, 2]] }],
      30: [{ id: 3, job: 2, level: 85, yield: 1, ingredients: [[40, 1]] }],
      40: [{ id: 4, job: 6, level: 80, yield: 3, ingredients: [[50, 2], [8, 1]] }],
    })
    const prices = new Map([
      makePrice(1, 5000),
      makePrice(20, 2000),
      makePrice(30, 2000),
      makePrice(40, 500),
      makePrice(50, 30),
      makePrice(8, 15),
    ])

    const res = evaluateCraftingTree(1, prices, { targetCount: 1, includeCrystals: true, includeTax: false }, provider)
    // 40 单次产 3 成本 2*30+15 = 75 -> 25/个 < 500 -> 自搓
    expect(res.nodes.get(40)!.decision).toBe('craft')
    expect(res.nodes.get(20)!.decision).toBe('craft')
    expect(res.nodes.get(30)!.decision).toBe('craft')

    // 共享半成品 40 精确合并为 1 批
    const step40 = res.craftingSteps.find((s) => s.itemId === 40)!
    expect(step40.needed).toBe(3)
    expect(step40.crafts).toBe(1)
    expect(step40.produced).toBe(3)
    expect(step40.surplus).toBe(0)
    expect(res.surplusItems).toHaveLength(0)

    // 采购清单只有 2 个原料 50 和 1 个水晶 8
    expect(res.shoppingList).toEqual([
      { itemId: 50, category: 'market', quantity: 2, quality: 'nq', unitPrice: 30, totalPrice: 60, buySource: 'market', worldId: undefined, npcRestricted: undefined },
      { itemId: 8, category: 'crystal', quantity: 1, quality: 'nq', unitPrice: 15, totalPrice: 15, buySource: 'market', worldId: undefined, npcRestricted: undefined },
    ])
    expect(res.batchTotalCost).toBe(75)

    // 逆拓扑序：40 必须在 20、30 之前，20、30 必须在 1 之前
    const order = res.craftingSteps.map((s) => s.itemId)
    expect(order.indexOf(40)).toBeLessThan(order.indexOf(20))
    expect(order.indexOf(40)).toBeLessThan(order.indexOf(30))
    expect(order.indexOf(20)).toBeLessThan(order.indexOf(1))
    expect(order.indexOf(30)).toBeLessThan(order.indexOf(1))

    // 当 targetCount = 2 时，D(40) = 6 -> 2 批无余料；如果 30 改需 2×40 则 D(40) = 4 -> 2 批余 2
    const providerSurplus = makeProvider({
      1: [{ id: 1, job: 1, level: 90, yield: 1, ingredients: [[20, 1], [30, 1]] }],
      20: [{ id: 2, job: 1, level: 85, yield: 1, ingredients: [[40, 2]] }],
      30: [{ id: 3, job: 2, level: 85, yield: 1, ingredients: [[40, 2]] }],
      40: [{ id: 4, job: 6, level: 80, yield: 3, ingredients: [[50, 2], [8, 1]] }],
    })
    const resSurplus = evaluateCraftingTree(1, prices, { targetCount: 1, includeCrystals: true, includeTax: false }, providerSurplus)
    const s40 = resSurplus.craftingSteps.find((s) => s.itemId === 40)!
    expect(s40.needed).toBe(4)
    expect(s40.crafts).toBe(2)
    expect(s40.produced).toBe(6)
    expect(s40.surplus).toBe(2)
    expect(resSurplus.surplusItems).toEqual([{ itemId: 40, surplus: 2, produced: 6, needed: 4 }])
    expect(resSurplus.batchTotalCost).toBe(150)
  })

  test('completeness-first protection prevents out-of-stock recipes from falsely beating direct buy', () => {
    // 节点 200 直购 500 Gil；配方A 缺一项材料（已报价部分仅 10 Gil）；配方B 完整报价 400 Gil
    const provider = makeProvider({
      100: [{ id: 1, job: 0, level: 50, yield: 1, ingredients: [[200, 1], [300, 1]] }],
      200: [
        { id: 21, job: 0, level: 40, yield: 1, ingredients: [[201, 1], [202, 1]] }, // 202 缺货
        { id: 22, job: 1, level: 40, yield: 1, ingredients: [[203, 1]] },           // 完整 400
      ],
      300: [
        { id: 31, job: 0, level: 40, yield: 1, ingredients: [[301, 1], [302, 1]] }, // 302 缺货，仅此一条配方
      ],
    })
    const prices = new Map([
      makePrice(100, 1500),
      makePrice(200, 500),
      makePrice(201, 10),
      // 202 缺货！
      makePrice(203, 400),
      makePrice(300, 300),
      makePrice(301, 5),
      // 302 缺货！
    ])

    const res = evaluateCraftingTree(100, prices, { includeTax: false }, provider)
    // 200 的最优配方应是完整报价的 22（400 Gil），绝不能选残缺低价的 21（10+ Gil）
    expect(res.nodes.get(200)!.bestRecipe?.recipe.id).toBe(22)
    expect(res.nodes.get(200)!.decision).toBe('craft')
    expect(res.nodes.get(200)!.effectiveUnitPrice).toBe(400)

    // 300 唯一配方缺货，而直购 300 Gil 有完整报价 -> 必须选直购而非自搓
    expect(res.nodes.get(300)!.autoDecision).toBe('buy')
    expect(res.nodes.get(300)!.decision).toBe('buy')
    expect(res.nodes.get(300)!.effectiveUnitPrice).toBe(300)
    expect(res.root.craftUnitPrice).toBe(700)
    expect(res.root.craftMissingCount).toBe(0)
  })

  test('compares unrestricted NPC gil shop prices against market prices and respects HQ / toggle flags', () => {
    const provider = makeProvider(
      {
        5057: [{ id: 1, job: 1, level: 16, yield: 1, ingredients: [[5111, 3], [5112, 1], [2, 1]] }],
      },
      {
        5111: { gilShop: { price: 18 } },                    // 无限制商店 18 < 板子 80
        5112: { gilShop: { price: 50, restricted: true } },  // 受限商店（默认不计入）
      },
    )
    const prices = new Map([
      makePrice(5057, 500),
      makePrice(5111, 80, { hqPrice: 200 }),
      makePrice(5112, 120),
      makePrice(2, 30),
    ])

    // 开启计入水晶 + 默认开启含 NPC 商店价（不含受限），关闭含税验证纯基础逻辑
    const resDefault = evaluateCraftingTree(5057, prices, { includeCrystals: true, includeTax: false }, provider)
    expect(resDefault.nodes.get(5111)!.buySource).toBe('npc')
    expect(resDefault.nodes.get(5111)!.buyUnitPrice).toBe(18)
    expect(resDefault.nodes.get(5112)!.buySource).toBe('market')
    expect(resDefault.nodes.get(5112)!.buyUnitPrice).toBe(120)
    expect(resDefault.batchTotalCost).toBe(18 * 3 + 120 + 30)
    expect(resDefault.shoppingList.find((i) => i.itemId === 5111)?.category).toBe('npc')

    // 关闭含 NPC 商店价
    const resNoNpc = evaluateCraftingTree(5057, prices, { includeCrystals: true, includeNpcShop: false, includeTax: false }, provider)
    expect(resNoNpc.nodes.get(5111)!.buySource).toBe('market')
    expect(resNoNpc.nodes.get(5111)!.buyUnitPrice).toBe(80)
    expect(resNoNpc.batchTotalCost).toBe(80 * 3 + 120 + 30)

    // 开启受限商店
    const resRestricted = evaluateCraftingTree(5057, prices, { includeCrystals: true, includeRestrictedNpc: true, includeTax: false }, provider)
    expect(resRestricted.nodes.get(5112)!.buySource).toBe('npc')
    expect(resRestricted.nodes.get(5112)!.buyUnitPrice).toBe(50)

    // 若把 5111 切为 HQ，NPC 商店不卖 HQ -> 走板子 HQ 价 200
    const overrides = new Map<number, CraftingNodeOverride>([[5111, { quality: 'hq' }]])
    const resHq = evaluateCraftingTree(5057, prices, { includeCrystals: true, includeTax: false, overrides }, provider)
    expect(resHq.nodes.get(5111)!.quality).toBe('hq')
    expect(resHq.nodes.get(5111)!.buySource).toBe('market')
    expect(resHq.nodes.get(5111)!.buyUnitPrice).toBe(200)
  })

  test('supports overrides (disabled, lock buy/craft, recipeId, includeCrystals=false) consistently across DAG', () => {
    const provider = makeProvider({
      100: [{ id: 1, job: 1, level: 50, yield: 1, ingredients: [[200, 2], [2, 3]] }],
      200: [
        { id: 21, job: 1, level: 40, yield: 1, ingredients: [[301, 1], [2, 1]] },
        { id: 22, job: 2, level: 40, yield: 1, ingredients: [[302, 1], [3, 1]] },
      ],
    })
    const prices = new Map([
      makePrice(100, 1000),
      makePrice(200, 200),
      makePrice(301, 50),
      makePrice(302, 90),
      makePrice(2, 10),
      makePrice(3, 10),
    ])

    // 1. 默认不计入水晶（includeCrystals 默认为 false）
    const noCrystals = evaluateCraftingTree(100, prices, { includeTax: false }, provider)
    expect(noCrystals.batchTotalCost).toBe(100) // 2 * 50
    expect(noCrystals.shoppingList.some((i) => i.category === 'crystal')).toBe(false)
    expect(noCrystals.shoppingList.reduce((s, i) => s + (i.totalPrice ?? 0), 0)).toBe(noCrystals.batchTotalCost)

    // 2. 锁定节点 200 使用 recipeId 22
    const lockRecipe = evaluateCraftingTree(
      100,
      prices,
      { includeCrystals: true, includeTax: false, overrides: new Map([[200, { recipeId: 22 }]]) },
      provider,
    )
    expect(lockRecipe.nodes.get(200)!.selectedRecipe?.recipe.id).toBe(22)
    expect(lockRecipe.nodes.get(200)!.isRecipeOverridden).toBe(true)
    expect(lockRecipe.shoppingList.some((i) => i.itemId === 302)).toBe(true)

    // 3. 锁定节点 200 为直购
    const lockBuy = evaluateCraftingTree(
      100,
      prices,
      { includeCrystals: true, includeTax: false, overrides: new Map([[200, { mode: 'buy' }]]) },
      provider,
    )
    expect(lockBuy.nodes.get(200)!.decision).toBe('buy')
    expect(lockBuy.craftingSteps.map((s) => s.itemId)).toEqual([100])
    expect(lockBuy.batchTotalCost).toBe(2 * 200 + 3 * 10)

    // 4. 标记节点 200 为已有库存（disabled）
    const disabledNode = evaluateCraftingTree(
      100,
      prices,
      { includeCrystals: true, includeTax: false, overrides: new Map([[200, { disabled: true }]]) },
      provider,
    )
    expect(disabledNode.nodes.get(200)!.effectiveUnitPrice).toBe(0)
    expect(disabledNode.craftingSteps.map((s) => s.itemId)).toEqual([100])
    expect(disabledNode.batchTotalCost).toBe(3 * 10)
  })

  test('prioritizes primary tree and alternative direct ingredients within prefetch limit', () => {
    const provider = makeProvider({
      1: [
        { id: 1, job: 0, level: 50, yield: 1, ingredients: [[10, 1], [11, 1]] },
        { id: 2, job: 1, level: 50, yield: 1, ingredients: [[20, 1], [21, 1]] },
      ],
      10: [{ id: 10, job: 0, level: 40, yield: 1, ingredients: [[100, 1]] }],
      20: [{ id: 20, job: 1, level: 40, yield: 1, ingredients: [[200, 1]] }],
    })
    const graph = buildCraftingGraph(1, provider.getRecipes)
    const ids = collectCraftingPrefetchIds(graph, undefined, 100)
    // 主树 (1, 10, 11, 100) 排在备选配方直接材料 (20, 21) 前，最后才是备选深层 (200)
    expect(ids.slice(0, 4)).toEqual([1, 10, 11, 100])
    expect(ids.slice(4, 6)).toEqual([20, 21])
    expect(ids[6]).toBe(200)

    const capped = collectCraftingPrefetchIds(graph, undefined, 4)
    expect(capped).toEqual([1, 10, 11, 100])
  })

  test('formats plain text shopping list by category or grouped by world for cross-server shopping', () => {
    const provider = makeProvider(
      {
        5001: [{ id: 1, job: 1, level: 50, yield: 1, ingredients: [[5010, 2], [5011, 1], [5012, 3], [2, 4]] }],
      },
      {
        5012: { gilShop: { price: 10 } },
      },
    )
    const prices = new Map([
      makePrice(5001, 5000),
      makePrice(5010, 200, { nqWorld: 1043 }),
      makePrice(5011, 150, { nqWorld: 1045 }),
      makePrice(5012, 50, { nqWorld: 1043 }),
      makePrice(2, 20, { nqWorld: 1043 }),
    ])
    const res = evaluateCraftingTree(5001, prices, { includeCrystals: true }, provider)

    const names: Record<number, string> = { 5010: '黑星石', 5011: '玫瑰石榴石', 5012: '低级矿石', 2: '火之碎晶' }
    const worlds: Record<number, string> = { 1043: '紫水栈桥', 1045: '摩杜纳' }

    const byCategory = formatShoppingListText(res.shoppingList, {
      getItemName: (id) => names[id] ?? `#${id}`,
      getWorldName: (id) => worlds[id] ?? null,
    })
    expect(byCategory).toContain('[市场板子]')
    expect(byCategory).toContain('[NPC 商店]')
    expect(byCategory).toContain('[水晶]')
    expect(byCategory).toContain('黑星石 ×2')

    const byWorld = formatShoppingListText(res.shoppingList, {
      getItemName: (id) => names[id] ?? `#${id}`,
      getWorldName: (id) => worlds[id] ?? null,
      groupByWorld: true,
    })
    expect(byWorld).toContain('[紫水栈桥]')
    expect(byWorld).toContain('[摩杜纳]')
    expect(byWorld).toContain('[NPC 商店]')
  })

  test('scales node crafting savings by branch quantity and stays exact with direct-buy minus subtotal', () => {
    // 复现 #/item/51272 场景：损毁的水道部件 ×2（直购单价 988,888 vs 自搓单价 22,626）、切石 ×7（单件省 133）
    const provider = makeProvider({
      51272: [
        { id: 1, job: 0, level: 100, yield: 1, ingredients: [[51273, 2], [51274, 7]] },
      ],
      51273: [
        { id: 2, job: 1, level: 100, yield: 1, ingredients: [[9001, 1]] },
      ],
      51274: [
        { id: 3, job: 3, level: 90, yield: 1, ingredients: [[9002, 1]] },
      ],
      // yield > 1 的小数摊薄单价场景：每次产 3，材料总价 100 -> 单价 33.333...
      60000: [
        { id: 4, job: 6, level: 90, yield: 3, ingredients: [[9003, 1]] },
      ],
    })
    const prices = new Map([
      makePrice(51272, 2_500_000),
      makePrice(51273, 988_888),
      makePrice(9001, 22_626),
      makePrice(51274, 500),
      makePrice(9002, 367),
      makePrice(60000, 100),
      makePrice(9003, 100),
    ])

    const res = evaluateCraftingTree(51272, prices, { targetCount: 1, includeTax: false }, provider)
    const partNode = res.nodes.get(51273)!
    const stoneNode = res.nodes.get(51274)!

    expect(partNode.savingsPerUnit).toBe(966_262)
    expect(computeCraftingNodeTotalSavings(partNode, 1)).toBe(966_262)
    expect(computeCraftingNodeTotalSavings(partNode, 2)).toBe(1_932_524)
    expect(Math.round(partNode.buyUnitPrice! * 2) - Math.round(partNode.craftUnitPrice! * 2)).toBe(1_932_524)

    expect(stoneNode.savingsPerUnit).toBe(133)
    expect(computeCraftingNodeTotalSavings(stoneNode, 7)).toBe(931)
    expect(Math.round(stoneNode.buyUnitPrice! * 7) - Math.round(stoneNode.craftUnitPrice! * 7)).toBe(931)

    // yield > 1 分数单价：总省额与四舍五入后的「直购总价 - 估算小计」恒等
    const fracRes = evaluateCraftingTree(60000, prices, { targetCount: 2, includeTax: false }, provider)
    const fracRoot = fracRes.root
    for (const qty of [1, 2, 3, 5]) {
      const expected = Math.round(fracRoot.buyUnitPrice! * qty) - Math.round(fracRoot.craftUnitPrice! * qty)
      expect(computeCraftingNodeTotalSavings(fracRoot, qty)).toBe(expected)
    }

    // 非法数量或缺失直购/配方报价时返回 null
    expect(computeCraftingNodeTotalSavings(partNode, 0)).toBeNull()
    expect(computeCraftingNodeTotalSavings(partNode, -2)).toBeNull()
    expect(
      computeCraftingNodeTotalSavings(
        { buyUnitPrice: 100, craftUnitPrice: 50, craftMissingCount: 1, savingsPerUnit: 50 },
        3,
      ),
    ).toBeNull()
  })

  test('unifies expand=craft and collapse=buy with DP defaults, collapse-all, bulk HQ/NQ, and parent exclusion', () => {
    // 1000 (成品) = 2× 2000 (昂贵半成品，自搓更省) + 3× 3000 (便宜半成品，直购更省) + 2× 4000 (原料，可 HQ)
    // 2000 = 2× 2100 (二级自搓更省) -> 2100 = 2× 2110 (底层原料)
    // 3000 = 2× 3100 (底层原料，昂贵)
    const provider = makeProvider({
      1000: [{ id: 1, job: 1, level: 100, yield: 1, ingredients: [[2000, 2], [3000, 3], [4000, 2]] }],
      2000: [{ id: 2, job: 0, level: 100, yield: 1, ingredients: [[2100, 2]] }],
      2100: [{ id: 3, job: 0, level: 100, yield: 1, ingredients: [[2110, 2]] }],
      3000: [{ id: 4, job: 1, level: 100, yield: 1, ingredients: [[3100, 2]] }],
    })
    const prices = new Map([
      makePrice(1000, 100_000, { hqPrice: 120_000 }),
      makePrice(2000, 30_000, { hqPrice: 40_000 }),
      makePrice(2100, 10_000, { hqPrice: 12_000 }),
      makePrice(2110, 500, { hqPrice: 900 }),
      makePrice(3000, 1_800, { hqPrice: 8_000 }),
      makePrice(3100, 3_000),
      makePrice(4000, 400, { hqPrice: 1_200 }),
    ])

    // 1. DP 默认态：2000 与 2100 自动展开自搓，3000 默认收起直购（includeTax=false 校验零回归）
    const resDefault = evaluateCraftingTree(1000, prices, { includeTax: false }, provider)
    expect(isCraftingNodeExpanded(resDefault.nodes.get(2000))).toBe(true)
    expect(isCraftingNodeExpanded(resDefault.nodes.get(2100))).toBe(true)
    expect(isCraftingNodeExpanded(resDefault.nodes.get(3000))).toBe(false)
    expect(isCraftingNodeExpanded(resDefault.nodes.get(4000))).toBe(false)
    // 采购清单 = 8×2110 (4,000) + 3×3000 (5,400) + 2×4000 (800) = 10,200
    expect(resDefault.batchTotalCost).toBe(8 * 500 + 3 * 1_800 + 2 * 400)
    expect(resDefault.shoppingList.map((i) => i.itemId).sort((a, b) => a - b)).toEqual([2110, 3000, 4000])
    expect(resDefault.craftingSteps.map((s) => s.itemId)).toEqual([2100, 2000, 1000])

    // 2. 点击收起 2000 -> 立即改为直购，2100 不再出现在制作工序与采购清单中
    expect(getNextToggleCraftMode(resDefault.nodes.get(2000)!)).toBe('buy')
    const resCollapse2000 = evaluateCraftingTree(
      1000,
      prices,
      { includeTax: false, overrides: new Map([[2000, { mode: getNextToggleCraftMode(resDefault.nodes.get(2000)!) }]]) },
      provider,
    )
    expect(isCraftingNodeExpanded(resCollapse2000.nodes.get(2000))).toBe(false)
    expect(resCollapse2000.batchTotalCost).toBe(2 * 30_000 + 3 * 1_800 + 2 * 400)
    expect(resCollapse2000.craftingSteps.map((s) => s.itemId)).toEqual([1000])
    expect(resCollapse2000.shoppingList.map((i) => i.itemId).sort((a, b) => a - b)).toEqual([2000, 3000, 4000])

    // 3. 再次点击展开 2000 -> 返回 'auto' 恢复自搓
    expect(getNextToggleCraftMode(resCollapse2000.nodes.get(2000)!)).toBe('auto')

    // 4. 全部收起（深度=1）：所有可制作子节点收起为直购，工序仅剩根节点
    const collapsedOverrides = buildCollapseAllOverrides(resDefault)
    const resCollapsedAll = evaluateCraftingTree(1000, prices, { includeTax: false, overrides: collapsedOverrides }, provider)
    expect(isCraftingNodeExpanded(resCollapsedAll.nodes.get(2000))).toBe(false)
    expect(isCraftingNodeExpanded(resCollapsedAll.nodes.get(3000))).toBe(false)
    expect(resCollapsedAll.craftingSteps.map((s) => s.itemId)).toEqual([1000])
    expect(resCollapsedAll.batchTotalCost).toBe(2 * 30_000 + 3 * 1_800 + 2 * 400)

    // 5. 优先 HQ 批量切换：3000（即使 HQ 8,000 > 自搓 6,000）锁定直购 HQ，不会意外自动展开
    const hqOverrides = buildBulkQualityOverrides(resDefault, 'hq')
    const resHq = evaluateCraftingTree(1000, prices, { includeTax: false, overrides: hqOverrides }, provider)
    expect(isCraftingNodeExpanded(resHq.nodes.get(3000))).toBe(false)
    expect(resHq.nodes.get(3000)!.quality).toBe('hq')
    expect(resHq.nodes.get(2110)!.quality).toBe('hq')
    expect(resHq.nodes.get(4000)!.quality).toBe('hq')
    expect(resHq.batchTotalCost).toBe(8 * 900 + 3 * 8_000 + 2 * 1_200)
    expect(resHq.shoppingList.find((i) => i.itemId === 3000)?.quality).toBe('hq')

    // 切回全 NQ：清除品质覆盖
    const nqOverrides = buildBulkQualityOverrides(resHq, 'nq', hqOverrides)
    const resBackNq = evaluateCraftingTree(1000, prices, { includeTax: false, overrides: nqOverrides }, provider)
    expect(resBackNq.nodes.get(3000)!.quality).toBe('nq')
    expect(resBackNq.nodes.get(2110)!.quality).toBe('nq')
    expect(resBackNq.batchTotalCost).toBe(resDefault.batchTotalCost)

    // 6. 取消勾选父节点 2000（disabled: true）：整支子树跳过，成本/清单/工序同步剔除 2000、2100、2110
    const resExcludeParent = evaluateCraftingTree(
      1000,
      prices,
      { includeTax: false, overrides: new Map([[2000, { disabled: true }]]) },
      provider,
    )
    expect(isCraftingNodeExpanded(resExcludeParent.nodes.get(2000))).toBe(false)
    expect(resExcludeParent.batchTotalCost).toBe(3 * 1_800 + 2 * 400)
    expect(resExcludeParent.shoppingList.map((i) => i.itemId).sort((a, b) => a - b)).toEqual([3000, 4000])
    expect(resExcludeParent.craftingSteps.map((s) => s.itemId)).toEqual([1000])
  })

  test('solves cross-world purchase plans (K=1/2/3, 1-swap, out-of-stock demotion, NPC universal) and falls back to crafting when locked world lacks intermediate', () => {
    // 4 个服务器：101, 102, 103, 104
    // 5 个材料：A(10), B(20), C(30), D(40), NPC料(50, NPC=25)
    // - 104 缺最贵的 A(10)，其余极便宜（局部总价低但缺货，单服排序必须沉底并标 缺 1 项！）
    // - 101 全部有货，单服最优 (A=100, B=100, C=100, D=100) = 400 + 25 = 425
    // - 102 + 103 组合：A 在 102 仅 20，B 在 102 仅 20，C 在 103 仅 20，D 在 103 仅 20 -> 两服总价 80 + 25 = 105！
    //   （且贪心从 101 出发时，1-swap 必须把 101 替换成 102/103 组合找到最优解 105！）
    const provider = makeProvider(
      {
        9000: [{ id: 1, job: 0, level: 100, yield: 1, ingredients: [[1010, 1], [1020, 1], [1030, 1], [1040, 1], [1050, 1], [14, 5]] }],
      },
      {
        1050: { gilShop: { price: 25 } },
      },
    )
    const prices = new Map([
      makePrice(9000, 1000),
      makePrice(1010, 20, { nqWorld: 102, worldPrices: { 101: { nq: 100 }, 102: { nq: 20 }, 103: { nq: 200 } } }), // 104 缺货
      makePrice(1020, 10, { nqWorld: 104, worldPrices: { 101: { nq: 100 }, 102: { nq: 20 }, 103: { nq: 200 }, 104: { nq: 10 } } }),
      makePrice(1030, 10, { nqWorld: 104, worldPrices: { 101: { nq: 100 }, 102: { nq: 200 }, 103: { nq: 20 }, 104: { nq: 10 } } }),
      makePrice(1040, 10, { nqWorld: 104, worldPrices: { 101: { nq: 100 }, 102: { nq: 200 }, 103: { nq: 20 }, 104: { nq: 10 } } }),
      makePrice(1050, 80, { nqWorld: 101, worldPrices: { 101: { nq: 80 } } }), // NPC 25 全服通用
      makePrice(14, 100, { nqWorld: 101, worldPrices: { 101: { nq: 100 } } }), // 水晶默认不计入
    ])

    const fullRes = evaluateCraftingTree(9000, prices, { includeTax: false }, provider)
    // 默认不计水晶：全区最低 = 20(102) + 10(104) + 10(104) + 10(104) + 25(NPC) = 75
    expect(fullRes.batchTotalCost).toBe(75)
    expect(fullRes.shoppingList.some((i) => i.itemId === 14)).toBe(false)

    const analysis = solveCrossWorldPurchasePlans(fullRes.shoppingList, fullRes.nodes, [101, 102, 103, 104], true, false)
    expect(analysis.all.totalCost).toBe(75)
    expect(analysis.all.missingCount).toBe(0)
    expect(analysis.all.usedWorldIds.sort((a, b) => a - b)).toEqual([102, 104])

    // 单服排序：全部有货的 101(425) < 102(465) = 103(465) 排在前面，缺 A 的 104(55, 缺 1 项) 必须沉底！
    expect(analysis.singleWorlds.map((w) => w.worldIds[0])).toEqual([101, 102, 103, 104])
    expect(analysis.singleWorlds[0]!.totalCost).toBe(425)
    expect(analysis.singleWorlds[0]!.missingCount).toBe(0)
    expect(analysis.singleWorlds[0]!.deltaFromAll).toBe(350)
    expect(analysis.singleWorlds[3]!.worldIds[0]).toBe(104)
    expect(analysis.singleWorlds[3]!.missingCount).toBe(1)
    expect(analysis.singleWorlds[3]!.deltaFromAll).toBeNull()

    // 1-swap 校验：扩展到 5 服场景（全区涉及 4 服，触发 K=3 / K=2 / K=1）
    const prices4 = new Map([
      makePrice(9000, 1000),
      makePrice(1010, 20, { nqWorld: 102, worldPrices: { 101: { nq: 100 }, 102: { nq: 20 }, 103: { nq: 200 }, 105: { nq: 200 } } }),
      makePrice(1020, 15, { nqWorld: 105, worldPrices: { 101: { nq: 100 }, 102: { nq: 20 }, 103: { nq: 200 }, 104: { nq: 18 }, 105: { nq: 15 } } }),
      makePrice(1030, 12, { nqWorld: 103, worldPrices: { 101: { nq: 100 }, 102: { nq: 200 }, 103: { nq: 12 }, 104: { nq: 19 }, 105: { nq: 200 } } }),
      makePrice(1040, 10, { nqWorld: 104, worldPrices: { 101: { nq: 100 }, 102: { nq: 200 }, 103: { nq: 20 }, 104: { nq: 10 }, 105: { nq: 200 } } }),
      makePrice(1050, 80, { nqWorld: 101, worldPrices: { 101: { nq: 80 } } }),
    ])
    const full4 = evaluateCraftingTree(9000, prices4, { includeTax: false }, provider)
    const analysis4 = solveCrossWorldPurchasePlans(full4.shoppingList, full4.nodes, [101, 102, 103, 104, 105], true, false)
    expect(analysis4.all.usedWorldIds.length).toBe(4)
    expect(analysis4.limitPlans.map((p) => p.maxWorlds)).toEqual([3, 2, 1])
    const plan2 = analysis4.limitPlans.find((p) => p.maxWorlds === 2)!
    // K=2 最优组合通过 1-swap 摆脱单服种子 101，找到全局最优 {102, 104} = 20+18+19+10+25 = 92
    expect(plan2.totalCost).toBe(92)
    expect(plan2.usedWorldIds.sort((a, b) => a - b)).toEqual([102, 104])
    expect(plan2.deltaFromAll).toBe(92 - analysis4.all.totalCost)

    // 限定 allowedWorldIds 后的树重算 + 缺货自动展开自搓兜底：
    // 成品 8000 需 1× 半成品 8001；8001 可用 1× 原料 8002 自搓
    // 全区：8001 在 201 服仅售 100（直购更省），8002 在 202 服售 150
    // 限定仅在 202 服采购时：8001 在 202 服无货，DP 自动展开 8001 改为自搓并采购 202 服的 8002 (150)！
    const fallbackProvider = makeProvider({
      8000: [{ id: 10, job: 1, level: 100, yield: 1, ingredients: [[8001, 1]] }],
      8001: [{ id: 11, job: 1, level: 100, yield: 1, ingredients: [[8002, 1]] }],
    })
    const fallbackPrices = new Map([
      makePrice(8000, 500, { nqWorld: 201, worldPrices: { 201: { nq: 500 }, 202: { nq: 500 } } }),
      makePrice(8001, 100, { nqWorld: 201, worldPrices: { 201: { nq: 100 } } }), // 202 服无货
      makePrice(8002, 150, { nqWorld: 202, worldPrices: { 202: { nq: 150 } } }),
    ])
    const resAll = evaluateCraftingTree(8000, fallbackPrices, { includeTax: false }, fallbackProvider)
    expect(isCraftingNodeExpanded(resAll.nodes.get(8001))).toBe(false)
    expect(resAll.batchTotalCost).toBe(100)
    expect(resAll.craftingSteps.map((s) => s.itemId)).toEqual([8000])

    const resWorld202 = evaluateCraftingTree(
      8000,
      fallbackPrices,
      { includeTax: false, allowedWorldIds: new Set([202]) },
      fallbackProvider,
    )
    expect(isCraftingNodeExpanded(resWorld202.nodes.get(8001))).toBe(true)
    expect(resWorld202.batchTotalCost).toBe(150)
    expect(resWorld202.batchMissingCount).toBe(0)
    expect(resWorld202.shoppingList.map((i) => ({ id: i.itemId, w: i.worldId }))).toEqual([{ id: 8002, w: 202 }])
    expect(resWorld202.craftingSteps.map((s) => s.itemId)).toEqual([8001, 8000])

    // 校验 resolveScopedMarketQualityQuote 在无货服返回 null
    expect(resolveScopedMarketQualityQuote(fallbackPrices.get(8001), 'nq', new Set([202])).price).toBeNull()
    expect(resolveScopedMarketQualityQuote(fallbackPrices.get(8001), 'nq', new Set([201]))).toEqual({
      price: 100,
      worldId: 201,
    })
  })

  test('inline job tabs reuse craft job icons, preferences stay decoupled from reset, and desktop checkbox uses factory', () => {
    const pickerSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-recipe-picker.tsx', import.meta.url),
      'utf-8',
    )
    const panelSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-tree-panel.tsx', import.meta.url),
      'utf-8',
    )
    const relationsSrc = readFileSync(
      new URL('../packages/ui/src/item-report/item-relations.tsx', import.meta.url),
      'utf-8',
    )
    const scopePickerSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-purchase-scope-picker.tsx', import.meta.url),
      'utf-8',
    )

    // CrystalJobPills 和 MultiRecipePicker 均使用真实能工巧匠职业图标而非中文单字简称
    expect(pickerSrc).not.toContain('getCraftJobShortName')
    expect(pickerSrc).toContain('getCraftJobIconId(entry.recipe.job)')
    expect(pickerSrc).toContain('getIconUrl(iconId())')
    expect(pickerSrc).toContain('getCraftJobIconId(recipe.job)')

    // 已去掉「件数」步进器；默认不计入水晶；按最优恢复仅作用于节点覆写
    expect(panelSrc).not.toContain('aria-label="制作件数"')
    expect(relationsSrc).toContain('const [includeCrystals, setIncludeCrystals] = createSignal(false)')
    expect(relationsSrc).toContain('const hasNodeOverrides = createMemo(() => overrides().size > 0)')
    expect(relationsSrc).toMatch(/const resetNodeOverrides = \(\) => \{\s*setOverrides\(new Map\(\)\)\s*\}/)

    // 桌面与移动端使用工厂函数渲染勾选框（避免 Solid 真实 DOM 节点被移动）
    expect(panelSrc).toContain('const renderStockCheckbox = () =>')
    expect(panelSrc.match(/\{renderStockCheckbox\(\)\}/g)?.length).toBe(2)

    // 统一心智模型与 P0 统一互通区规则
    expect(panelSrc).not.toContain('manualExpand')
    expect(panelSrc).toContain('isCraftingNodeExpanded')
    expect(panelSrc).toContain('getNextToggleCraftMode')
    expect(panelSrc).toContain('computeCraftingNodeTotalSavings')
    expect(panelSrc).toContain('NON_HQ_HATCH_BG')
    expect(panelSrc).toContain("import { CopyButton } from '../copy-button'")
    expect(scopePickerSrc).toContain('isUnifiedWorldId')
    expect(scopePickerSrc).toContain('min-[340px]:grid-cols-3')
    expect(scopePickerSrc).toContain('data-single-world-grid')
    expect(scopePickerSrc).toContain('data-single-world-card')
    expect(scopePickerSrc).not.toContain('<DcBadge')

    // CopyButton 绝不嵌套在 <A> 内
    const linkMatches = [...panelSrc.matchAll(/<A\b[\s\S]*?<\/A>/g)]
    expect(linkMatches.length).toBeGreaterThan(0)
    for (const match of linkMatches) {
      expect(match[0]).not.toContain('<CopyButton')
    }
  })

  test('uses top-level market/craft tabs, symmetric single-row source/use DB tag clouds, fixed craft toggle, and wide two-column layout', () => {
    const relationsSrc = readFileSync(
      new URL('../packages/ui/src/item-report/item-relations.tsx', import.meta.url),
      'utf-8',
    )
    const panelSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-tree-panel.tsx', import.meta.url),
      'utf-8',
    )
    const pickerSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-recipe-picker.tsx', import.meta.url),
      'utf-8',
    )
    const sourceChipsSrc = readFileSync(
      new URL('../packages/ui/src/item-report/source-chips.tsx', import.meta.url),
      'utf-8',
    )
    const metaLayoutSrc = readFileSync(
      new URL('../packages/ui/src/item-report/meta-cloud-layout.ts', import.meta.url),
      'utf-8',
    )
    const viewSrc = readFileSync(
      new URL('../packages/ui/src/item-report/view.tsx', import.meta.url),
      'utf-8',
    )
    const detailSrc = readFileSync(
      new URL('../packages/ui/src/pages/item-detail.tsx', import.meta.url),
      'utf-8',
    )

    // 1. 物品详情页唯二顶层主 Tab：市场概览 | 合成分析（有配方才显示，无配方隐藏 Tab 栏，URL 支持 ?tab=craft）
    expect(viewSrc).toContain('data-item-main-tabs')
    expect(viewSrc).toContain('data-main-tab="market"')
    expect(viewSrc).toContain('data-main-tab="craft"')
    expect(viewSrc).toContain('data-craft-tab-badge')
    expect(viewSrc).toContain('市场概览')
    expect(viewSrc).toContain('合成分析')
    // 市场概览保留挂单与成交历史，不拆第三个顶层 Tab
    expect(viewSrc).toContain('当前挂单')
    expect(viewSrc).toContain('成交历史')
    expect(detailSrc).toContain("searchParams.tab === 'craft'")
    expect(detailSrc).toContain("tab: tab === 'craft' ? 'craft' : undefined")
    expect(detailSrc).toContain('hasRecipes()')

    // 2. 旧版「可用于合成」大卡片彻底移除，收归为顶部对称单行「来源 / 用途」标签云（全部直跳 DB）
    expect(relationsSrc).not.toContain('CompactRelationRow')
    expect(relationsSrc).not.toContain('可用于合成')
    expect(relationsSrc).not.toContain('manualFullWidth')
    expect(sourceChipsSrc).toContain('data-meta-row={props.kind}')
    expect(sourceChipsSrc).toContain('kind="sources"')
    expect(sourceChipsSrc).toContain('kind="uses"')
    expect(sourceChipsSrc).toContain('data-meta-more={props.kind}')
    expect(sourceChipsSrc).toContain('data-meta-popover={props.kind}')
    expect(metaLayoutSrc).toContain('source-shop_gil')
    expect(metaLayoutSrc).toContain('source-shop_exchange')
    expect(metaLayoutSrc).toContain('source-quest')
    expect(metaLayoutSrc).toContain('source-gathering')
    expect(metaLayoutSrc).toContain('source-fishing')
    expect(metaLayoutSrc).toContain('source-retainer')
    expect(metaLayoutSrc).toContain('source-company_craft')
    expect(metaLayoutSrc).toContain('source-leve')
    expect(metaLayoutSrc).toContain('recipe-${r.id}')
    expect(metaLayoutSrc).toContain('buildDbItemHref')
    expect(sourceChipsSrc).toContain('flex-nowrap')
    expect(sourceChipsSrc).toContain('target="_blank"')
    // 动态宽度折叠：去掉固定条数上限与「制作 ×N」伪折叠
    expect(sourceChipsSrc).toContain('computeSingleRowVisibleCount')
    expect(sourceChipsSrc).toContain('ResizeObserver')
    expect(sourceChipsSrc).not.toContain('DESKTOP_INLINE_LIMIT')
    expect(sourceChipsSrc).not.toContain('MOBILE_INLINE_LIMIT')
    expect(metaLayoutSrc).not.toContain('recipes-summary')

    // 3. 桌面端统一固定位置「展开自搓 / 收起直购」胶囊；移动端使用单点状态胶囊（自搓 ▾ / 直购 ▸）
    expect(panelSrc).toContain('data-craft-mode-toggle={row.itemId}')
    expect(panelSrc).toContain('const renderCraftModeToggle = (mobile: boolean) =>')
    expect(panelSrc.match(/\{renderCraftModeToggle\(false\)\}/g)?.length).toBe(1)
    expect(panelSrc).not.toContain('data-collapse-buy')
    expect(panelSrc).not.toContain('data-expand-craft-hint')

    // 4. 宽屏（>=1280px）左成本树 + 右采购清单零套娃直排；窄屏干净双 Tab，彻底移除独立「制作工序」Tab
    expect(pickerSrc).toContain('export function useIsWideDesktop')
    expect(pickerSrc).toContain('(min-width: 1280px)')
    expect(panelSrc).toContain('data-crafting-split="wide"')
    expect(panelSrc).toContain('data-crafting-split="single"')
    expect(panelSrc).toContain('data-crafting-pane="tree"')
    expect(panelSrc).toContain('data-crafting-pane="shopping"')
    expect(panelSrc).toContain("export type CraftingPanelTab = 'tree' | 'shopping'")
    expect(panelSrc).toContain('grid w-full grid-cols-2')
    expect(panelSrc).not.toContain('grid-cols-3')
    expect(panelSrc).not.toContain('value="steps"')
    expect(panelSrc).not.toContain('制作工序')
    // 制作步骤信息融合进成本树展开节点与统一紧凑顶栏（无冗余双顶栏与盒套盒）
    expect(panelSrc).toContain('data-crafting-header')
    expect(panelSrc).toContain('data-crafting-recipe-meta')
    expect(panelSrc).toContain('data-crafting-cost-summary')
    expect(panelSrc).toContain('data-crafting-step-total')
    expect(panelSrc).toContain('data-craft-step-count={row.itemId}')
    expect(panelSrc).not.toContain('rounded-lg border border-border/80 bg-muted/35')
    expect(relationsSrc).toContain('gap-0!')
    expect(relationsSrc).not.toContain('<span>制作配方</span>')

    // 5. 移动端（< sm）原生减负契约：边到边、单颗职业胶囊、单行工具栏+⋯菜单、吸底汇总切换条，且不回归桌面端
    const mobileControlsSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-mobile-controls.tsx', import.meta.url),
      'utf-8',
    )
    expect(relationsSrc).toContain('-mx-3 -mt-4')
    expect(relationsSrc).toContain('sm:mx-0 sm:mt-0 sm:mb-6 sm:rounded-xl! sm:border! sm:shadow-sm!')
    expect(panelSrc).toContain('data-mobile-crafting-header')
    expect(panelSrc).toContain('data-mobile-toolbar-row')
    expect(panelSrc).toContain('MobileRootJobPill')
    expect(panelSrc).toContain('MobileOverflowMenu')
    expect(panelSrc).toContain('MobileCraftBottomBar')
    expect(panelSrc).toContain('MobileLedgerQualitySwitch')
    // 移动端所有可制作行共用唯一固定坐标的「自搓 ▾ / 直购 ▸」胶囊（第 1 行右端固定宽 h-6 w-[3.75rem]），不再分裂为两处位置
    expect(panelSrc.match(/data-mobile-mode-toggle=\{row\.itemId\}/g)?.length).toBe(1)
    expect(panelSrc).toContain('h-6 w-[3.75rem]')
    expect(mobileControlsSrc).toContain('data-mobile-job-pill="picker"')
    expect(mobileControlsSrc).toContain('data-mobile-more-actions')
    expect(mobileControlsSrc).toContain('data-mobile-craft-bar')
    expect(mobileControlsSrc).toContain('data-mobile-tab="tree"')
    expect(mobileControlsSrc).toContain('data-mobile-tab="shopping"')
    expect(mobileControlsSrc).toContain('sm:hidden')

    // 6. 采购清单默认按服务器分组，支持用户手动切回按类别
    expect(DEFAULT_SHOPPING_GROUP_BY_WORLD).toBe(true)
    expect(panelSrc).toContain('createSignal(DEFAULT_SHOPPING_GROUP_BY_WORLD)')
    expect(panelSrc).toContain('data-shopping-mode-btn="world"')
    expect(panelSrc).toContain('data-shopping-mode-btn="category"')
    expect(panelSrc).toContain('setGroupByWorld(false)')
  })

  test('groups shopping list by world by default (handling NPC, out-of-stock, single-world scope, and category switch)', () => {
    const provider = makeProvider(
      {
        7001: [
          {
            id: 1,
            job: 0,
            level: 100,
            yield: 1,
            ingredients: [
              [7010, 4], // 紫水栈桥 200 -> 800
              [7011, 2], // 摩杜纳 150 -> 300
              [7012, 3], // NPC 10 Gil -> 30
              [7013, 1], // 无报价/缺货
              [2, 5],    // 水晶（紫水栈桥 20 -> 100）
            ],
          },
        ],
      },
      { 7012: { gilShop: { price: 10 } } },
    )
    const prices = new Map([
      makePrice(7001, 5000),
      makePrice(7010, 200, { nqWorld: 1043, worldPrices: { 1043: { nq: 200 }, 1045: { nq: 260 } } }),
      makePrice(7011, 150, { nqWorld: 1045, worldPrices: { 1045: { nq: 150 } } }),
      makePrice(7012, 50, { nqWorld: 1043, worldPrices: { 1043: { nq: 50 } } }),
      makePrice(2, 20, { nqWorld: 1043, worldPrices: { 1043: { nq: 20 }, 1045: { nq: 25 } } }),
    ])
    const res = evaluateCraftingTree(7001, prices, { includeCrystals: true, includeTax: false }, provider)
    const worlds: Record<number, string> = { 1043: '紫水栈桥', 1045: '摩杜纳' }

    // 默认（不传 groupByWorld）：按服务器分组，按小计降序，随后 NPC 商店与未标明服务器/缺货
    const byWorldDefault = groupCraftingShoppingList(res.shoppingList, {
      getWorldName: (id) => worlds[id] ?? null,
      getDcName: () => null,
    })
    expect(byWorldDefault.map((g) => g.key)).toEqual(['world:1043', 'world:1045', 'npc', 'unknown'])
    expect(byWorldDefault[0]).toMatchObject({ label: '紫水栈桥', dcName: null, subtotal: 900 })
    expect(byWorldDefault[0]!.items.map((i) => i.itemId)).toEqual([7010, 2])
    expect(byWorldDefault[1]).toMatchObject({ label: '摩杜纳', subtotal: 300 })
    expect(byWorldDefault[2]).toMatchObject({ label: 'NPC 商店', subtotal: 30 })
    expect(byWorldDefault[3]).toMatchObject({ label: '未标明服务器 / 缺货', subtotal: 0 })
    expect(byWorldDefault[3]!.items.map((i) => i.itemId)).toEqual([7013])

    // 限定单服（仅 1045 摩杜纳）时，可用板子条目全部归入摩杜纳，缺货仍归入 unknown，NPC 不受单服限制
    const singleWorldRes = evaluateCraftingTree(
      7001,
      prices,
      { includeCrystals: true, includeTax: false, allowedWorldIds: new Set([1045]) },
      provider,
    )
    const singleWorldGroups = groupCraftingShoppingList(singleWorldRes.shoppingList, {
      getWorldName: (id) => worlds[id] ?? null,
      getDcName: () => '猫小胖',
    })
    expect(singleWorldGroups.map((g) => g.key)).toEqual(['world:1045', 'npc', 'unknown'])
    expect(singleWorldGroups[0]).toMatchObject({ label: '摩杜纳', dcName: '猫小胖', subtotal: 4 * 260 + 2 * 150 + 5 * 25 })

    // 手动切回按类别分组
    const byCategory = groupCraftingShoppingList(res.shoppingList, {
      groupByWorld: false,
      getWorldName: (id) => worlds[id] ?? null,
    })
    expect(byCategory.map((g) => g.key)).toEqual(['market', 'npc', 'crystal'])
    expect(byCategory[0]!.subtotal).toBe(1100)
    expect(byCategory[1]!.subtotal).toBe(30)
    expect(byCategory[2]!.subtotal).toBe(100)
  })

  test('evaluates multi-yield root recipes (e.g. Giant Artisan Potion yield=3) on per-unit and batch basis without false root surplus', () => {
    // 复现巨匠药水 (#27958, yield=3)：1 批材料合计 866 Gil，HQ 直购单价 505 Gil
    const provider = makeProvider({
      27958: [
        {
          id: 3874,
          job: 6,
          level: 77,
          yield: 3,
          ingredients: [
            [27782, 1], // 100
            [27800, 2], // 2 * 133 = 266
            [27783, 2], // 2 * 150 = 300
            [19853, 2], // 2 * 100 = 200 -> 1批合计 866
            [13, 7],    // 水晶默认不计入
            [12, 7],
          ],
        },
      ],
    })
    const prices = new Map([
      makePrice(27958, 420, { hqPrice: 505 }),
      makePrice(27782, 100),
      makePrice(27800, 133),
      makePrice(27783, 150),
      makePrice(19853, 100),
      makePrice(13, 20),
      makePrice(12, 20),
    ])

    // 未显式传 targetCount 时默认按最小 1 批（targetCount = rootYield = 3）评估（includeTax: false 验证基础无税口径）
    const res = evaluateCraftingTree(27958, prices, { rootQuality: 'hq', includeTax: false }, provider)
    expect(res.rootYield).toBe(3)
    expect(res.targetCount).toBe(3)
    expect(res.rootCrafts).toBe(1)
    expect(res.rootProduced).toBe(3)
    expect(res.batchTotalCost).toBe(866)
    expect(res.batchPerUnitCost).toBeCloseTo(866 / 3, 6)
    expect(res.theoreticalUnitCost).toBeCloseTo(866 / 3, 6)
    expect(res.surplusItems).toHaveLength(0)

    const cmp = computeCraftingRootComparison(res)
    expect(cmp).not.toBeNull()
    expect(cmp!.kind).toBe('craft-cheaper')
    if (cmp && cmp.kind === 'craft-cheaper') {
      expect(cmp.produced).toBe(3)
      expect(cmp.craftBatch).toBe(866)
      expect(cmp.craftPerUnit).toBeCloseTo(866 / 3, 6)
      expect(cmp.buyPerUnit).toBe(505)
      expect(cmp.buyBatch).toBe(1515)
      expect(cmp.diffPerUnit).toBeCloseTo(505 - 866 / 3, 6)
      expect(cmp.diffBatch).toBe(649)
      expect(cmp.pct).toBeCloseTo((649 / 1515) * 100, 6)
    }

    // 即便调用方显式传 targetCount: 1，batchPerUnitCost 与比价仍按 rootProduced=3 对齐，不拿整批 866 比单瓶 505
    const explicitOne = evaluateCraftingTree(27958, prices, { targetCount: 1, rootQuality: 'hq', includeTax: false }, provider)
    expect(explicitOne.rootCrafts).toBe(1)
    expect(explicitOne.rootProduced).toBe(3)
    expect(explicitOne.batchPerUnitCost).toBeCloseTo(866 / 3, 6)
    expect(computeCraftingRootComparison(explicitOne)?.kind).toBe('craft-cheaper')

    // 复制清单文本在 producedCount > 1 时标明产出件数与折合单件价
    const listText = formatShoppingListText(res.shoppingList, {
      title: '巨匠药水 ×3（1 批）采购清单',
      getItemName: (id) => `材料${id}`,
      producedCount: res.rootProduced,
      craftBatches: res.rootCrafts,
    })
    expect(listText).toContain('巨匠药水 ×3（1 批）采购清单')
    expect(listText).toContain('总计：约 866 Gil（1 批产 3 件，折合单件约 289 Gil）')
  })

  test('returns buy-cheaper for multi-yield recipe when per-unit craft cost genuinely exceeds direct buy', () => {
    const provider = makeProvider({
      27958: [{ id: 3874, job: 6, level: 77, yield: 3, ingredients: [[27782, 6]] }],
    })
    // 1 批材料 6 * 300 = 1800 -> 单件 600 > 直购 HQ 500
    const prices = new Map([
      makePrice(27958, 450, { hqPrice: 500 }),
      makePrice(27782, 300),
    ])

    const res = evaluateCraftingTree(27958, prices, { rootQuality: 'hq', includeTax: false }, provider)
    expect(res.rootYield).toBe(3)
    expect(res.rootProduced).toBe(3)
    expect(res.batchTotalCost).toBe(1800)
    expect(res.batchPerUnitCost).toBe(600)

    const cmp = computeCraftingRootComparison(res)
    expect(cmp).not.toBeNull()
    expect(cmp!.kind).toBe('buy-cheaper')
    if (cmp && cmp.kind === 'buy-cheaper') {
      expect(cmp.diffPerUnit).toBe(-100)
      expect(cmp.diffBatch).toBe(-300)
      expect(cmp.pct).toBeCloseTo(-20, 6)
    }
  })

  test('exposes intermediate yield > 1 surplus items and separates batchPerUnitCost from theoreticalUnitCost', () => {
    // 成品 26445 (yield=1) 需 1× 中间半成品 27793 (yield=3) + 1× 基础料 9001 (100)
    // 27793 直购 400；自搓 1 批 (产 3) 需 3× 原料 9002 (300) = 900 -> 理论摊薄 300/个 < 400 (DP 自动自搓)
    // 实际整批采购 = 900 + 100 = 1000（产 3 余 2 个 27793），理论摊薄 = 300 + 100 = 400
    const provider = makeProvider({
      26445: [{ id: 1, job: 1, level: 80, yield: 1, ingredients: [[27793, 1], [9001, 1]] }],
      27793: [{ id: 2, job: 6, level: 80, yield: 3, ingredients: [[9002, 3]] }],
    })
    const prices = new Map([
      makePrice(26445, 2000),
      makePrice(27793, 400),
      makePrice(9001, 100),
      makePrice(9002, 300),
    ])

    const res = evaluateCraftingTree(26445, prices, { includeTax: false }, provider)
    expect(res.rootYield).toBe(1)
    expect(res.rootCrafts).toBe(1)
    expect(res.rootProduced).toBe(1)
    expect(res.nodes.get(27793)!.decision).toBe('craft')
    expect(res.surplusItems).toEqual([{ itemId: 27793, surplus: 2, produced: 3, needed: 1 }])
    expect(res.batchTotalCost).toBe(1000)
    expect(res.batchPerUnitCost).toBe(1000)
    expect(res.theoreticalUnitCost).toBe(400)
    expect(res.batchPerUnitCost).toBeGreaterThan(res.theoreticalUnitCost!)

    const cmp = computeCraftingRootComparison(res)
    expect(cmp?.kind).toBe('craft-cheaper')
    if (cmp && cmp.kind === 'craft-cheaper') {
      expect(cmp.diffBatch).toBe(1000)
      expect(cmp.diffPerUnit).toBe(1000)
    }
  })

  test('aligns multi-yield recipe (yield=3) with 5% buyer tax on both market ingredients and 3-unit direct buy while keeping NPC tax-free', () => {
    // 药水配方 (yield=3)：
    // - 原料 A (4001): 板子 200 × 2 = 400 -> 含 5% 税 420（税 20）
    // - 原料 B (4002): NPC 100 vs 板子 98（含税 102）× 3 -> 含税时选 NPC 免税 300；无税时选板子 294
    // - 成品   (4000): HQ 直购单价 300 -> 3 瓶直购：无税 900（300/瓶），含 5% 税 900 + floor(900*0.05) = 945（315/瓶）
    const provider = makeProvider(
      {
        4000: [{ id: 40, job: 6, level: 90, yield: 3, ingredients: [[4001, 2], [4002, 3]] }],
      },
      {
        4002: { gilShop: { price: 100 } },
      },
    )
    const prices = new Map([
      makePrice(4000, 260, { hqPrice: 300 }),
      makePrice(4001, 200),
      makePrice(4002, 98),
    ])

    // 1. 默认 includeTax: true
    const resTax = evaluateCraftingTree(4000, prices, { rootQuality: 'hq' }, provider)
    expect(resTax.includeTax).toBe(true)
    expect(resTax.rootYield).toBe(3)
    expect(resTax.rootProduced).toBe(3)
    expect(resTax.nodes.get(4002)!.buySource).toBe('npc')
    expect(resTax.batchTotalCost).toBe(720) // 420 + 300
    expect(resTax.batchTaxTotal).toBe(20)
    expect(resTax.batchPerUnitCost).toBe(240)

    const cmpTax = computeCraftingRootComparison(resTax)
    expect(cmpTax?.kind).toBe('craft-cheaper')
    if (cmpTax && cmpTax.kind === 'craft-cheaper') {
      expect(cmpTax.produced).toBe(3)
      expect(cmpTax.buyBatch).toBe(945) // 300*3 + floor(900*0.05) = 945
      expect(cmpTax.buyPerUnit).toBe(315)
      expect(cmpTax.craftBatch).toBe(720)
      expect(cmpTax.craftPerUnit).toBe(240)
      expect(cmpTax.diffBatch).toBe(225)
      expect(cmpTax.diffPerUnit).toBe(75)
      expect(cmpTax.pct).toBeCloseTo((225 / 945) * 100, 6)
    }

    const listTextTax = formatShoppingListText(resTax.shoppingList, {
      title: '测试药水 ×3（1 批）采购清单',
      getItemName: (id) => `材料${id}`,
      producedCount: resTax.rootProduced,
      craftBatches: resTax.rootCrafts,
      includeTax: true,
    })
    expect(listTextTax).toContain('总计：约 720 Gil（1 批产 3 件，折合单件约 240 Gil）（含 5% 买家税）')

    // 2. includeTax: false（零回归）
    const resNoTax = evaluateCraftingTree(4000, prices, { rootQuality: 'hq', includeTax: false }, provider)
    expect(resNoTax.includeTax).toBe(false)
    expect(resNoTax.nodes.get(4002)!.buySource).toBe('market')
    expect(resNoTax.batchTotalCost).toBe(694) // 400 + 294
    expect(resNoTax.batchTaxTotal).toBe(0)
    expect(resNoTax.batchPerUnitCost).toBeCloseTo(694 / 3, 6)

    const cmpNoTax = computeCraftingRootComparison(resNoTax)
    expect(cmpNoTax?.kind).toBe('craft-cheaper')
    if (cmpNoTax && cmpNoTax.kind === 'craft-cheaper') {
      expect(cmpNoTax.buyBatch).toBe(900)
      expect(cmpNoTax.buyPerUnit).toBe(300)
      expect(cmpNoTax.diffBatch).toBe(206)
      expect(cmpNoTax.diffPerUnit).toBeCloseTo(206 / 3, 6)
      expect(cmpNoTax.pct).toBeCloseTo((206 / 900) * 100, 6)
    }
  })

  test('applies 5% FFXIV market buyer tax (floor) by default while keeping NPC tax-free and includeTax=false zero-regression', () => {
    // 1. 纯税额与含税总额工具函数校验
    expect(computeMarketBuyerTax(0)).toBe(0)
    expect(computeMarketBuyerTax(-100)).toBe(0)
    expect(computeMarketBuyerTax(19)).toBe(0) // floor(0.95) = 0
    expect(computeMarketBuyerTax(20)).toBe(1) // floor(1.0) = 1
    expect(computeMarketBuyerTax(95)).toBe(4) // floor(4.75) = 4
    expect(computeMarketBuyerTax(98)).toBe(4) // floor(4.90) = 4
    expect(computeMarketBuyerTax(285)).toBe(14) // floor(14.25) = 14
    expect(applyMarketBuyerTax(98, true)).toBe(102)
    expect(applyMarketBuyerTax(98, false)).toBe(98)
    expect(applyMarketBuyerTax(95, true)).toBe(99)
    expect(applyMarketBuyerTax(96, true)).toBe(100)

    // 2. NPC 免税 vs 板子 5% 税临界点测试：
    //    - 物品 A (3001): NPC 100 vs 板子 98（含税 102 > 100 -> 含税时选 NPC，不含税时选板子）
    //    - 物品 B (3002): NPC 100 vs 板子 96（含税 100 == 100 -> 平手优先 NPC）
    //    - 物品 C (3003): NPC 100 vs 板子 95（含税 99 < 100 -> 无论含不含税均选板子）
    //    - 物品 D (3004): 纯板子 200 × 3（原价 600，税 30，含税 630）
    //    - 成品   (3000): 板子直购 2000（含税 2100）
    const provider = makeProvider(
      {
        3000: [
          {
            id: 1,
            job: 1,
            level: 100,
            yield: 1,
            ingredients: [
              [3001, 2],
              [3002, 1],
              [3003, 2],
              [3004, 3],
            ],
          },
        ],
      },
      {
        3001: { gilShop: { price: 100 } },
        3002: { gilShop: { price: 100 } },
        3003: { gilShop: { price: 100 } },
      },
    )
    const prices = new Map([
      makePrice(3000, 2000, { nqWorld: 1043, worldPrices: { 1043: { nq: 2000 } } }),
      makePrice(3001, 98, { nqWorld: 1043, worldPrices: { 1043: { nq: 98 }, 1045: { nq: 95 } } }),
      makePrice(3002, 96, { nqWorld: 1043, worldPrices: { 1043: { nq: 96 }, 1045: { nq: 110 } } }),
      makePrice(3003, 95, { nqWorld: 1045, worldPrices: { 1043: { nq: 98 }, 1045: { nq: 95 } } }),
      makePrice(3004, 200, { nqWorld: 1043, worldPrices: { 1043: { nq: 200 }, 1045: { nq: 220 } } }),
    ])

    // 默认开启 includeTax（true）：3001(98->102) 与 3002(96->100) 选 NPC，3003(95->99) 与 3004(200) 选板子
    const resTax = evaluateCraftingTree(3000, prices, {}, provider)
    expect(resTax.includeTax).toBe(true)
    expect(resTax.nodes.get(3001)!.buySource).toBe('npc')
    expect(resTax.nodes.get(3001)!.marketUnitPrice).toBe(98) // 保留板面原价
    expect(resTax.nodes.get(3001)!.buyUnitPrice).toBe(100)
    expect(resTax.nodes.get(3002)!.buySource).toBe('npc')
    expect(resTax.nodes.get(3002)!.buyUnitPrice).toBe(100)
    expect(resTax.nodes.get(3003)!.buySource).toBe('market')
    expect(resTax.nodes.get(3003)!.marketUnitPrice).toBe(95)
    expect(resTax.nodes.get(3003)!.buyUnitPrice).toBe(99)
    expect(resTax.root.marketUnitPrice).toBe(2000)
    expect(resTax.root.buyUnitPrice).toBe(2100)
    expect(computeNodeDirectBuyTotal(resTax.root, 1, true)).toBe(2100)

    // 采购清单：单条保留板面原价 unitPrice，小计按 5% 买家税 floor 计算（NPC 免税）
    // - 3001 (NPC): 100 × 2 = 200, tax = 0
    // - 3002 (NPC): 100 × 1 = 100, tax = 0
    // - 3003 (板子): 95 × 2 = 190, tax = floor(190 * 0.05) = 9, total = 199
    // - 3004 (板子): 200 × 3 = 600, tax = floor(600 * 0.05) = 30, total = 630
    // 整批总价 = 200 + 100 + 199 + 630 = 1129，总税额 = 39
    const shop3003 = resTax.shoppingList.find((i) => i.itemId === 3003)!
    expect(shop3003.unitPrice).toBe(95)
    expect(shop3003.taxAmount).toBe(9)
    expect(shop3003.totalPrice).toBe(199)
    const shop3004 = resTax.shoppingList.find((i) => i.itemId === 3004)!
    expect(shop3004.unitPrice).toBe(200)
    expect(shop3004.taxAmount).toBe(30)
    expect(shop3004.totalPrice).toBe(630)
    const shop3001 = resTax.shoppingList.find((i) => i.itemId === 3001)!
    expect(shop3001.buySource).toBe('npc')
    expect(shop3001.unitPrice).toBe(100)
    expect(shop3001.taxAmount).toBeUndefined()
    expect(shop3001.totalPrice).toBe(200)

    expect(resTax.batchTotalCost).toBe(1129)
    expect(resTax.batchTaxTotal).toBe(39)
    expect(resTax.root.craftUnitPrice).toBe(1129)
    expect(resTax.root.savingsPerUnit).toBe(2100 - 1129)
    expect(computeCraftingNodeTotalSavings(resTax.root, 1, true)).toBe(2100 - 1129)

    // 关闭 includeTax（false）：3001/3002/3003 全选板子且无任何税额
    const resNoTax = evaluateCraftingTree(3000, prices, { includeTax: false }, provider)
    expect(resNoTax.includeTax).toBe(false)
    expect(resNoTax.nodes.get(3001)!.buySource).toBe('market')
    expect(resNoTax.nodes.get(3002)!.buySource).toBe('market')
    expect(resNoTax.nodes.get(3003)!.buySource).toBe('market')
    expect(resNoTax.root.buyUnitPrice).toBe(2000)
    expect(resNoTax.batchTaxTotal).toBe(0)
    expect(resNoTax.batchTotalCost).toBe(98 * 2 + 96 + 95 * 2 + 200 * 3) // 1082
    expect(resNoTax.shoppingList.every((i) => i.taxAmount === undefined)).toBe(true)

    // 3. 跨服采购方案求解同步计入 5% 买家税（NPC 免税）：
    //    在 1043 单服：3001(98->102>NPC100 -> NPC 200), 3002(96->100==NPC100 -> NPC 100),
    //                  3003(98->102>NPC100 -> NPC 200), 3004(200×3+30=630) => 单服 1043 总价 1130
    //    在 1045 单服：3001(95×2+9=199 < NPC 200), 3002(110 -> NPC 100),
    //                  3003(95×2+9=199 < NPC 200), 3004(220×3+33=693) => 单服 1045 总价 1191
    //    全区（1043+1045）：3001(1045: 199), 3002(NPC: 100), 3003(1045: 199), 3004(1043: 630) => 全区最低 1128
    const cwTax = solveCrossWorldPurchasePlans(resTax.shoppingList, resTax.nodes, [1043, 1045], true, true)
    expect(cwTax.all.totalCost).toBe(1128)
    expect(cwTax.singleWorlds.find((w) => w.worldIds[0] === 1043)!.totalCost).toBe(1130)
    expect(cwTax.singleWorlds.find((w) => w.worldIds[0] === 1043)!.deltaFromAll).toBe(2)
    expect(cwTax.singleWorlds.find((w) => w.worldIds[0] === 1045)!.totalCost).toBe(1191)
    expect(cwTax.singleWorlds.find((w) => w.worldIds[0] === 1045)!.deltaFromAll).toBe(63)

    // 关闭含税时跨服方案按无税计算
    const cwNoTax = solveCrossWorldPurchasePlans(resNoTax.shoppingList, resNoTax.nodes, [1043, 1045], true, false)
    // 全区无税：3001(1045: 190), 3002(1043: 96), 3003(1045: 190), 3004(1043: 600) = 1076
    expect(cwNoTax.all.totalCost).toBe(1076)
    // 1043 无税：3001(196)+3002(96)+3003(196)+3004(600) = 1088, delta = 12
    expect(cwNoTax.singleWorlds.find((w) => w.worldIds[0] === 1043)!.totalCost).toBe(1088)
    expect(cwNoTax.singleWorlds.find((w) => w.worldIds[0] === 1043)!.deltaFromAll).toBe(12)

    // 4. 复制清单文本：开启含税时标注「含 5% 买家税」，关闭时不标注
    const textWithTax = formatShoppingListText(resTax.shoppingList, {
      getItemName: (id) => `物品${id}`,
      getWorldName: (id) => (id === 1043 ? '紫水栈桥' : '摩杜纳'),
      groupByWorld: true,
      includeTax: true,
    })
    expect(textWithTax).toContain('含 5% 买家税')
    expect(textWithTax).toContain('1,129')

    const textNoTax = formatShoppingListText(resNoTax.shoppingList, {
      getItemName: (id) => `物品${id}`,
      getWorldName: (id) => (id === 1043 ? '紫水栈桥' : '摩杜纳'),
      groupByWorld: true,
      includeTax: false,
    })
    expect(textNoTax).not.toContain('含 5% 买家税')
    expect(textNoTax).toContain('1,082')
  })

  test('shares a single computeCraftingRootComparison source of truth and exposes tax toggle across web workbench, tab badge, mobile bar, and offline snapshots', () => {
    const panelSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-tree-panel.tsx', import.meta.url),
      'utf-8',
    )
    const relationsSrc = readFileSync(
      new URL('../packages/ui/src/item-report/item-relations.tsx', import.meta.url),
      'utf-8',
    )
    const snapshotSrc = readFileSync(
      new URL('../packages/ui/src/item-report/snapshot.tsx', import.meta.url),
      'utf-8',
    )
    const reportSrc = readFileSync(
      new URL('../packages/shared/src/item-report.ts', import.meta.url),
      'utf-8',
    )
    const mobileSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-mobile-controls.tsx', import.meta.url),
      'utf-8',
    )

    // 三处展示层均调用共享纯函数，禁止再各写一套 buyUnit * res.targetCount - res.batchTotalCost
    expect(panelSrc).toContain('computeCraftingRootComparison(props.result)')
    expect(relationsSrc).toContain('computeCraftingRootComparison(res)')
    expect(snapshotSrc).toContain('computeCraftingRootComparison(res)')
    expect(snapshotSrc).toContain('computeCraftingRootComparison(props.result)')
    expect(panelSrc).not.toContain('buyUnit * res.targetCount')
    expect(relationsSrc).not.toContain('buyUnit * res.targetCount')
    expect(snapshotSrc).not.toContain('buyUnit * res.targetCount')

    // 网页控制器与离线快照均不再硬编码 targetCount: 1（由引擎按最小 1 批默认推断）
    expect(relationsSrc).not.toContain('targetCount: 1')
    expect(reportSrc).not.toContain('targetCount: 1')

    // 工具栏含税开关默认开启、与按最优恢复解耦、桌面与移动端均具备
    expect(relationsSrc).toContain('const [includeTax, setIncludeTax] = createSignal(true)')
    expect(panelSrc).toContain('data-pref-tax')
    expect(panelSrc).toContain('板子买入计入 5% 买家税，NPC 商店免税')
    expect(panelSrc).toContain('data-crafting-tax-note')
    expect(panelSrc).toContain('data-shopping-tax-note')
    expect(mobileSrc).toContain('data-mobile-tax-note')
  })
})
