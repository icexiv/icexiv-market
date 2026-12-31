import {
  getItemRecipes,
  getItemSources,
  isCrystalItem,
  type CompactRecipe,
  type ItemSources,
  type RecipeIngredient,
} from './item-relations'
import type { MarketQuality } from './item-report'
import { canItemBeHq } from './items'
import type { AggregatedItemData } from './types'

/**
 * 深度递归 + 多配方合成树纯函数引擎。
 *
 * 三阶段架构（无 UI/store 依赖，同步纯计算）：
 * 1. 阶段一：静态 DAG 构建 + DFS 环检测 + 多配方分类 + 批量预取 ID 收集
 * 2. 阶段二：自底向上 DAG 动态规划（消除多配方组合爆炸，完整度优先防缺货误判）
 * 3. 阶段三：自顶向下拓扑批次回溯（精确处理 yield > 1 与多支路共享中间产物）
 */

export const CRAFTING_TREE_MAX_DEPTH = 6
export const CRAFTING_TREE_MAX_NODES = 200
export const CRAFTING_PREFETCH_LIMIT = 100

/** FFXIV Patch 5.2+ 市场布告板固定买家税率（5%）；NPC 金币商店免税（0%）。 */
export const MARKET_BUYER_TAX_RATE = 0.05

/**
 * 计算市场板子购买的 5% 买家税额：`Math.floor(subtotal * 0.05)`。
 * 非有限正数金额返回 0。
 */
export function computeMarketBuyerTax(subtotal: number): number {
  if (!Number.isFinite(subtotal) || subtotal <= 0) return 0
  return Math.floor(subtotal * MARKET_BUYER_TAX_RATE)
}

/**
 * 计算市场板子买入含 5% 买家税的实际支付总额：`subtotal + Math.floor(subtotal * 0.05)`。
 * 关闭含税（`includeTax = false`）时原样返回 `subtotal`。
 */
export function applyMarketBuyerTax(subtotal: number, includeTax = true): number {
  if (!includeTax || !Number.isFinite(subtotal) || subtotal <= 0) return subtotal
  return subtotal + computeMarketBuyerTax(subtotal)
}

/** 8 个能工巧匠职业的 1 字简称，供同构配方行内职业胶囊展示 */
export const CRAFT_JOB_SHORT_NAMES: readonly string[] = [
  '刻',
  '锻',
  '甲',
  '金',
  '革',
  '衣',
  '炼',
  '烹',
]

export function getCraftJobShortName(job: number): string {
  return CRAFT_JOB_SHORT_NAMES[job] ?? String(job)
}

export type MultiRecipeKind = 'single' | 'crystal-only' | 'multi-material'
export type CraftingNodeMode = 'auto' | 'buy' | 'craft'
export type CraftingBuySource = 'market' | 'npc' | 'none'
export type CraftingShoppingCategory = 'market' | 'npc' | 'crystal'

export interface CraftingDataProvider {
  getRecipes: (itemId: number) => readonly CompactRecipe[]
  getSources?: (itemId: number) => ItemSources | null
  canItemBeHq?: (itemId: number) => boolean
}

export const defaultCraftingDataProvider: CraftingDataProvider = {
  getRecipes: getItemRecipes,
  getSources: getItemSources,
  canItemBeHq,
}

export interface CraftingRecipeGroup {
  /** 归一化非水晶材料签名：`${yield}|${sortedNonCrystals}` */
  signature: string
  yield: number
  nonCrystalIngredients: readonly RecipeIngredient[]
  /** 同构组内按 recipe.id 保留的全部配方（仅水晶/职业不同） */
  recipes: readonly CompactRecipe[]
}

export interface CraftingGraphEdge {
  itemId: number
  quantity: number
  isCrystal: boolean
  /** DFS 路径栈命中环时截断为直购 */
  isCycle: boolean
}

export interface CraftingGraphRecipe {
  recipe: CompactRecipe
  groupSignature: string
  edges: readonly CraftingGraphEdge[]
  hasCycleEdge: boolean
}

export interface CraftingGraphNode {
  itemId: number
  minDepth: number
  recipes: readonly CraftingGraphRecipe[]
  recipeGroups: readonly CraftingRecipeGroup[]
  multiRecipeKind: MultiRecipeKind
  truncatedByDepth: boolean
  truncatedByNodes: boolean
}

export interface CraftingGraph {
  rootItemId: number
  nodes: ReadonlyMap<number, CraftingGraphNode>
  maxDepth: number
  maxNodes: number
  hasCycles: boolean
  truncatedByDepth: boolean
  truncatedByNodes: boolean
}

export interface BuildCraftingGraphOptions {
  maxDepth?: number
  maxNodes?: number
}

export interface CraftingNodeOverride {
  mode?: CraftingNodeMode
  recipeId?: number
  quality?: MarketQuality
  disabled?: boolean
}

export interface CraftingTreeOptions {
  /** 目标制作件数，默认 1 */
  targetCount?: number
  /** 根节点比价品质（用于计算较直购省多少），默认 'nq' */
  rootQuality?: MarketQuality
  /** 是否计入水晶成本与采购清单，默认 false */
  includeCrystals?: boolean
  /** 是否对比无限制 NPC 金币商店价，默认 true */
  includeNpcShop?: boolean
  /** 是否计入市场板子 5% 买家税（NPC 商店免税），默认 true */
  includeTax?: boolean
  /** 是否也包含受限 NPC 商店（房屋/部族/任务解锁），默认 false */
  includeRestrictedNpc?: boolean
  /** 按 itemId 覆盖的节点决策/配方/品质/排除状态（全局一致） */
  overrides?: ReadonlyMap<number, CraftingNodeOverride>
  /** 可选根节点实时市场直购价覆盖（如详情页单服/当前范围的实时最低价） */
  rootMarketPriceOverride?: { nq?: number | null; hq?: number | null }
  /**
   * 可选：限定材料板子采购的允许服务器 ID 集合（如「最多 2 服」或「指定单服」）。
   * 未传表示使用当前查询范围全部服务器；NPC 商店价不受服务器限制始终生效。
   */
  allowedWorldIds?: ReadonlySet<number>
  maxDepth?: number
  maxNodes?: number
}

export interface EvaluatedIngredientEdge {
  itemId: number
  quantity: number
  isCrystal: boolean
  isCycle: boolean
  skipped: boolean
  unitCost: number | null
  subtotalCost: number | null
  missingCount: number
}

export interface EvaluatedRecipe {
  recipe: CompactRecipe
  groupSignature: string
  edges: readonly EvaluatedIngredientEdge[]
  hasCycleEdge: boolean
  /** 单次制作（产出 recipe.yield 件）总成本 */
  craftTotal: number
  /** 理论摊薄单件成本 = craftTotal / yield */
  unitCost: number
  /** 缺货/无报价项计数（含子节点递归传递） */
  missingCount: number
  isBest: boolean
}

export interface EvaluatedCraftingNode {
  itemId: number
  minDepth: number
  canBeHq: boolean
  quality: MarketQuality
  disabled: boolean
  mode: CraftingNodeMode
  /** 最终生效决策 */
  decision: 'buy' | 'craft'
  /** 纯自动 DP 推荐决策 */
  autoDecision: 'buy' | 'craft'
  hasRecipes: boolean
  multiRecipeKind: MultiRecipeKind
  recipeGroups: readonly CraftingRecipeGroup[]
  evaluatedRecipes: readonly EvaluatedRecipe[]
  /** 按完整度优先、单价升序排列的候选配方 */
  rankedRecipes: readonly EvaluatedRecipe[]
  bestRecipe: EvaluatedRecipe | null
  selectedRecipe: EvaluatedRecipe | null
  isRecipeOverridden: boolean
  marketUnitPrice: number | null
  marketWorldId?: number
  npcUnitPrice: number | null
  npcRestricted?: boolean
  buyUnitPrice: number | null
  buySource: CraftingBuySource
  craftUnitPrice: number | null
  craftMissingCount: number
  effectiveUnitPrice: number | null
  effectiveMissingCount: number
  /** buyUnitPrice - craftUnitPrice（> 0 表示自搓更省） */
  savingsPerUnit: number | null
  /** 节省比例（百分比，如 15.2 表示省 15.2%） */
  savingsPercent: number | null
  marketData?: AggregatedItemData
  truncatedByDepth: boolean
  truncatedByNodes: boolean
}

export interface CraftingShoppingItem {
  itemId: number
  category: CraftingShoppingCategory
  quantity: number
  quality: MarketQuality
  /** 板面挂单原单价（或 NPC 单价），便于对照游戏内市场布告板 */
  unitPrice: number | null
  /** 该项实付小计（开启含税且走板子时计入 5% 买家税，NPC 免税） */
  totalPrice: number | null
  /** 该项计入的 5% 买家税额（仅开启含税且产生税额时写入） */
  taxAmount?: number
  buySource: CraftingBuySource
  worldId?: number
  npcRestricted?: boolean
}

export interface CraftingStep {
  itemId: number
  recipe: CompactRecipe
  needed: number
  crafts: number
  produced: number
  surplus: number
  depth: number
  ingredients: readonly {
    itemId: number
    quantityPerCraft: number
    totalQuantity: number
    isCrystal: boolean
    skipped: boolean
  }[]
}

export interface CraftingSurplusItem {
  itemId: number
  surplus: number
  produced: number
  needed: number
}

