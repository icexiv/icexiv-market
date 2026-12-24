import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js'
import { A } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import {
  buildCraftingGraph,
  collectCraftingPrefetchIds,
  defaultCraftingDataProvider,
  evaluateCraftingTree,
  getItemIconUrl,
  getItemInfo,
  getItemName,
  getItemRecipes,
  getLegacyChinaDcLabel,
  isItemsLoaded,
  selectedRegion,
  worldDirectory,
  type AggregatedItemData,
  type CompactRecipe,
  type CraftingNodeOverride,
  type MarketQuality,
  type RecipeProductUse,
} from '@xiv-market/shared'
import { Button } from '../button'
import { Card } from '../card'
import { CopyButton } from '../copy-button'
import { formatGil as formatCompactGil } from '../format'
import { ItemIcon } from '../item-icon'
import { createMarketListAggregates, type HomeMarketListCache } from '../market-list'
import { Skeleton } from '../skeleton'
import { useErrorToast } from '../use-error-toast'
import { DcBadge } from '../world-badge'
import { CraftingTreePanel, type CraftingPanelTab } from './crafting-tree-panel'
import { formatGil, formatTime } from './format'
import { ItemSourceChips, type ItemSourceChipsProps } from './source-chips'

export { ItemSourceChips, type ItemSourceChipsProps }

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
  /** 两侧并排（md:grid-cols-2）时在窄 md 断点隐藏服名以保护名称列 */
  compactSplit?: boolean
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
                    <span
                      class={
                        'max-w-12 truncate text-[10px] font-normal leading-tight text-muted-foreground/75 ' +
                        (props.compactSplit ? 'md:hidden lg:inline' : '')
                      }
                    >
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

const USES_PAGE_SIZE = 5

/**
 * 物品制作配方（深度递归 + 多配方成本树、采购清单、制作工序）与下游「可用于合成」关联卡片。
 * - 默认有双侧数据时保持桌面端双栏紧凑布局；
 * - 展开任意子节点或切换「采购清单 / 制作工序」Tab 时平滑展开为全宽模式，释放完整空间。
 */
