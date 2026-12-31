import { createEffect, createMemo, createSignal, on, Show } from 'solid-js'
import {
  buildCraftingGraph,
  collectCraftingPrefetchIds,
  computeCraftingRootComparison,
  createQueryResource,
  defaultCraftingDataProvider,
  evaluateCraftingTree,
  fetchCraftingMarketSnapshots,
  getItemRecipes,
  matchedData,
  selectedRegion,
  solveCrossWorldPurchasePlans,
  worldDirectory,
  type CompactRecipe,
  type CraftingNodeOverride,
  type CraftingPurchaseScope,
  type MarketQuality,
} from '@xiv-market/shared'
import { Card } from '../card'
import { formatGil } from '../format'
import { createMarketListCache } from '../market-list-cache'
import { useErrorToast } from '../use-error-toast'
import { CraftingTreePanel } from './crafting-tree-panel'
import { ItemSourceChips, type ItemSourceChipsProps } from './source-chips'
import type { ItemReportCraftTabBadge } from './view'

export { ItemSourceChips, type ItemSourceChipsProps }

// 配方树专用 30 秒内存快照缓存（单次精简 /api/v2/<scope>/<ids> 请求，同时缓存各服务器最低 NQ/HQ 价）
function createCraftingSnapshotCache() {
  const [revision, setRevision] = createSignal(0)
  const cache = createMarketListCache(
    (scope, ids, signal) => fetchCraftingMarketSnapshots(scope, ids.join(','), signal),
    () => setRevision((v) => v + 1),
    Date.now,
    { batchSize: 100 },
  )
  return {
    load: cache.load,
    read: (...args: Parameters<typeof cache.read>) => {
      revision()
      return cache.read(...args)
    },
  }
}

let sharedCraftingSnapshotCache: ReturnType<typeof createCraftingSnapshotCache> | undefined
function getCraftingSnapshotCache() {
  sharedCraftingSnapshotCache ??= createCraftingSnapshotCache()
  return sharedCraftingSnapshotCache
}

function formatCompactCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value >= 10_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 100_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  if (value >= 10_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return formatGil(value)
}

export interface CraftingWorkbenchOptions {
  itemId: () => number
  scope: () => string | undefined
  quality: () => MarketQuality
  rootMarketPrice: () => { nq?: number | null; hq?: number | null }
  recipes: () => readonly CompactRecipe[]
  refreshTick: () => number
}

/**
 * 物品「合成分析」独立工作台状态控制器：
 * - 有配方时在后台轻量拉取精简快照（不阻塞主行情），为顶层「合成分析」Tab 透出实时成本/省率徽标；
 * - 切到「合成分析」Tab 时秒出完整双列工作台，且切换 Tab 保留用户偏好与节点覆写。
 */