export interface CraftingTreeResult {
  graph: CraftingGraph
  rootItemId: number
  targetCount: number
  /** 根配方单次产出件数（无配方或直购时为 1） */
  rootYield: number
  /** 根配方实际制作批次数（自搓时 >= 1，直购/禁用时为 0） */
  rootCrafts: number
  /** 根配方实际产出总件数（自搓时为 rootCrafts * rootYield，直购/禁用时为 targetCount） */
  rootProduced: number
  ready: boolean
  nodes: ReadonlyMap<number, EvaluatedCraftingNode>
  root: EvaluatedCraftingNode
  /** 自顶向下拓扑汇总后的每个节点真实需求量（含自搓与直购节点） */
  nodeDemands: ReadonlyMap<number, number>
  /** 总采购清单（已按 itemId 去重） */
  shoppingList: readonly CraftingShoppingItem[]
  /** 逆拓扑序制作工序（底层半成品 → 最终成品） */
  craftingSteps: readonly CraftingStep[]
  /** 因 yield > 1 产生的余料清单 */
  surplusItems: readonly CraftingSurplusItem[]
  /** 实际整批采购总价（所有需购材料的真实花费；开启含税时板子项已含 5% 买家税） */
  batchTotalCost: number
  /** 实际整批采购中包含的 5% 买家税总额（未开启含税或全部走 NPC 时为 0） */
  batchTaxTotal: number
  /** 本次评估是否计入 5% 买家税 */
  includeTax: boolean
  /** 实际整批采购折合单件成本 = batchTotalCost / rootProduced */
  batchPerUnitCost: number
  /** 采购清单中缺货/无报价的条目数 */
  batchMissingCount: number
  /** 按理论摊薄单价估算的单件成本（不含中间半成品余料沉没成本） */
  theoreticalUnitCost: number | null
  /** 按理论摊薄单价估算的 targetCount 件总价 */
  theoreticalTotalCost: number | null
}

export type CraftingRootComparison =
  | {
      kind: 'no-buy'
      craftBatch: number
      craftPerUnit: number
      produced: number
      missing: number
    }
  | {
      kind: 'incomplete'
      craftBatch: number
      craftPerUnit: number
      buyPerUnit: number
      buyBatch: number
      produced: number
      missing: number
    }
  | {
      kind: 'craft-cheaper' | 'buy-cheaper' | 'equal'
      craftBatch: number
      craftPerUnit: number
      buyPerUnit: number
      buyBatch: number
      produced: number
      /** 单件差价 = buyPerUnit - craftPerUnit（> 0 表示自搓更省） */
      diffPerUnit: number
      /** 整批差价 = buyBatch - craftBatch（> 0 表示自搓更省） */
      diffBatch: number
      /** 省/贵百分比（单件口径与整批口径恒等） */
      pct: number
      missing: 0
    }

function positivePrice(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function normalizeIngredients(ingredients: readonly RecipeIngredient[]): RecipeIngredient[] {
  const merged = new Map<number, number>()
  const order: number[] = []
  for (const [id, qty] of ingredients) {
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(qty) || qty <= 0) continue
    if (!merged.has(id)) order.push(id)
    merged.set(id, (merged.get(id) ?? 0) + qty)
  }
  return order.map((id) => [id, merged.get(id)!] as const)
}

function dedupeRecipesById(recipes: readonly CompactRecipe[]): CompactRecipe[] {
  if (recipes.length <= 1) return recipes.slice()
  const seen = new Set<number>()
  const result: CompactRecipe[] = []
  for (const r of recipes) {
    if (seen.has(r.id)) continue
    seen.add(r.id)
    result.push(r)
  }
  return result
}

export function buildNonCrystalSignature(recipe: Pick<CompactRecipe, 'yield' | 'ingredients'>): {
  signature: string
  nonCrystals: RecipeIngredient[]
} {
  const normalized = normalizeIngredients(recipe.ingredients)
  const nonCrystals = normalized.filter(([id]) => !isCrystalItem(id))
  const sorted = [...nonCrystals].sort((a, b) => a[0] - b[0])
  const yieldCount = Math.max(1, recipe.yield)
  const signature = `${yieldCount}|${sorted.map(([id, qty]) => `${id}:${qty}`).join(',')}`
  return { signature, nonCrystals }
}

/**
 * 按非水晶材料签名分类节点的所有配方（严格按 recipe.id 保留，不按 job 丢弃）：
 * - single: 0 或 1 条配方
 * - crystal-only: 多条配方但非水晶材料与产出完全同构（仅水晶/职业不同）
 * - multi-material: 存在非水晶材料或产出不同的真实多配方
 */
export function classifyNodeRecipes(recipes: readonly CompactRecipe[]): {
  kind: MultiRecipeKind
  groups: CraftingRecipeGroup[]
} {
  const unique = dedupeRecipesById(recipes)
  if (!unique.length) return { kind: 'single', groups: [] }

  const groupMap = new Map<string, {
    signature: string
    yield: number
    nonCrystalIngredients: RecipeIngredient[]
    recipes: CompactRecipe[]
  }>()

  for (const recipe of unique) {
    const { signature, nonCrystals } = buildNonCrystalSignature(recipe)
    const existing = groupMap.get(signature)
    if (!existing) {
      groupMap.set(signature, {
        signature,
        yield: Math.max(1, recipe.yield),
        nonCrystalIngredients: nonCrystals,
        recipes: [recipe],
      })
    } else {
      existing.recipes.push(recipe)
    }
  }

  const groups: CraftingRecipeGroup[] = Array.from(groupMap.values())
  const kind: MultiRecipeKind =
    unique.length <= 1
      ? 'single'
      : groups.length === 1
        ? 'crystal-only'
        : 'multi-material'

  return { kind, groups }
}

/**
 * 阶段一：静态 DAG 构建 + DFS 环检测 + 深度/节点数保护。
 */
export function buildCraftingGraph(
  rootItemId: number,
  getRecipes: (itemId: number) => readonly CompactRecipe[],
  options?: BuildCraftingGraphOptions,
): CraftingGraph {
  const maxDepth = Math.max(1, options?.maxDepth ?? CRAFTING_TREE_MAX_DEPTH)
  const maxNodes = Math.max(1, options?.maxNodes ?? CRAFTING_TREE_MAX_NODES)

  const visited = new Map<number, CraftingGraphNode>()
  const visiting = new Set<number>()
  let hasCycles = false
  let graphTruncatedByDepth = false
  let graphTruncatedByNodes = false

  function visit(itemId: number, depth: number): void {
    const existing = visited.get(itemId)
    if (existing) {
      if (depth < existing.minDepth) existing.minDepth = depth
      // 若之前因首次在 maxDepth 处访问而被深度截断，现在在更浅层遇到则允许补展开
      if (!existing.truncatedByDepth || depth >= maxDepth) return
    } else if (visited.size >= maxNodes) {
      graphTruncatedByNodes = true
      return
    }

    const rawRecipes = dedupeRecipesById(getRecipes(itemId))
    const hitDepthLimit = rawRecipes.length > 0 && depth >= maxDepth

    if (hitDepthLimit) {
      graphTruncatedByDepth = true
      if (!existing) {
        visited.set(itemId, {
          itemId,
          minDepth: depth,
          recipes: [],
          recipeGroups: [],
          multiRecipeKind: 'single',
          truncatedByDepth: true,
          truncatedByNodes: false,
        })
      }
      return
    }

    const classified = classifyNodeRecipes(rawRecipes)
    const node: CraftingGraphNode = existing ?? {
      itemId,
      minDepth: depth,
      recipes: [],
      recipeGroups: classified.groups,
      multiRecipeKind: classified.kind,
      truncatedByDepth: false,
      truncatedByNodes: false,
    }
    node.recipeGroups = classified.groups
    node.multiRecipeKind = classified.kind
    node.truncatedByDepth = false

    if (!existing) {
      visited.set(itemId, node)
    }

    if (!rawRecipes.length) return

    visiting.add(itemId)
    const builtRecipes: CraftingGraphRecipe[] = []

    for (const recipe of rawRecipes) {
      const normalizedIngs = normalizeIngredients(recipe.ingredients)
      const { signature } = buildNonCrystalSignature(recipe)
      const edges: CraftingGraphEdge[] = []
      let recipeHasCycle = false

      for (const [ingId, qty] of normalizedIngs) {
        const isCycle = visiting.has(ingId)
        if (isCycle) {
          hasCycles = true
          recipeHasCycle = true
        }
        edges.push({
          itemId: ingId,
          quantity: qty,
          isCrystal: isCrystalItem(ingId),
          isCycle,
        })
      }

      builtRecipes.push({
        recipe: { ...recipe, yield: Math.max(1, recipe.yield), ingredients: normalizedIngs },
        groupSignature: signature,
        edges,
        hasCycleEdge: recipeHasCycle,
      })

      for (const edge of edges) {
        if (edge.isCycle) continue
        visit(edge.itemId, depth + 1)
      }
    }

    node.recipes = builtRecipes
    visiting.delete(itemId)
  }

  if (Number.isSafeInteger(rootItemId) && rootItemId > 0) {
    visit(rootItemId, 0)
  }

  return {
    rootItemId,
    nodes: visited,
    maxDepth,
    maxNodes,
    hasCycles,
    truncatedByDepth: graphTruncatedByDepth,
    truncatedByNodes: graphTruncatedByNodes,
  }
}

/**
 * 收集配方 DAG 中涉及的全部物品 ID（含根节点及所有递归材料，受 maxDepth / maxNodes 上限保护，≤200 项）。
 * 适用于离线报表构建（如 sakura-bot 打包 report.crafting.items 与批量拉取 snapshots）。
 */
export function collectCraftingItemIds(
  rootItemId: number,
  getRecipes: (itemId: number) => readonly CompactRecipe[],
  options?: BuildCraftingGraphOptions,
): number[] {
  const graph = buildCraftingGraph(rootItemId, getRecipes, options)
  return collectCraftingPrefetchIds(graph, undefined, graph.maxNodes)
}

