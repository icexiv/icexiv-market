import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js'
import { A } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { Checkbox } from '@kobalte/core/checkbox'
import { Tabs as TabsPrimitive } from '@kobalte/core/tabs'
import {
  canItemBeHq,
  computeRecipeCost,
  CRAFT_JOB_ICON_IDS,
  createDefaultRecipeSelections,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemInfo,
  getItemName,
  getLegacyChinaDcLabel,
  isCrystalItem,
  isItemsLoaded,
  selectedRegion,
  worldDirectory,
  type AggregatedItemData,
  type CompactRecipe,
  type MarketQuality,
  type RecipeIngredientSelection,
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
import { formatGil, formatTime } from './format'
import { buildDbAnchorHref, ItemSourceChips, type ItemSourceChipsProps } from './source-chips'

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

interface RowSelectionControl {
  enabled: boolean
  quality: MarketQuality
  onToggleEnabled: (enabled: boolean) => void
  onSelectQuality: (quality: MarketQuality) => void
}

/**
 * 紧凑关联物品行：
 * - 桌面端（sm+）配合父级 <ul> 的微列头与 CSS Subgrid 对齐：
 *   [复选框(可选) + ×数量] | [图标 + 名称 + 复制按钮] | [NQ 价 + 大区] | [HQ 价 + 大区] | [日销]
 * - 外层统一用 div，复选框 / 名称 <A> / 复制按钮 / 价格按钮同级分离，避免嵌套交互元素，
 *   确保点击复制名称不会触发行跳转。
 */
function CompactRelationRow(props: {
  itemId: number
  href: string
  qtyLabel: string
  /** 移动端无列头时的极简前缀（如「耗」），桌面端由列头「消耗」承接 */
  mobileQtyPrefix?: string
  qtyTitle?: string
  extraNote?: string
  muted?: boolean
  /** 两侧并排（md:grid-cols-2）时在窄 md 断点隐藏服名以保护名称列 */
  compactSplit?: boolean
  selection?: RowSelectionControl
  data?: AggregatedItemData
  loading?: boolean
}) {
  const canHq = createMemo(() => getItemInfo(props.itemId)?.canBeHq ?? true)
  const knownNonHq = createMemo(() => isItemsLoaded() && !canHq())
  const isDisabled = () => Boolean(props.selection && !props.selection.enabled)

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
  }) => {
    const sel = () => props.selection
    const qualityKey = (): MarketQuality => (p.hq ? 'hq' : 'nq')
    const isSelected = () => {
      const s = sel()
      if (!s || !s.enabled) return false
      const effectiveQuality: MarketQuality = s.quality === 'hq' && canHq() ? 'hq' : 'nq'
      return effectiveQuality === qualityKey()
    }

    const selectableButtonClass = () => {
      if (isSelected()) {
        return p.hq
          ? 'bg-amber-100/80 text-amber-900 ring-1 ring-amber-300/75 font-semibold'
          : 'bg-secondary text-foreground ring-1 ring-border font-semibold'
      }
      return 'text-muted-foreground/80 hover:bg-accent hover:text-foreground'
    }

    return (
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
            when={sel()}
            fallback={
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
            }
          >
            {(control) => (
              <span class={`inline-flex items-center justify-end sm:w-full ${p.hq ? 'sm:pl-2' : ''}`}>
                <ButtonPrimitive
                  type="button"
                  aria-pressed={isSelected()}
                  aria-label={`选择 ${getItemName(props.itemId)} ${p.hq ? 'HQ' : 'NQ'} 价格计入汇总`}
                  title={
                    p.entry
                      ? `${p.entry.title}（点击按 ${p.hq ? 'HQ' : 'NQ'} 计入汇总）`
                      : `当前无 ${p.hq ? 'HQ' : 'NQ'} 挂单（点击切换为 ${p.hq ? 'HQ' : 'NQ'}）`
                  }
                  onClick={() => control().onSelectQuality(qualityKey())}
                  class={
                    'inline-flex cursor-pointer items-center justify-end gap-1 rounded px-1 py-0.5 text-xs tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-full ' +
                    selectableButtonClass()
                  }
                >
                  <Show when={canHq()}>
                    <span class={`text-[10px] sm:hidden ${p.hq ? 'font-medium text-amber-700' : 'text-muted-foreground'}`}>
                      {p.hq ? 'HQ' : 'NQ'}
                    </span>
                  </Show>
                  <Show
                    when={p.entry}
                    fallback={<span class="text-right text-xs opacity-50">—</span>}
                  >
                    {(entry) => (
                      <>
                        <span class="text-right text-xs">{formatCompactGil(entry().price)}</span>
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
                                  'max-w-12 truncate text-[10px] font-normal leading-tight ' +
                                  (isSelected() ? 'opacity-70 ' : 'text-muted-foreground/75 ') +
                                  (props.compactSplit ? 'md:hidden lg:inline' : '')
                                }
                              >
                                {world()}
                              </span>
                            )}
                          </Show>
                        </Show>
                      </>
                    )}
                  </Show>
                </ButtonPrimitive>
              </span>
            )}
          </Show>
        </Show>
      </Show>
    )
  }

  const qtySlot = () => (
    <span
      class="inline-flex min-w-6 shrink-0 items-center justify-end gap-1 text-xs font-medium tabular-nums text-muted-foreground"
      title={props.qtyTitle}
    >
      <Show when={props.selection}>
        {(control) => (
          <Checkbox
            checked={control().enabled}
            onChange={(checked) => control().onToggleEnabled(checked)}
            class="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
          >
            <Checkbox.Input aria-label={`将 ${getItemName(props.itemId)} 计入配方汇总`} />
            <Checkbox.Control
              class={
                'flex size-3.5 items-center justify-center rounded-[3px] border transition-colors ' +
                (control().enabled
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-muted-foreground/45 bg-background text-transparent hover:border-foreground/60')
              }
            >
              <Checkbox.Indicator>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="size-2.5" aria-hidden="true">
                  <path d="m5 12 4 4L19 6" />
                </svg>
              </Checkbox.Indicator>
            </Checkbox.Control>
          </Checkbox>
        )}
      </Show>
      <span class="min-w-5 text-right">
        <Show when={props.mobileQtyPrefix}>
          <span class="sm:hidden">{props.mobileQtyPrefix}</span>
        </Show>
        {props.qtyLabel}
      </span>
    </span>
  )

  const itemName = () => getItemName(props.itemId)

  const itemIdentity = () => (
    <>
      <ItemIcon urls={getItemIconUrl(props.itemId)} class="size-5 shrink-0 rounded-xs" />
      <span class="min-w-0 truncate text-[13px] font-medium" title={itemName()}>
        {itemName()}
        <Show when={props.extraNote}>
          <span class="ml-1 text-[11px] font-normal text-muted-foreground">{props.extraNote}</span>
        </Show>
      </span>
    </>
  )

  const metricsCells = () => (
    <span class={`flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums sm:contents ${props.selection ? 'pl-11' : 'pl-7.5'}`}>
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
  )

  const rowToneClass = () =>
    isDisabled()
      ? 'opacity-45 hover:opacity-75'
      : props.muted
        ? 'opacity-65 hover:opacity-100'
        : ''

  return (
    <div
      data-relation-row={props.itemId}
      class={
        'group flex min-w-0 flex-col gap-1 rounded-md px-1.5 py-1.5 text-sm transition-[background-color,color,opacity] hover:bg-accent/55 sm:col-span-full sm:grid sm:min-h-7.5 sm:grid-cols-subgrid sm:items-center sm:gap-y-0 sm:py-0.5 ' +
        rowToneClass()
      }
    >
      <span class="flex min-w-0 items-center gap-1.5 sm:contents">
        {qtySlot()}
        <span class="flex min-w-0 flex-1 items-center gap-1">
          <A
            href={props.href}
            class="flex min-w-0 items-center gap-1.5 rounded-sm py-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {itemIdentity()}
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
      {metricsCells()}
    </div>
  )
}

