import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js'
import { A } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { Tabs as TabsPrimitive } from '@kobalte/core/tabs'
import {
  buildCraftingGraph,
  collectCraftingPrefetchIds,
  createQueryResource,
  defaultCraftingDataProvider,
  evaluateCraftingTree,
  fetchCraftingMarketSnapshots,
  getItemIconUrl,
  getItemInfo,
  getItemName,
  getItemRecipes,
  getLegacyChinaDcLabel,
  isItemsLoaded,
  matchedData,
  selectedRegion,
  solveCrossWorldPurchasePlans,
  worldDirectory,
  type AggregatedItemData,
  type CompactRecipe,
  type CraftingNodeOverride,
  type CraftingPurchaseScope,
  type MarketQuality,
  type RecipeProductUse,
} from '@xiv-market/shared'
import { Button } from '../button'
import { Card } from '../card'
import { CopyButton } from '../copy-button'
import { formatGil as formatCompactGil } from '../format'
import { ItemIcon } from '../item-icon'
import { createMarketListAggregates, type HomeMarketListCache } from '../market-list'
import { createMarketListCache } from '../market-list-cache'
import { Skeleton } from '../skeleton'
import { useErrorToast } from '../use-error-toast'
import { DcBadge } from '../world-badge'
import { CraftingTreePanel, RootRecipeJobSelector } from './crafting-tree-panel'
import { useIsMobile } from './crafting-recipe-picker'
import { formatGil, formatTime } from './format'
import { ItemSourceChips, type ItemSourceChipsProps } from './source-chips'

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

function buildItemHref(itemId: number, scope?: string): string {
  if (!scope) return `/item/${itemId}`
  return `/item/${itemId}?scope=${encodeURIComponent(scope)}`
}

