import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { A } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { Checkbox } from '@kobalte/core/checkbox'
import { Tabs as TabsPrimitive } from '@kobalte/core/tabs'
import {
  buildBulkQualityOverrides,
  buildCollapseAllOverrides,
  computeCraftingNodeTotalSavings,
  copyTextToClipboard,
  CRAFT_JOB_ICON_IDS,
  formatShoppingListText,
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  getLegacyChinaDcLabel,
  getNextToggleCraftMode,
  isCraftingNodeExpanded,
  isItemsLoaded,
  resolveScopedMarketQualityQuote,
  selectedRegion,
  worldDirectory,
  type CraftingNodeOverride,
  type CraftingPurchaseScope,
  type CraftingShoppingCategory,
  type CraftingShoppingItem,
  type CraftingTreeResult,
  type CrossWorldPurchaseAnalysis,
  type EvaluatedCraftingNode,
  type EvaluatedIngredientEdge,
  type MarketQuality,
} from '@xiv-market/shared'
import { Button } from '../button'
import { CopyButton } from '../copy-button'
import { formatGil } from '../format'
import { ItemIcon } from '../item-icon'
import { Skeleton } from '../skeleton'
import { DcBadge } from '../world-badge'
import { PurchaseScopePicker } from './crafting-purchase-scope-picker'
import { CrystalJobPills, MultiRecipePicker, useIsMobile } from './crafting-recipe-picker'
import { formatTime } from './format'
import { buildDbAnchorHref } from './source-chips'

export type CraftingPanelTab = 'tree' | 'shopping' | 'steps'

const NON_HQ_HATCH_BG = 'repeating-linear-gradient(-45deg, transparent 0 3px, currentColor 3px 4.5px)'

function buildItemHref(itemId: number, scope?: string): string {
  if (!scope) return `/item/${itemId}`
  return `/item/${itemId}?scope=${encodeURIComponent(scope)}`
}

function positiveNum(v: number | null | undefined): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined
}