/**
 * 收集预取聚合行情所需的物品 ID（默认上限 100，匹配 Universalis /aggregated 上限）：
 * 1. 优先沿主树（当前选中或首条配方）BFS 收集全量节点；
 * 2. 再补充各节点备选配方的直接材料 ID，实现切换配方零等待；
 * 3. 最后补齐图中剩余节点直至上限。
 */
export function collectCraftingPrefetchIds(
  graph: CraftingGraph,
  overrides?: ReadonlyMap<number, CraftingNodeOverride>,
  limit = CRAFTING_PREFETCH_LIMIT,
): number[] {
  const cap = Math.max(1, Math.floor(limit))
  const result: number[] = []
  const seen = new Set<number>()

  const push = (id: number): boolean => {
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) return false
    if (result.length >= cap) return false
    seen.add(id)
    result.push(id)
    return true
  }

  // Tier 1: 主树 BFS
  const primaryOrder: number[] = []
  const primarySeen = new Set<number>()
  if (graph.rootItemId > 0) {
    primaryOrder.push(graph.rootItemId)
    primarySeen.add(graph.rootItemId)
    push(graph.rootItemId)
  }

  for (let i = 0; i < primaryOrder.length && result.length < cap; i++) {
    const id = primaryOrder[i]!
    const node = graph.nodes.get(id)
    if (!node || !node.recipes.length) continue
    const preferredRecipeId = overrides?.get(id)?.recipeId
    const activeRecipe =
      (preferredRecipeId != null ? node.recipes.find((r) => r.recipe.id === preferredRecipeId) : undefined) ??
      node.recipes[0]!

    for (const edge of activeRecipe.edges) {
      push(edge.itemId)
      if (result.length >= cap) break
      if (!edge.isCycle && !primarySeen.has(edge.itemId)) {
        primarySeen.add(edge.itemId)
        primaryOrder.push(edge.itemId)
      }
    }
  }

  // Tier 2: 主树各节点备选配方的直接材料
  if (result.length < cap) {
    for (const id of primaryOrder) {
      if (result.length >= cap) break
      const node = graph.nodes.get(id)
      if (!node || node.recipes.length <= 1) continue
      for (const r of node.recipes) {
        for (const edge of r.edges) {
          push(edge.itemId)
          if (result.length >= cap) break
        }
        if (result.length >= cap) break
      }
    }
  }

  // Tier 3: 图中其余节点（按深度升序）
  if (result.length < cap) {
    const remaining = Array.from(graph.nodes.values()).sort((a, b) => a.minDepth - b.minDepth)
    for (const node of remaining) {
      push(node.itemId)
      if (result.length >= cap) break
      for (const r of node.recipes) {
        for (const edge of r.edges) {
          push(edge.itemId)
          if (result.length >= cap) break
        }
        if (result.length >= cap) break
      }
    }
  }

  return result
}

function compareEvaluatedRecipes(a: EvaluatedRecipe, b: EvaluatedRecipe): number {
  const aComplete = a.missingCount === 0 ? 0 : 1
  const bComplete = b.missingCount === 0 ? 0 : 1
  if (aComplete !== bComplete) return aComplete - bComplete
  if (a.missingCount !== b.missingCount) return a.missingCount - b.missingCount
  if (Math.abs(a.unitCost - b.unitCost) > 1e-6) return a.unitCost - b.unitCost
  const aCycle = a.hasCycleEdge ? 1 : 0
  const bCycle = b.hasCycleEdge ? 1 : 0
  if (aCycle !== bCycle) return aCycle - bCycle
  return a.recipe.id - b.recipe.id
}

/**
 * 在给定的服务器集合约束下解析单个物品某品质的最低板子报价。
 * - `allowedWorldIds` 未指定时直接读取全范围聚合最低价；
 * - `allowedWorldIds` 指定时优先从 `marketData.worldPrices` 扫描允许服中的最低价，
 *   若无 `worldPrices` 仅在聚合最低价所属服务器落入集合时返回，否则返回 null（无货）。
 */
export function resolveScopedMarketQualityQuote(
  marketData: AggregatedItemData | undefined,
  quality: MarketQuality,
  allowedWorldIds?: ReadonlySet<number>,
): { price: number | null; worldId?: number } {
  if (!marketData) return { price: null }
  const qData = quality === 'hq' ? marketData.hq : marketData.nq

  if (!allowedWorldIds) {
    const price = positivePrice(qData?.minListingPrice)
    return { price, worldId: price !== null ? qData?.minListingWorldId : undefined }
  }

  if (allowedWorldIds.size === 0) return { price: null }

  if (marketData.worldPrices) {
    let bestPrice: number | null = null
    let bestWorldId: number | undefined
    for (const worldId of allowedWorldIds) {
      const entry = marketData.worldPrices.get(worldId)
      const p = positivePrice(quality === 'hq' ? entry?.hq : entry?.nq)
      if (p !== null && (bestPrice === null || p < bestPrice || (p === bestPrice && (bestWorldId === undefined || worldId < bestWorldId)))) {
        bestPrice = p
        bestWorldId = worldId
      }
    }
    return { price: bestPrice, worldId: bestWorldId }
  }

  const price = positivePrice(qData?.minListingPrice)
  const worldId = qData?.minListingWorldId
  if (price !== null && worldId !== undefined && allowedWorldIds.has(worldId)) {
    return { price, worldId }
  }
  return { price: null }
}

function resolveDirectBuy(
  itemId: number,
  quality: MarketQuality,
  prices: ReadonlyMap<number, AggregatedItemData> | undefined,
  provider: CraftingDataProvider,
  includeNpcShop: boolean,
  includeRestrictedNpc: boolean,
  includeTax: boolean,
  rootItemId: number,
  rootMarketPriceOverride?: { nq?: number | null; hq?: number | null },
  allowedWorldIds?: ReadonlySet<number>,
): {
  marketUnitPrice: number | null
  marketWorldId?: number
  npcUnitPrice: number | null
  npcRestricted?: boolean
  buyUnitPrice: number | null
  buySource: CraftingBuySource
  marketData?: AggregatedItemData
} {
  const marketData = prices?.get(itemId)
  // 根节点比价始终参照页面顶部范围（不因材料采购范围收缩而改变成品直购参考价）
  const quote = resolveScopedMarketQualityQuote(
    marketData,
    quality,
    itemId === rootItemId ? undefined : allowedWorldIds,
  )
  let marketUnitPrice = quote.price
  const marketWorldId = quote.worldId

  if (itemId === rootItemId && rootMarketPriceOverride) {
    const overrideVal = quality === 'hq' ? rootMarketPriceOverride.hq : rootMarketPriceOverride.nq
    const validOverride = positivePrice(overrideVal)
    if (validOverride !== null) {
      marketUnitPrice = validOverride
    }
  }

  const gilShop = provider.getSources?.(itemId)?.gilShop
  const rawNpcPrice = positivePrice(gilShop?.price)
  const npcRestricted = Boolean(gilShop?.restricted)
  const npcEligible =
    includeNpcShop &&
    quality === 'nq' &&
    rawNpcPrice !== null &&
    (!npcRestricted || includeRestrictedNpc)
  const npcUnitPrice = npcEligible ? rawNpcPrice : null

  const effectiveMarketUnitPrice =
    marketUnitPrice !== null ? applyMarketBuyerTax(marketUnitPrice, includeTax) : null

  let buyUnitPrice: number | null = null
  let buySource: CraftingBuySource = 'none'

  if (effectiveMarketUnitPrice !== null && npcUnitPrice !== null) {
    if (npcUnitPrice <= effectiveMarketUnitPrice) {
      buyUnitPrice = npcUnitPrice
      buySource = 'npc'
    } else {
      buyUnitPrice = effectiveMarketUnitPrice
      buySource = 'market'
    }
  } else if (npcUnitPrice !== null) {
    buyUnitPrice = npcUnitPrice
    buySource = 'npc'
  } else if (effectiveMarketUnitPrice !== null) {
    buyUnitPrice = effectiveMarketUnitPrice
    buySource = 'market'
  }

  return {
    marketUnitPrice,
    marketWorldId,
    npcUnitPrice,
    npcRestricted: rawNpcPrice !== null ? npcRestricted : undefined,
    buyUnitPrice,
    buySource,
    marketData,
  }
}

/**
 * 完整执行阶段一 + 阶段二（自底向上 DAG 动态规划）+ 阶段三（自顶向下拓扑批次回溯）。
 */