function formatVelocityShort(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return '—'
  if (value < 0.01) return '<0.01/天'
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k/天`
  if (value >= 10) return `${Math.round(value)}/天`
  return `${value.toFixed(1)}/天`
}

function positiveNum(v: number | undefined): number | undefined {
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : undefined
}

const NON_HQ_HATCH_BG = 'repeating-linear-gradient(-45deg, transparent 0 3px, currentColor 3px 4.5px)'

/**
 * 紧凑关联物品行（「可用于合成」下游产物列表）：
 * - 桌面端（sm+）配合父级 <ul> 的微列头与 CSS Subgrid 对齐：
 *   [×数量] | [图标 + 名称 + 复制按钮] | [NQ 价 + 大区/服名] | [HQ 价 + 大区/服名] | [日销]
 * - 外层统一用 div，名称 <A> 与复制按钮同级分离，避免嵌套交互元素，
 *   确保点击复制名称不会触发行跳转。
 */
function CompactRelationRow(props: {
  itemId: number
  href: string
  qtyLabel: string
  mobileQtyPrefix?: string
  qtyTitle?: string
  data?: AggregatedItemData
  loading?: boolean
}) {
  const canHq = createMemo(() => getItemInfo(props.itemId)?.canBeHq ?? true)
  const knownNonHq = createMemo(() => isItemsLoaded() && !canHq())

  const summary = createMemo(() => {
    const item = props.data
    if (!item) return null
    const dir = worldDirectory()
    const buildQuality = (hq: boolean) => {
      if (hq && !canHq()) return null
      const q = hq ? item.hq : item.nq
      const price = positiveNum(q.minListingPrice)
      if (price === undefined) return null
      const worldId = q.minListingWorldId
      const dcName = worldId != null ? dir.dcNameById(worldId) : null
      const worldName = worldId != null ? dir.worldName(worldId) : null
      const region = worldId != null ? dir.regionById(worldId) : null
      const unified = region ? dir.isUnifiedScopeRegion(region) : dir.isUnifiedScopeRegion(selectedRegion())
      const legacyLabel = unified && worldName ? getLegacyChinaDcLabel(worldName) : null
      const locationPart = unified
        ? (worldName ? (legacyLabel ? `${worldName}（${legacyLabel}）` : worldName) : null)
        : (dcName && worldName ? `${dcName} · ${worldName}` : worldName || dcName)
      const avg = positiveNum(q.averageSalePrice)
      const vel = positiveNum(q.dailySaleVelocity)
      const parts = [
        `${hq ? 'HQ' : 'NQ'} 最低 ${formatGil(price)} Gil`,
        locationPart,
        avg ? `均价 ${formatGil(avg)} Gil` : null,
        vel ? `销量 ${formatVelocityShort(vel)}` : null,
      ].filter(Boolean)
      return { hq, price, dcName, worldName, unified, title: parts.join(' · ') }
    }

    const nq = buildQuality(false)
    const hq = buildQuality(true)
    const nqVel = positiveNum(item.nq.dailySaleVelocity) ?? 0
    const hqVel = canHq() ? (positiveNum(item.hq.dailySaleVelocity) ?? 0) : 0
    const totalVel = nqVel + hqVel
    const updatedAt = item.lastUploadTime ?? 0
    const velParts = [
      nqVel > 0 ? `NQ ${formatVelocityShort(nqVel)}` : null,
      hqVel > 0 ? `HQ ${formatVelocityShort(hqVel)}` : null,
      updatedAt ? `更新于 ${formatTime(updatedAt)}` : null,
    ].filter(Boolean)

    return {
      nq,
      hq,
      totalVel: totalVel > 0 ? totalVel : undefined,
      velTitle: velParts.join(' · ') || undefined,
    }
  })

  const QualityCell = (p: {
    entry: { hq: boolean; price: number; dcName: string | null; worldName: string | null; unified: boolean; title: string } | null | undefined
    hq: boolean
    primary?: boolean
  }) => (
    <Show
      when={!(p.hq && knownNonHq())}
      fallback={
        <span class={`hidden items-center sm:flex sm:w-full ${p.hq ? 'sm:pl-2' : ''}`}>
          <span
            class="h-3.5 w-full min-w-8 rounded-xs bg-muted/40 text-muted-foreground/25"
            style={{ 'background-image': NON_HQ_HATCH_BG }}
            title="该物品不可 HQ"
            aria-label="不可 HQ"
          />
        </span>
      }
    >
      <Show
        when={!props.loading || props.data !== undefined}
        fallback={
          <span class={`inline-flex items-center justify-end sm:w-full ${p.hq ? 'sm:pl-2' : ''}`}>
            <Skeleton class="h-3.5 w-12" />
          </span>
        }
      >
        <Show
          when={p.entry}
          fallback={
            <span class={`hidden text-right text-xs text-muted-foreground/45 sm:block ${p.hq ? 'sm:pl-2' : ''}`} aria-hidden="true">
              —
            </span>
          }
        >
          {(entry) => (
            <span
              class={`inline-flex items-center justify-end gap-1 tabular-nums sm:w-full ${p.hq ? 'sm:pl-2' : ''}`}
              title={entry().title}
            >
              <Show when={canHq()}>
                <span class={`text-[10px] sm:hidden ${entry().hq ? 'font-medium text-amber-700' : 'text-muted-foreground'}`}>
                  {entry().hq ? 'HQ' : 'NQ'}
                </span>
              </Show>
              <span class={`text-right text-xs ${p.primary ? 'font-medium text-foreground' : 'text-foreground/75'}`}>
                {formatCompactGil(entry().price)}
              </span>
              <Show
                when={entry().unified}
                fallback={
                  <Show when={entry().dcName} fallback={<span class="hidden size-3.5 sm:inline-block" aria-hidden="true" />}>
                    {(dc) => <DcBadge dcName={dc()} class="size-3.5 border-transparent text-[9px] opacity-85" />}
                  </Show>
                }
              >
                <Show when={entry().worldName}>
                  {(world) => (
                    <span class="max-w-16 truncate text-[10px] font-normal leading-tight text-muted-foreground/75">
                      {world()}
                    </span>
                  )}
                </Show>
              </Show>
            </span>
          )}
        </Show>
      </Show>
    </Show>
  )

  const itemName = () => getItemName(props.itemId)

  return (
    <div
      data-relation-row={props.itemId}
      class="group flex min-w-0 flex-col gap-1 rounded-md px-1.5 py-1.5 text-sm transition-[background-color,color,opacity] hover:bg-accent/55 sm:col-span-full sm:grid sm:min-h-7.5 sm:grid-cols-subgrid sm:items-center sm:gap-y-0 sm:py-0.5"
    >
      <span class="flex min-w-0 items-center gap-1.5 sm:contents">
        <span
          class="inline-flex min-w-6 shrink-0 items-center justify-end gap-1 text-xs font-medium tabular-nums text-muted-foreground"
          title={props.qtyTitle}
        >
          <span class="min-w-5 text-right">
            <Show when={props.mobileQtyPrefix}>
              <span class="sm:hidden">{props.mobileQtyPrefix}</span>
            </Show>
            {props.qtyLabel}
          </span>
        </span>
        <span class="flex min-w-0 flex-1 items-center gap-1">
          <A
            href={props.href}
            class="flex min-w-0 items-center gap-1.5 rounded-sm py-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ItemIcon urls={getItemIconUrl(props.itemId)} class="size-5 shrink-0 rounded-xs" />
            <span class="min-w-0 truncate text-[13px] font-medium" title={itemName()}>
              {itemName()}
            </span>
          </A>
          <CopyButton
            text={itemName()}
            resetKey={props.itemId}
            size="xs"
            tone="subtle"
            label="复制名称"
            ariaLabel={`复制 ${itemName()}`}
          />
        </span>
      </span>
      <span class="flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-7.5 text-xs tabular-nums sm:contents">
        <QualityCell entry={summary()?.nq} hq={false} primary={!summary()?.hq} />
        <QualityCell entry={summary()?.hq} hq primary />
        <Show
          when={!props.loading || props.data !== undefined}
          fallback={
            <span class="ml-auto inline-flex justify-end sm:ml-0 sm:pl-1">
              <Skeleton class="h-3 w-9" />
            </span>
          }
        >
          <span
            class="ml-auto text-right text-[11px] tabular-nums text-muted-foreground sm:ml-0 sm:pl-1"
            title={summary()?.velTitle}
          >
            {formatVelocityShort(summary()?.totalVel)}
          </span>
        </Show>
      </span>
    </div>
  )
}

function CompactListHeader(props: { qtyHeader: string }) {
  return (
    <li class="hidden sm:contents" aria-hidden="true">
      <div class="col-span-full grid grid-cols-subgrid items-center px-1.5 pb-0.5 text-[10px] font-medium text-muted-foreground/80">
        <span class="text-right">{props.qtyHeader}</span>
        <span />
        <span class="text-right">NQ</span>
        <span class="pl-2 text-right text-amber-700/85">HQ</span>
        <span class="pl-1 text-right">日销</span>
      </div>
    </li>
  )
}

export interface ItemCraftingRelationsProps {
  itemId: number
  scope?: string
  quality?: MarketQuality
  rootMarketPrice?: { nq?: number | null; hq?: number | null }
  recipes: readonly CompactRecipe[]
  uses: readonly RecipeProductUse[]
  cache: HomeMarketListCache
  /** 外部手动刷新计数器：递增时跳过 30 秒缓存强制刷新当前可见素材与产物行情 */
  refreshTick?: number
}

const USES_PAGE_SIZE = 10

type RelationCardTab = 'recipes' | 'uses'

/**
 * 物品制作配方（深度递归成本树、采购清单、制作工序）与下游「可用于合成」统一全宽卡片：
 * - 同时拥有「制作配方」与「可用于合成」时合并为同一张全宽卡片顶部双 Tab（默认激活「制作配方」）；
 * - 仅有其一时保持干净的单标题卡片头，不显示多余的单 Tab 栏。
 */
export function ItemCraftingRelations(props: ItemCraftingRelationsProps) {
  const isMobile = useIsMobile()
  const [cardTab, setCardTab] = createSignal<RelationCardTab>('recipes')
  // 计价口径/偏好（默认不计入水晶、含 NPC 商店价、全范围采购），与节点手动覆写彻底解耦
  const [includeCrystals, setIncludeCrystals] = createSignal(false)
  const [includeNpcShop, setIncludeNpcShop] = createSignal(true)
  const [purchaseScope, setPurchaseScope] = createSignal<CraftingPurchaseScope>({ kind: 'all' })
  // 节点级手动覆写（仅此状态触发与被「按最优恢复」重置）
  const [overrides, setOverrides] = createSignal<ReadonlyMap<number, CraftingNodeOverride>>(new Map())

  const [productQuery, setProductQuery] = createSignal('')
  const [requestedPage, setPage] = createSignal(1)

  const effectiveScope = () => props.scope || selectedRegion()

  createEffect(() => {
    props.itemId
    setCardTab('recipes')
    setPurchaseScope({ kind: 'all' })
    setOverrides(new Map())
    setProductQuery('')
    setPage(1)
  })

  // 页面顶部范围变化时，重置配方采购范围为全范围，避免跨区残留旧服 ID
  createEffect(on(effectiveScope, () => {
    setPurchaseScope({ kind: 'all' })
  }, { defer: true }))

  const hasRecipes = () => props.recipes.length > 0
  const hasUses = () => props.uses.length > 0
  const hasBoth = () => hasRecipes() && hasUses()
  const activeCardTab = (): RelationCardTab => {
    if (hasBoth()) return cardTab()
    return hasRecipes() ? 'recipes' : 'uses'
  }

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
    props.recipes
    return buildCraftingGraph(props.itemId, getItemRecipes)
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

  // 基准全范围评估（用于跨服方案对比与涉及服务器数统计，不因选定某方案而产生循环反馈）
  const fullScopeResult = createMemo(() => {
    const graph = craftingGraph()
    if (!graph) return null
    return evaluateCraftingTree(
      props.itemId,
      treeMarketData(),
      {
        targetCount: 1,
        rootQuality: props.quality ?? 'nq',
        includeCrystals: includeCrystals(),
        includeNpcShop: includeNpcShop(),
        overrides: overrides(),
        rootMarketPriceOverride: props.rootMarketPrice,
      },
      defaultCraftingDataProvider,
      graph,
    )
  })

  // 当前生效评估（限定服务器集合时实时重算所有叶子价格、DP 兜底自搓决策、采购清单与制作工序）
  const craftingResult = createMemo(() => {
    const base = fullScopeResult()
    const allowed = allowedWorldIds()
    if (!base || !allowed) return base
    const graph = craftingGraph()
    if (!graph) return null
    return evaluateCraftingTree(
      props.itemId,
      treeMarketData(),
      {
        targetCount: 1,
        rootQuality: props.quality ?? 'nq',
        includeCrystals: includeCrystals(),
        includeNpcShop: includeNpcShop(),
        overrides: overrides(),
        rootMarketPriceOverride: props.rootMarketPrice,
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
      return solveCrossWorldPurchasePlans([], new Map(), candidateWorldIds(), includeNpcShop())
    }
    return solveCrossWorldPurchasePlans(
      base.shoppingList,
      base.nodes,
      candidateWorldIds(),
      includeNpcShop(),
    )
  }

  // 下游「可用于合成」筛选与分页（仅当「可用于合成」激活时按页请求行情）
  const filteredUses = createMemo(() => {
    const q = productQuery().trim().toLowerCase()
    if (!q) return props.uses
    return props.uses.filter((u) => {
      const name = getItemName(u.resultItemId).toLowerCase()
      return name.includes(q) || String(u.resultItemId).includes(q)
    })
  })
  const totalPages = createMemo(() => Math.max(1, Math.ceil(filteredUses().length / USES_PAGE_SIZE)))
  const page = () => Math.min(requestedPage(), totalPages())

  createEffect(() => {
    const total = totalPages()
    setPage((current) => Math.min(current, total))
  })

  const pageUses = createMemo(() => {
    const list = filteredUses()
    if (!list.length) return []
    const start = (page() - 1) * USES_PAGE_SIZE
    return list.slice(start, start + USES_PAGE_SIZE)
  })
  const pageUseIds = createMemo(() => (pageUses().length ? pageUses().map((u) => u.resultItemId) : undefined))

  const usesMarket = createMarketListAggregates(
    props.cache,
    pageUseIds,
    () => activeCardTab() === 'uses' && pageUses().length > 0,
  )

  useErrorToast(treeQuery.error, () => Boolean(treePrefetchIds()?.length) && treeMarketData() !== undefined, refetchTreeMarket)
  useErrorToast(usesMarket.error, () => activeCardTab() === 'uses' && pageUses().length > 0 && usesMarket.data() !== undefined, usesMarket.refetch)

  createEffect(on(() => props.refreshTick, () => {
    if (treePrefetchIds()?.length) refetchTreeMarket()
    if (activeCardTab() === 'uses' && pageUses().length > 0) usesMarket.refetch()
  }, { defer: true }))

  const usesSpacerRows = createMemo(() => {
    if (props.uses.length <= USES_PAGE_SIZE) return []
    const diff = Math.max(0, USES_PAGE_SIZE - pageUses().length)
    return Array.from({ length: diff })
  })

  const LIST_GRID_CLASS = 'space-y-0.5 sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] sm:gap-x-2.5 xl:gap-x-3 sm:gap-y-0.5 sm:space-y-0'
  const recipeCount = () => craftingResult()?.root.evaluatedRecipes.length ?? props.recipes.length

  return (
    <Show when={hasRecipes() || hasUses()}>
      <Card
        class="mb-4 overflow-hidden py-0! sm:mb-6"
        data-report-section="crafting-relations"
        data-relation-mode={hasBoth() ? 'tabs' : hasRecipes() ? 'recipes-only' : 'uses-only'}
        data-relation-active={activeCardTab()}
      >
        {/* 统一全宽顶栏：双侧存在时显示 [ 制作配方 N | 可用于合成 M ] 双 Tab；单侧存在时保持干净单标题 */}
        <div class="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2 sm:px-5">
          <Show
            when={hasBoth()}
            fallback={
              <div class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span>{hasRecipes() ? '制作配方' : '可用于合成'}</span>
                <span class="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] leading-none font-medium tabular-nums text-muted-foreground">
                  {hasRecipes() ? recipeCount() : props.uses.length}
                </span>
              </div>
            }
          >
            <TabsPrimitive
              value={activeCardTab()}
              onChange={(v) => setCardTab(v as RelationCardTab)}
            >
              <TabsPrimitive.List
                aria-label="制作配方与可用于合成"
                class="inline-flex items-center rounded-lg bg-muted p-0.5 text-muted-foreground"
              >
                <TabsPrimitive.Trigger
                  value="recipes"
                  data-relation-tab="recipes"
                  class="inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs"
                >
                  <span>制作配方</span>
                  <span class="text-[10px] tabular-nums opacity-70">{recipeCount()}</span>
                </TabsPrimitive.Trigger>
                <TabsPrimitive.Trigger
                  value="uses"
                  data-relation-tab="uses"
                  class="inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs"
                >
                  <span>可用于合成</span>
                  <span class="text-[10px] tabular-nums opacity-70">{props.uses.length}</span>
                </TabsPrimitive.Trigger>
              </TabsPrimitive.List>
            </TabsPrimitive>
          </Show>

          {/* 顶栏右侧：制作配方时展示 8 职业切换条；可用于合成时展示筛选与分页 */}
          <Show when={activeCardTab() === 'recipes' && craftingResult()}>
            {(result) => (
              <RootRecipeJobSelector
                root={result().root}
                ready={result().ready}
                isMobile={isMobile()}
                onSelectRecipe={(recipeId) => updateOverride(props.itemId, { recipeId })}
              />
            )}
          </Show>

          <Show when={activeCardTab() === 'uses'}>
            <div class="flex items-center gap-1.5">
              <Show when={props.uses.length > USES_PAGE_SIZE}>
                <input
                  type="search"
                  value={productQuery()}
                  onInput={(e) => {
                    setProductQuery(e.currentTarget.value)
                    setPage(1)
                  }}
                  placeholder="筛选..."
                  aria-label="筛选可合成产物"
                  class="h-7 w-28 rounded-md border border-input bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:w-36"
                />
              </Show>
              <Show when={totalPages() > 1}>
                <div class="flex items-center gap-0.5 text-[11px] tabular-nums text-muted-foreground" role="navigation" aria-label="产物分页">
                  <span class="mr-0.5">{page()}/{totalPages()}</span>
                  <ButtonPrimitive
                    type="button"
                    disabled={page() <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="上一页"
                    class="inline-flex size-5.5 cursor-pointer items-center justify-center rounded border border-input bg-background text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ‹
                  </ButtonPrimitive>
                  <ButtonPrimitive
                    type="button"
                    disabled={page() >= totalPages()}
                    onClick={() => setPage((p) => Math.min(totalPages(), p + 1))}
                    aria-label="下一页"
                    class="inline-flex size-5.5 cursor-pointer items-center justify-center rounded border border-input bg-background text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    ›
                  </ButtonPrimitive>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        {/* 内容区：制作配方与成本树 */}
        <Show when={activeCardTab() === 'recipes' && craftingResult()}>
          {(result) => (
            <CraftingTreePanel
              itemId={props.itemId}
              scope={props.scope}
              result={result()}
              loading={treeQuery.loading() && treeMarketData() === undefined}
              error={treeQuery.error()}
              onRetry={refetchTreeMarket}
              includeCrystals={includeCrystals()}
              onIncludeCrystalsChange={setIncludeCrystals}
              includeNpcShop={includeNpcShop()}
              onIncludeNpcShopChange={setIncludeNpcShop}
              isMultiWorldScope={isMultiWorldScope()}
              baseScopeLabel={baseScopeLabel()}
              candidateWorldCount={candidateWorldIds().length}
              fullScopeUsedWorldCount={fullScopeUsedWorldCount()}
              purchaseScope={purchaseScope()}
              onPurchaseScopeChange={setPurchaseScope}
              allowedWorldIds={allowedWorldIds()}
              computeCrossWorldAnalysis={computeCrossWorldAnalysis}
              overrides={overrides()}
              onUpdateOverride={updateOverride}
              onReplaceOverrides={setOverrides}
              onResetNodeOverrides={resetNodeOverrides}
              hasNodeOverrides={hasNodeOverrides()}
            />
          )}
        </Show>

        {/* 内容区：可用于合成的下游产物 */}
        <Show when={activeCardTab() === 'uses'}>
          <section class="flex min-w-0 flex-col gap-1.5 px-3.5 pt-2.5 pb-3.5 sm:px-5 sm:pt-3 sm:pb-4" aria-label="可用于合成">
            <Show when={usesMarket.error() && usesMarket.data() === undefined}>
              <div class="flex flex-wrap items-center justify-between gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground" role="status">
                <span>产物行情暂时无法加载</span>
                <Button size="xs" variant="ghost" class="cursor-pointer" onClick={() => usesMarket.refetch()}>重试</Button>
              </div>
            </Show>
            <Show
              when={pageUses().length > 0}
              fallback={
                <div class="flex min-h-20 flex-1 items-center justify-center rounded-md bg-muted/30 px-3 py-4 text-xs text-muted-foreground">
                  没有匹配「{productQuery()}」的产物
                </div>
              }
            >
              <ul class={LIST_GRID_CLASS} aria-busy={usesMarket.loading()}>
                <CompactListHeader qtyHeader="消耗" />
                <For each={pageUses()}>
                  {(use) => (
                    <li class="sm:contents">
                      <CompactRelationRow
                        itemId={use.resultItemId}
                        href={buildItemHref(use.resultItemId, props.scope)}
                        qtyLabel={`×${use.quantity}`}
                        mobileQtyPrefix="耗"
                        qtyTitle={`每次合成消耗 ${use.quantity} 个当前物品`}
                        data={usesMarket.data()?.get(use.resultItemId)}
                        loading={usesMarket.loading() && usesMarket.data() === undefined}
                      />
                    </li>
                  )}
                </For>
                <For each={usesSpacerRows()}>
                  {() => <li class="hidden sm:block sm:col-span-full sm:h-7.5" aria-hidden="true" />}
                </For>
              </ul>
            </Show>
          </section>
        </Show>
      </Card>
    </Show>
  )
}