function formatVelocityShort(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return '-'
  if (value < 0.01) return '<0.01/天'
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k/天`
  if (value >= 10) return `${Math.round(value)}/天`
  return `${value.toFixed(1)}/天`
}

interface VisibleTreeRow {
  pathKey: string
  itemId: number
  depth: number
  edge: EvaluatedIngredientEdge
  node: EvaluatedCraftingNode | undefined
  /** 当前支路对父节点批量的直接需求数量 */
  branchQuantity: number
  /** DAG 全局汇总需求数量（多支路共享时 > branchQuantity） */
  totalDemand: number
  canExpand: boolean
  expanded: boolean
}

interface QualityCellData {
  hq: boolean
  price: number
  isNpc: boolean
  worldName: string | null
  dcName: string | null
  unified: boolean
  title: string
}

function buildQualityCellData(
  node: EvaluatedCraftingNode | undefined,
  hq: boolean,
  includeNpcShop: boolean,
  quantity: number,
  allowedWorldIds?: ReadonlySet<number>,
): QualityCellData | null {
  if (!node) return null
  if (hq && !node.canBeHq) return null

  const dir = worldDirectory()
  const qData = hq ? node.marketData?.hq : node.marketData?.nq
  const quote = resolveScopedMarketQualityQuote(node.marketData, hq ? 'hq' : 'nq', allowedWorldIds)
  const marketPrice = positiveNum(quote.price)
  const worldId = marketPrice !== undefined ? quote.worldId : undefined
  const npcPrice = !hq && includeNpcShop ? positiveNum(node.npcUnitPrice) : undefined
  const useNpc = npcPrice !== undefined && (marketPrice === undefined || npcPrice <= marketPrice)

  const displayPrice = useNpc ? npcPrice : marketPrice
  if (displayPrice === undefined) return null

  const dcName = !useNpc && worldId != null ? dir.dcNameById(worldId) : null
  const worldName = !useNpc && worldId != null ? dir.worldName(worldId) : null
  const region = !useNpc && worldId != null ? dir.regionById(worldId) : null
  const unified = region ? dir.isUnifiedScopeRegion(region) : dir.isUnifiedScopeRegion(selectedRegion())
  const legacyLabel = unified && worldName ? getLegacyChinaDcLabel(worldName) : null
  const locationPart = useNpc
    ? (marketPrice !== undefined ? `NPC 商店（板子 ${formatGil(marketPrice)} Gil）` : 'NPC 金币商店')
    : unified
      ? (worldName ? (legacyLabel ? `${worldName}（${legacyLabel}）` : worldName) : null)
      : (dcName && worldName ? `${dcName} · ${worldName}` : worldName || dcName)

  const avg = positiveNum(qData?.averageSalePrice)
  const vel = positiveNum(qData?.dailySaleVelocity)
  const parts = [
    useNpc
      ? `NPC ${formatGil(displayPrice)} Gil`
      : `${hq ? 'HQ' : 'NQ'} 最低 ${formatGil(displayPrice)} Gil`,
    quantity > 1 ? `×${quantity} 小计 ${formatGil(displayPrice * quantity)} Gil` : null,
    locationPart,
    avg ? `均价 ${formatGil(avg)} Gil` : null,
    vel ? `销量 ${formatVelocityShort(vel)}` : null,
  ].filter(Boolean)

  return {
    hq,
    price: displayPrice,
    isNpc: useNpc,
    worldName,
    dcName: unified ? null : dcName,
    unified,
    title: `${parts.join(' · ')}（点击按 ${hq ? 'HQ' : 'NQ'} 计入汇总）`,
  }
}

function resolveNodeVelocity(node: EvaluatedCraftingNode | undefined): {
  label: string
  title?: string
} {
  const item = node?.marketData
  if (!item) return { label: '-' }
  const nqVel = positiveNum(item.nq.dailySaleVelocity) ?? 0
  const hqVel = node?.canBeHq ? (positiveNum(item.hq.dailySaleVelocity) ?? 0) : 0
  const totalVel = nqVel + hqVel
  const updatedAt = item.lastUploadTime ?? 0
  const parts = [
    nqVel > 0 ? `NQ ${formatVelocityShort(nqVel)}` : null,
    hqVel > 0 ? `HQ ${formatVelocityShort(hqVel)}` : null,
    updatedAt ? `更新于 ${formatTime(updatedAt)}` : null,
  ].filter(Boolean)
  return {
    label: totalVel > 0 ? formatVelocityShort(totalVel) : '-',
    title: parts.join(' · ') || undefined,
  }
}

export interface CraftingTreePanelProps {
  itemId: number
  scope?: string
  result: CraftingTreeResult
  loading: boolean
  error: string | null
  onRetry: () => void
  /** 是否处于桌面端双栏紧凑态（50% 宽度） */
  isCompactDesktop: boolean
  /** 当展开子节点或切 Tab 时请求展开至全宽 */
  onRequestFullWidth: () => void
  /** 是否存在右侧「可用于合成」列，决定是否显示手动全宽/双栏切换 */
  hasUses: boolean
  isFullWidth: boolean
  onToggleFullWidth: () => void
  activeTab: CraftingPanelTab
  onTabChange: (tab: CraftingPanelTab) => void
  includeCrystals: boolean
  onIncludeCrystalsChange: (val: boolean) => void
  includeNpcShop: boolean
  onIncludeNpcShopChange: (val: boolean) => void
  /** 页面顶部范围是否包含多个服务器（仅多服时展示跨服采购策略下拉） */
  isMultiWorldScope: boolean
  baseScopeLabel: string
  candidateWorldCount: number
  fullScopeUsedWorldCount: number
  purchaseScope: CraftingPurchaseScope
  onPurchaseScopeChange: (scope: CraftingPurchaseScope) => void
  allowedWorldIds?: ReadonlySet<number>
  computeCrossWorldAnalysis: () => CrossWorldPurchaseAnalysis
  overrides: ReadonlyMap<number, CraftingNodeOverride>
  onUpdateOverride: (itemId: number, patch: Partial<CraftingNodeOverride>) => void
  onReplaceOverrides: (next: ReadonlyMap<number, CraftingNodeOverride>) => void
  onResetNodeOverrides: () => void
  hasNodeOverrides: boolean
}

export function CraftingTreePanel(props: CraftingTreePanelProps) {
  const isMobile = useIsMobile()
  const [checkedShopping, setCheckedShopping] = createSignal<ReadonlySet<number>>(new Set())
  const [checkedSteps, setCheckedSteps] = createSignal<ReadonlySet<number>>(new Set())
  const [groupByWorld, setGroupByWorld] = createSignal(false)
  const [copiedAll, setCopiedAll] = createSignal(false)

  createEffect(() => {
    props.itemId
    setCheckedShopping(new Set<number>())
    setCheckedSteps(new Set<number>())
  })

  const root = () => props.result.root
  const activeRootRecipe = () => root().selectedRecipe?.recipe ?? null
  const ready = () => props.result.ready

  // 按职业分组根节点所有配方（不丢弃同职业多配方）
  const rootRecipesByJob = createMemo(() => {
    const buckets = new Map<number, EvaluatedCraftingNode['evaluatedRecipes'][number][]>()
    for (const entry of root().evaluatedRecipes) {
      const list = buckets.get(entry.recipe.job) ?? []
      list.push(entry)
      buckets.set(entry.recipe.job, list)
    }
    return buckets
  })

  const bestRootJob = () => {
    const best = root().bestRecipe
    if (!best || !ready() || root().evaluatedRecipes.length <= 1 || best.missingCount > 0) return null
    return best.recipe.job
  }

  const handleSelectRootJob = (job: number) => {
    const list = rootRecipesByJob().get(job)
    if (!list?.length) return
    const currentId = activeRootRecipe()?.id
    const currentIdx = list.findIndex((r) => r.recipe.id === currentId)
    if (currentIdx >= 0 && list.length > 1) {
      const next = list[(currentIdx + 1) % list.length]!
      props.onUpdateOverride(props.itemId, { recipeId: next.recipe.id })
      return
    }
    const sorted = [...list].sort((a, b) => a.unitCost - b.unitCost || a.recipe.id - b.recipe.id)
    props.onUpdateOverride(props.itemId, { recipeId: sorted[0]!.recipe.id })
  }

  // 统一心智模型：「展开 = 自搓，收起 = 直购」
  const handleToggleNodeCraft = (node: EvaluatedCraftingNode) => {
    const willExpand = !isCraftingNodeExpanded(node)
    props.onUpdateOverride(node.itemId, { mode: getNextToggleCraftMode(node) })
    if (willExpand && props.isCompactDesktop) {
      props.onRequestFullWidth()
    }
  }

  // 单行切换 NQ / HQ：对于处于收起直购态的可制作节点同步保持 mode: 'buy'，防止切 HQ 后买价升高触发意外自动展开
  const handleSelectNodeQuality = (node: EvaluatedCraftingNode, quality: MarketQuality) => {
    const targetQuality: MarketQuality = quality === 'hq' && node.canBeHq ? 'hq' : 'nq'
    props.onUpdateOverride(node.itemId, {
      disabled: false,
      quality: targetQuality,
      ...(node.hasRecipes && node.decision === 'buy' ? { mode: 'buy' } : {}),
    })
  }

  const handleCollapseAll = () => {
    props.onReplaceOverrides(buildCollapseAllOverrides(props.result, props.overrides))
  }

  const handleBulkQuality = (quality: MarketQuality) => {
    props.onReplaceOverrides(
      buildBulkQualityOverrides(props.result, quality, props.overrides, props.allowedWorldIds),
    )
  }

  // 展平树节点列表：展开态唯一由 isCraftingNodeExpanded(childNode) 决定
  const visibleRows = createMemo<VisibleTreeRow[]>(() => {
    const res = props.result
    const rootSelected = res.root.selectedRecipe
    if (!rootSelected) return []

    const rootYield = Math.max(1, rootSelected.recipe.yield)
    const rootCrafts = Math.ceil(res.targetCount / rootYield)
    const rows: VisibleTreeRow[] = []

    const walkEdges = (
      edges: readonly EvaluatedIngredientEdge[],
      parentCrafts: number,
      parentPath: string,
      depth: number,
      ancestors: Set<number>,
    ) => {
      // 非水晶材料在前，水晶在后
      const ordered = [
        ...edges.filter((e) => !e.isCrystal),
        ...edges.filter((e) => e.isCrystal),
      ]
      for (const edge of ordered) {
        if (edge.isCrystal && !props.includeCrystals) continue

        const childNode = res.nodes.get(edge.itemId)
        const pathKey = `${parentPath}>${edge.itemId}`
        const branchQuantity = parentCrafts * edge.quantity
        const totalDemand = res.nodeDemands.get(edge.itemId) ?? branchQuantity

        const isLoop = edge.isCycle || ancestors.has(edge.itemId)
        const childSelected = childNode?.selectedRecipe
        const canExpand = Boolean(
          !isLoop &&
          childNode &&
          childNode.hasRecipes &&
          childSelected &&
          !childNode.disabled,
        )
        const expanded = canExpand && isCraftingNodeExpanded(childNode)

        rows.push({
          pathKey,
          itemId: edge.itemId,
          depth,
          edge,
          node: childNode,
          branchQuantity,
          totalDemand,
          canExpand,
          expanded,
        })

        if (expanded && childSelected) {
          const childYield = Math.max(1, childSelected.recipe.yield)
          const childCrafts = Math.ceil(branchQuantity / childYield)
          ancestors.add(edge.itemId)
          walkEdges(childSelected.edges, childCrafts, pathKey, depth + 1, ancestors)
          ancestors.delete(edge.itemId)
        }
      }
    }

    const rootAncestors = new Set<number>([res.rootItemId])
    walkEdges(rootSelected.edges, rootCrafts, String(res.rootItemId), 1, rootAncestors)
    return rows
  })

  const hasExpandedRows = createMemo(() => visibleRows().some((r) => r.expanded))
  const hasCraftableChildren = createMemo(() => visibleRows().some((r) => r.canExpand))
  const hasAnyHqBuyLeaf = createMemo(() =>
    props.result.shoppingList.some((item) => item.quality === 'hq'),
  )
  const hasAnyHqCandidate = createMemo(() =>
    props.result.shoppingList.some((item) => {
      const n = props.result.nodes.get(item.itemId)
      return Boolean(
        n?.canBeHq &&
        resolveScopedMarketQualityQuote(n.marketData, 'hq', props.allowedWorldIds).price !== null,
      )
    }),
  )

  // 汇总条对比（实际整批自搓成本 vs 直购成品总价）
  const rootComparison = createMemo(() => {
    const res = props.result
    if (!res.ready || !res.root.selectedRecipe) return null
    const buyUnit = res.root.buyUnitPrice
    const craftBatch = res.batchTotalCost
    const missing = res.batchMissingCount
    if (buyUnit === null || buyUnit <= 0) {
      return { kind: 'no-buy' as const, craftBatch, missing }
    }
    const buyTotal = buyUnit * res.targetCount
    if (missing > 0) {
      return { kind: 'incomplete' as const, craftBatch, buyTotal, missing }
    }
    const diff = buyTotal - craftBatch
    const pct = (diff / buyTotal) * 100
    return {
      kind: diff > 0 ? ('craft-cheaper' as const) : diff < 0 ? ('buy-cheaper' as const) : ('equal' as const),
      craftBatch,
      buyTotal,
      diff,
      pct,
      missing: 0,
    }
  })

  // 采购清单分组视图
  const groupedShopping = createMemo(() => {
    const items = props.result.shoppingList
    const dir = worldDirectory()
    if (!groupByWorld()) {
      const sections: { key: string; label: string; category: CraftingShoppingCategory; items: CraftingShoppingItem[]; subtotal: number }[] = [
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

    const byWorld = new Map<string, { key: string; label: string; dcName?: string | null; items: CraftingShoppingItem[]; subtotal: number }>()
    const npc: CraftingShoppingItem[] = []
    const unknown: CraftingShoppingItem[] = []

    for (const item of items) {
      if (item.category === 'npc') {
        npc.push(item)
        continue
      }
      const worldName = item.worldId != null ? dir.worldName(item.worldId) : null
      if (!worldName) {
        unknown.push(item)
        continue
      }
      const dcName = item.worldId != null && !dir.isUnifiedWorldId(item.worldId) ? dir.dcNameById(item.worldId) : null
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
  })

  const handleCopyShoppingList = async () => {
    const dir = worldDirectory()
    const text = formatShoppingListText(props.result.shoppingList, {
      title: `${getItemName(props.itemId)} 采购清单`,
      getItemName,
      getWorldName: (id) => dir.worldName(id),
      getDcName: (id) => (dir.isUnifiedWorldId(id) ? null : dir.dcNameById(id)),
      groupByWorld: groupByWorld(),
    })
    try {
      await copyTextToClipboard(text)
      setCopiedAll(true)
      setTimeout(() => setCopiedAll(false), 1800)
    } catch {
      // Clipboard unavailable
    }
  }

  const toggleShoppingChecked = (itemId: number) => {
    setCheckedShopping((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  const toggleStepChecked = (itemId: number) => {
    setCheckedSteps((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  /**
   * 复用的可点击 NQ / HQ 价格+服务器胶囊（桌面表格列 & 移动端行 & 采购清单共用）。
   * 严格遵守 P0 统一互通区规则：国服展示清爽服名无冗余 DcBadge，国际服多 DC 保留 DcBadge。
   */
  const QualityPriceCell = (p: {
    node: EvaluatedCraftingNode | undefined
    hq: boolean
    quantity: number
    mobile?: boolean
    compactSplit?: boolean
    disabled?: boolean
  }) => {
    const knownNonHq = () => Boolean(p.node && isItemsLoaded() && !p.node.canBeHq)
    const isScopeFiltered = () => Boolean(props.allowedWorldIds)
    const cellData = createMemo(() =>
      buildQualityCellData(p.node, p.hq, props.includeNpcShop, p.quantity, props.allowedWorldIds),
    )
    const qualityKey = (): MarketQuality => (p.hq ? 'hq' : 'nq')
    const isSelected = () => {
      const n = p.node
      if (!n || p.disabled || n.disabled) return false
      const eff: MarketQuality = n.quality === 'hq' && n.canBeHq ? 'hq' : 'nq'
      return eff === qualityKey()
    }

    const buttonToneClass = () => {
      if (isSelected()) {
        return p.hq
          ? 'bg-amber-100/80 text-amber-900 ring-1 ring-amber-300/75 font-semibold'
          : 'bg-secondary text-foreground ring-1 ring-border font-semibold'
      }
      return p.mobile
        ? 'bg-muted/45 text-muted-foreground ring-1 ring-border/60 hover:bg-accent hover:text-foreground'
        : 'text-muted-foreground/80 hover:bg-accent hover:text-foreground'
    }

    return (
      <Show
        when={!(p.hq && knownNonHq())}
        fallback={
          <Show when={!p.mobile}>
            <span class="hidden items-center sm:flex sm:w-full sm:pl-2">
              <span
                class="h-3.5 w-full min-w-8 rounded-xs bg-muted/40 text-muted-foreground/25"
                style={{ 'background-image': NON_HQ_HATCH_BG }}
                title="该物品不可 HQ"
                aria-label="不可 HQ"
              />
            </span>
          </Show>
        }
      >
        <Show
          when={ready() || cellData()?.isNpc || props.error}
          fallback={
            <span class={p.mobile ? 'inline-flex items-center' : `inline-flex items-center justify-end sm:w-full ${p.hq ? 'sm:pl-2' : ''}`}>
              <Skeleton class={p.mobile ? 'h-5 w-16 rounded' : 'h-3.5 w-14'} />
            </span>
          }
        >
          <span class={p.mobile ? 'inline-flex items-center' : `inline-flex items-center justify-end sm:w-full ${p.hq ? 'sm:pl-2' : ''}`}>
            <ButtonPrimitive
              type="button"
              data-quality-btn={p.hq ? 'hq' : 'nq'}
              data-item-id={p.node?.itemId}
              aria-pressed={isSelected()}
              aria-label={`选择 ${p.node ? getItemName(p.node.itemId) : ''} ${p.hq ? 'HQ' : 'NQ'} 价格计入汇总`}
              title={
                cellData()
                  ? cellData()!.title
                  : isScopeFiltered()
                    ? `所选采购范围内暂无 ${p.hq ? 'HQ' : 'NQ'} 挂单`
                    : `当前无 ${p.hq ? 'HQ' : 'NQ'} 挂单（点击切换为 ${p.hq ? 'HQ' : 'NQ'}）`
              }
              onClick={(e: MouseEvent) => {
                e.stopPropagation()
                if (p.node) handleSelectNodeQuality(p.node, qualityKey())
              }}
              class={
                'inline-flex cursor-pointer items-center gap-1 rounded tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                (p.mobile
                  ? 'min-h-6 px-1.5 py-0.5 text-[11px] '
                  : 'justify-end px-1.5 py-0.5 text-xs sm:w-full ') +
                buttonToneClass()
              }
            >
              <Show when={p.mobile}>
                <span class={`text-[10px] font-medium ${p.hq ? (isSelected() ? 'text-amber-900' : 'text-amber-700') : 'opacity-75'}`}>
                  {p.hq ? 'HQ' : 'NQ'}
                </span>
              </Show>
              <Show
                when={cellData()}
                fallback={
                  <span class={isScopeFiltered() && (!p.hq || isSelected()) ? 'text-right text-[11px] font-normal text-amber-700/85' : 'text-right opacity-50'}>
                    {isScopeFiltered() && (!p.hq || isSelected()) ? '无货' : '—'}
                  </span>
                }
              >
                {(entry) => (
                  <>
                    <span class="whitespace-nowrap text-right">{formatGil(entry().price)}</span>
                    <Show
                      when={entry().isNpc}
                      fallback={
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
                                  'truncate text-[10px] font-normal leading-tight ' +
                                  (p.mobile ? 'max-w-16 ' : 'max-w-14 ') +
                                  (isSelected() ? 'opacity-75 ' : 'text-muted-foreground/75 ') +
                                  (p.compactSplit ? 'md:hidden lg:inline' : '')
                                }
                              >
                                {world()}
                              </span>
                            )}
                          </Show>
                        </Show>
                      }
                    >
                      <span
                        class={
                          'rounded px-1 text-[9px] font-medium leading-tight ' +
                          (isSelected()
                            ? 'bg-background/70 text-foreground/80'
                            : 'bg-muted text-muted-foreground')
                        }
                      >
                        NPC
                      </span>
                    </Show>
                  </>
                )}
              </Show>
            </ButtonPrimitive>
          </span>
        </Show>
      </Show>
    )
  }

  return (
    <section class="flex min-w-0 flex-col gap-2.5 px-3.5 pt-2.5 pb-3.5 sm:px-5 sm:pt-3.5 sm:pb-4" aria-label="制作配方与成本树">
      {/* 顶行：标题 + 8 职业配方切换栏 + 桌面端全宽开关 */}
      <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-1.5">
          <span class="text-xs font-medium text-muted-foreground">制作配方</span>
          <span class="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-muted px-1.5 text-[11px] leading-none font-medium tabular-nums text-muted-foreground">
            {root().evaluatedRecipes.length}
          </span>
          <Show when={props.hasUses}>
            <ButtonPrimitive
              type="button"
              onClick={props.onToggleFullWidth}
              aria-pressed={props.isFullWidth}
              title={props.isFullWidth ? '收起为双栏紧凑视图' : '展开为全宽深度成本树'}
              class="hidden h-6 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:inline-flex"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3" aria-hidden="true">
                <Show
                  when={props.isFullWidth}
                  fallback={<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}
                >
                  <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
                </Show>
              </svg>
              <span>{props.isFullWidth ? '双栏' : '全宽'}</span>
            </ButtonPrimitive>
          </Show>
        </div>

        {/* 8 职业切换条 + 多材料配方比价选择器 */}
        <div class="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="选择制作职业"
            class="inline-flex items-center gap-0.5 rounded-md bg-muted/60 p-0.5"
          >
            <For each={CRAFT_JOB_ICON_IDS}>
              {(iconId, idx) => {
                const job = () => idx()
                const jobRecipes = () => rootRecipesByJob().get(job()) ?? []
                const available = () => jobRecipes().length > 0
                const selected = () => activeRootRecipe()?.job === job()
                const isBestJob = () => bestRootJob() === job()
                const jobName = () => getCraftJobName(job())
                return (
                  <ButtonPrimitive
                    type="button"
                    disabled={!available()}
                    aria-pressed={selected()}
                    aria-label={
                      available()
                        ? `${jobName()} Lv.${jobRecipes()[0]!.recipe.level}${jobRecipes().length > 1 ? `（${jobRecipes().length} 配方）` : ''}`
                        : `${jobName()}（无配方）`
                    }
                    title={
                      available()
                        ? `${jobName()} · Lv.${jobRecipes()[0]!.recipe.level}${jobRecipes().length > 1 ? ` · ${jobRecipes().length} 条配方` : ''}${isBestJob() ? ' · 最省' : ''}`
                        : `${jobName()}（无配方）`
                    }
                    onClick={() => handleSelectRootJob(job())}
                    class={
                      'relative inline-flex size-6 items-center justify-center rounded transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                      (selected()
                        ? 'bg-background ring-1 ring-border shadow-2xs'
                        : available()
                          ? 'cursor-pointer opacity-70 hover:bg-background/70 hover:opacity-100'
                          : 'cursor-default opacity-20 grayscale')
                    }
                  >
                    <ItemIcon urls={getIconUrl(iconId)} class="size-4.5 rounded-[3px]" />
                    <Show when={isBestJob() && !selected()}>
                      <span
                        class="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-emerald-600"
                        aria-hidden="true"
                      />
                    </Show>
                  </ButtonPrimitive>
                )
              }}
            </For>
          </div>

          <Show when={root().multiRecipeKind === 'multi-material' || (root().evaluatedRecipes.length > 1 && (rootRecipesByJob().get(activeRootRecipe()?.job ?? -1)?.length ?? 0) > 1)}>
            <MultiRecipePicker
              node={root()}
              ready={ready()}
              isMobile={isMobile()}
              onSelectRecipe={(recipeId) => props.onUpdateOverride(props.itemId, { recipeId })}
            />
          </Show>
        </div>
      </div>

      {/* 根节点摘要条：职业/等级/产出 + 当前方案成本 + 较直购对比 */}
      <Show when={activeRootRecipe()}>
        {(recipe) => (
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border border-border/80 bg-muted/35 px-2.5 py-2 text-xs sm:px-3">
            <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <a
                href={buildDbAnchorHref(props.itemId, `recipe-${recipe().id}`)}
                target="_blank"
                rel="noopener noreferrer"
                title="在 IceXIV DB 中查看该配方"
                class="inline-flex items-center gap-1.5 font-medium text-foreground transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span>{getCraftJobName(recipe().job)}</span>
                <Show when={recipe().level > 0}>
                  <span class="text-[11px] font-normal tabular-nums text-muted-foreground">
                    Lv.{recipe().level}{recipe().stars ? '★'.repeat(recipe().stars!) : ''}
                  </span>
                </Show>
              </a>
              <span class="text-[11px] tabular-nums text-muted-foreground">
                单次产 ×{recipe().yield}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-2 tabular-nums">
              <Show
                when={ready()}
                fallback={<Skeleton class="h-4 w-32" />}
              >
                <span class="font-medium text-foreground" data-crafting-batch-total>
                  <span class="font-normal text-muted-foreground">
                    {props.hasNodeOverrides ? '当前方案约 ' : '最优自搓约 '}
                  </span>
                  {formatGil(props.result.batchTotalCost)}
                  <Show when={props.result.batchMissingCount > 0}>+</Show>
                  <span class="ml-0.5 font-normal text-muted-foreground">Gil</span>
                </span>

                <Show when={rootComparison()}>
                  {(cmp) => {
                    const qSuffix = () => (root().canBeHq ? ` ${root().quality.toUpperCase()} ` : '')
                    return (
                      <>
                        <Show when={cmp().kind === 'craft-cheaper'}>
                          <span class="inline-flex h-5 items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 text-[11px] font-medium text-emerald-700">
                            较直购{qSuffix()}省 {formatGil((cmp() as { diff: number }).diff)} ({(cmp() as { pct: number }).pct.toFixed(1)}%)
                          </span>
                        </Show>
                        <Show when={cmp().kind === 'buy-cheaper'}>
                          <span class="inline-flex h-5 items-center rounded-md border border-border bg-background px-1.5 text-[11px] text-muted-foreground">
                            较直购{qSuffix()}贵 {formatGil(-(cmp() as { diff: number }).diff)} · 建议直购
                          </span>
                        </Show>
                        <Show when={cmp().kind === 'incomplete'}>
                          <span class="inline-flex h-5 items-center rounded-md border border-amber-200/90 bg-amber-50/85 px-1.5 text-[11px] font-medium text-amber-800">
                            含 {(cmp() as { missing: number }).missing} 项{props.allowedWorldIds ? '无货' : '缺货'}
                          </span>
                        </Show>
                        <Show when={cmp().kind === 'no-buy'}>
                          <span class="text-[11px] text-muted-foreground">板子暂无直购报价</span>
                        </Show>
                      </>
                    )
                  }}
                </Show>
              </Show>
            </div>
          </div>
        )}
      </Show>

      {/* 工具栏 + 视图 Tab（成本树 / 采购清单 / 制作工序） */}
      <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <TabsPrimitive
          value={props.activeTab}
          onChange={(val) => props.onTabChange(val as CraftingPanelTab)}
          class="w-full sm:w-auto"
        >
          <TabsPrimitive.List
            aria-label="合成分析视图"
            class="grid w-full grid-cols-3 rounded-lg bg-muted p-0.5 text-muted-foreground sm:inline-flex sm:w-auto"
          >
            <TabsPrimitive.Trigger
              value="tree"
              class="inline-flex h-8 cursor-pointer items-center justify-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs sm:h-7"
            >
              成本树
            </TabsPrimitive.Trigger>
            <TabsPrimitive.Trigger
              value="shopping"
              class="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs sm:h-7"
            >
              <span>采购清单</span>
              <span class="text-[10px] tabular-nums opacity-70">{props.result.shoppingList.length}</span>
            </TabsPrimitive.Trigger>
            <TabsPrimitive.Trigger
              value="steps"
              class="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs sm:h-7"
            >
              <span>制作工序</span>
              <span class="text-[10px] tabular-nums opacity-70">{props.result.craftingSteps.length}</span>
            </TabsPrimitive.Trigger>
          </TabsPrimitive.List>
        </TabsPrimitive>

        {/* 计价口径偏好（采购范围 + 水晶 + NPC价）与动作按钮分组排布 */}
        <div class="flex flex-col gap-1.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
          {/* 组 1：计价口径偏好（与「按最优恢复」彻底解耦） */}
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="计价口径偏好">
            <Show when={props.isMultiWorldScope}>
              <PurchaseScopePicker
                scope={props.purchaseScope}
                baseScopeLabel={props.baseScopeLabel}
                candidateWorldCount={props.candidateWorldCount}
                ready={ready()}
                isMobile={isMobile()}
                usedWorldCount={props.fullScopeUsedWorldCount}
                computeAnalysis={props.computeCrossWorldAnalysis}
                onSelect={props.onPurchaseScopeChange}
              />
            </Show>

            <Checkbox
              checked={props.includeCrystals}
              onChange={props.onIncludeCrystalsChange}
              data-pref-crystals
              class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground transition-colors select-none hover:bg-accent/60 hover:text-foreground focus-within:ring-2 focus-within:ring-ring data-[checked]:text-foreground"
            >
              <Checkbox.Input aria-label="计入水晶成本" />
              <Checkbox.Control
                class={
                  'flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border transition-colors ' +
                  (props.includeCrystals
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-muted-foreground/45 bg-background text-transparent')
                }
              >
                <Checkbox.Indicator>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="size-2.5" aria-hidden="true">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                </Checkbox.Indicator>
              </Checkbox.Control>
              <Checkbox.Label class="cursor-pointer whitespace-nowrap">水晶</Checkbox.Label>
            </Checkbox>

            <Checkbox
              checked={props.includeNpcShop}
              onChange={props.onIncludeNpcShopChange}
              data-pref-npc
              class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground transition-colors select-none hover:bg-accent/60 hover:text-foreground focus-within:ring-2 focus-within:ring-ring data-[checked]:text-foreground"
            >
              <Checkbox.Input aria-label="对比 NPC 商店价" />
              <Checkbox.Control
                class={
                  'flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border transition-colors ' +
                  (props.includeNpcShop
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-muted-foreground/45 bg-background text-transparent')
                }
              >
                <Checkbox.Indicator>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="size-2.5" aria-hidden="true">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                </Checkbox.Indicator>
              </Checkbox.Control>
              <Checkbox.Label class="cursor-pointer whitespace-nowrap">NPC价</Checkbox.Label>
            </Checkbox>
          </div>

          {/* 组 2：节点级快捷动作（仅在存在可用动作时渲染，桌面配 1px 细分隔线） */}
          <Show when={hasAnyHqCandidate() || hasAnyHqBuyLeaf() || (props.activeTab === 'tree' && hasCraftableChildren()) || props.hasNodeOverrides}>
            <span class="hidden h-4 w-px bg-border/80 sm:inline-block" aria-hidden="true" />
            <div class="flex flex-wrap items-center gap-1.5">
              <Show when={hasAnyHqCandidate() || hasAnyHqBuyLeaf()}>
                <ButtonPrimitive
                  type="button"
                  aria-pressed={hasAnyHqBuyLeaf()}
                  onClick={() => handleBulkQuality(hasAnyHqBuyLeaf() ? 'nq' : 'hq')}
                  title={hasAnyHqBuyLeaf() ? '将当前直购材料全部切回 NQ' : '将有 HQ 挂单的直购材料优先切为 HQ'}
                  class={
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                    (hasAnyHqBuyLeaf()
                      ? 'border-amber-300/80 bg-amber-100/80 text-amber-900'
                      : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground')
                  }
                >
                  <span>{hasAnyHqBuyLeaf() ? '已切 HQ · 复原 NQ' : '优先 HQ'}</span>
                </ButtonPrimitive>
              </Show>

              <Show when={props.activeTab === 'tree' && hasCraftableChildren()}>
                <ButtonPrimitive
                  type="button"
                  disabled={!hasExpandedRows()}
                  onClick={handleCollapseAll}
                  title="将所有子配方收起为直购（仅保留一级材料）"
                  class="inline-flex h-7 cursor-pointer items-center rounded-md border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                >
                  全部收起
                </ButtonPrimitive>
              </Show>

              <Show when={props.hasNodeOverrides}>
                <ButtonPrimitive
                  type="button"
                  data-reset-overrides
                  onClick={props.onResetNodeOverrides}
                  title="仅恢复节点的自动最优展开、默认配方与品质，不改变水晶、NPC价和采购范围"
                  class="inline-flex h-7 cursor-pointer items-center rounded-md border border-border/70 bg-muted/40 px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  按最优恢复
                </ButtonPrimitive>
              </Show>
            </div>
          </Show>
        </div>
      </div>

      {/* 行情加载错误条 */}
      <Show when={props.error && !ready()}>
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground" role="status">
          <span>素材行情暂时无法加载</span>
          <Button size="xs" variant="ghost" class="cursor-pointer" onClick={props.onRetry}>重试</Button>
        </div>
      </Show>

      {/* ═══ Tab 1: 成本树（展开 = 自搓，收起 = 直购） ═══ */}
      <Show when={props.activeTab === 'tree'}>
        <div class="min-w-0" aria-busy={props.loading}>
          <ul
            class="divide-y divide-border/45 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:gap-x-2.5 sm:gap-y-0.5 sm:divide-y-0"
            role="tree"
            aria-label="递归合成成本树"
          >
            {/* 桌面端列头（与所有层级严格同列对齐；点击 NQ / HQ 可批量切换直购叶子品质） */}
            <li class="hidden sm:contents">
              <div class="col-span-full grid grid-cols-subgrid items-center border-b border-border/70 px-1.5 pb-1 text-[10px] font-medium text-muted-foreground/85">
                <span>所需材料</span>
                <button
                  type="button"
                  onClick={() => handleBulkQuality('nq')}
                  title="点击将当前直购材料全部切回 NQ"
                  class="cursor-pointer justify-self-end rounded px-1 py-0.5 text-right transition-colors hover:bg-accent hover:text-foreground"
                >
                  NQ
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkQuality('hq')}
                  title="点击将有 HQ 挂单的直购材料优先切为 HQ"
                  class="cursor-pointer justify-self-end rounded px-1 py-0.5 pl-2 text-right text-amber-700/85 transition-colors hover:bg-amber-50 hover:text-amber-900"
                >
                  HQ
                </button>
                <span class="pl-1 text-right">日销</span>
              </div>
            </li>

            <For each={visibleRows()}>
              {(row) => {
                const node = () => row.node
                const isDisabled = () => Boolean(node()?.disabled)
                const isCrystal = () => row.edge.isCrystal
                const isCraftable = () => Boolean(!row.edge.isCycle && node()?.hasRecipes)
                const itemName = () => getItemName(row.itemId)

                const craftTotal = () => {
                  const n = node()
                  if (!n || !ready() || n.craftUnitPrice === null) return null
                  return n.craftUnitPrice * row.branchQuantity
                }
                const buyTotal = () => {
                  const n = node()
                  if (!n || !ready() || n.buyUnitPrice === null) return null
                  return n.buyUnitPrice * row.branchQuantity
                }
                const totalSavings = () => {
                  const n = node()
                  if (!n || !ready()) return null
                  return computeCraftingNodeTotalSavings(n, row.branchQuantity)
                }
                const showExpandCraftHint = () => {
                  const n = node()
                  const s = totalSavings()
                  return Boolean(
                    !row.expanded &&
                    row.canExpand &&
                    !isDisabled() &&
                    ready() &&
                    n &&
                    n.craftMissingCount === 0 &&
                    craftTotal() !== null &&
                    s !== null &&
                    s >= 1,
                  )
                }
                const velocity = createMemo(() => resolveNodeVelocity(node()))

                const savingsTooltip = () => {
                  const n = node()
                  const s = totalSavings()
                  const ct = craftTotal()
                  if (!n || ct === null) return undefined
                  const parts: string[] = [
                    `自搓 ×${row.branchQuantity} 约 ${formatGil(ct)} Gil${n.craftMissingCount > 0 ? '+' : ''}`,
                  ]
                  if (row.branchQuantity > 1 && n.craftUnitPrice !== null) {
                    parts.push(`单件约 ${formatGil(n.craftUnitPrice)} Gil`)
                  }
                  if (s !== null && s >= 1) {
                    parts.push(
                      row.branchQuantity > 1 && n.savingsPerUnit !== null
                        ? `较直购共省 ${formatGil(s)} Gil（单件省 ${formatGil(n.savingsPerUnit)}）`
                        : `较直购省 ${formatGil(s)} Gil`,
                    )
                  }
                  return parts.join(' · ')
                }

                // 极浅缩进：桌面 12px/层，移动 10px/层（封顶 4 层）
                const desktopIndentPx = () => (row.depth - 1) * 12
                const mobileIndentPx = () => Math.min(row.depth - 1, 4) * 10

                // 工厂函数：Solid.js 为真实 DOM，不可把同一个 JSX 节点同时插入桌面和移动两处容器
                const renderStockCheckbox = () => (
                  <Checkbox
                    checked={!isDisabled()}
                    onChange={(checked) => props.onUpdateOverride(row.itemId, { disabled: !checked })}
                    data-row-checkbox={row.itemId}
                    class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
                  >
                    <Checkbox.Input aria-label={`将 ${itemName()} 计入成本`} />
                    <Checkbox.Control
                      class={
                        'flex size-3.5 items-center justify-center rounded-[3px] border transition-colors ' +
                        (!isDisabled()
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
                )

                const expandButton = (mobile: boolean) => (
                  <Show
                    when={row.canExpand && node()}
                    fallback={
                      <span
                        class={mobile ? 'inline-block w-5 shrink-0' : 'inline-block w-4.5 shrink-0'}
                        aria-hidden="true"
                      />
                    }
                  >
                    {(n) => (
                      <ButtonPrimitive
                        type="button"
                        data-tree-toggle={row.itemId}
                        onClick={(e: MouseEvent) => {
                          e.stopPropagation()
                          handleToggleNodeCraft(n())
                        }}
                        aria-expanded={row.expanded}
                        aria-label={`${row.expanded ? '收起直购' : '展开自搓'} ${itemName()}`}
                        title={row.expanded ? '点击收起改为直购' : '点击展开改为自搓'}
                        class={
                          'inline-flex shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                          (mobile ? 'size-5.5' : 'size-4.5')
                        }
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          class={'size-3.5 transition-transform ' + (row.expanded ? 'rotate-90' : '')}
                          aria-hidden="true"
                        >
                          <path d="m9 6 6 6-6 6" />
                        </svg>
                      </ButtonPrimitive>
                    )}
                  </Show>
                )

                const recipeControls = (mobile: boolean, tightPills = false) => (
                  <Show when={isCraftable() && !isDisabled() && node()}>
                    {(n) => (
                      <>
                        <Show when={n().multiRecipeKind === 'crystal-only'}>
                          <CrystalJobPills
                            node={n()}
                            compact={mobile && !tightPills}
                            onSelectRecipe={(rid) => props.onUpdateOverride(row.itemId, { recipeId: rid })}
                          />
                        </Show>
                        <Show when={n().multiRecipeKind === 'multi-material'}>
                          <MultiRecipePicker
                            node={n()}
                            ready={ready()}
                            isMobile={mobile}
                            onSelectRecipe={(rid) => props.onUpdateOverride(row.itemId, { recipeId: rid })}
                          />
                        </Show>
                      </>
                    )}
                  </Show>
                )

                const expandCraftHintButton = () => (
                  <Show when={showExpandCraftHint() && node()}>
                    {(n) => (
                      <ButtonPrimitive
                        type="button"
                        data-expand-craft-hint={row.itemId}
                        onClick={(e: MouseEvent) => {
                          e.stopPropagation()
                          handleToggleNodeCraft(n())
                        }}
                        title={savingsTooltip()}
                        aria-label={`展开自搓 ${itemName()}，约 ${formatGil(craftTotal()!)} Gil`}
                        class="inline-flex h-5 shrink-0 cursor-pointer items-center rounded border border-emerald-200 bg-emerald-50/80 px-1.5 text-[10px] font-medium tabular-nums text-emerald-700 transition-colors hover:bg-emerald-100/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        展开自搓 {formatGil(craftTotal()!)}
                      </ButtonPrimitive>
                    )}
                  </Show>
                )

                return (
                  <li
                    role="treeitem"
                    aria-level={row.depth}
                    aria-expanded={row.canExpand ? row.expanded : undefined}
                    data-tree-row={row.itemId}
                    data-tree-state={row.expanded ? 'craft' : 'buy'}
                    class="min-w-0 sm:contents"
                  >
                    {/* ── 桌面端表格行（>= 640px，4 列严格垂直对齐） ── */}
                    <div
                      class={
                        'group hidden min-w-0 rounded-md px-1.5 transition-colors sm:col-span-full sm:grid sm:grid-cols-subgrid sm:items-center ' +
                        (isDisabled()
                          ? 'py-0.5 opacity-45 hover:bg-accent/40'
                          : row.expanded
                            ? 'bg-muted/35 py-1 hover:bg-muted/55'
                            : isCrystal()
                              ? 'py-0.5 opacity-80 hover:bg-accent/45 hover:opacity-100'
                              : 'py-0.5 hover:bg-accent/45')
                      }
                    >
                      {/* 第 1 列：所需材料（浅缩进 + 引导线 + 勾选 + 展开箭头 + 数量 + 图标名称 + 复制 + 职业图标） */}
                      <div
                        class="relative flex min-w-0 items-center gap-1"
                        style={{ 'padding-left': `${desktopIndentPx()}px` }}
                      >
                        <Show when={row.depth > 1}>
                          <For each={Array.from({ length: row.depth - 1 }, (_, i) => i)}>
                            {(lvl) => (
                              <span
                                class="pointer-events-none absolute top-0 bottom-0 w-px bg-border/65"
                                style={{ left: `${lvl * 12 + 5}px` }}
                                aria-hidden="true"
                              />
                            )}
                          </For>
                        </Show>

                        {renderStockCheckbox()}
                        {expandButton(false)}

                        <span
                          class="min-w-6 shrink-0 text-right text-xs font-medium tabular-nums text-muted-foreground"
                          title={row.totalDemand > row.branchQuantity ? `本支路需 ${row.branchQuantity}，全树合并共需 ${row.totalDemand}` : `需要 ${row.branchQuantity} 个`}
                        >
                          ×{row.branchQuantity}
                        </span>

                        <A
                          href={buildItemHref(row.itemId, props.scope)}
                          class="flex min-w-0 items-center gap-1.5 rounded-sm py-0.5 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <ItemIcon
                            urls={getItemIconUrl(row.itemId)}
                            class={row.expanded ? 'size-4.5 shrink-0 rounded-xs opacity-90' : 'size-5 shrink-0 rounded-xs'}
                          />
                          <span
                            class={
                              'truncate text-[13px] font-medium ' +
                              (isDisabled()
                                ? 'line-through text-muted-foreground'
                                : row.expanded
                                  ? 'text-foreground/80'
                                  : 'text-foreground')
                            }
                            title={itemName()}
                          >
                            {itemName()}
                          </span>
                        </A>
                        <CopyButton
                          text={itemName()}
                          resetKey={row.itemId}
                          size="xs"
                          tone="subtle"
                          label="复制名称"
                          ariaLabel={`复制 ${itemName()}`}
                        />

                        {recipeControls(false)}
                        {expandCraftHintButton()}

                        <Show when={row.edge.isCycle}>
                          <span class="shrink-0 rounded border border-border bg-muted/60 px-1 py-0.5 text-[10px] text-muted-foreground" title="检测到循环依赖，已自动截断为直购">
                            环·直购
                          </span>
                        </Show>
                      </div>

                      {/* 第 2–3 列：展开父行合并为轻量自搓摘要 + 收起直购；收起/叶子行展示可点选 NQ / HQ 胶囊 */}
                      <Show
                        when={row.expanded && !isDisabled() && node()}
                        fallback={
                          <>
                            <QualityPriceCell
                              node={node()}
                              hq={false}
                              quantity={row.branchQuantity}
                              compactSplit={props.isCompactDesktop}
                              disabled={isDisabled()}
                            />
                            <QualityPriceCell
                              node={node()}
                              hq={true}
                              quantity={row.branchQuantity}
                              compactSplit={props.isCompactDesktop}
                              disabled={isDisabled()}
                            />
                          </>
                        }
                      >
                        {(n) => (
                          <div class="col-span-2 flex items-center justify-end gap-2 whitespace-nowrap tabular-nums">
                            <Show
                              when={ready()}
                              fallback={<Skeleton class="h-3.5 w-24" />}
                            >
                              <Show when={buyTotal() !== null}>
                                <span
                                  class="text-[11px] text-muted-foreground/70 line-through"
                                  title={`若收起改为直购 ×${row.branchQuantity} 约 ${formatGil(buyTotal()!)} Gil`}
                                >
                                  直购 {formatGil(buyTotal()!)}
                                </span>
                              </Show>
                              <Show when={craftTotal() !== null}>
                                <span
                                  class={
                                    'text-xs font-medium ' +
                                    ((totalSavings() ?? 0) >= 1 ? 'text-emerald-700' : 'text-foreground/80')
                                  }
                                  title={savingsTooltip()}
                                >
                                  自搓 {formatGil(craftTotal()!)}
                                  <Show when={n().craftMissingCount > 0}>+</Show>
                                </span>
                              </Show>
                            </Show>
                            <ButtonPrimitive
                              type="button"
                              data-collapse-buy={row.itemId}
                              onClick={(e: MouseEvent) => {
                                e.stopPropagation()
                                handleToggleNodeCraft(n())
                              }}
                              title="收起子材料并改为直接购买此物品"
                              class="inline-flex h-5 shrink-0 cursor-pointer items-center rounded border border-border/85 bg-background/85 px-1.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              收起直购
                            </ButtonPrimitive>
                          </div>
                        )}
                      </Show>

                      {/* 第 4 列：日均销量 */}
                      <Show
                        when={ready() || props.error}
                        fallback={
                          <span class="inline-flex justify-end pl-1">
                            <Skeleton class="h-3 w-9" />
                          </span>
                        }
                      >
                        <span
                          class={
                            'pl-1 text-right text-[11px] whitespace-nowrap tabular-nums ' +
                            (row.expanded ? 'text-muted-foreground/75' : 'text-muted-foreground')
                          }
                          title={velocity().title}
                        >
                          {velocity().label}
                        </span>
                      </Show>
                    </div>

                    {/* ── 移动端双行紧凑树行（< 640px，0px 横向溢出） ── */}
                    <div
                      class={
                        'relative flex flex-col pr-1 sm:hidden ' +
                        (isDisabled()
                          ? 'py-1.5 opacity-45'
                          : row.expanded
                            ? 'my-0.5 rounded-md bg-muted/35 py-1.5'
                            : isCrystal()
                              ? 'py-1.5 opacity-80'
                              : 'py-2')
                      }
                      style={{ 'padding-left': `${mobileIndentPx() + (row.expanded ? 4 : 0)}px` }}
                    >
                      <Show when={row.depth > 1}>
                        <For each={Array.from({ length: Math.min(row.depth - 1, 4) }, (_, i) => i)}>
                          {(lvl) => (
                            <span
                              class="pointer-events-none absolute top-0 bottom-0 w-px bg-border/70"
                              style={{ left: `${lvl * 10 + 4}px` }}
                              aria-hidden="true"
                            />
                          )}
                        </For>
                      </Show>

                      {/* 第 1 行：[✓] [▸/▾] [图标] 物品名 [复制] ×数量 */}
                      <div class="flex min-w-0 items-center gap-1">
                        {renderStockCheckbox()}
                        {expandButton(true)}
                        <A
                          href={buildItemHref(row.itemId, props.scope)}
                          class="flex min-w-0 flex-1 items-center gap-1.5"
                        >
                          <ItemIcon
                            urls={getItemIconUrl(row.itemId)}
                            class={row.expanded ? 'size-4.5 shrink-0 rounded-xs opacity-90' : 'size-5 shrink-0 rounded-xs'}
                          />
                          <span
                            class={
                              'min-w-0 flex-1 truncate text-[13px] font-medium ' +
                              (isDisabled()
                                ? 'line-through text-muted-foreground'
                                : row.expanded
                                  ? 'text-foreground/85'
                                  : 'text-foreground')
                            }
                          >
                            {itemName()}
                          </span>
                        </A>
                        <CopyButton
                          text={itemName()}
                          resetKey={row.itemId}
                          size="xs"
                          tone="subtle"
                          label="复制名称"
                          ariaLabel={`复制 ${itemName()}`}
                        />
                        <span class="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                          ×{row.branchQuantity}
                        </span>
                      </div>

                      {/* 第 2 行：展开父行展示轻量自搓摘要 + 职业图标 + 收起直购；收起/叶子行展示可点选 NQ/HQ 胶囊 + 职业图标 + 日销 */}
                      <Show when={!isDisabled()}>
                        <Show
                          when={row.expanded && node()}
                          fallback={
                            <div class="mt-1.5 flex flex-wrap items-center gap-1 pl-6">
                              <QualityPriceCell
                                node={node()}
                                hq={false}
                                quantity={row.branchQuantity}
                                mobile
                                disabled={isDisabled()}
                              />
                              <Show when={node()?.canBeHq}>
                                <QualityPriceCell
                                  node={node()}
                                  hq={true}
                                  quantity={row.branchQuantity}
                                  mobile
                                  disabled={isDisabled()}
                                />
                              </Show>
                              {recipeControls(true)}
                              {expandCraftHintButton()}
                              <Show when={velocity().label !== '-'}>
                                <span
                                  class="ml-auto text-[10px] tabular-nums text-muted-foreground/80"
                                  title={velocity().title}
                                >
                                  {velocity().label}
                                </span>
                              </Show>
                            </div>
                          }
                        >
                          {(n) => (
                            <div class="mt-1 flex flex-wrap items-center gap-1 pl-6 tabular-nums">
                              {recipeControls(true, true)}
                              <Show when={ready() && craftTotal() !== null}>
                                <span
                                  class={
                                    'text-[11px] font-medium ' +
                                    ((totalSavings() ?? 0) >= 1 ? 'text-emerald-700' : 'text-foreground/80')
                                  }
                                >
                                  自搓 {formatGil(craftTotal()!)}
                                  <Show when={n().craftMissingCount > 0}>+</Show>
                                </span>
                              </Show>
                              <Show when={ready() && buyTotal() !== null}>
                                <span class="text-[11px] text-muted-foreground/70 line-through">
                                  直购 {formatGil(buyTotal()!)}
                                </span>
                              </Show>
                              <ButtonPrimitive
                                type="button"
                                data-collapse-buy={row.itemId}
                                onClick={(e: MouseEvent) => {
                                  e.stopPropagation()
                                  handleToggleNodeCraft(n())
                                }}
                                class="ml-auto inline-flex h-5.5 shrink-0 cursor-pointer items-center rounded border border-border/85 bg-background px-1.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              >
                                收起直购
                              </ButtonPrimitive>
                            </div>
                          )}
                        </Show>
                      </Show>
                    </div>
                  </li>
                )
              }}
            </For>
          </ul>

          {/* 余料轻提示 */}
          <Show when={props.result.surplusItems.length > 0}>
            <div class="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
              <span>整批余料：</span>
              <For each={props.result.surplusItems}>
                {(s) => (
                  <span class="inline-flex items-center gap-1 rounded bg-muted/70 px-1.5 py-0.5 tabular-nums">
                    <span>{getItemName(s.itemId)}</span>
                    <span class="font-medium text-foreground">余 ×{s.surplus}</span>
                  </span>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      {/* ═══ Tab 2: 采购清单（实买叶子去重，与成本树联动 NQ / HQ 切换） ═══ */}
      <Show when={props.activeTab === 'shopping'}>
        <div class="min-w-0 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2 text-xs">
            <div class="flex flex-wrap items-center gap-2 tabular-nums">
              <span class="font-medium text-foreground">
                实购合计约 {formatGil(props.result.batchTotalCost)}
                <Show when={props.result.batchMissingCount > 0}>+</Show> Gil
              </span>
              <span class="text-[11px] text-muted-foreground">
                共 {props.result.shoppingList.length} 项去重叶子材料
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <div class="inline-flex rounded-md bg-muted p-0.5 text-[11px]" role="group" aria-label="采购清单分组方式">
                <ButtonPrimitive
                  type="button"
                  aria-pressed={!groupByWorld()}
                  onClick={() => setGroupByWorld(false)}
                  class={
                    'h-6 cursor-pointer rounded px-2 font-medium transition-colors ' +
                    (!groupByWorld() ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground')
                  }
                >
                  按类别
                </ButtonPrimitive>
                <ButtonPrimitive
                  type="button"
                  aria-pressed={groupByWorld()}
                  onClick={() => setGroupByWorld(true)}
                  class={
                    'h-6 cursor-pointer rounded px-2 font-medium transition-colors ' +
                    (groupByWorld() ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground')
                  }
                >
                  按服务器
                </ButtonPrimitive>
              </div>

              <ButtonPrimitive
                type="button"
                disabled={props.result.shoppingList.length === 0}
                onClick={handleCopyShoppingList}
                class="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Show
                  when={copiedAll()}
                  fallback={
                    <>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true">
                        <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                        <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                      </svg>
                      <span>{groupByWorld() ? '按服复制清单' : '复制清单'}</span>
                    </>
                  }
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 text-emerald-700" aria-hidden="true">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                  <span class="text-emerald-700">已复制</span>
                </Show>
              </ButtonPrimitive>
            </div>
          </div>

          <Show
            when={groupedShopping().length > 0}
            fallback={
              <div class="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                当前无需额外采购材料（全部已排除或库存充足）
              </div>
            }
          >
            <div class="space-y-3">
              <For each={groupedShopping()}>
                {(group) => (
                  <div class="overflow-hidden rounded-lg border border-border/80">
                    <div class="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-1.5 text-xs">
                      <div class="flex items-center gap-1.5 font-medium text-foreground">
                        <Show when={'dcName' in group && group.dcName}>
                          <DcBadge dcName={(group as { dcName: string }).dcName} class="size-4 text-[10px]" />
                        </Show>
                        <span>{group.label}</span>
                        <span class="text-[11px] font-normal tabular-nums text-muted-foreground">
                          {group.items.length} 项
                        </span>
                      </div>
                      <span class="text-[11px] font-medium tabular-nums text-muted-foreground">
                        小计 {formatGil(group.subtotal)} Gil
                      </span>
                    </div>

                    <ul class="divide-y divide-border/50 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:gap-x-2.5 sm:divide-y-0">
                      <li class="hidden sm:contents" aria-hidden="true">
                        <div class="col-span-full grid grid-cols-subgrid items-center border-b border-border/50 px-3 py-1 text-[10px] font-medium text-muted-foreground/80">
                          <span>采购材料</span>
                          <span class="text-right">NQ</span>
                          <span class="pl-2 text-right text-amber-700/85">HQ</span>
                          <span class="pl-1 text-right">小计</span>
                        </div>
                      </li>

                      <For each={group.items}>
                        {(item) => {
                          const bought = () => checkedShopping().has(item.itemId)
                          const node = () => props.result.nodes.get(item.itemId)
                          const itemName = () => getItemName(item.itemId)
                          return (
                            <li
                              data-shopping-row={item.itemId}
                              class="min-w-0 sm:contents"
                            >
                              {/* 桌面端采购行 */}
                              <div
                                class={
                                  'hidden min-w-0 border-b border-border/40 px-3 py-1.5 transition-colors last:border-b-0 hover:bg-accent/40 sm:col-span-full sm:grid sm:grid-cols-subgrid sm:items-center ' +
                                  (bought() ? 'opacity-45' : '')
                                }
                              >
                                <div class="flex min-w-0 items-center gap-1.5">
                                  <Checkbox
                                    checked={bought()}
                                    onChange={() => toggleShoppingChecked(item.itemId)}
                                    class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
                                  >
                                    <Checkbox.Input aria-label={`标记 ${itemName()} 已购`} />
                                    <Checkbox.Control
                                      class={
                                        'flex size-3.5 items-center justify-center rounded-[3px] border transition-colors ' +
                                        (bought()
                                          ? 'border-emerald-600 bg-emerald-600 text-white'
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

                                  <span class="min-w-6 shrink-0 text-right text-xs font-medium tabular-nums text-muted-foreground">
                                    ×{item.quantity}
                                  </span>

                                  <A
                                    href={buildItemHref(item.itemId, props.scope)}
                                    class="flex min-w-0 items-center gap-1.5 rounded-sm py-0.5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    <ItemIcon urls={getItemIconUrl(item.itemId)} class="size-5 shrink-0 rounded-xs" />
                                    <span class={'truncate text-[13px] font-medium ' + (bought() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                                      {itemName()}
                                    </span>
                                  </A>
                                  <CopyButton
                                    text={itemName()}
                                    resetKey={item.itemId}
                                    size="xs"
                                    tone="subtle"
                                    label="复制名称"
                                    ariaLabel={`复制 ${itemName()}`}
                                  />
                                </div>

                                <QualityPriceCell node={node()} hq={false} quantity={item.quantity} />
                                <QualityPriceCell node={node()} hq={true} quantity={item.quantity} />

                                <span
                                  class="pl-1 text-right text-[13px] font-medium whitespace-nowrap tabular-nums text-foreground"
                                  title={item.unitPrice !== null && item.quantity > 1 ? `${formatGil(item.unitPrice)} × ${item.quantity}` : undefined}
                                >
                                  {item.totalPrice !== null ? formatGil(item.totalPrice) : '缺货'}
                                </span>
                              </div>

                              {/* 移动端采购行 */}
                              <div class={'flex flex-col gap-1.5 px-2.5 py-2 sm:hidden ' + (bought() ? 'opacity-45' : '')}>
                                <div class="flex min-w-0 items-center gap-1.5">
                                  <Checkbox
                                    checked={bought()}
                                    onChange={() => toggleShoppingChecked(item.itemId)}
                                    class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
                                  >
                                    <Checkbox.Input aria-label={`标记 ${itemName()} 已购`} />
                                    <Checkbox.Control
                                      class={
                                        'flex size-3.5 items-center justify-center rounded-[3px] border transition-colors ' +
                                        (bought()
                                          ? 'border-emerald-600 bg-emerald-600 text-white'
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

                                  <A
                                    href={buildItemHref(item.itemId, props.scope)}
                                    class="flex min-w-0 flex-1 items-center gap-1.5"
                                  >
                                    <ItemIcon urls={getItemIconUrl(item.itemId)} class="size-5 shrink-0 rounded-xs" />
                                    <span class={'min-w-0 flex-1 truncate text-[13px] font-medium ' + (bought() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                                      {itemName()}
                                    </span>
                                  </A>
                                  <CopyButton
                                    text={itemName()}
                                    resetKey={item.itemId}
                                    size="xs"
                                    tone="subtle"
                                    label="复制名称"
                                    ariaLabel={`复制 ${itemName()}`}
                                  />
                                  <span class="shrink-0 text-xs tabular-nums text-muted-foreground">
                                    ×{item.quantity}
                                  </span>
                                  <span class="shrink-0 text-right text-[13px] font-medium tabular-nums text-foreground">
                                    {item.totalPrice !== null ? formatGil(item.totalPrice) : '缺货'}
                                  </span>
                                </div>

                                <div class="flex flex-wrap items-center gap-1.5 pl-6">
                                  <QualityPriceCell node={node()} hq={false} quantity={item.quantity} mobile />
                                  <Show when={node()?.canBeHq}>
                                    <QualityPriceCell node={node()} hq={true} quantity={item.quantity} mobile />
                                  </Show>
                                </div>
                              </div>
                            </li>
                          )
                        }}
                      </For>
                    </ul>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>

      {/* ═══ Tab 3: 制作工序（逆拓扑序：仅包含当前展开自搓且未排除的节点） ═══ */}
      <Show when={props.activeTab === 'steps'}>
        <div class="min-w-0 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2 text-xs text-muted-foreground">
            <span>共 {props.result.craftingSteps.length} 道制作工序 · 按底层材料至成品顺序排列</span>
            <Show when={props.result.surplusItems.length > 0}>
              <span class="tabular-nums">
                含 {props.result.surplusItems.length} 项整批余料
              </span>
            </Show>
          </div>

          <Show
            when={props.result.craftingSteps.length > 0}
            fallback={
              <div class="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                当前方案无需制作工序
              </div>
            }
          >
            <ol class="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/80">
              <For each={props.result.craftingSteps}>
                {(step, idx) => {
                  const done = () => checkedSteps().has(step.itemId)
                  const visibleIngs = () => step.ingredients.filter((i) => !i.skipped)
                  const stepName = () => getItemName(step.itemId)
                  return (
                    <li class={'px-3 py-2.5 transition-colors hover:bg-accent/35 ' + (done() ? 'opacity-45' : '')}>
                      <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                        <div class="flex min-w-0 flex-1 items-center gap-2">
                          <span class="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium tabular-nums text-muted-foreground">
                            {idx() + 1}
                          </span>
                          <Checkbox
                            checked={done()}
                            onChange={() => toggleStepChecked(step.itemId)}
                            class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
                          >
                            <Checkbox.Input aria-label={`标记 ${stepName()} 工序已完成`} />
                            <Checkbox.Control
                              class={
                                'flex size-3.5 items-center justify-center rounded-[3px] border transition-colors ' +
                                (done()
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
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

                          <ItemIcon
                            urls={getIconUrl(getCraftJobIconId(step.recipe.job))}
                            class="size-4.5 shrink-0 rounded-xs"
                          />

                          <A
                            href={buildItemHref(step.itemId, props.scope)}
                            class="flex min-w-0 items-center gap-1.5"
                          >
                            <ItemIcon urls={getItemIconUrl(step.itemId)} class="size-5 shrink-0 rounded-xs" />
                            <span class={'truncate text-[13px] font-medium ' + (done() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                              {stepName()}
                            </span>
                          </A>
                          <CopyButton
                            text={stepName()}
                            resetKey={step.itemId}
                            size="xs"
                            tone="subtle"
                            label="复制名称"
                            ariaLabel={`复制 ${stepName()}`}
                          />

                          <span class="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">
                            {getCraftJobName(step.recipe.job)} Lv.{step.recipe.level}{step.recipe.stars ? '★'.repeat(step.recipe.stars!) : ''}
                          </span>
                        </div>

                        <div class="flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
                          <span class="rounded-md bg-secondary px-2 py-0.5 font-medium text-foreground">
                            搓 {step.crafts} 次
                          </span>
                          <span class="text-muted-foreground">
                            产 {step.produced}
                          </span>
                          <Show when={step.surplus > 0}>
                            <span class="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                              余 ×{step.surplus}
                            </span>
                          </Show>
                        </div>
                      </div>

                      {/* 工序所需原料摘要 */}
                      <div class="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 pl-12 text-[11px] text-muted-foreground">
                        <span class="sm:hidden">
                          {getCraftJobName(step.recipe.job)} Lv.{step.recipe.level} ·
                        </span>
                        <For each={visibleIngs()}>
                          {(ing) => (
                            <span class={'inline-flex items-center gap-1 tabular-nums ' + (ing.isCrystal ? 'opacity-75' : '')}>
                              <span>{getItemName(ing.itemId)}</span>
                              <span class="font-medium text-foreground/80">×{ing.totalQuantity}</span>
                            </span>
                          )}
                        </For>
                      </div>
                    </li>
                  )
                }}
              </For>
            </ol>
          </Show>
        </div>
      </Show>
    </section>
  )
}
