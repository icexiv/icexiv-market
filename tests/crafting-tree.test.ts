import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  buildBulkQualityOverrides,
  buildCollapseAllOverrides,
  buildCraftingGraph,
  classifyNodeRecipes,
  collectCraftingPrefetchIds,
  computeCraftingNodeTotalSavings,
  CRAFTING_TREE_MAX_DEPTH,
  CRAFTING_TREE_MAX_NODES,
  evaluateCraftingTree,
  formatShoppingListText,
  getNextToggleCraftMode,
  isCraftingNodeExpanded,
  type CraftingDataProvider,
  type CraftingNodeOverride,
} from '../packages/shared/src/crafting-tree'
import type { CompactRecipe, ItemSources } from '../packages/shared/src/item-relations'
import type { AggregatedItemData } from '../packages/shared/src/types'

function makePrice(
  itemId: number,
  nqPrice?: number,
  opts?: { hqPrice?: number; nqWorld?: number; hqWorld?: number },
): [number, AggregatedItemData] {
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
    const res = evaluateCraftingTree(500, prices, {}, provider)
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
    const res = evaluateCraftingTree(1000, prices, {}, provider)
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

    const res = evaluateCraftingTree(1, prices, { targetCount: 1 }, provider)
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
    const resSurplus = evaluateCraftingTree(1, prices, { targetCount: 1 }, providerSurplus)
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

    const res = evaluateCraftingTree(100, prices, {}, provider)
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

    // 默认开启含 NPC 商店价（不含受限）
    const resDefault = evaluateCraftingTree(5057, prices, {}, provider)
    expect(resDefault.nodes.get(5111)!.buySource).toBe('npc')
    expect(resDefault.nodes.get(5111)!.buyUnitPrice).toBe(18)
    expect(resDefault.nodes.get(5112)!.buySource).toBe('market')
    expect(resDefault.nodes.get(5112)!.buyUnitPrice).toBe(120)
    expect(resDefault.batchTotalCost).toBe(18 * 3 + 120 + 30)
    expect(resDefault.shoppingList.find((i) => i.itemId === 5111)?.category).toBe('npc')

    // 关闭含 NPC 商店价
    const resNoNpc = evaluateCraftingTree(5057, prices, { includeNpcShop: false }, provider)
    expect(resNoNpc.nodes.get(5111)!.buySource).toBe('market')
    expect(resNoNpc.nodes.get(5111)!.buyUnitPrice).toBe(80)
    expect(resNoNpc.batchTotalCost).toBe(80 * 3 + 120 + 30)

    // 开启受限商店
    const resRestricted = evaluateCraftingTree(5057, prices, { includeRestrictedNpc: true }, provider)
    expect(resRestricted.nodes.get(5112)!.buySource).toBe('npc')
    expect(resRestricted.nodes.get(5112)!.buyUnitPrice).toBe(50)

    // 若把 5111 切为 HQ，NPC 商店不卖 HQ -> 走板子 HQ 价 200
    const overrides = new Map<number, CraftingNodeOverride>([[5111, { quality: 'hq' }]])
    const resHq = evaluateCraftingTree(5057, prices, { overrides }, provider)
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

    // 1. 关闭计入水晶
    const noCrystals = evaluateCraftingTree(100, prices, { includeCrystals: false }, provider)
    expect(noCrystals.batchTotalCost).toBe(100) // 2 * 50
    expect(noCrystals.shoppingList.some((i) => i.category === 'crystal')).toBe(false)

    // 2. 锁定节点 200 使用 recipeId 22
    const lockRecipe = evaluateCraftingTree(
      100,
      prices,
      { overrides: new Map([[200, { recipeId: 22 }]]) },
      provider,
    )
    expect(lockRecipe.nodes.get(200)!.selectedRecipe?.recipe.id).toBe(22)
    expect(lockRecipe.nodes.get(200)!.isRecipeOverridden).toBe(true)
    expect(lockRecipe.shoppingList.some((i) => i.itemId === 302)).toBe(true)

    // 3. 锁定节点 200 为直购
    const lockBuy = evaluateCraftingTree(
      100,
      prices,
      { overrides: new Map([[200, { mode: 'buy' }]]) },
      provider,
    )
    expect(lockBuy.nodes.get(200)!.decision).toBe('buy')
    expect(lockBuy.craftingSteps.map((s) => s.itemId)).toEqual([100])
    expect(lockBuy.batchTotalCost).toBe(2 * 200 + 3 * 10)

    // 4. 标记节点 200 为已有库存（disabled）
    const disabledNode = evaluateCraftingTree(
      100,
      prices,
      { overrides: new Map([[200, { disabled: true }]]) },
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
    const res = evaluateCraftingTree(5001, prices, {}, provider)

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

    const res = evaluateCraftingTree(51272, prices, { targetCount: 1 }, provider)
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
    const fracRes = evaluateCraftingTree(60000, prices, { targetCount: 2 }, provider)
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

    // 1. DP 默认态：2000 与 2100 自动展开自搓，3000 默认收起直购
    const resDefault = evaluateCraftingTree(1000, prices, {}, provider)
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
      { overrides: new Map([[2000, { mode: getNextToggleCraftMode(resDefault.nodes.get(2000)!) }]]) },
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
    const resCollapsedAll = evaluateCraftingTree(1000, prices, { overrides: collapsedOverrides }, provider)
    expect(isCraftingNodeExpanded(resCollapsedAll.nodes.get(2000))).toBe(false)
    expect(isCraftingNodeExpanded(resCollapsedAll.nodes.get(3000))).toBe(false)
    expect(resCollapsedAll.craftingSteps.map((s) => s.itemId)).toEqual([1000])
    expect(resCollapsedAll.batchTotalCost).toBe(2 * 30_000 + 3 * 1_800 + 2 * 400)

    // 5. 优先 HQ 批量切换：3000（即使 HQ 8,000 > 自搓 6,000）锁定直购 HQ，不会意外自动展开
    const hqOverrides = buildBulkQualityOverrides(resDefault, 'hq')
    const resHq = evaluateCraftingTree(1000, prices, { overrides: hqOverrides }, provider)
    expect(isCraftingNodeExpanded(resHq.nodes.get(3000))).toBe(false)
    expect(resHq.nodes.get(3000)!.quality).toBe('hq')
    expect(resHq.nodes.get(2110)!.quality).toBe('hq')
    expect(resHq.nodes.get(4000)!.quality).toBe('hq')
    expect(resHq.batchTotalCost).toBe(8 * 900 + 3 * 8_000 + 2 * 1_200)
    expect(resHq.shoppingList.find((i) => i.itemId === 3000)?.quality).toBe('hq')

    // 切回全 NQ：清除品质覆盖
    const nqOverrides = buildBulkQualityOverrides(resHq, 'nq', hqOverrides)
    const resBackNq = evaluateCraftingTree(1000, prices, { overrides: nqOverrides }, provider)
    expect(resBackNq.nodes.get(3000)!.quality).toBe('nq')
    expect(resBackNq.nodes.get(2110)!.quality).toBe('nq')
    expect(resBackNq.batchTotalCost).toBe(resDefault.batchTotalCost)

    // 6. 取消勾选父节点 2000（disabled: true）：整支子树跳过，成本/清单/工序同步剔除 2000、2100、2110
    const resExcludeParent = evaluateCraftingTree(
      1000,
      prices,
      { overrides: new Map([[2000, { disabled: true }]]) },
      provider,
    )
    expect(isCraftingNodeExpanded(resExcludeParent.nodes.get(2000))).toBe(false)
    expect(resExcludeParent.batchTotalCost).toBe(3 * 1_800 + 2 * 400)
    expect(resExcludeParent.shoppingList.map((i) => i.itemId).sort((a, b) => a - b)).toEqual([3000, 4000])
    expect(resExcludeParent.craftingSteps.map((s) => s.itemId)).toEqual([1000])
  })

  test('inline job tabs reuse craft job icons and tree panel implements unified expand=craft table with P0 DC hiding', () => {
    const pickerSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-recipe-picker.tsx', import.meta.url),
      'utf-8',
    )
    const panelSrc = readFileSync(
      new URL('../packages/ui/src/item-report/crafting-tree-panel.tsx', import.meta.url),
      'utf-8',
    )

    // CrystalJobPills 和 MultiRecipePicker 均使用真实能工巧匠职业图标而非中文单字简称
    expect(pickerSrc).not.toContain('getCraftJobShortName')
    expect(pickerSrc).toContain('getCraftJobIconId(entry.recipe.job)')
    expect(pickerSrc).toContain('getIconUrl(iconId())')
    expect(pickerSrc).toContain('getCraftJobIconId(recipe.job)')

    // 统一心智模型：无独立 manualExpand 状态，展开态直接绑定 isCraftingNodeExpanded / getNextToggleCraftMode
    expect(panelSrc).not.toContain('manualExpand')
    expect(panelSrc).toContain('isCraftingNodeExpanded')
    expect(panelSrc).toContain('getNextToggleCraftMode')
    expect(panelSrc).toContain('computeCraftingNodeTotalSavings')
    expect(panelSrc).toContain('NON_HQ_HATCH_BG')
    expect(panelSrc).toContain("import { CopyButton } from '../copy-button'")

    // CopyButton 绝不嵌套在 <A> 内
    const linkMatches = [...panelSrc.matchAll(/<A\b[\s\S]*?<\/A>/g)]
    expect(linkMatches.length).toBeGreaterThan(0)
    for (const match of linkMatches) {
      expect(match[0]).not.toContain('<CopyButton')
    }

    // 树节点与采购清单遵守 P0 统一互通区隐藏冗余 DcBadge 规则
    expect(panelSrc).toContain('isUnifiedWorldId')
    expect(panelSrc).toContain('isUnifiedScopeRegion')
    expect(panelSrc).toContain('getLegacyChinaDcLabel')
  })
})