/** 桌面端微列头：固定 NQ / HQ / 日销 轨道，左右两列完全对称，加载与翻页零跳变。 */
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
  recipes: readonly CompactRecipe[]
  uses: readonly RecipeProductUse[]
  cache: HomeMarketListCache
  /** 外部手动刷新计数器：递增时跳过 30 秒缓存强制刷新当前可见素材与产物行情 */
  refreshTick?: number
}

const USES_PAGE_SIZE = 5

/**
 * 位于 HQ/NQ 统计卡上方的紧凑两列配方关联卡片（方案 A）：
 * - 左列「制作配方」：顶部固定 8 个能工巧匠职业图标 Tab（无配方的职业置灰禁用），
 *   单次展示选中职业的配方、实时汇总价与素材行（支持左侧复选框与点击 NQ/HQ 价格切换品质）；
 * - 右列「可用于合成」：每页 5 条单行产物，顶部集成迷你筛选与翻页；
 * - 任一侧有数据即固定两列（无数据侧留空提示），两侧均无时整卡隐藏。
 */
export function ItemCraftingRelations(props: ItemCraftingRelationsProps) {
  const [selectedJob, setSelectedJob] = createSignal<number | null>(null)
  const [recipeSelections, setRecipeSelections] = createSignal<
    ReadonlyMap<number, ReadonlyMap<number, RecipeIngredientSelection>>
  >(new Map())
  const [productQuery, setProductQuery] = createSignal('')
  const [requestedPage, setPage] = createSignal(1)

  createEffect(() => {
    props.itemId
    setSelectedJob(null)
    setRecipeSelections(new Map())
    setProductQuery('')
    setPage(1)
  })

  const recipeByJob = createMemo(() => {
    const map = new Map<number, CompactRecipe>()
    for (const recipe of props.recipes) {
      if (!map.has(recipe.job)) map.set(recipe.job, recipe)
    }
    return map
  })
  const hasRecipes = () => recipeByJob().size > 0
  const hasUses = () => props.uses.length > 0

  const activeJob = createMemo(() => {
    const chosen = selectedJob()
    if (chosen != null && recipeByJob().has(chosen)) return chosen
    return props.recipes[0]?.job ?? null
  })
  const activeRecipe = createMemo(() => {
    const job = activeJob()
    return job != null ? recipeByJob().get(job) ?? null : null
  })

  const activeSelections = createMemo<ReadonlyMap<number, RecipeIngredientSelection>>(() => {
    const recipe = activeRecipe()
    const job = activeJob()
    if (!recipe || job == null) return new Map()
    const base = createDefaultRecipeSelections(recipe)
    const overrides = recipeSelections().get(job)
    if (!overrides?.size) return base
    const merged = new Map(base)
    for (const [id, sel] of overrides) merged.set(id, sel)
    return merged
  })

  const updateIngredientSelection = (
    job: number,
    itemId: number,
    updater: (prev: RecipeIngredientSelection) => RecipeIngredientSelection,
  ) => {
    setRecipeSelections((prev) => {
      const current = activeSelections().get(itemId) ?? { enabled: true, quality: 'nq' as const }
      const nextMap = new Map(prev)
      const nextRecipe = new Map(prev.get(job) ?? [])
      nextRecipe.set(itemId, updater(current))
      nextMap.set(job, nextRecipe)
      return nextMap
    })
  }

  // 只查询当前选中职业配方的素材行情（≤ 8 项），切职业时共享素材命中 30s 缓存
  const visibleIngredientIds = createMemo(() => {
    const recipe = activeRecipe()
    if (!recipe) return undefined
    const ids = Array.from(new Set(recipe.ingredients.map(([id]) => id)))
    return ids.length ? ids : undefined
  })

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

  const ingredientsMarket = createMarketListAggregates(
    props.cache,
    visibleIngredientIds,
    () => Boolean(visibleIngredientIds()?.length),
  )
  const usesMarket = createMarketListAggregates(
    props.cache,
    pageUseIds,
    () => pageUses().length > 0,
  )

  useErrorToast(ingredientsMarket.error, () => Boolean(visibleIngredientIds()?.length) && ingredientsMarket.data() !== undefined, ingredientsMarket.refetch)
  useErrorToast(usesMarket.error, () => pageUses().length > 0 && usesMarket.data() !== undefined, usesMarket.refetch)

  createEffect(on(() => props.refreshTick, () => {
    if (visibleIngredientIds()?.length) ingredientsMarket.refetch()
    if (pageUses().length > 0) usesMarket.refetch()
  }, { defer: true }))

  const activeCost = createMemo(() => {
    const recipe = activeRecipe()
    if (!recipe) return null
    return computeRecipeCost(recipe, activeSelections(), ingredientsMarket.data(), canItemBeHq)
  })

  // 多职业切换或分页/筛选时按同列最大行数补齐隐形占位行，避免卡片高度跳动；
  // 无分页的短列表保持紧凑，不强撑空白。
  const maxIngredientRows = createMemo(() =>
    props.recipes.reduce((max, r) => Math.max(max, r.ingredients.length), 0),
  )
  const recipeSpacerRows = createMemo(() => {
    const recipe = activeRecipe()
    if (!recipe || recipeByJob().size <= 1) return []
    const diff = Math.max(0, maxIngredientRows() - recipe.ingredients.length)
    return Array.from({ length: diff })
  })
  const usesSpacerRows = createMemo(() => {
    if (props.uses.length <= USES_PAGE_SIZE) return []
    const diff = Math.max(0, USES_PAGE_SIZE - pageUses().length)
    return Array.from({ length: diff })
  })

  const LIST_GRID_CLASS = 'space-y-0.5 sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] sm:gap-x-2.5 xl:gap-x-3 sm:gap-y-0.5 sm:space-y-0'

  const hasBoth = () => hasRecipes() && hasUses()

  return (
    <Show when={hasRecipes() || hasUses()}>
      <Card class="mb-4 overflow-hidden py-0! sm:mb-6" data-report-section="crafting-relations">
        <div class={hasBoth() ? 'grid divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0' : 'grid grid-cols-1'}>
          {/* 左列：制作配方（仅在存在制作配方时渲染，避免无配方时在移动端占满首屏空态） */}
          <Show when={hasRecipes()}>
            <section class="flex min-w-0 flex-col gap-1.5 px-3.5 pt-2.5 pb-3 sm:px-5 sm:pt-3 sm:pb-3.5" aria-label="制作配方">
            <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
              <div class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <span>制作配方</span>
                <span class="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] leading-none font-medium tabular-nums">
                  <span class="translate-y-px">{recipeByJob().size}</span>
                </span>
              </div>
              <Show when={hasRecipes()}>
                <TabsPrimitive
                  value={activeJob() != null ? String(activeJob()) : ''}
                  onChange={(val) => setSelectedJob(Number(val))}
                >
                  <TabsPrimitive.List
                    aria-label="选择制作职业"
                    class="inline-flex items-center gap-0.5 rounded-md bg-muted/60 p-0.5"
                  >
                    <For each={CRAFT_JOB_ICON_IDS}>
                      {(iconId, idx) => {
                        const job = () => idx()
                        const recipe = () => recipeByJob().get(job())
                        const available = () => Boolean(recipe())
                        const selected = () => activeJob() === job()
                        const jobName = () => getCraftJobName(job())
                        return (
                          <TabsPrimitive.Trigger
                            value={String(job())}
                            disabled={!available()}
                            aria-label={available() ? `${jobName()} Lv.${recipe()!.level}` : `${jobName()}（无配方）`}
                            title={available() ? `${jobName()} · Lv.${recipe()!.level}` : `${jobName()}（无配方）`}
                            class={
                              'inline-flex size-6 items-center justify-center rounded transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                              (selected()
                                ? 'bg-background ring-1 ring-border shadow-2xs'
                                : available()
                                  ? 'cursor-pointer opacity-70 hover:bg-background/70 hover:opacity-100'
                                  : 'cursor-default opacity-20 grayscale')
                            }
                          >
                            <ItemIcon urls={getIconUrl(iconId)} class="size-4.5 rounded-[3px]" />
                          </TabsPrimitive.Trigger>
                        )
                      }}
                    </For>
                  </TabsPrimitive.List>
                </TabsPrimitive>
              </Show>
            </div>

            <Show when={activeRecipe()}>
              {(recipe) => (
                <>
                  {/* 当前选中职业配方概览 + 实时汇总价 */}
                  <div class="flex min-h-6 flex-wrap items-center justify-between gap-2 px-1.5 text-xs">
                    <div class="flex items-center gap-1.5">
                      <a
                        href={buildDbAnchorHref(props.itemId, `recipe-${recipe().id}`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="在 icexiv-db 中查看"
                        class="inline-flex items-center gap-1.5 rounded text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span class="font-medium">{getCraftJobName(recipe().job)}</span>
                        <Show when={recipe().level > 0}>
                          <span class="text-[11px] tabular-nums text-muted-foreground">
                            Lv.{recipe().level}{recipe().stars ? '★'.repeat(recipe().stars!) : ''}
                          </span>
                        </Show>
                      </a>
                    </div>
                    <div class="flex items-center gap-2 text-[11px] tabular-nums">
                      <Show
                        when={activeCost()?.ready}
                        fallback={<Skeleton class="h-3.5 w-16" />}
                      >
                        <Show
                          when={(activeCost()?.selectedCount ?? 0) > 0}
                          fallback={<span class="text-muted-foreground/70">未选素材</span>}
                        >
                          <span
                            class="font-medium text-foreground"
                            title={
                              `已选 ${activeCost()!.selectedCount} 项素材最低价合计 ${formatGil(activeCost()!.total)} Gil` +
                              (recipe().yield > 1 ? `（每次产 ${recipe().yield} 件，约 ${formatGil(activeCost()!.perUnit)} Gil/件）` : '') +
                              (activeCost()!.missingCount > 0 ? `；另有 ${activeCost()!.missingCount} 项当前缺货未计入` : '')
                            }
                          >
                            <span class="font-normal text-muted-foreground">约 </span>
                            {formatCompactGil(activeCost()!.total)}
                            <Show when={activeCost()!.missingCount > 0}>+</Show>
                            <span class="ml-0.5 font-normal text-muted-foreground">Gil</span>
                            <Show when={recipe().yield > 1 && activeCost()!.total > 0}>
                              <span class="ml-1 font-normal text-muted-foreground">
                                ({formatCompactGil(activeCost()!.perUnit)}/件)
                              </span>
                            </Show>
                          </span>
                        </Show>
                      </Show>
                      <span class="text-muted-foreground">产 ×{recipe().yield}</span>
                    </div>
                  </div>

                  <Show when={ingredientsMarket.error() && ingredientsMarket.data() === undefined}>
                    <div class="flex flex-wrap items-center justify-between gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground" role="status">
                      <span>素材行情暂时无法加载</span>
                      <Button size="xs" variant="ghost" class="cursor-pointer" onClick={() => ingredientsMarket.refetch()}>重试</Button>
                    </div>
                  </Show>

                  <ul class={LIST_GRID_CLASS} aria-busy={ingredientsMarket.loading()}>
                    <CompactListHeader qtyHeader="所需" />
                    <For each={recipe().ingredients}>
                      {([ingId, qty]) => {
                        const sel = () => activeSelections().get(ingId) ?? { enabled: true, quality: 'nq' as const }
                        return (
                          <li class="sm:contents">
                            <CompactRelationRow
                              itemId={ingId}
                              href={buildItemHref(ingId, props.scope)}
                              qtyLabel={`×${qty}`}
                              qtyTitle={`每次制作需要 ${qty} 个`}
                              muted={isCrystalItem(ingId)}
                              compactSplit={hasBoth()}
                              selection={{
                                enabled: sel().enabled,
                                quality: sel().quality,
                                onToggleEnabled: (enabled) =>
                                  updateIngredientSelection(recipe().job, ingId, (prev) => ({ ...prev, enabled })),
                                onSelectQuality: (quality) =>
                                  updateIngredientSelection(recipe().job, ingId, () => ({ enabled: true, quality })),
                              }}
                              data={ingredientsMarket.data()?.get(ingId)}
                              loading={ingredientsMarket.loading() && ingredientsMarket.data() === undefined}
                            />
                          </li>
                        )
                      }}
                    </For>
                    <For each={recipeSpacerRows()}>
                      {() => <li class="hidden sm:block sm:col-span-full sm:h-7.5" aria-hidden="true" />}
                    </For>
                  </ul>
                </>
              )}
            </Show>
            </section>
          </Show>

          {/* 右列：可用于合成的下游产物（仅存在下游产物时渲染，无下游产物时隐藏避免空白占位） */}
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
                          compactSplit={hasBoth()}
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