export function evaluateCraftingTree(
  rootItemId: number,
  prices: ReadonlyMap<number, AggregatedItemData> | undefined,
  options: CraftingTreeOptions = {},
  provider: CraftingDataProvider = defaultCraftingDataProvider,
  precomputedGraph?: CraftingGraph,
): CraftingTreeResult {
  const explicitTargetCount =
    options.targetCount !== undefined && Number.isFinite(options.targetCount)
      ? Math.max(1, Math.floor(options.targetCount))
      : undefined
  const rootQuality = options.rootQuality ?? 'nq'
  const includeCrystals = options.includeCrystals === true
  const includeNpcShop = options.includeNpcShop !== false
  const includeTax = options.includeTax !== false
  const includeRestrictedNpc = options.includeRestrictedNpc === true
  const overrides = options.overrides
  const allowedWorldIds = options.allowedWorldIds
  const ready = prices !== undefined

  const graph =
    precomputedGraph ??
    buildCraftingGraph(rootItemId, provider.getRecipes, {
      maxDepth: options.maxDepth,
      maxNodes: options.maxNodes,
    })

  // ── 阶段二：自底向上 DAG 动态规划 ──
  const memo = new Map<number, EvaluatedCraftingNode>()
  const solving = new Set<number>()

  function solveNode(itemId: number): { node: EvaluatedCraftingNode; hitSolvingCycle: boolean } {
    const cached = memo.get(itemId)
    if (cached) return { node: cached, hitSolvingCycle: false }

    const graphNode = graph.nodes.get(itemId)
    const override = overrides?.get(itemId)
    const canHq = provider.canItemBeHq ? provider.canItemBeHq(itemId) : true
    const rawQuality: MarketQuality =
      itemId === rootItemId
        ? (override?.quality ?? rootQuality)
        : (override?.quality ?? 'nq')
    const quality: MarketQuality = rawQuality === 'hq' && canHq ? 'hq' : 'nq'
    const disabled = Boolean(override?.disabled)
    const mode: CraftingNodeMode = override?.mode ?? 'auto'

    const buyInfo = resolveDirectBuy(
      itemId,
      quality,
      prices,
      provider,
      includeNpcShop,
      includeRestrictedNpc,
      includeTax,
      rootItemId,
      options.rootMarketPriceOverride,
      allowedWorldIds,
    )

    const graphRecipes = graphNode?.recipes ?? []
    const evaluatedRecipes: EvaluatedRecipe[] = []
    let hitSolvingCycle = false

    if (graphRecipes.length > 0) {
      solving.add(itemId)

      for (const graphRecipe of graphRecipes) {
        const edges: EvaluatedIngredientEdge[] = []
        let craftTotal = 0
        let missingCount = 0
        let hasCycleEdge = graphRecipe.hasCycleEdge

        for (const edge of graphRecipe.edges) {
          const isCycle = edge.isCycle || solving.has(edge.itemId)
          if (solving.has(edge.itemId)) hitSolvingCycle = true
          if (isCycle) hasCycleEdge = true

          const childDisabled = Boolean(overrides?.get(edge.itemId)?.disabled)
          const skipped = childDisabled || (edge.isCrystal && !includeCrystals)

          if (skipped) {
            edges.push({
              itemId: edge.itemId,
              quantity: edge.quantity,
              isCrystal: edge.isCrystal,
              isCycle,
              skipped: true,
              unitCost: 0,
              subtotalCost: 0,
              missingCount: 0,
            })
            continue
          }

          if (isCycle) {
            // 遇环截断为直购，绝不递归
            const cycleCanHq = provider.canItemBeHq ? provider.canItemBeHq(edge.itemId) : true
            const cycleRawQ = overrides?.get(edge.itemId)?.quality ?? 'nq'
            const cycleQ: MarketQuality = cycleRawQ === 'hq' && cycleCanHq ? 'hq' : 'nq'
            const cycleBuy = resolveDirectBuy(
              edge.itemId,
              cycleQ,
              prices,
              provider,
              includeNpcShop,
              includeRestrictedNpc,
              includeTax,
              rootItemId,
              options.rootMarketPriceOverride,
              allowedWorldIds,
            )
            const unitCost = ready ? cycleBuy.buyUnitPrice : null
            const subtotalCost = !ready
              ? null
              : cycleBuy.buySource === 'market' && cycleBuy.marketUnitPrice !== null
                ? applyMarketBuyerTax(cycleBuy.marketUnitPrice * edge.quantity, includeTax)
                : unitCost !== null
                  ? unitCost * edge.quantity
                  : null
            const edgeMissing = ready && unitCost === null ? 1 : 0
            if (subtotalCost !== null) craftTotal += subtotalCost
            missingCount += edgeMissing
            edges.push({
              itemId: edge.itemId,
              quantity: edge.quantity,
              isCrystal: edge.isCrystal,
              isCycle: true,
              skipped: false,
              unitCost,
              subtotalCost,
              missingCount: edgeMissing,
            })
            continue
          }

          const childResult = solveNode(edge.itemId)
          if (childResult.hitSolvingCycle) hitSolvingCycle = true
          const child = childResult.node

          const unitCost = ready ? child.effectiveUnitPrice : null
          const subtotalCost = !ready
            ? null
            : child.decision === 'buy' && child.buySource === 'market' && child.marketUnitPrice !== null
              ? applyMarketBuyerTax(child.marketUnitPrice * edge.quantity, includeTax)
              : unitCost !== null
                ? unitCost * edge.quantity
                : null
          const edgeMissing = ready ? child.effectiveMissingCount : 0
          if (subtotalCost !== null) craftTotal += subtotalCost
          missingCount += edgeMissing

          edges.push({
            itemId: edge.itemId,
            quantity: edge.quantity,
            isCrystal: edge.isCrystal,
            isCycle: false,
            skipped: false,
            unitCost,
            subtotalCost,
            missingCount: edgeMissing,
          })
        }

        const yieldCount = Math.max(1, graphRecipe.recipe.yield)
        evaluatedRecipes.push({
          recipe: graphRecipe.recipe,
          groupSignature: graphRecipe.groupSignature,
          edges,
          hasCycleEdge,
          craftTotal: ready ? craftTotal : 0,
          unitCost: ready ? craftTotal / yieldCount : 0,
          missingCount: ready ? missingCount : 0,
          isBest: false,
        })
      }

      solving.delete(itemId)
    }

    const rankedRecipes = [...evaluatedRecipes].sort(compareEvaluatedRecipes)
    if (rankedRecipes[0]) {
      rankedRecipes[0].isBest = true
    }

    const bestRecipe = rankedRecipes[0] ?? null
    const overriddenRecipe =
      override?.recipeId != null
        ? evaluatedRecipes.find((r) => r.recipe.id === override.recipeId) ?? null
        : null
    const selectedRecipe = overriddenRecipe ?? bestRecipe
    const isRecipeOverridden = overriddenRecipe !== null

    let autoDecision: 'buy' | 'craft' = 'buy'
    if (selectedRecipe && ready) {
      const craftComplete = selectedRecipe.missingCount === 0
      const hasBuy = buyInfo.buyUnitPrice !== null
      if (craftComplete && hasBuy) {
        autoDecision = selectedRecipe.unitCost < buyInfo.buyUnitPrice! ? 'craft' : 'buy'
      } else if (craftComplete && !hasBuy) {
        autoDecision = 'craft'
      } else {
        // 完整度优先：缺货配方不覆盖完整直购价；双缺时也默认直购避免展开无报价子树
        autoDecision = 'buy'
      }
    }

    let decision: 'buy' | 'craft' = 'buy'
    if (!disabled && selectedRecipe) {
      if (mode === 'craft') decision = 'craft'
      else if (mode === 'buy') decision = 'buy'
      else decision = autoDecision
    }

    let effectiveUnitPrice: number | null = null
    let effectiveMissingCount = 0

    if (disabled) {
      effectiveUnitPrice = 0
      effectiveMissingCount = 0
    } else if (decision === 'craft' && selectedRecipe) {
      effectiveUnitPrice = ready ? selectedRecipe.unitCost : null
      effectiveMissingCount = ready ? selectedRecipe.missingCount : 0
    } else {
      effectiveUnitPrice = ready ? buyInfo.buyUnitPrice : null
      effectiveMissingCount = ready && buyInfo.buyUnitPrice === null ? 1 : 0
    }

    const craftUnitPrice = ready && selectedRecipe ? selectedRecipe.unitCost : null
    const craftMissingCount = ready && selectedRecipe ? selectedRecipe.missingCount : 0

    let savingsPerUnit: number | null = null
    let savingsPercent: number | null = null
    if (
      ready &&
      selectedRecipe &&
      selectedRecipe.missingCount === 0 &&
      buyInfo.buyUnitPrice !== null &&
      buyInfo.buyUnitPrice > 0
    ) {
      savingsPerUnit = buyInfo.buyUnitPrice - selectedRecipe.unitCost
      savingsPercent = (savingsPerUnit / buyInfo.buyUnitPrice) * 100
    }

    const evaluatedNode: EvaluatedCraftingNode = {
      itemId,
      minDepth: graphNode?.minDepth ?? 0,
      canBeHq: canHq,
      quality,
      disabled,
      mode,
      decision,
      autoDecision,
      hasRecipes: evaluatedRecipes.length > 0,
      multiRecipeKind: graphNode?.multiRecipeKind ?? 'single',
      recipeGroups: graphNode?.recipeGroups ?? [],
      evaluatedRecipes,
      rankedRecipes,
      bestRecipe,
      selectedRecipe,
      isRecipeOverridden,
      marketUnitPrice: ready ? buyInfo.marketUnitPrice : null,
      marketWorldId: ready ? buyInfo.marketWorldId : undefined,
      npcUnitPrice: buyInfo.npcUnitPrice,
      npcRestricted: buyInfo.npcRestricted,
      buyUnitPrice: ready ? buyInfo.buyUnitPrice : (buyInfo.buySource === 'npc' ? buyInfo.npcUnitPrice : null),
      buySource: ready ? buyInfo.buySource : (buyInfo.buySource === 'npc' ? 'npc' : 'none'),
      craftUnitPrice,
      craftMissingCount,
      effectiveUnitPrice,
      effectiveMissingCount,
      savingsPerUnit,
      savingsPercent,
      marketData: buyInfo.marketData,
      truncatedByDepth: graphNode?.truncatedByDepth ?? false,
      truncatedByNodes: graphNode?.truncatedByNodes ?? !graphNode,
    }

    if (!hitSolvingCycle) {
      memo.set(itemId, evaluatedNode)
    }

    return { node: evaluatedNode, hitSolvingCycle }
  }

  const root = solveNode(rootItemId).node
  // 确保图中所有节点都写入 evaluated map（即使某个备选分支节点在主路径未访问）
  for (const id of graph.nodes.keys()) {
    if (!memo.has(id)) {
      const res = solveNode(id)
      if (!memo.has(id)) memo.set(id, res.node)
    }
  }
  if (!memo.has(rootItemId)) {
    memo.set(rootItemId, root)
  }

  // ── 阶段三：自顶向下拓扑批次回溯 ──
  const nodeDemands = new Map<number, number>()
  const buyDemand = new Map<number, number>()
  const topDownSteps: CraftingStep[] = []

  // 根节点只要有配方且未被显式锁定直购/禁用，即作为制作目标展开工序与采购清单
  const shouldCraftRoot =
    Boolean(root.selectedRecipe) &&
    !root.disabled &&
    root.mode !== 'buy'

  const rootYield =
    shouldCraftRoot && root.selectedRecipe
      ? Math.max(1, root.selectedRecipe.recipe.yield)
      : 1
  // 未显式指定 targetCount 时默认按最小 1 批（targetCount = rootYield）评估，避免根成品自身被误报为余料
  const targetCount = explicitTargetCount ?? rootYield
  const rootCrafts = shouldCraftRoot ? Math.ceil(targetCount / rootYield) : 0
  const rootProduced = shouldCraftRoot ? rootCrafts * rootYield : targetCount

  const isActiveCraftNode = (itemId: number): boolean => {
    const node = memo.get(itemId)
    if (!node || !node.selectedRecipe || node.disabled) return false
    if (itemId === rootItemId) return shouldCraftRoot
    return node.decision === 'craft'
  }

  if (!shouldCraftRoot) {
    nodeDemands.set(rootItemId, targetCount)
    if (!root.disabled) {
      buyDemand.set(rootItemId, targetCount)
    }
  } else {
    // 1. 收集从 root 可达的所有自搓节点与有向边，构造入度表（并保证无环）
    const activeCraftNodes = new Set<number>()
    const craftChildren = new Map<number, Set<number>>()
    const inDegree = new Map<number, number>()
    const dfsStack = new Set<number>()

    const discoverCraftDag = (u: number): void => {
      if (activeCraftNodes.has(u)) return
      activeCraftNodes.add(u)
      if (!inDegree.has(u)) inDegree.set(u, 0)
      const node = memo.get(u)
      const recipe = node?.selectedRecipe
      if (!recipe) return

      dfsStack.add(u)
      const children = new Set<number>()
      craftChildren.set(u, children)

      for (const edge of recipe.edges) {
        if (edge.skipped || edge.isCycle) continue
        if (dfsStack.has(edge.itemId)) continue
        if (!isActiveCraftNode(edge.itemId)) continue
        if (!children.has(edge.itemId)) {
          children.add(edge.itemId)
          inDegree.set(edge.itemId, (inDegree.get(edge.itemId) ?? 0) + 1)
          discoverCraftDag(edge.itemId)
        }
      }

      dfsStack.delete(u)
    }

    discoverCraftDag(rootItemId)

    // 2. Kahn 拓扑序自顶向下传播真实需求量 D(u)
    const queue: number[] = [rootItemId]
    const depthMap = new Map<number, number>([[rootItemId, 0]])
    nodeDemands.set(rootItemId, targetCount)

    for (let head = 0; head < queue.length; head++) {
      const u = queue[head]!
      const node = memo.get(u)
      const selected = node?.selectedRecipe
      if (!node || !selected) continue

      const needed = nodeDemands.get(u) ?? 0
      if (needed <= 0) continue

      const yieldCount = Math.max(1, selected.recipe.yield)
      const crafts = Math.ceil(needed / yieldCount)
      const produced = crafts * yieldCount
      const surplus = produced - needed
      const currentDepth = depthMap.get(u) ?? 0
      const childrenSet = craftChildren.get(u)

      topDownSteps.push({
        itemId: u,
        recipe: selected.recipe,
        needed,
        crafts,
        produced,
        surplus,
        depth: currentDepth,
        ingredients: selected.edges.map((e) => ({
          itemId: e.itemId,
          quantityPerCraft: e.quantity,
          totalQuantity: e.skipped ? 0 : crafts * e.quantity,
          isCrystal: e.isCrystal,
          skipped: e.skipped,
        })),
      })

      for (const edge of selected.edges) {
        if (edge.skipped) continue
        const childNeed = crafts * edge.quantity
        if (!edge.isCycle && childrenSet?.has(edge.itemId)) {
          nodeDemands.set(edge.itemId, (nodeDemands.get(edge.itemId) ?? 0) + childNeed)
          depthMap.set(edge.itemId, Math.max(depthMap.get(edge.itemId) ?? 0, currentDepth + 1))
          const nextDeg = (inDegree.get(edge.itemId) ?? 1) - 1
          inDegree.set(edge.itemId, nextDeg)
          if (nextDeg === 0) {
            queue.push(edge.itemId)
          }
        } else {
          buyDemand.set(edge.itemId, (buyDemand.get(edge.itemId) ?? 0) + childNeed)
        }
      }
    }

    // 把直购节点的总需求也并入 nodeDemands，供树视图直接展示真实需求量
    for (const [id, qty] of buyDemand) {
      nodeDemands.set(id, (nodeDemands.get(id) ?? 0) + qty)
    }
  }

  // 逆拓扑序制作工序：底层半成品 → 中间产物 → 最终成品
  const craftingSteps = [...topDownSteps].reverse()

  const surplusItems: CraftingSurplusItem[] = craftingSteps
    .filter((step) => step.surplus > 0)
    .map((step) => ({
      itemId: step.itemId,
      surplus: step.surplus,
      produced: step.produced,
      needed: step.needed,
    }))

  // 汇总总采购清单（按 市场板子 / NPC 商店 / 水晶 分组去重）
  const shoppingList: CraftingShoppingItem[] = []
  let batchTotalCost = 0
  let batchTaxTotal = 0
  let batchMissingCount = 0

  for (const [itemId, quantity] of buyDemand) {
    if (quantity <= 0) continue
    const node = memo.get(itemId)
    const canHq = node?.canBeHq ?? (provider.canItemBeHq ? provider.canItemBeHq(itemId) : true)
    const rawQuality = overrides?.get(itemId)?.quality ?? (itemId === rootItemId ? rootQuality : 'nq')
    const quality: MarketQuality = rawQuality === 'hq' && canHq ? 'hq' : 'nq'

    const buyInfo = node
      ? {
          marketUnitPrice: node.marketUnitPrice,
          npcUnitPrice: node.npcUnitPrice,
          buyUnitPrice: node.buyUnitPrice,
          buySource: node.buySource,
          marketWorldId: node.marketWorldId,
          npcRestricted: node.npcRestricted,
        }
      : resolveDirectBuy(
          itemId,
          quality,
          prices,
          provider,
          includeNpcShop,
          includeRestrictedNpc,
          includeTax,
          rootItemId,
          options.rootMarketPriceOverride,
          allowedWorldIds,
        )

    // 单条原料展示保留板面原价（或 NPC 单价）；板子项小计按 FFXIV 规则计入 5% 买家税（NPC 免税）
    const unitPrice =
      buyInfo.buySource === 'market'
        ? buyInfo.marketUnitPrice
        : buyInfo.buySource === 'npc'
          ? buyInfo.npcUnitPrice
          : null
    const baseTotal = unitPrice !== null ? unitPrice * quantity : null
    const taxAmount =
      baseTotal !== null && buyInfo.buySource === 'market' && includeTax
        ? computeMarketBuyerTax(baseTotal)
        : 0
    const totalPrice = baseTotal !== null ? baseTotal + taxAmount : null
    if (totalPrice !== null) {
      batchTotalCost += totalPrice
      batchTaxTotal += taxAmount
    } else if (ready) {
      batchMissingCount++
    }

    const category: CraftingShoppingCategory = isCrystalItem(itemId)
      ? 'crystal'
      : buyInfo.buySource === 'npc'
        ? 'npc'
        : 'market'

    shoppingList.push({
      itemId,
      category,
      quantity,
      quality,
      unitPrice,
      totalPrice,
      ...(taxAmount > 0 ? { taxAmount } : {}),
      buySource: buyInfo.buySource,
      worldId: buyInfo.buySource === 'market' ? buyInfo.marketWorldId : undefined,
      npcRestricted: buyInfo.buySource === 'npc' ? buyInfo.npcRestricted : undefined,
    })
  }

  const categoryOrder: Record<CraftingShoppingCategory, number> = {
    market: 0,
    npc: 1,
    crystal: 2,
  }
  shoppingList.sort((a, b) => {
    if (categoryOrder[a.category] !== categoryOrder[b.category]) {
      return categoryOrder[a.category] - categoryOrder[b.category]
    }
    const priceDiff = (b.totalPrice ?? -1) - (a.totalPrice ?? -1)
    if (priceDiff !== 0) return priceDiff
    return a.itemId - b.itemId
  })

  const theoreticalUnitCost =
    ready && root.craftUnitPrice !== null
      ? root.craftUnitPrice
      : ready && root.buyUnitPrice !== null
        ? root.buyUnitPrice
        : null

  const theoreticalTotalCost =
    theoreticalUnitCost !== null
      ? theoreticalUnitCost * targetCount
      : null

  const batchPerUnitCost = rootProduced > 0 ? batchTotalCost / rootProduced : 0

  return {
    graph,
    rootItemId,
    targetCount,
    rootYield,
    rootCrafts,
    rootProduced,
    ready,
    nodes: memo,
    root,
    nodeDemands,
    shoppingList,
    craftingSteps,
    surplusItems,
    batchTotalCost,
    batchTaxTotal,
    includeTax,
    batchPerUnitCost,
    batchMissingCount,
    theoreticalUnitCost,
    theoreticalTotalCost,
  }
}