export function createCraftingWorkbench(opts: CraftingWorkbenchOptions) {
  // 计价口径/偏好（默认不计入水晶、含 NPC 商店价、含 5% 买家税、全范围采购），与节点手动覆写彻底解耦
  const [includeCrystals, setIncludeCrystals] = createSignal(false)
  const [includeNpcShop, setIncludeNpcShop] = createSignal(true)
  const [includeTax, setIncludeTax] = createSignal(true)
  const [purchaseScope, setPurchaseScope] = createSignal<CraftingPurchaseScope>({ kind: 'all' })
  // 节点级手动覆写（仅此状态触发与被「按最优恢复」重置）
  const [overrides, setOverrides] = createSignal<ReadonlyMap<number, CraftingNodeOverride>>(new Map())

  const effectiveScope = () => opts.scope() || selectedRegion()

  createEffect(() => {
    opts.itemId()
    setPurchaseScope({ kind: 'all' })
    setOverrides(new Map())
  })

  // 页面顶部范围变化时，重置配方采购范围为全范围，避免跨区残留旧服 ID
  createEffect(on(effectiveScope, () => {
    setPurchaseScope({ kind: 'all' })
  }, { defer: true }))

  const hasRecipes = () => opts.recipes().length > 0

  const updateOverride = (itemId: number, patch: Partial<CraftingNodeOverride>) => {
    setOverrides((prev) => {
      const next = new Map(prev)
      const current = next.get(itemId) ?? {}
      const merged: CraftingNodeOverride = { ...current, ...patch }
      if (merged.mode === 'auto') delete merged.mode
      if (merged.disabled === false) delete merged.disabled
      if (
        merged.mode === undefined &&
        merged.recipeId === undefined &&
        merged.quality === undefined &&
        merged.disabled === undefined
      ) {
        next.delete(itemId)
      } else {
        next.set(itemId, merged)
      }
      return next
    })
  }

  // 「按最优恢复」仅反映并清除节点级手动覆写，不触碰水晶/NPC/采购范围偏好
  const hasNodeOverrides = createMemo(() => overrides().size > 0)
  const resetNodeOverrides = () => {
    setOverrides(new Map())
  }

  // 阶段一：纯内存静态 DAG 构建（同步 < 1ms），并收集最多 100 个预取 ID（1 次精简快照请求）
  const craftingGraph = createMemo(() => {
    if (!hasRecipes()) return null
    opts.recipes()
    return buildCraftingGraph(opts.itemId(), getItemRecipes)
  })

  const treePrefetchIds = createMemo(() => {
    const graph = craftingGraph()
    if (!graph) return undefined
    const ids = collectCraftingPrefetchIds(graph, overrides(), 100)
    return ids.length ? ids : undefined
  })

  const snapshotCache = getCraftingSnapshotCache()
  const [treeRefresh, setTreeRefresh] = createSignal(0)
  let lastTreeRefresh = treeRefresh()
  const treeIdsKey = createMemo(() => treePrefetchIds()?.join(','))
  const treeQuery = createQueryResource(
    () => {
      const ids = treeIdsKey()
      if (!ids) return null
      return { scope: effectiveScope(), ids, refresh: treeRefresh() }
    },
    ({ scope, ids, refresh }, signal) => {
      const force = refresh !== lastTreeRefresh
      lastTreeRefresh = refresh
      return snapshotCache.load(scope, ids.split(',').map(Number), signal, force)
    },
  )
  const treeMarketData = createMemo(() => {
    const ids = treeIdsKey()
    if (!ids) return undefined
    const scope = effectiveScope()
    const snapshot = matchedData(treeQuery.res(), (q) => q.scope === scope && q.ids === ids)
    return snapshotCache.read(scope, ids.split(',').map(Number), snapshot)
  })
  const refetchTreeMarket = () => {
    if (treeIdsKey()) setTreeRefresh((n) => n + 1)
  }

  useErrorToast(
    treeQuery.error,
    () => Boolean(treePrefetchIds()?.length) && treeMarketData() !== undefined,
    refetchTreeMarket,
  )

  createEffect(on(opts.refreshTick, () => {
    if (treePrefetchIds()?.length) refetchTreeMarket()
  }, { defer: true }))

  const candidateWorldIds = createMemo(() => worldDirectory().scopedWorldIds(effectiveScope()))
  const isMultiWorldScope = () => candidateWorldIds().length > 1
  const baseScopeLabel = () => {
    const eff = effectiveScope()
    return eff === selectedRegion() ? '全区' : eff
  }

  const allowedWorldIds = createMemo<ReadonlySet<number> | undefined>(() => {
    if (!isMultiWorldScope()) return undefined
    const s = purchaseScope()
    if (s.kind === 'all') return undefined
    if (s.kind === 'world') return new Set([s.worldId])
    return new Set(s.worldIds)
  })

  // 基准全范围评估（用于跨服方案对比与涉及服务器数统计）
  const fullScopeResult = createMemo(() => {
    const graph = craftingGraph()
    if (!graph) return null
    return evaluateCraftingTree(
      opts.itemId(),
      treeMarketData(),
      {
        rootQuality: opts.quality(),
        includeCrystals: includeCrystals(),
        includeNpcShop: includeNpcShop(),
        includeTax: includeTax(),
        overrides: overrides(),
        rootMarketPriceOverride: opts.rootMarketPrice(),
      },
      defaultCraftingDataProvider,
      graph,
    )
  })

  // 当前生效评估（限定服务器集合时实时重算所有叶子价格、DP 兜底自搓决策与采购清单）
  const craftingResult = createMemo(() => {
    const base = fullScopeResult()
    const allowed = allowedWorldIds()
    if (!base || !allowed) return base
    const graph = craftingGraph()
    if (!graph) return null
    return evaluateCraftingTree(
      opts.itemId(),
      treeMarketData(),
      {
        rootQuality: opts.quality(),
        includeCrystals: includeCrystals(),
        includeNpcShop: includeNpcShop(),
        includeTax: includeTax(),
        overrides: overrides(),
        rootMarketPriceOverride: opts.rootMarketPrice(),
        allowedWorldIds: allowed,
      },
      defaultCraftingDataProvider,
      graph,
    )
  })

  const fullScopeUsedWorldCount = createMemo(() => {
    const base = fullScopeResult()
    if (!base || !base.ready) return 0
    const worlds = new Set<number>()
    for (const item of base.shoppingList) {
      if (item.buySource === 'market' && item.worldId != null) {
        worlds.add(item.worldId)
      }
    }
    return worlds.size
  })

  const computeCrossWorldAnalysis = () => {
    const base = fullScopeResult()
    if (!base) {
      return solveCrossWorldPurchasePlans([], new Map(), candidateWorldIds(), includeNpcShop(), includeTax())
    }
    return solveCrossWorldPurchasePlans(
      base.shoppingList,
      base.nodes,
      candidateWorldIds(),
      includeNpcShop(),
      includeTax(),
    )
  }

  // 顶层「合成分析」Tab 实时徽标（加载中返回 null 避免抖动）
  const tabBadge = createMemo<ItemReportCraftTabBadge | null>(() => {
    const res = craftingResult()
    if (!res || !res.ready || !res.root.selectedRecipe || res.batchTotalCost <= 0) return null
    const isMulti = res.rootProduced > 1
    const displayCost = isMulti ? res.batchPerUnitCost : res.batchTotalCost
    const costText = `约 ${formatCompactCost(displayCost)}${res.batchMissingCount > 0 ? '+' : ''}${isMulti ? '/件' : ''}`
    const cmp = computeCraftingRootComparison(res)
    const batchNote = isMulti
      ? `（${res.rootCrafts} 批产 ${res.rootProduced} 共 ${formatGil(res.batchTotalCost)} Gil）`
      : ''
    const taxNote = res.includeTax ? '（含 5% 买家税）' : ''
    if (cmp && cmp.kind === 'craft-cheaper' && cmp.pct >= 1) {
      const pctLabel = cmp.pct >= 10 ? `${Math.round(cmp.pct)}%` : `${cmp.pct.toFixed(1)}%`
      return {
        costText,
        savingsText: `省 ${pctLabel}`,
        isCheaper: true,
        title: isMulti
          ? `单件自搓约 ${formatGil(cmp.craftPerUnit)} Gil${batchNote}${taxNote}，较直购省 ${formatGil(cmp.diffPerUnit)} Gil/件 (${cmp.pct.toFixed(1)}%)`
          : `最优自搓约 ${formatGil(cmp.craftBatch)} Gil${taxNote}，较直购省 ${formatGil(cmp.diffBatch)} Gil (${cmp.pct.toFixed(1)}%)`,
      }
    }
    if (cmp && cmp.kind === 'buy-cheaper') {
      return {
        costText,
        isCheaper: false,
        title: isMulti
          ? `单件自搓约 ${formatGil(cmp.craftPerUnit)} Gil${batchNote}${taxNote}（较直购贵 ${formatGil(-cmp.diffPerUnit)} Gil/件，建议直购）`
          : `自搓约 ${formatGil(cmp.craftBatch)} Gil${taxNote}（较直购贵 ${formatGil(-cmp.diffBatch)} Gil，建议直购）`,
      }
    }
    return {
      costText,
      isCheaper: false,
      title: isMulti
        ? `当前单件自搓估算约 ${formatGil(displayCost)}${res.batchMissingCount > 0 ? '+' : ''} Gil${batchNote}${taxNote}`
        : `当前自搓估算约 ${formatGil(res.batchTotalCost)}${res.batchMissingCount > 0 ? '+' : ''} Gil${taxNote}`,
    }
  })

  return {
    itemId: opts.itemId,
    scope: opts.scope,
    recipes: opts.recipes,
    hasRecipes,
    craftingResult,
    loading: () => treeQuery.loading() && treeMarketData() === undefined,
    error: treeQuery.error,
    retry: refetchTreeMarket,
    includeCrystals,
    setIncludeCrystals,
    includeNpcShop,
    setIncludeNpcShop,
    includeTax,
    setIncludeTax,
    isMultiWorldScope,
    baseScopeLabel,
    candidateWorldIds,
    fullScopeUsedWorldCount,
    purchaseScope,
    setPurchaseScope,
    allowedWorldIds,
    computeCrossWorldAnalysis,
    overrides,
    updateOverride,
    setOverrides,
    resetNodeOverrides,
    hasNodeOverrides,
    tabBadge,
  }
}