export function ItemCraftingRelations(props: ItemCraftingRelationsProps) {
  const [activeTab, setActiveTab] = createSignal<CraftingPanelTab>('tree')
  const [manualFullWidth, setManualFullWidth] = createSignal<boolean | null>(null)
  const [targetCount, setTargetCount] = createSignal(1)
  const [includeCrystals, setIncludeCrystals] = createSignal(true)
  const [includeNpcShop, setIncludeNpcShop] = createSignal(true)
  const [overrides, setOverrides] = createSignal<ReadonlyMap<number, CraftingNodeOverride>>(new Map())

  const [productQuery, setProductQuery] = createSignal('')
  const [requestedPage, setPage] = createSignal(1)

  createEffect(() => {
    props.itemId
    setActiveTab('tree')
    setManualFullWidth(null)
    setTargetCount(1)
    setIncludeCrystals(true)
    setIncludeNpcShop(true)
    setOverrides(new Map())
    setProductQuery('')
    setPage(1)
  })

  const hasRecipes = () => props.recipes.length > 0
  const hasUses = () => props.uses.length > 0
  const hasBoth = () => hasRecipes() && hasUses()

  const handleTabChange = (tab: CraftingPanelTab) => {
    setActiveTab(tab)
    if (tab !== 'tree' && hasBoth()) {
      setManualFullWidth(true)
    }
  }

  const updateOverride = (itemId: number, patch: Partial<CraftingNodeOverride>) => {
    setOverrides((prev) => {
      const next = new Map(prev)
      const current = next.get(itemId) ?? {}
      const merged: CraftingNodeOverride = { ...current, ...patch }
      // 清理默认值，保持 overrides 干净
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

  const hasCustomizations = createMemo(() =>
    overrides().size > 0 ||
    targetCount() !== 1 ||
    !includeCrystals() ||
    !includeNpcShop(),
  )

  const resetCustomizations = () => {
    setTargetCount(1)
    setIncludeCrystals(true)
    setIncludeNpcShop(true)
    setOverrides(new Map())
  }

  // 阶段一：纯内存静态 DAG 构建（同步 < 1ms），并收集最多 100 个预取 ID（1 次 HTTP 请求）
  const craftingGraph = createMemo(() => {
    if (!hasRecipes()) return null
    // 订阅 props.recipes 变化以便异步市场数据就绪后重新建图
    props.recipes
    return buildCraftingGraph(props.itemId, getItemRecipes)
  })

  const treePrefetchIds = createMemo(() => {
    const graph = craftingGraph()
    if (!graph) return undefined
    const ids = collectCraftingPrefetchIds(graph, overrides(), 100)
    return ids.length ? ids : undefined
  })

  const treeMarket = createMarketListAggregates(
    props.cache,
    treePrefetchIds,
    () => Boolean(treePrefetchIds()?.length),
  )

  // 阶段二 + 阶段三：DAG 动态规划 + 拓扑批次回溯
  const craftingResult = createMemo(() => {
    const graph = craftingGraph()
    if (!graph) return null
    return evaluateCraftingTree(
      props.itemId,
      treeMarket.data(),
      {
        targetCount: targetCount(),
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

  const hasExpandedChildNodes = createMemo(() => (craftingResult()?.craftingSteps.length ?? 0) > 1)
  const isFullWidth = () =>
    !hasUses() ||
    activeTab() !== 'tree' ||
    (manualFullWidth() !== null ? manualFullWidth()! : hasExpandedChildNodes())
  const isCompactDesktop = () => hasBoth() && !isFullWidth()

  // 下游「可用于合成」筛选与分页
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
    () => pageUses().length > 0,
  )

  useErrorToast(treeMarket.error, () => Boolean(treePrefetchIds()?.length) && treeMarket.data() !== undefined, treeMarket.refetch)
  useErrorToast(usesMarket.error, () => pageUses().length > 0 && usesMarket.data() !== undefined, usesMarket.refetch)

  createEffect(on(() => props.refreshTick, () => {
    if (treePrefetchIds()?.length) treeMarket.refetch()
    if (pageUses().length > 0) usesMarket.refetch()
  }, { defer: true }))

  const usesSpacerRows = createMemo(() => {
    if (props.uses.length <= USES_PAGE_SIZE) return []
    const diff = Math.max(0, USES_PAGE_SIZE - pageUses().length)
    return Array.from({ length: diff })
  })

  const LIST_GRID_CLASS = 'space-y-0.5 sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] sm:gap-x-2.5 xl:gap-x-3 sm:gap-y-0.5 sm:space-y-0'

  return (
    <Show when={hasRecipes() || hasUses()}>
      <Card
        class="mb-4 overflow-hidden py-0! sm:mb-6"
        data-report-section="crafting-relations"
        data-crafting-layout={isFullWidth() ? 'full' : 'compact'}
      >
        <div
          class={
            hasBoth() && !isFullWidth()
              ? 'grid divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0'
              : 'grid grid-cols-1 divide-y divide-border'
          }
        >
          {/* 制作配方与递归成本树 */}
          <Show when={hasRecipes() && craftingResult()}>
            {(result) => (
              <CraftingTreePanel
                itemId={props.itemId}
                scope={props.scope}
                result={result()}
                loading={treeMarket.loading() && treeMarket.data() === undefined}
                error={treeMarket.error()}
                onRetry={treeMarket.refetch}
                isCompactDesktop={isCompactDesktop()}
                onRequestFullWidth={() => setManualFullWidth(true)}
                hasUses={hasUses()}
                isFullWidth={isFullWidth()}
                onToggleFullWidth={() => {
                  const next = !isFullWidth()
                  setManualFullWidth(next)
                  if (!next && activeTab() !== 'tree') setActiveTab('tree')
                }}
                activeTab={activeTab()}
                onTabChange={handleTabChange}
                targetCount={targetCount()}
                onTargetCountChange={setTargetCount}
                includeCrystals={includeCrystals()}
                onIncludeCrystalsChange={setIncludeCrystals}
                includeNpcShop={includeNpcShop()}
                onIncludeNpcShopChange={setIncludeNpcShop}
                overrides={overrides()}
                onUpdateOverride={updateOverride}
                onReplaceOverrides={setOverrides}
                onResetCustomizations={resetCustomizations}
                hasCustomizations={hasCustomizations()}
              />
            )}
          </Show>

          {/* 右列/底栏：可用于合成的下游产物 */}
          <Show when={hasUses()}>
            <section class="flex min-w-0 flex-col gap-1.5 px-3.5 pt-2.5 pb-3 sm:px-5 sm:pt-3 sm:pb-3.5" aria-label="可用于合成">
              <div class="flex min-h-7 items-center justify-between gap-2">
                <div class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <span>可用于合成</span>
                  <span class="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] leading-none font-medium tabular-nums">
                    <span class="translate-y-px">{props.uses.length}</span>
                  </span>
                </div>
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
                      class="h-6 w-24 rounded-md border border-input bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:w-28"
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
                        class="inline-flex size-5 cursor-pointer items-center justify-center rounded border border-input bg-background text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        ‹
                      </ButtonPrimitive>
                      <ButtonPrimitive
                        type="button"
                        disabled={page() >= totalPages()}
                        onClick={() => setPage((p) => Math.min(totalPages(), p + 1))}
                        aria-label="下一页"
                        class="inline-flex size-5 cursor-pointer items-center justify-center rounded border border-input bg-background text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        ›
                      </ButtonPrimitive>
                    </div>
                  </Show>
                </div>
              </div>

              <Show when={usesMarket.error() && usesMarket.data() === undefined}>
                <div class="flex flex-wrap items-center justify-between gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground" role="status">
                  <span>产物行情暂时无法加载</span>
                  <Button size="xs" variant="ghost" class="cursor-pointer" onClick={() => usesMarket.refetch()}>重试</Button>
                </div>
              </Show>
              <Show
                when={pageUses().length > 0}
                fallback={
                  <div
                    class={
                      'flex flex-1 items-center justify-center rounded-md bg-muted/30 px-3 py-3 text-xs text-muted-foreground ' +
                      (props.uses.length > USES_PAGE_SIZE ? 'min-h-14 sm:min-h-[177px]' : 'min-h-14')
                    }
                  >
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
                          compactSplit={isCompactDesktop()}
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
        </div>
      </Card>
    </Show>
  )
}