/**
 * 计算单个节点直购 `quantity` 件的实际支付总额：
 * 走市场板子且开启含税时按 `applyMarketBuyerTax(marketUnitPrice * quantity, includeTax)` 计税；NPC 免税。
 */
export function computeNodeDirectBuyTotal(
  node: Pick<EvaluatedCraftingNode, 'buySource' | 'marketUnitPrice' | 'buyUnitPrice'>,
  quantity: number,
  includeTax = true,
): number | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null
  if (node.buySource === 'market' && node.marketUnitPrice !== null) {
    return applyMarketBuyerTax(node.marketUnitPrice * quantity, includeTax)
  }
  return node.buyUnitPrice !== null ? node.buyUnitPrice * quantity : null
}

/**
 * 顶层自搓与直购比价纯函数（全应用唯一口径，供工作台顶栏、移动端吸底栏、Tab 徽标、离线截图共用）：
 * - 按根实际产出件数 `rootProduced` 对齐直购总价与实购总价，确保单件口径与整批口径的省/贵百分比恒等；
 * - 开启含税时，直购成品走市场板子同步计入 5% 买家税（NPC 免税），与自搓原料实购含税口径一致；
 * - 对 `yield > 1` 配方，主比较为单件实购成本 `batchPerUnitCost = batchTotalCost / rootProduced` vs 折合单件直购价 `buyPerUnit`。
 */