export type CraftingWorkbenchState = ReturnType<typeof createCraftingWorkbench>

/**
 * 物品详情页「合成分析」主 Tab 完整全宽工作台卡片（无多余套娃 Tab 与盒套盒）：
 * - 统一紧凑顶栏：8 职业切换条（+ 多配方切换）| 配方元信息 | 实时成本与较直购对比；
 * - 主体：宽屏（>=1280px）左成本树 + 右采购清单，窄屏/移动（<1280px）单列双 Tab（成本树 | 采购清单）。
 */
export function CraftingAnalysisCard(props: { state: CraftingWorkbenchState }) {
  return (
    <Show when={props.state.hasRecipes() && props.state.craftingResult()}>
      {(result) => (
        <Card
          class="-mx-3 -mt-4 mb-4 gap-0! overflow-hidden rounded-none! border-x-0! border-t-0! py-0! shadow-none! sm:mx-0 sm:mt-0 sm:mb-6 sm:rounded-xl! sm:border! sm:shadow-sm!"
          data-report-section="crafting-relations"
        >
          <CraftingTreePanel
            itemId={props.state.itemId()}
            scope={props.state.scope()}
            result={result()}
            loading={props.state.loading()}
            error={props.state.error()}
            onRetry={props.state.retry}
            includeCrystals={props.state.includeCrystals()}
            onIncludeCrystalsChange={props.state.setIncludeCrystals}
            includeNpcShop={props.state.includeNpcShop()}
            onIncludeNpcShopChange={props.state.setIncludeNpcShop}
            includeTax={props.state.includeTax()}
            onIncludeTaxChange={props.state.setIncludeTax}
            isMultiWorldScope={props.state.isMultiWorldScope()}
            baseScopeLabel={props.state.baseScopeLabel()}
            candidateWorldCount={props.state.candidateWorldIds().length}
            fullScopeUsedWorldCount={props.state.fullScopeUsedWorldCount()}
            purchaseScope={props.state.purchaseScope()}
            onPurchaseScopeChange={props.state.setPurchaseScope}
            allowedWorldIds={props.state.allowedWorldIds()}
            computeCrossWorldAnalysis={props.state.computeCrossWorldAnalysis}
            overrides={props.state.overrides()}
            onUpdateOverride={props.state.updateOverride}
            onReplaceOverrides={props.state.setOverrides}
            onResetNodeOverrides={props.state.resetNodeOverrides}
            hasNodeOverrides={props.state.hasNodeOverrides()}
          />
        </Card>
      )}
    </Show>
  )
}