export function computeCraftingRootComparison(
  res: Pick<
    CraftingTreeResult,
    'ready' | 'root' | 'rootProduced' | 'batchTotalCost' | 'batchPerUnitCost' | 'batchMissingCount'
  > &
    Partial<Pick<CraftingTreeResult, 'includeTax'>>,
): CraftingRootComparison | null {
  if (!res.ready || !res.root.selectedRecipe) return null
  const produced = Math.max(1, res.rootProduced)
  const craftBatch = res.batchTotalCost
  const craftPerUnit = res.batchPerUnitCost
  const missing = res.batchMissingCount

  const buyBatch =
    res.includeTax !== undefined
      ? computeNodeDirectBuyTotal(res.root, produced, res.includeTax)
      : res.root.buyUnitPrice !== null && res.root.buyUnitPrice > 0
        ? res.root.buyUnitPrice * produced
        : null

  if (buyBatch === null || buyBatch <= 0) {
    return { kind: 'no-buy', craftBatch, craftPerUnit, produced, missing }
  }

  const buyPerUnit = buyBatch / produced
  if (missing > 0) {
    return { kind: 'incomplete', craftBatch, craftPerUnit, buyPerUnit, buyBatch, produced, missing }
  }

  const diffBatch = buyBatch - craftBatch
  const diffPerUnit = buyPerUnit - craftPerUnit
  const pct = (diffBatch / buyBatch) * 100
  const kind: 'craft-cheaper' | 'buy-cheaper' | 'equal' =
    diffBatch > 1e-6
      ? 'craft-cheaper'
      : diffBatch < -1e-6
        ? 'buy-cheaper'
        : 'equal'

  return {
    kind,
    craftBatch,
    craftPerUnit,
    buyPerUnit,
    buyBatch,
    produced,
    diffPerUnit,
    diffBatch,
    pct,
    missing: 0,
  }
}

/**
 * 计算单个树节点在当前需求数量下的自搓总省额（与同行「直购总价」及「估算小计」保持同一数量口径）。
 * 返回值按 `Math.round(buyTotal) - Math.round(craftUnitPrice * quantity)` 对齐，
 * 避免 `yield > 1` 摊薄单价小数导致的 1 Gil 展示偏差；无直购价或配方含缺货项时返回 null。
 */
export function computeCraftingNodeTotalSavings(
  node: Pick<EvaluatedCraftingNode, 'buyUnitPrice' | 'craftUnitPrice' | 'craftMissingCount' | 'savingsPerUnit'> &
    Partial<Pick<EvaluatedCraftingNode, 'buySource' | 'marketUnitPrice'>>,
  quantity: number,
  includeTax?: boolean,
): number | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null
  if (node.savingsPerUnit === null || node.craftMissingCount > 0) return null
  if (node.buyUnitPrice !== null && node.craftUnitPrice !== null) {
    const buyTotal =
      includeTax !== undefined && node.buySource === 'market' && node.marketUnitPrice != null
        ? applyMarketBuyerTax(node.marketUnitPrice * quantity, includeTax)
        : node.buyUnitPrice * quantity
    return Math.round(buyTotal) - Math.round(node.craftUnitPrice * quantity)
  }
  return Math.round(node.savingsPerUnit * quantity)
}

/**
 * 统一心智模型：「展开 = 自搓，收起 = 直购」。
 * 仅当节点有配方、未排除且当前决策为自搓时视为展开态。
 */
export function isCraftingNodeExpanded(
  node: Pick<EvaluatedCraftingNode, 'hasRecipes' | 'disabled' | 'decision'> | undefined,
): boolean {
  return Boolean(node && node.hasRecipes && !node.disabled && node.decision === 'craft')
}

/**
 * 切换单个可制作节点的「展开自搓 ↔ 收起直购」目标 mode。
 * 若目标决策与当前 DP 最优决策一致，则回归 `'auto'` 以保持覆盖表干净。
 */
export function getNextToggleCraftMode(
  node: Pick<EvaluatedCraftingNode, 'decision' | 'autoDecision'>,
): CraftingNodeMode {
  const target: 'buy' | 'craft' = node.decision === 'craft' ? 'buy' : 'craft'
  return target === node.autoDecision ? 'auto' : target
}

/**
 * 构造「全部收起（深度=1）」覆盖表：将除根节点外的全部可制作节点设为 `mode: 'buy'`，
 * 保留已有配方选择、品质与排除状态，使所有一级材料立即转为直购叶子。
 */
export function buildCollapseAllOverrides(
  result: Pick<CraftingTreeResult, 'rootItemId' | 'nodes'>,
  existing?: ReadonlyMap<number, CraftingNodeOverride>,
): Map<number, CraftingNodeOverride> {
  const next = new Map<number, CraftingNodeOverride>(existing)
  for (const [itemId, node] of result.nodes) {
    if (itemId === result.rootItemId || !node.hasRecipes) continue
    const prev = next.get(itemId) ?? {}
    next.set(itemId, { ...prev, mode: 'buy' })
  }
  return next
}

/**
 * 构造批量品质切换覆盖表（仅作用于非根节点的直购/可购买节点）：
 * - `'nq'`：清除非根节点的品质覆盖，恢复默认 NQ；
 * - `'hq'`：「优先 HQ」——仅对可 HQ 且存在有效 HQ 挂单价的节点设为 `'hq'`，
 *   对当前处于收起直购态的可制作节点同步锁定 `mode: 'buy'`，避免切换 HQ 后因买价升高而意外自动展开。
 */
export function buildBulkQualityOverrides(
  result: Pick<CraftingTreeResult, 'rootItemId' | 'nodes'>,
  quality: MarketQuality,
  existing?: ReadonlyMap<number, CraftingNodeOverride>,
  allowedWorldIds?: ReadonlySet<number>,
): Map<number, CraftingNodeOverride> {
  const next = new Map<number, CraftingNodeOverride>(existing)
  for (const [itemId, node] of result.nodes) {
    if (itemId === result.rootItemId || node.disabled) continue
    if (quality === 'nq') {
      const prev = next.get(itemId)
      if (!prev || prev.quality === undefined) continue
      const updated: CraftingNodeOverride = { ...prev }
      delete updated.quality
      if (
        updated.mode === undefined &&
        updated.recipeId === undefined &&
        updated.disabled === undefined
      ) {
        next.delete(itemId)
      } else {
        next.set(itemId, updated)
      }
      continue
    }

    if (!node.canBeHq || node.decision !== 'buy') continue
    const hqQuote = resolveScopedMarketQualityQuote(node.marketData, 'hq', allowedWorldIds)
    if (hqQuote.price === null) continue
    const prev = next.get(itemId) ?? {}
    next.set(itemId, {
      ...prev,
      quality: 'hq',
      ...(node.hasRecipes ? { mode: 'buy' as const } : {}),
    })
  }
  return next
}

export type CraftingPurchaseScope =
  | { kind: 'all' }
  | { kind: 'limit'; maxWorlds: 1 | 2 | 3; worldIds: readonly number[] }
  | { kind: 'world'; worldId: number }

export interface CrossWorldPlanSummary {
  id: string
  kind: 'all' | 'limit' | 'world'
  maxWorlds?: 1 | 2 | 3
  /** 锁定的候选服务器集合（单服为 1 个，跨服上限为实际最优使用的 <= K 个，全区为全部实际涉及服） */
  worldIds: readonly number[]
  /** 实际产生板子采购的服务器列表（按采购金额降序） */
  usedWorldIds: readonly number[]
  totalCost: number
  coveredCount: number
  missingCount: number
  /** 相对全区最低的差价；若缺货数高于全区最低则为 null（界面优先标明缺 N 项） */
  deltaFromAll: number | null
  isSameAsAll: boolean
}

export interface CrossWorldPurchaseAnalysis {
  all: CrossWorldPlanSummary
  /** 跨服上限策略：最多 3 服 → 最多 2 服 → 单服买齐最优 */
  limitPlans: readonly CrossWorldPlanSummary[]
  /** 范围内全部服务器按「全部有货优先 → 缺货数升序 → 总价升序」排序 */
  singleWorlds: readonly CrossWorldPlanSummary[]
  totalLeafCount: number
}

interface LeafPricingRow {
  itemId: number
  quantity: number
  npcUnit: number | null
  preferredWorldId?: number
  worldPrices: ReadonlyMap<number, number>
}

function buildLeafPricingRows(
  shoppingList: readonly CraftingShoppingItem[],
  nodes: ReadonlyMap<number, EvaluatedCraftingNode>,
  candidateWorldSet: ReadonlySet<number>,
  includeNpcShop: boolean,
): LeafPricingRow[] {
  const rows: LeafPricingRow[] = []
  for (const item of shoppingList) {
    if (item.quantity <= 0) continue
    const node = nodes.get(item.itemId)
    const npcUnit =
      includeNpcShop && item.quality === 'nq'
        ? positivePrice(node?.npcUnitPrice)
        : null
    const worldPrices = new Map<number, number>()
    const rawMap = node?.marketData?.worldPrices
    if (rawMap) {
      for (const [wid, entry] of rawMap) {
        if (candidateWorldSet.size > 0 && !candidateWorldSet.has(wid)) continue
        const p = positivePrice(item.quality === 'hq' ? entry.hq : entry.nq)
        if (p !== null) worldPrices.set(wid, p)
      }
    } else if (item.buySource === 'market' && item.unitPrice !== null && item.worldId !== undefined) {
      if (candidateWorldSet.size === 0 || candidateWorldSet.has(item.worldId)) {
        worldPrices.set(item.worldId, item.unitPrice)
      }
    }
    rows.push({
      itemId: item.itemId,
      quantity: item.quantity,
      npcUnit,
      preferredWorldId: item.buySource === 'market' ? item.worldId : undefined,
      worldPrices,
    })
  }
  return rows
}

function evaluateWorldSet(
  rows: readonly LeafPricingRow[],
  worldIds: readonly number[],
  includeTax: boolean,
): {
  totalCost: number
  coveredCount: number
  missingCount: number
  usedWorldIds: number[]
} {
  let totalCost = 0
  let coveredCount = 0
  let missingCount = 0
  const worldSpend = new Map<number, number>()

  for (const row of rows) {
    let bestLineTotal: number | null = row.npcUnit !== null ? row.npcUnit * row.quantity : null
    let bestRawPrice: number | null = null
    let bestWorldId: number | null = null

    for (const wid of worldIds) {
      const p = row.worldPrices.get(wid)
      if (p === undefined) continue
      const marketLineTotal = applyMarketBuyerTax(p * row.quantity, includeTax)
      const betterTie =
        marketLineTotal === bestLineTotal &&
        bestWorldId !== null &&
        (bestRawPrice === null ||
          p < bestRawPrice ||
          (p === bestRawPrice &&
            (wid === row.preferredWorldId || (bestWorldId !== row.preferredWorldId && wid < bestWorldId))))
      if (bestLineTotal === null || marketLineTotal < bestLineTotal || betterTie) {
        bestLineTotal = marketLineTotal
        bestRawPrice = p
        bestWorldId = wid
      }
    }

    if (bestLineTotal === null) {
      missingCount++
    } else {
      coveredCount++
      totalCost += bestLineTotal
      if (bestWorldId !== null) {
        worldSpend.set(bestWorldId, (worldSpend.get(bestWorldId) ?? 0) + bestLineTotal)
      }
    }
  }

  const usedWorldIds = Array.from(worldSpend.entries())
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([wid]) => wid)

  return { totalCost, coveredCount, missingCount, usedWorldIds }
}

function isBetterEval(
  a: { coveredCount: number; totalCost: number },
  b: { coveredCount: number; totalCost: number },
): boolean {
  if (a.coveredCount !== b.coveredCount) return a.coveredCount > b.coveredCount
  return a.totalCost < b.totalCost
}

function solveBestKWorlds(
  rows: readonly LeafPricingRow[],
  activeCandidateWorlds: readonly number[],
  k: number,
  seedWorldId: number,
  includeTax: boolean,
): {
  totalCost: number
  coveredCount: number
  missingCount: number
  usedWorldIds: number[]
} {
  const selected: number[] = [seedWorldId]
  let current = evaluateWorldSet(rows, selected, includeTax)

  // Phase 1: 覆盖数优先 + 边际省钱最大贪心扩张
  while (selected.length < k) {
    let bestCand: number | null = null
    let bestEval = current
    for (const wid of activeCandidateWorlds) {
      if (selected.includes(wid)) continue
      const candidateEval = evaluateWorldSet(rows, [...selected, wid], includeTax)
      if (isBetterEval(candidateEval, bestEval)) {
        bestEval = candidateEval
        bestCand = wid
      }
    }
    if (bestCand === null) break
    selected.push(bestCand)
    current = bestEval
  }

  // Phase 2: 1-swap 局部替换优化（28 服 × 30 项耗时 < 1ms）
  for (let round = 0; round < 4; round++) {
    let improved = false
    for (let i = 0; i < selected.length; i++) {
      let bestSwapWorld: number | null = null
      let bestSwapEval = current
      for (const wid of activeCandidateWorlds) {
        if (selected.includes(wid)) continue
        const trial = selected.slice()
        trial[i] = wid
        const trialEval = evaluateWorldSet(rows, trial, includeTax)
        if (isBetterEval(trialEval, bestSwapEval)) {
          bestSwapEval = trialEval
          bestSwapWorld = wid
        }
      }
      if (bestSwapWorld !== null) {
        selected[i] = bestSwapWorld
        current = bestSwapEval
        improved = true
      }
    }
    if (!improved) break
  }

  return current
}

/**
 * 纯函数跨服采购方案求解器（零额外 API 请求，基于已加载的各服最低挂单价在内存中毫秒级求解）：
 * 1. 计算全区最低（不限跨服）基线与实际涉及服务器数；
 * 2. 按「全部有货优先 → 缺货数升序 → 总价升序」评估范围内全部单服；
 * 3. 当全区涉及服务器数 > 1 / > 2 / > 3 时，采用覆盖数优先贪心 + 1-swap 局部优化求解 K=1/2/3 最优组合。
 */
export function solveCrossWorldPurchasePlans(
  shoppingList: readonly CraftingShoppingItem[],
  nodes: ReadonlyMap<number, EvaluatedCraftingNode>,
  candidateWorldIds: readonly number[],
  includeNpcShop = true,
  includeTax = true,
): CrossWorldPurchaseAnalysis {
  const uniqueCandidates = Array.from(new Set(candidateWorldIds.filter((id) => Number.isSafeInteger(id) && id > 0)))
  const candidateSet = new Set<number>(uniqueCandidates)
  const rows = buildLeafPricingRows(shoppingList, nodes, candidateSet, includeNpcShop)

  if (uniqueCandidates.length === 0) {
    const discovered = new Set<number>()
    for (const row of rows) {
      for (const wid of row.worldPrices.keys()) discovered.add(wid)
    }
    uniqueCandidates.push(...Array.from(discovered).sort((a, b) => a - b))
  }

  const allEval = evaluateWorldSet(rows, uniqueCandidates, includeTax)
  const allPlan: CrossWorldPlanSummary = {
    id: 'all',
    kind: 'all',
    worldIds: allEval.usedWorldIds,
    usedWorldIds: allEval.usedWorldIds,
    totalCost: allEval.totalCost,
    coveredCount: allEval.coveredCount,
    missingCount: allEval.missingCount,
    deltaFromAll: 0,
    isSameAsAll: true,
  }

  const makeDelta = (ev: { missingCount: number; totalCost: number }): { deltaFromAll: number | null; isSameAsAll: boolean } => {
    if (ev.missingCount > allEval.missingCount) {
      return { deltaFromAll: null, isSameAsAll: false }
    }
    const delta = Math.max(0, Math.round(ev.totalCost - allEval.totalCost))
    return { deltaFromAll: delta, isSameAsAll: delta === 0 }
  }

  const singleWorlds: CrossWorldPlanSummary[] = uniqueCandidates
    .map((wid) => {
      const ev = evaluateWorldSet(rows, [wid], includeTax)
      const { deltaFromAll, isSameAsAll } = makeDelta(ev)
      return {
        id: `world:${wid}`,
        kind: 'world' as const,
        worldIds: [wid],
        usedWorldIds: ev.usedWorldIds.length ? ev.usedWorldIds : [wid],
        totalCost: ev.totalCost,
        coveredCount: ev.coveredCount,
        missingCount: ev.missingCount,
        deltaFromAll,
        isSameAsAll,
      }
    })
    .sort((a, b) => {
      if (a.missingCount !== b.missingCount) return a.missingCount - b.missingCount
      if (a.totalCost !== b.totalCost) return a.totalCost - b.totalCost
      return (a.worldIds[0] ?? 0) - (b.worldIds[0] ?? 0)
    })

  const activeWorlds = uniqueCandidates.filter((wid) => rows.some((r) => r.worldPrices.has(wid)))
  const limitPlans: CrossWorldPlanSummary[] = []
  const fullWorldCount = allEval.usedWorldIds.length

  if (fullWorldCount > 3 && activeWorlds.length > 0 && singleWorlds.length > 0) {
    const seed = singleWorlds[0]!.worldIds[0]!
    const ev3 = solveBestKWorlds(rows, activeWorlds, 3, seed, includeTax)
    const { deltaFromAll, isSameAsAll } = makeDelta(ev3)
    const ids = ev3.usedWorldIds.length ? ev3.usedWorldIds : [seed]
    limitPlans.push({
      id: 'limit:3',
      kind: 'limit',
      maxWorlds: 3,
      worldIds: ids,
      usedWorldIds: ids,
      totalCost: ev3.totalCost,
      coveredCount: ev3.coveredCount,
      missingCount: ev3.missingCount,
      deltaFromAll,
      isSameAsAll,
    })
  }

  if (fullWorldCount > 2 && activeWorlds.length > 0 && singleWorlds.length > 0) {
    const seed = singleWorlds[0]!.worldIds[0]!
    const ev2 = solveBestKWorlds(rows, activeWorlds, 2, seed, includeTax)
    const { deltaFromAll, isSameAsAll } = makeDelta(ev2)
    const ids = ev2.usedWorldIds.length ? ev2.usedWorldIds : [seed]
    limitPlans.push({
      id: 'limit:2',
      kind: 'limit',
      maxWorlds: 2,
      worldIds: ids,
      usedWorldIds: ids,
      totalCost: ev2.totalCost,
      coveredCount: ev2.coveredCount,
      missingCount: ev2.missingCount,
      deltaFromAll,
      isSameAsAll,
    })
  }

  if (fullWorldCount > 1 && singleWorlds.length > 0) {
    const bestSingle = singleWorlds[0]!
    limitPlans.push({
      ...bestSingle,
      id: 'limit:1',
      kind: 'limit',
      maxWorlds: 1,
    })
  }

  return {
    all: allPlan,
    limitPlans,
    singleWorlds,
    totalLeafCount: rows.length,
  }
}

/** 采购清单默认按服务器分组，方便直接跨服扫货（用户可手动切回按类别）。 */
export const DEFAULT_SHOPPING_GROUP_BY_WORLD = true

export interface CraftingShoppingGroup {
  key: string
  label: string
  category?: CraftingShoppingCategory
  dcName?: string | null
  items: CraftingShoppingItem[]
  subtotal: number
}

export interface GroupShoppingListOptions {
  /** 按服务器分组（默认 DEFAULT_SHOPPING_GROUP_BY_WORLD = true） */
  groupByWorld?: boolean
  getWorldName?: (worldId: number) => string | null | undefined
  /** 多 DC 区域返回大区名用于展示 DcBadge；统一互通区返回 null */
  getDcName?: (worldId: number) => string | null | undefined
}

/**
 * 将采购清单按服务器（默认）或按类别分组：
 * - 按服务器：市场/水晶条目按所属服务器归组并按小计降序排列，其后依次追加「NPC 商店」与「未标明服务器 / 缺货」分组；
 * - 按类别：依次为「市场板子」「NPC 商店」「水晶」，自动过滤空分组。
 */
export function groupCraftingShoppingList(
  items: readonly CraftingShoppingItem[],
  options: GroupShoppingListOptions = {},
): CraftingShoppingGroup[] {
  const byWorldMode = options.groupByWorld ?? DEFAULT_SHOPPING_GROUP_BY_WORLD
  if (!byWorldMode) {
    const sections: CraftingShoppingGroup[] = [
      { key: 'market', label: '市场板子', category: 'market', items: [], subtotal: 0 },
      { key: 'npc', label: 'NPC 商店', category: 'npc', items: [], subtotal: 0 },
      { key: 'crystal', label: '水晶', category: 'crystal', items: [], subtotal: 0 },
    ]
    for (const item of items) {
      const sec = sections.find((s) => s.category === item.category)!
      sec.items.push(item)
      sec.subtotal += item.totalPrice ?? 0
    }
    return sections.filter((s) => s.items.length > 0)
  }

  const byWorld = new Map<string, CraftingShoppingGroup>()
  const npc: CraftingShoppingItem[] = []
  const unknown: CraftingShoppingItem[] = []

  for (const item of items) {
    if (item.category === 'npc') {
      npc.push(item)
      continue
    }
    const worldName = item.worldId != null ? options.getWorldName?.(item.worldId) : null
    if (!worldName) {
      unknown.push(item)
      continue
    }
    const dcName = item.worldId != null ? (options.getDcName?.(item.worldId) ?? null) : null
    const key = `world:${item.worldId}`
    const group = byWorld.get(key) ?? { key, label: worldName, dcName, items: [], subtotal: 0 }
    group.items.push(item)
    group.subtotal += item.totalPrice ?? 0
    byWorld.set(key, group)
  }

  const sorted = Array.from(byWorld.values()).sort(
    (a, b) => b.subtotal - a.subtotal || b.items.length - a.items.length,
  )
  if (npc.length) {
    sorted.push({
      key: 'npc',
      label: 'NPC 商店',
      category: 'npc',
      items: npc,
      subtotal: npc.reduce((s, i) => s + (i.totalPrice ?? 0), 0),
    })
  }
  if (unknown.length) {
    sorted.push({
      key: 'unknown',
      label: '未标明服务器 / 缺货',
      items: unknown,
      subtotal: unknown.reduce((s, i) => s + (i.totalPrice ?? 0), 0),
    })
  }
  return sorted
}

export interface FormatShoppingListOptions {
  getItemName: (itemId: number) => string
  getWorldName?: (worldId: number) => string | null
  getDcName?: (worldId: number) => string | null
  /** 按服务器分组输出，方便跨服扫货 */
  groupByWorld?: boolean
  /** 是否在总计行标注含 5% 买家税（关闭时不显示） */
  includeTax?: boolean
  title?: string
  /** 根配方实际产出总件数（> 1 时在总计行注明产出件数与折合单件价） */
  producedCount?: number
  /** 根配方制作批次数（可选） */
  craftBatches?: number
}

function formatPlainGil(v: number): string {
  return Math.round(v).toLocaleString('zh-CN')
}

/**
 * 将采购清单格式化为可直接复制到聊天/备忘录的纯文本（支持按类别或按服务器分组）。
 */
export function formatShoppingListText(
  items: readonly CraftingShoppingItem[],
  options: FormatShoppingListOptions,
): string {
  if (!items.length) return ''

  const lines: string[] = []
  if (options.title) lines.push(options.title)

  const formatRow = (item: CraftingShoppingItem, showWorld: boolean): string => {
    const name = options.getItemName(item.itemId)
    const qualityTag = item.quality === 'hq' ? ' [HQ]' : ''
    const pricePart =
      item.totalPrice !== null
        ? `约 ${formatPlainGil(item.totalPrice)} Gil`
        : '暂无报价'
    const worldName =
      showWorld && item.worldId != null ? options.getWorldName?.(item.worldId) : null
    const dcName =
      showWorld && item.worldId != null ? options.getDcName?.(item.worldId) : null
    const worldPart = worldName
      ? ` · ${dcName ? `${dcName}/${worldName}` : worldName}`
      : ''
    return `- ${name}${qualityTag} ×${item.quantity} (${pricePart}${worldPart})`
  }

  if (options.groupByWorld) {
    const worldGroups = new Map<string, { label: string; items: CraftingShoppingItem[]; subtotal: number }>()
    const npcItems: CraftingShoppingItem[] = []
    const unknownItems: CraftingShoppingItem[] = []

    for (const item of items) {
      if (item.category === 'npc') {
        npcItems.push(item)
        continue
      }
      const worldName = item.worldId != null ? options.getWorldName?.(item.worldId) : null
      if (!worldName) {
        unknownItems.push(item)
        continue
      }
      const dcName = item.worldId != null ? options.getDcName?.(item.worldId) : null
      const key = String(item.worldId)
      const label = dcName ? `${dcName} · ${worldName}` : worldName
      const group = worldGroups.get(key) ?? { label, items: [], subtotal: 0 }
      group.items.push(item)
      group.subtotal += item.totalPrice ?? 0
      worldGroups.set(key, group)
    }

    const sortedWorlds = Array.from(worldGroups.values()).sort(
      (a, b) => b.subtotal - a.subtotal || b.items.length - a.items.length,
    )
    for (const group of sortedWorlds) {
      lines.push(`\n[${group.label}] (${group.items.length} 项 · 约 ${formatPlainGil(group.subtotal)} Gil)`)
      for (const item of group.items) lines.push(formatRow(item, false))
    }
    if (npcItems.length) {
      const subtotal = npcItems.reduce((sum, i) => sum + (i.totalPrice ?? 0), 0)
      lines.push(`\n[NPC 商店] (${npcItems.length} 项 · 约 ${formatPlainGil(subtotal)} Gil)`)
      for (const item of npcItems) lines.push(formatRow(item, false))
    }
    if (unknownItems.length) {
      lines.push(`\n[未标明服务器 / 暂无报价] (${unknownItems.length} 项)`)
      for (const item of unknownItems) lines.push(formatRow(item, false))
    }
  } else {
    const sections: { key: CraftingShoppingCategory; label: string }[] = [
      { key: 'market', label: '市场板子' },
      { key: 'npc', label: 'NPC 商店' },
      { key: 'crystal', label: '水晶' },
    ]
    for (const section of sections) {
      const group = items.filter((i) => i.category === section.key)
      if (!group.length) continue
      const subtotal = group.reduce((sum, i) => sum + (i.totalPrice ?? 0), 0)
      lines.push(`\n[${section.label}] (${group.length} 项 · 约 ${formatPlainGil(subtotal)} Gil)`)
      for (const item of group) lines.push(formatRow(item, section.key !== 'npc'))
    }
  }

  const grandTotal = items.reduce((sum, i) => sum + (i.totalPrice ?? 0), 0)
  const missing = items.filter((i) => i.unitPrice === null).length
  const produced =
    options.producedCount && Number.isFinite(options.producedCount) && options.producedCount > 1
      ? Math.floor(options.producedCount)
      : 0
  const batches =
    options.craftBatches && Number.isFinite(options.craftBatches) && options.craftBatches >= 1
      ? Math.floor(options.craftBatches)
      : 0
  const producedPart =
    produced > 1
      ? `（${batches > 0 ? `${batches} 批` : ''}产 ${produced} 件，折合单件约 ${formatPlainGil(grandTotal / produced)}${missing > 0 ? '+' : ''} Gil）`
      : ''
  const notes: string[] = []
  if (options.includeTax) notes.push('含 5% 买家税')
  if (missing > 0) notes.push(`另有 ${missing} 项暂无报价`)
  const noteSuffix = notes.length ? `（${notes.join('，')}）` : ''
  lines.push(`\n总计：约 ${formatPlainGil(grandTotal)}${missing > 0 ? '+' : ''} Gil${producedPart}${noteSuffix}`)

  return lines.join('\n').trim()
}
