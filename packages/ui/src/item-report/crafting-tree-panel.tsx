import { createEffect, createMemo, createSignal, For, Show, type JSX } from 'solid-js'
import { A } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { Checkbox } from '@kobalte/core/checkbox'
import { Tabs as TabsPrimitive } from '@kobalte/core/tabs'
import {
  applyMarketBuyerTax,
  buildBulkQualityOverrides,
  buildCollapseAllOverrides,
  computeCraftingNodeTotalSavings,
  computeCraftingRootComparison,
  computeNodeDirectBuyTotal,
  copyTextToClipboard,
  CRAFT_JOB_ICON_IDS,
  DEFAULT_SHOPPING_GROUP_BY_WORLD,
  formatShoppingListText,
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  getLegacyChinaDcLabel,
  getNextToggleCraftMode,
  groupCraftingShoppingList,
  isCraftingNodeExpanded,
  isItemsLoaded,
  resolveScopedMarketQualityQuote,
  selectedRegion,
  worldDirectory,
  type CraftingNodeOverride,
  type CraftingPurchaseScope,
  type CraftingTreeResult,
  type CrossWorldPurchaseAnalysis,
  type EvaluatedCraftingNode,
  type EvaluatedIngredientEdge,
  type MarketQuality,
  type WorldDirectory,
} from '@xiv-market/shared'
import { Button } from '../button'
import { CopyButton } from '../copy-button'
import { formatGil } from '../format'
import { ItemIcon } from '../item-icon'
import { Skeleton } from '../skeleton'
import { DcBadge } from '../world-badge'
import { PurchaseScopePicker } from './crafting-purchase-scope-picker'
import { MobileCraftBottomBar, MobileOverflowMenu, MobileRootJobPill } from './crafting-mobile-controls'
import { CrystalJobPills, MultiRecipePicker, useIsMobile, useIsWideDesktop } from './crafting-recipe-picker'
import { formatTime } from './format'
import { buildDbAnchorHref } from './source-chips'

export type CraftingPanelTab = 'tree' | 'shopping'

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
  /** 是否在多条支路中被共享引用（totalDemand > branchQuantity） */
  isShared: boolean
  /** 共享且 yield > 1 的展开半成品在后续分支的重复引用（子材料已在首次出现处按全局批数合并展开，避免重复计算误导） */
  isMergedRepeat: boolean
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
  includeTax: boolean,
  quantity: number,
  allowedWorldIds: ReadonlySet<number> | undefined,
  dir: WorldDirectory,
  fallbackRegion: string,
): QualityCellData | null {
  if (!node) return null
  if (hq && !node.canBeHq) return null

  const qData = hq ? node.marketData?.hq : node.marketData?.nq
  const quote = resolveScopedMarketQualityQuote(node.marketData, hq ? 'hq' : 'nq', allowedWorldIds)
  const marketPrice = positiveNum(quote.price)
  const worldId = marketPrice !== undefined ? quote.worldId : undefined
  const npcPrice = !hq && includeNpcShop ? positiveNum(node.npcUnitPrice) : undefined
  const taxedMarketUnit = marketPrice !== undefined ? applyMarketBuyerTax(marketPrice, includeTax) : undefined
  const useNpc = npcPrice !== undefined && (taxedMarketUnit === undefined || npcPrice <= taxedMarketUnit)

  const displayPrice = useNpc ? npcPrice : marketPrice
  if (displayPrice === undefined) return null

  const dcName = !useNpc && worldId != null ? dir.dcNameById(worldId) : null
  const worldName = !useNpc && worldId != null ? dir.worldName(worldId) : null
  const region = !useNpc && worldId != null ? dir.regionById(worldId) : null
  const unified = region ? dir.isUnifiedScopeRegion(region) : dir.isUnifiedScopeRegion(fallbackRegion)
  const legacyLabel = unified && worldName ? getLegacyChinaDcLabel(worldName) : null
  const locationPart = useNpc
    ? (marketPrice !== undefined
        ? (includeTax
            ? `NPC 商店（免税 · 板子 ${formatGil(marketPrice)}，含税 ${formatGil(taxedMarketUnit!)} Gil）`
            : `NPC 商店（板子 ${formatGil(marketPrice)} Gil）`)
        : 'NPC 金币商店')
    : unified
      ? (worldName ? (legacyLabel ? `${worldName}（${legacyLabel}）` : worldName) : null)
      : (dcName && worldName ? `${dcName} · ${worldName}` : worldName || dcName)

  const avg = positiveNum(qData?.averageSalePrice)
  const vel = positiveNum(qData?.dailySaleVelocity)
  const lineTotal = useNpc ? displayPrice * quantity : applyMarketBuyerTax(displayPrice * quantity, includeTax)
  const parts = [
    useNpc
      ? `NPC ${formatGil(displayPrice)} Gil`
      : `${hq ? 'HQ' : 'NQ'} 最低 ${formatGil(displayPrice)} Gil`,
    quantity > 1
      ? `×${quantity} ${!useNpc && includeTax ? '含税小计' : '小计'} ${formatGil(lineTotal)} Gil`
      : (!useNpc && includeTax ? `含 5% 税实付 ${formatGil(lineTotal)} Gil` : null),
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

/**
 * 根节点 8 职业切换条 + 多材料配方比价选择器（供外层统一卡片头栏在「制作配方」Tab 激活时渲染）。
 */
export function RootRecipeJobSelector(props: {
  root: EvaluatedCraftingNode
  ready: boolean
  isMobile: boolean
  onSelectRecipe: (recipeId: number) => void
}) {
  const activeRootRecipe = () => props.root.selectedRecipe?.recipe ?? null

  const rootRecipesByJob = createMemo(() => {
    const buckets = new Map<number, EvaluatedCraftingNode['evaluatedRecipes'][number][]>()
    for (const entry of props.root.evaluatedRecipes) {
      const list = buckets.get(entry.recipe.job) ?? []
      list.push(entry)
      buckets.set(entry.recipe.job, list)
    }
    return buckets
  })

  const bestRootJob = () => {
    const best = props.root.bestRecipe
    if (!best || !props.ready || props.root.evaluatedRecipes.length <= 1 || best.missingCount > 0) return null
    return best.recipe.job
  }

  const handleSelectRootJob = (job: number) => {
    const list = rootRecipesByJob().get(job)
    if (!list?.length) return
    const currentId = activeRootRecipe()?.id
    const currentIdx = list.findIndex((r) => r.recipe.id === currentId)
    if (currentIdx >= 0 && list.length > 1) {
      const next = list[(currentIdx + 1) % list.length]!
      props.onSelectRecipe(next.recipe.id)
      return
    }
    const sorted = [...list].sort((a, b) => a.unitCost - b.unitCost || a.recipe.id - b.recipe.id)
    props.onSelectRecipe(sorted[0]!.recipe.id)
  }

  return (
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

      <Show
        when={
          props.root.multiRecipeKind === 'multi-material' ||
          (props.root.evaluatedRecipes.length > 1 &&
            (rootRecipesByJob().get(activeRootRecipe()?.job ?? -1)?.length ?? 0) > 1)
        }
      >
        <MultiRecipePicker
          node={props.root}
          ready={props.ready}
          isMobile={props.isMobile}
          onSelectRecipe={props.onSelectRecipe}
        />
      </Show>
    </div>
  )
}

export interface CraftingTreePanelProps {
  itemId: number
  scope?: string
  result: CraftingTreeResult
  /** 网页端为 true（完整交互）；截图端为 false（零 Router 依赖、隐藏交互控件、纯静态呈现） */
  interactive?: boolean
  /** 为 true 时强制使用宽屏左右双列（左递归成本树 + 右采购清单），不受媒体查询断点影响 */
  forceWideLayout?: boolean
  /** 离线报表注入的服务器目录；省略时回落全局 worldDirectory() */
  worldDirectory?: WorldDirectory
  /** 离线报表注入的物品名解析；省略时回落全局 getItemName() */
  resolveItemName?: (itemId: number) => string
  /** 离线报表注入的物品图标 URL 解析；省略时回落全局 getItemIconUrl() */
  resolveItemIconUrl?: (itemId: number) => string[]
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  includeCrystals: boolean
  onIncludeCrystalsChange?: (val: boolean) => void
  includeNpcShop: boolean
  onIncludeNpcShopChange?: (val: boolean) => void
  includeTax?: boolean
  onIncludeTaxChange?: (val: boolean) => void
  /** 页面顶部范围是否包含多个服务器（仅多服时展示跨服采购策略下拉） */
  isMultiWorldScope?: boolean
  baseScopeLabel?: string
  candidateWorldCount?: number
  fullScopeUsedWorldCount?: number
  purchaseScope?: CraftingPurchaseScope
  onPurchaseScopeChange?: (scope: CraftingPurchaseScope) => void
  allowedWorldIds?: ReadonlySet<number>
  computeCrossWorldAnalysis?: () => CrossWorldPurchaseAnalysis
  overrides?: ReadonlyMap<number, CraftingNodeOverride>
  onUpdateOverride?: (itemId: number, patch: Partial<CraftingNodeOverride>) => void
  onReplaceOverrides?: (next: ReadonlyMap<number, CraftingNodeOverride>) => void
  onResetNodeOverrides?: () => void
  hasNodeOverrides?: boolean
}

const EMPTY_OVERRIDES: ReadonlyMap<number, CraftingNodeOverride> = new Map()

export function CraftingTreePanel(props: CraftingTreePanelProps) {
  const interactive = () => props.interactive !== false
  const forceWide = () => Boolean(props.forceWideLayout)
  const mediaIsMobile = useIsMobile()
  const mediaIsWideDesktop = useIsWideDesktop()
  const isMobile = () => (forceWide() ? false : mediaIsMobile())
  const isWideDesktop = () => (forceWide() ? true : mediaIsWideDesktop())
  const dir = () => props.worldDirectory ?? worldDirectory()
  const fallbackRegion = () => props.scope ?? selectedRegion()
  const resolveName = (id: number) => props.resolveItemName?.(id) ?? getItemName(id)
  const resolveIconUrl = (id: number) => props.resolveItemIconUrl?.(id) ?? getItemIconUrl(id)
  const itemsMetadataReady = () => props.resolveItemName !== undefined || isItemsLoaded()
  const iconLoading = (): 'lazy' | 'eager' => (interactive() ? 'lazy' : 'eager')
  const currentOverrides = () => props.overrides ?? EMPTY_OVERRIDES
  const includeTax = () => props.includeTax ?? props.result.includeTax

  const [narrowTab, setNarrowTab] = createSignal<CraftingPanelTab>('tree')
  const [checkedShopping, setCheckedShopping] = createSignal<ReadonlySet<number>>(new Set())
  const [groupByWorld, setGroupByWorld] = createSignal(DEFAULT_SHOPPING_GROUP_BY_WORLD)
  const [copiedAll, setCopiedAll] = createSignal(false)

  const ItemNameLink = (p: { href: string; class: string; children: JSX.Element }) => (
    <Show
      when={interactive()}
      fallback={<span class={p.class}>{p.children}</span>}
    >
      <A href={p.href} class={p.class}>
        {p.children}
      </A>
    </Show>
  )

  createEffect(() => {
    props.itemId
    setNarrowTab('tree')
    setCheckedShopping(new Set<number>())
  })

  const root = () => props.result.root
  const activeRootRecipe = () => root().selectedRecipe?.recipe ?? null
  const ready = () => props.result.ready

  // 工序信息映射（融进成本树展开节点：展开即制作步骤）
  const stepByItemId = createMemo(() => {
    const map = new Map<
      number,
      { order: number; crafts: number; produced: number; surplus: number; job: number; level: number; yield: number }
    >()
    props.result.craftingSteps.forEach((step, idx) => {
      map.set(step.itemId, {
        order: idx + 1,
        crafts: step.crafts,
        produced: step.produced,
        surplus: step.surplus,
        job: step.recipe.job,
        level: step.recipe.level,
        yield: step.recipe.yield,
      })
    })
    return map
  })

  // 统一心智模型：「展开 = 自搓，收起 = 直购」
  const handleToggleNodeCraft = (node: EvaluatedCraftingNode) => {
    props.onUpdateOverride?.(node.itemId, { mode: getNextToggleCraftMode(node) })
  }

  // 单行切换 NQ / HQ：对于处于收起直购态的可制作节点同步保持 mode: 'buy'，防止切 HQ 后买价升高触发意外自动展开
  const handleSelectNodeQuality = (node: EvaluatedCraftingNode, quality: MarketQuality) => {
    const targetQuality: MarketQuality = quality === 'hq' && node.canBeHq ? 'hq' : 'nq'
    props.onUpdateOverride?.(node.itemId, {
      disabled: false,
      quality: targetQuality,
      ...(node.hasRecipes && node.decision === 'buy' ? { mode: 'buy' } : {}),
    })
  }

  const handleCollapseAll = () => {
    props.onReplaceOverrides?.(buildCollapseAllOverrides(props.result, currentOverrides()))
  }

  const handleBulkQuality = (quality: MarketQuality) => {
    props.onReplaceOverrides?.(
      buildBulkQualityOverrides(props.result, quality, currentOverrides(), props.allowedWorldIds),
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
    const expandedSharedMultiYield = new Set<number>()
    const stepsMap = stepByItemId()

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
        const isShared = totalDemand > branchQuantity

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
        const childYield = childSelected ? Math.max(1, childSelected.recipe.yield) : 1
        const isMergedRepeat = Boolean(
          expanded && isShared && childYield > 1 && expandedSharedMultiYield.has(edge.itemId),
        )

        rows.push({
          pathKey,
          itemId: edge.itemId,
          depth,
          edge,
          node: childNode,
          branchQuantity,
          totalDemand,
          isShared,
          isMergedRepeat,
          canExpand,
          expanded,
        })

        if (expanded && childSelected && !isMergedRepeat) {
          let childCrafts = Math.ceil(branchQuantity / childYield)
          if (isShared && childYield > 1) {
            expandedSharedMultiYield.add(edge.itemId)
            const globalStep = stepsMap.get(edge.itemId)
            if (globalStep && globalStep.crafts > 0) {
              childCrafts = globalStep.crafts
            }
          }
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

  // 汇总条对比（与 Tab 徽标、离线截图共用同一纯函数，按根实际产出件数对齐单件与整批口径）
  const rootComparison = createMemo(() => computeCraftingRootComparison(props.result))
  const isMultiYield = () => props.result.rootProduced > 1
  const displaySummaryCost = () =>
    isMultiYield() ? props.result.batchPerUnitCost : props.result.batchTotalCost
  const intermediateSurplusHint = createMemo(() => {
    const res = props.result
    const theo = res.theoreticalUnitCost
    if (
      !res.ready ||
      res.batchMissingCount > 0 ||
      theo === null ||
      res.batchPerUnitCost - theo < 0.5 ||
      !res.surplusItems.some((s) => s.itemId !== res.rootItemId)
    ) {
      return null
    }
    return `含半成品余料实购；不含余料摊薄约 ${formatGil(theo)} Gil/件`
  })

  // 采购清单分组视图（默认按服务器分组，支持用户手动切换回按类别）
  const groupedShopping = createMemo(() => {
    const currentDir = dir()
    return groupCraftingShoppingList(props.result.shoppingList, {
      groupByWorld: groupByWorld(),
      getWorldName: (id) => currentDir.worldName(id),
      getDcName: (id) => (currentDir.isUnifiedWorldId(id) ? null : currentDir.dcNameById(id)),
    })
  })

  const handleCopyShoppingList = async () => {
    const currentDir = dir()
    const produced = props.result.rootProduced
    const crafts = props.result.rootCrafts
    const title =
      produced > 1
        ? `${resolveName(props.itemId)} ×${produced}（${crafts} 批）采购清单`
        : `${resolveName(props.itemId)} 采购清单`
    const text = formatShoppingListText(props.result.shoppingList, {
      title,
      getItemName: resolveName,
      getWorldName: (id) => currentDir.worldName(id),
      getDcName: (id) => (currentDir.isUnifiedWorldId(id) ? null : currentDir.dcNameById(id)),
      groupByWorld: groupByWorld(),
      producedCount: produced,
      craftBatches: crafts,
      includeTax: includeTax(),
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

  /**
   * 复用的可点击 NQ / HQ 价格+服务器胶囊（桌面表格列 & 移动端行 & 采购清单共用）。
   * 严格遵守 P0 统一互通区规则：国服展示清爽服名无冗余 DcBadge，国际服多 DC 保留 DcBadge。
   */
  const QualityPriceCell = (p: {
    node: EvaluatedCraftingNode | undefined
    hq: boolean
    quantity: number
    mobile?: boolean
    disabled?: boolean
  }) => {
    const knownNonHq = () => Boolean(p.node && itemsMetadataReady() && !p.node.canBeHq)
    const isScopeFiltered = () => Boolean(props.allowedWorldIds)
    const cellData = createMemo(() =>
      buildQualityCellData(p.node, p.hq, props.includeNpcShop, includeTax(), p.quantity, props.allowedWorldIds, dir(), fallbackRegion()),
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
      if (!interactive()) {
        return p.mobile
          ? 'bg-muted/40 text-muted-foreground ring-1 ring-border/55'
          : 'text-muted-foreground/75'
      }
      return p.mobile
        ? 'bg-muted/45 text-muted-foreground ring-1 ring-border/60 hover:bg-accent hover:text-foreground'
        : 'text-muted-foreground/80 hover:bg-accent hover:text-foreground'
    }

    const renderCellInner = () => (
      <>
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
                            (isSelected() ? 'opacity-75' : 'text-muted-foreground/75')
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
      </>
    )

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
            <Show
              when={interactive()}
              fallback={
                <span
                  data-quality-cell={p.hq ? 'hq' : 'nq'}
                  data-selected={isSelected() ? 'true' : 'false'}
                  class={
                    'inline-flex items-center gap-1 rounded tabular-nums ' +
                    (p.mobile
                      ? 'min-h-6 px-1.5 py-0.5 text-[11px] '
                      : 'justify-end px-1.5 py-0.5 text-xs sm:w-full ') +
                    buttonToneClass()
                  }
                >
                  {renderCellInner()}
                </span>
              }
            >
              <ButtonPrimitive
                type="button"
                data-quality-btn={p.hq ? 'hq' : 'nq'}
                data-item-id={p.node?.itemId}
                aria-pressed={isSelected()}
                aria-label={`选择 ${p.node ? resolveName(p.node.itemId) : ''} ${p.hq ? 'HQ' : 'NQ'} 价格计入汇总`}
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
                {renderCellInner()}
              </ButtonPrimitive>
            </Show>
          </span>
        </Show>
      </Show>
    )
  }

  /**
   * 移动端（< sm）账单风 NQ/HQ 紧凑双格分段切换器（成本树与采购清单共用，实时同步品质）。
   */
  const MobileLedgerQualitySwitch = (p: {
    node: EvaluatedCraftingNode | undefined
    quantity: number
    showWorldLine?: boolean
    disabled?: boolean
  }) => {
    const isScopeFiltered = () => Boolean(props.allowedWorldIds)
    const nqData = createMemo(() =>
      buildQualityCellData(p.node, false, props.includeNpcShop, includeTax(), p.quantity, props.allowedWorldIds, dir(), fallbackRegion()),
    )
    const hqData = createMemo(() =>
      buildQualityCellData(p.node, true, props.includeNpcShop, includeTax(), p.quantity, props.allowedWorldIds, dir(), fallbackRegion()),
    )
    const activeQuality = (): MarketQuality => {
      const n = p.node
      if (!n || p.disabled || n.disabled) return 'nq'
      return n.quality === 'hq' && n.canBeHq ? 'hq' : 'nq'
    }
    const activeData = () => (activeQuality() === 'hq' ? hqData() : nqData())
    const activeWorldText = () => {
      const d = activeData()
      if (!d) return isScopeFiltered() ? '所选服无货' : '暂无报价'
      if (d.isNpc) return 'NPC'
      return d.worldName ?? d.dcName ?? ''
    }

    return (
      <div class="flex shrink-0 flex-col items-end">
        <Show
          when={ready() || nqData()?.isNpc || props.error}
          fallback={<Skeleton class="h-6 w-28 rounded-md" />}
        >
          <div
            data-mobile-quality-switch={p.node?.itemId}
            class="inline-flex items-stretch overflow-hidden rounded-md border border-border/80 bg-muted/40 text-[11px] tabular-nums"
          >
            <ButtonPrimitive
              type="button"
              data-quality-btn="nq"
              data-item-id={p.node?.itemId}
              aria-pressed={activeQuality() === 'nq'}
              aria-label={`选择 ${p.node ? resolveName(p.node.itemId) : ''} NQ 价格计入汇总`}
              onClick={(e: MouseEvent) => {
                e.stopPropagation()
                if (p.node) handleSelectNodeQuality(p.node, 'nq')
              }}
              class={
                'inline-flex h-6 cursor-pointer items-center gap-0.5 px-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ' +
                (activeQuality() === 'nq'
                  ? 'bg-background font-semibold text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground')
              }
            >
              <span class="text-[9.5px] font-medium opacity-70">NQ</span>
              <span>
                {nqData()
                  ? formatGil(nqData()!.price)
                  : isScopeFiltered()
                    ? '无货'
                    : '—'}
              </span>
            </ButtonPrimitive>
            <span class="w-px shrink-0 bg-border/75" aria-hidden="true" />
            <ButtonPrimitive
              type="button"
              data-quality-btn="hq"
              data-item-id={p.node?.itemId}
              aria-pressed={activeQuality() === 'hq'}
              aria-label={`选择 ${p.node ? resolveName(p.node.itemId) : ''} HQ 价格计入汇总`}
              onClick={(e: MouseEvent) => {
                e.stopPropagation()
                if (p.node) handleSelectNodeQuality(p.node, 'hq')
              }}
              class={
                'inline-flex h-6 cursor-pointer items-center gap-0.5 px-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ' +
                (activeQuality() === 'hq'
                  ? 'bg-amber-100/90 font-semibold text-amber-900'
                  : 'text-amber-700/80 hover:bg-amber-50/70')
              }
            >
              <span class="text-[9.5px] font-medium">HQ</span>
              <span>
                {hqData()
                  ? formatGil(hqData()!.price)
                  : isScopeFiltered() && activeQuality() === 'hq'
                    ? '无货'
                    : '—'}
              </span>
            </ButtonPrimitive>
          </div>
          <Show when={p.showWorldLine && activeWorldText()}>
            <span
              class={
                'mt-0.5 max-w-36 truncate text-[10px] leading-tight ' +
                (!activeData() && isScopeFiltered()
                  ? 'text-amber-700/85'
                  : 'text-muted-foreground/80')
              }
            >
              {activeWorldText()}
            </span>
          </Show>
        </Show>
      </div>
    )
  }

  // 渲染：成本树（桌面 4 列对齐 + 固定位来源切换胶囊；移动端极简账单风 ~48px 单点状态胶囊）
  const renderCostTree = () => (
    <div class="min-w-0" aria-busy={props.loading}>
      <ul
        class="divide-y divide-border/45 sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(6.75rem,auto)_minmax(6.25rem,auto)_minmax(3.25rem,auto)] sm:gap-x-2.5 sm:gap-y-0.5 sm:divide-y-0"
        role="tree"
        aria-label="递归合成成本树"
      >
        {/* 桌面端列头（与所有层级严格同列对齐；交互模式下点击 NQ / HQ 可批量切换直购叶子品质） */}
        <li class="hidden sm:contents">
          <div class="col-span-full grid grid-cols-subgrid items-center border-b border-border/70 px-1.5 pb-1 text-[10px] font-medium text-muted-foreground/85">
            <span>所需材料</span>
            <Show
              when={interactive()}
              fallback={
                <>
                  <span class="justify-self-end px-1 py-0.5 text-right">NQ</span>
                  <span class="justify-self-end px-1 py-0.5 pl-2 text-right text-amber-700/85">HQ</span>
                </>
              }
            >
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
            </Show>
            <span class="pl-1 text-right">日销</span>
          </div>
        </li>

        <For each={visibleRows()}>
          {(row) => {
            const node = () => row.node
            const isDisabled = () => Boolean(node()?.disabled)
            const isCrystal = () => row.edge.isCrystal
            const isCraftable = () => Boolean(!row.edge.isCycle && node()?.hasRecipes)
            const itemName = () => resolveName(row.itemId)

            const craftTotal = () => {
              const n = node()
              if (!n || !ready() || n.craftUnitPrice === null) return null
              return n.craftUnitPrice * row.branchQuantity
            }
            const buyTotal = () => {
              const n = node()
              if (!n || !ready()) return null
              return computeNodeDirectBuyTotal(n, row.branchQuantity, includeTax())
            }
            const totalSavings = () => {
              const n = node()
              if (!n || !ready()) return null
              return computeCraftingNodeTotalSavings(n, row.branchQuantity, includeTax())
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
                `自搓 ×${row.branchQuantity} 均摊约 ${formatGil(ct)} Gil${n.craftMissingCount > 0 ? '+' : ''}`,
              ]
              if (row.branchQuantity > 1 && n.craftUnitPrice !== null) {
                parts.push(`单件约 ${formatGil(n.craftUnitPrice)} Gil`)
              }
              const step = stepByItemId().get(row.itemId)
              if (step && step.surplus > 0) {
                parts.push(`整批搓 ${step.crafts} 次产 ${step.produced}（余 ×${step.surplus}）`)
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
                onChange={(checked) => props.onUpdateOverride?.(row.itemId, { disabled: !checked })}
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
                when={interactive()}
                fallback={
                  <Show
                    when={row.expanded}
                    fallback={<span class="inline-block w-3.5 shrink-0" aria-hidden="true" />}
                  >
                    <span class="inline-flex size-3.5 shrink-0 items-center justify-center text-muted-foreground/75" aria-hidden="true">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        class="size-3 rotate-90"
                      >
                        <path d="m9 6 6 6-6 6" />
                      </svg>
                    </span>
                  </Show>
                }
              >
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
              </Show>
            )

            const recipeControls = (mobile: boolean, tightPills = false) => (
              <Show when={isCraftable() && !isDisabled() && node()}>
                {(n) => (
                  <Show
                    when={interactive()}
                    fallback={
                      <Show when={row.expanded && n().selectedRecipe}>
                        {(sel) => (
                          <span
                            class="inline-flex size-4.5 shrink-0 items-center justify-center rounded bg-background/85 ring-1 ring-border/75"
                            title={getCraftJobName(sel().recipe.job)}
                          >
                            <ItemIcon
                              urls={getIconUrl(getCraftJobIconId(sel().recipe.job))}
                              loading={iconLoading()}
                              class="size-3.5 rounded-[2px]"
                            />
                          </span>
                        )}
                      </Show>
                    }
                  >
                    <Show when={n().multiRecipeKind === 'crystal-only'}>
                      <CrystalJobPills
                        node={n()}
                        compact={mobile && !tightPills}
                        resolveItemName={props.resolveItemName}
                        onSelectRecipe={(rid) => props.onUpdateOverride?.(row.itemId, { recipeId: rid })}
                      />
                    </Show>
                    <Show when={n().multiRecipeKind === 'multi-material'}>
                      <MultiRecipePicker
                        node={n()}
                        ready={ready()}
                        isMobile={mobile}
                        resolveItemName={props.resolveItemName}
                        resolveItemIconUrl={props.resolveItemIconUrl}
                        onSelectRecipe={(rid) => props.onUpdateOverride?.(row.itemId, { recipeId: rid })}
                      />
                    </Show>
                  </Show>
                )}
              </Show>
            )

            const stepInfo = () => (row.expanded && !isDisabled() ? stepByItemId().get(row.itemId) : undefined)
            const stepBadgeInfo = () => {
              const s = stepInfo()
              return s && (s.crafts > 1 || s.yield > 1) ? s : undefined
            }
            const renderSharedDemandBadge = () => (
              <Show when={row.isShared}>
                <span
                  data-shared-demand={row.itemId}
                  title={`多支路共享材料：本支路需 ×${row.branchQuantity}，全树合并共需 ×${row.totalDemand}`}
                  class="shrink-0 rounded bg-muted/75 px-1 py-px text-[10px] font-normal tabular-nums text-muted-foreground"
                >
                  共×{row.totalDemand}
                </span>
              </Show>
            )
            const renderCraftStepBadge = () => (
              <Show
                when={!row.isMergedRepeat}
                fallback={
                  <span
                    data-craft-step-merged={row.itemId}
                    title={`全树合并共需 ×${row.totalDemand}，制作材料已在上方分支合并计入采购清单`}
                    class="shrink-0 rounded bg-muted/75 px-1 py-px text-[10px] font-normal text-muted-foreground"
                  >
                    已合并
                  </span>
                }
              >
                <Show when={stepBadgeInfo()}>
                  {(s) => {
                    const tip = () =>
                      `第 ${s().order} 步 · ${getCraftJobName(s().job)} Lv.${s().level} · ${row.isShared ? `全树合并共需 ×${row.totalDemand}，` : ''}需搓 ${s().crafts} 次（产 ${s().produced}${s().surplus > 0 ? `，余 ×${s().surplus}` : ''}）`
                    return (
                      <span
                        data-craft-step-count={row.itemId}
                        title={tip()}
                        class="shrink-0 rounded bg-muted/90 px-1 py-px text-[10px] font-medium tabular-nums text-muted-foreground"
                      >
                        搓{s().crafts}次
                      </span>
                    )
                  }}
                </Show>
              </Show>
            )

            /**
             * 统一固定位置的来源切换胶囊（展开自搓 ↔ 收起直购）：
             * - 桌面端固定右对齐于材料列最右端（紧邻 NQ 列），展开/收起宽度恒定，点击零水平位移；
             * - 移动端固定位于可制作行第 2 行最右端（ml-auto），大拇指原地来回切换；
             * - 纯不可制作叶子不渲染，保持视觉清净。
             */
            const renderCraftModeToggle = (mobile: boolean) => (
              <Show when={row.canExpand && !isDisabled() && node()}>
                {(n) => {
                  const isCheaperHint = () => showExpandCraftHint()
                  const label = () => (row.expanded ? '收起直购' : '展开自搓')
                  const tooltip = () => {
                    if (row.expanded) return '点击收起子材料并改为直接购买此物品'
                    return savingsTooltip() ?? '点击展开子材料并改为自搓'
                  }
                  return (
                    <ButtonPrimitive
                      type="button"
                      data-craft-mode-toggle={row.itemId}
                      data-mode-action={row.expanded ? 'collapse-buy' : 'expand-craft'}
                      data-craft-cheaper={isCheaperHint() ? 'true' : 'false'}
                      aria-expanded={row.expanded}
                      aria-label={
                        row.expanded
                          ? `收起直购 ${itemName()}`
                          : `展开自搓 ${itemName()}${isCheaperHint() && craftTotal() !== null ? `，约 ${formatGil(craftTotal()!)} Gil` : ''}`
                      }
                      title={tooltip()}
                      onClick={(e: MouseEvent) => {
                        e.stopPropagation()
                        handleToggleNodeCraft(n())
                      }}
                      class={
                        'ml-auto inline-flex w-[4.25rem] shrink-0 cursor-pointer items-center justify-center rounded border text-[10px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                        (mobile ? 'h-5.5 ' : 'h-5 ') +
                        (row.expanded
                          ? 'border-border/85 bg-background/90 text-muted-foreground hover:bg-accent hover:text-foreground'
                          : isCheaperHint()
                            ? 'border-emerald-200 bg-emerald-50/85 text-emerald-700 hover:bg-emerald-100/80'
                            : 'border-border/75 bg-background/70 text-muted-foreground hover:bg-accent hover:text-foreground')
                      }
                    >
                      {label()}
                    </ButtonPrimitive>
                  )
                }}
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
                  {/* 第 1 列：所需材料（浅缩进 + 引导线 + 勾选 + 展开箭头 + 数量 + 图标名称 + 复制 + 职业图标 + 固定右对齐切换胶囊） */}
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

                    <Show when={interactive()}>
                      {renderStockCheckbox()}
                    </Show>
                    {expandButton(false)}

                    <span
                      class="min-w-6 shrink-0 text-right text-xs font-medium tabular-nums text-muted-foreground"
                      title={row.totalDemand > row.branchQuantity ? `本支路需 ${row.branchQuantity}，全树合并共需 ${row.totalDemand}` : `需要 ${row.branchQuantity} 个`}
                    >
                      ×{row.branchQuantity}
                    </span>

                    <ItemNameLink
                      href={buildItemHref(row.itemId, props.scope)}
                      class={
                        'flex min-w-0 items-center gap-1.5 rounded-sm py-0.5 ' +
                        (interactive()
                          ? 'transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                          : '')
                      }
                    >
                      <ItemIcon
                        urls={resolveIconUrl(row.itemId)}
                        loading={iconLoading()}
                        class={row.expanded ? 'size-4.5 shrink-0 rounded-xs opacity-90' : 'size-5 shrink-0 rounded-xs'}
                      />
                      <span
                        class={
                          'truncate text-[13px] font-medium ' +
                          (isDisabled()
                            ? 'line-through text-muted-foreground'
                            : row.expanded
                              ? 'text-foreground/85'
                              : 'text-foreground')
                        }
                        title={itemName()}
                      >
                        {itemName()}
                      </span>
                    </ItemNameLink>
                    <Show when={interactive()}>
                      <CopyButton
                        text={itemName()}
                        resetKey={row.itemId}
                        size="xs"
                        tone="subtle"
                        label="复制名称"
                        ariaLabel={`复制 ${itemName()}`}
                      />
                    </Show>

                    {recipeControls(false)}
                    {renderSharedDemandBadge()}
                    {renderCraftStepBadge()}

                    <Show when={row.edge.isCycle}>
                      <span class="shrink-0 rounded border border-border bg-muted/60 px-1 py-0.5 text-[10px] text-muted-foreground" title="检测到循环依赖，已自动截断为直购">
                        环·直购
                      </span>
                    </Show>

                    <Show when={interactive()}>
                      {renderCraftModeToggle(false)}
                    </Show>
                  </div>

                  {/* 第 2–3 列：展开父行合并为轻量直购/自搓对比摘要（不重复放按钮）；收起/叶子行展示可点选 NQ / HQ 胶囊 */}
                  <Show
                    when={row.expanded && !isDisabled() && node()}
                    fallback={
                      <>
                        <QualityPriceCell
                          node={node()}
                          hq={false}
                          quantity={row.branchQuantity}
                          disabled={isDisabled()}
                        />
                        <QualityPriceCell
                          node={node()}
                          hq={true}
                          quantity={row.branchQuantity}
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

                {/* ── 移动端极简账单风树行（< 640px，0px 横向溢出、无复制按钮；可制作行第 1 行右端固定锚定 自搓▾/直购▸） ── */}
                <Show when={!forceWide()}>
                {(() => {
                  const isMobileCraftable = () => Boolean(row.canExpand && !isDisabled() && node())
                  return (
                    <div
                      data-mobile-tree-row={row.itemId}
                      data-mobile-craftable={isMobileCraftable() ? 'true' : 'false'}
                      class={
                        'relative pr-3 sm:hidden ' +
                        (isDisabled()
                          ? 'py-1.5 opacity-45'
                          : row.expanded
                            ? 'bg-muted/35 py-1.5'
                            : isCrystal()
                              ? 'py-1.5 opacity-80'
                              : 'py-1.5')
                      }
                      style={{ 'padding-left': `${12 + mobileIndentPx()}px` }}
                    >
                      <Show when={row.depth > 1}>
                        <For each={Array.from({ length: Math.min(row.depth - 1, 4) }, (_, i) => i)}>
                          {(lvl) => (
                            <span
                              class="pointer-events-none absolute top-0 bottom-0 w-px bg-border/70"
                              style={{ left: `${12 + lvl * 10 + 4}px` }}
                              aria-hidden="true"
                            />
                          )}
                        </For>
                      </Show>

                      <div class={'flex min-w-0 gap-2 ' + (isMobileCraftable() ? 'items-start' : 'items-center')}>
                        <Show when={interactive()}>
                          <span class={'inline-flex shrink-0 ' + (isMobileCraftable() ? 'mt-[3px]' : '')}>
                            {renderStockCheckbox()}
                          </span>
                        </Show>
                        <Show
                          when={!isDisabled()}
                          fallback={
                            <ItemNameLink
                              href={buildItemHref(row.itemId, props.scope)}
                              class="flex min-w-0 flex-1 items-center gap-1.5"
                            >
                              <ItemIcon urls={resolveIconUrl(row.itemId)} loading={iconLoading()} class="size-5 shrink-0 rounded-xs opacity-70" />
                              <span class="min-w-0 truncate text-[13px] font-medium text-muted-foreground line-through">
                                {itemName()}
                              </span>
                              <span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                                ×{row.branchQuantity}
                              </span>
                            </ItemNameLink>
                          }
                        >
                          <Show
                            when={row.canExpand && node()}
                            fallback={(() => {
                              // 非可制作纯叶子行：保持原有 49px 账单风两列结构不动
                              const nqCell = createMemo(() =>
                                buildQualityCellData(node(), false, props.includeNpcShop, includeTax(), row.branchQuantity, props.allowedWorldIds, dir(), fallbackRegion()),
                              )
                              const isScopeFiltered = () => Boolean(props.allowedWorldIds)
                              return (
                                <>
                                  <div class="min-w-0 flex-1">
                                    <div class="flex min-w-0 items-center gap-1.5">
                                      <ItemNameLink
                                        href={buildItemHref(row.itemId, props.scope)}
                                        class="flex min-w-0 items-center gap-1.5"
                                      >
                                        <ItemIcon urls={resolveIconUrl(row.itemId)} loading={iconLoading()} class="size-5.5 shrink-0 rounded-xs" />
                                        <span class="min-w-0 truncate text-[13px] leading-tight font-medium text-foreground">
                                          {itemName()}
                                        </span>
                                      </ItemNameLink>
                                      <span class="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
                                        ×{row.branchQuantity}
                                      </span>
                                      {renderSharedDemandBadge()}
                                    </div>
                                    <div class="mt-0.5 flex min-w-0 items-center gap-1.5 pl-7 text-[10px] leading-tight tabular-nums text-muted-foreground/80">
                                      <Show when={ready() || props.error}>
                                        <span title={velocity().title}>{velocity().label}</span>
                                      </Show>
                                      <Show when={row.edge.isCycle}>
                                        <span class="rounded border border-border bg-muted/60 px-1 py-px text-[9.5px] text-muted-foreground">
                                          环·直购
                                        </span>
                                      </Show>
                                    </div>
                                  </div>

                                  <Show
                                    when={node()?.canBeHq}
                                    fallback={
                                      <div class="flex shrink-0 flex-col items-end text-right tabular-nums">
                                        <Show
                                          when={ready() || nqCell()?.isNpc || props.error}
                                          fallback={
                                            <div class="space-y-1">
                                              <Skeleton class="ml-auto h-3.5 w-12" />
                                              <Skeleton class="ml-auto h-2.5 w-10" />
                                            </div>
                                          }
                                        >
                                          <Show
                                            when={nqCell()}
                                            fallback={
                                              <span class={isScopeFiltered() ? 'text-xs font-medium text-amber-700/85' : 'text-xs text-muted-foreground/60'}>
                                                {isScopeFiltered() ? '无货' : '—'}
                                              </span>
                                            }
                                          >
                                            {(entry) => (
                                              <>
                                                <span class="text-[13px] leading-tight font-semibold whitespace-nowrap text-foreground">
                                                  {formatGil(entry().price)}
                                                </span>
                                                <span class="mt-0.5 max-w-20 truncate text-[10px] leading-tight text-muted-foreground/80">
                                                  {entry().isNpc ? 'NPC' : (entry().worldName ?? entry().dcName ?? '')}
                                                </span>
                                              </>
                                            )}
                                          </Show>
                                        </Show>
                                      </div>
                                    }
                                  >
                                    <MobileLedgerQualitySwitch
                                      node={node()}
                                      quantity={row.branchQuantity}
                                      showWorldLine
                                      disabled={isDisabled()}
                                    />
                                  </Show>
                                </>
                              )
                            })()}
                          >
                            {(n) => {
                              // 所有可制作行统一两行结构：第 1 行右端固定坐标锚定「自搓 ▾ / 直购 ▸」，第 2 行专心承载成本/价格对比
                              const selectedJob = () => n().selectedRecipe?.recipe.job
                              const isScopeFiltered = () => Boolean(props.allowedWorldIds)
                              const activeBuyQuality = (): MarketQuality =>
                                n().quality === 'hq' && n().canBeHq ? 'hq' : 'nq'
                              const activeBuyCell = createMemo(() =>
                                buildQualityCellData(
                                  n(),
                                  activeBuyQuality() === 'hq',
                                  props.includeNpcShop,
                                  includeTax(),
                                  row.branchQuantity,
                                  props.allowedWorldIds,
                                  dir(),
                                  fallbackRegion(),
                                ),
                              )
                              const activeBuyWorldLabel = () => {
                                const d = activeBuyCell()
                                if (!d) return isScopeFiltered() ? '所选服无货' : ''
                                return d.isNpc ? 'NPC' : (d.worldName ?? d.dcName ?? '')
                              }
                              const cycleCrystalJob = (e: MouseEvent) => {
                                e.stopPropagation()
                                const list = n().evaluatedRecipes
                                if (list.length <= 1) return
                                const curId = n().selectedRecipe?.recipe.id
                                const idx = list.findIndex((r) => r.recipe.id === curId)
                                const next = list[(idx + 1) % list.length]!
                                props.onUpdateOverride?.(row.itemId, { recipeId: next.recipe.id })
                              }
                              return (
                                <div class="flex min-w-0 flex-1 flex-col gap-1">
                                  {/* 第 1 行：[22px 图标] 物品名 ×数量 + 右侧固定宽高位置「自搓 ▾ / 直购 ▸」胶囊（零位移） */}
                                  <div class="flex h-6 min-w-0 items-center justify-between gap-2">
                                    <div class="flex min-w-0 flex-1 items-center gap-1.5">
                                      <ItemNameLink
                                        href={buildItemHref(row.itemId, props.scope)}
                                        class="flex min-w-0 items-center gap-1.5"
                                      >
                                        <ItemIcon
                                          urls={resolveIconUrl(row.itemId)}
                                          loading={iconLoading()}
                                          class={'size-5.5 shrink-0 rounded-xs ' + (row.expanded ? 'opacity-90' : '')}
                                        />
                                        <span
                                          class={
                                            'min-w-0 truncate text-[13px] leading-tight font-medium ' +
                                            (row.expanded ? 'text-foreground/90' : 'text-foreground')
                                          }
                                        >
                                          {itemName()}
                                        </span>
                                      </ItemNameLink>
                                      <span class="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
                                        ×{row.branchQuantity}
                                      </span>
                                      {renderSharedDemandBadge()}
                                    </div>

                                    <ButtonPrimitive
                                      type="button"
                                      data-craft-mode-toggle={row.itemId}
                                      data-mobile-mode-toggle={row.itemId}
                                      data-mode-action={row.expanded ? 'collapse-buy' : 'expand-craft'}
                                      data-craft-cheaper={!row.expanded && showExpandCraftHint() ? 'true' : 'false'}
                                      aria-expanded={row.expanded}
                                      aria-label={row.expanded ? `收起直购 ${itemName()}` : `展开自搓 ${itemName()}`}
                                      onClick={(e: MouseEvent) => {
                                        e.stopPropagation()
                                        handleToggleNodeCraft(n())
                                      }}
                                      class={
                                        'inline-flex h-6 w-[3.75rem] shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                                        (row.expanded
                                          ? 'border-emerald-200/90 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/80'
                                          : showExpandCraftHint()
                                            ? 'border-emerald-200/80 bg-emerald-50/45 text-emerald-700 hover:bg-emerald-50'
                                            : 'border-border/80 bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground')
                                      }
                                    >
                                      <span>{row.expanded ? '自搓' : '直购'}</span>
                                      <span aria-hidden="true">{row.expanded ? '▾' : '▸'}</span>
                                    </ButtonPrimitive>
                                  </div>

                                  {/* 第 2 行：展开态放自搓成本对比与职业循环；收起态左侧放日销·服名，右侧放 [NQ|HQ] 或纯 NQ 单价 */}
                                  <Show
                                    when={row.expanded}
                                    fallback={
                                      <div class="flex min-w-0 items-center justify-between gap-2 text-[10.5px] leading-tight tabular-nums">
                                        <div class="flex min-w-0 flex-1 items-center gap-1 text-muted-foreground/80">
                                          <Show when={ready() || props.error}>
                                            <Show when={velocity().label !== '-'}>
                                              <span class="shrink-0" title={velocity().title}>
                                                {velocity().label}
                                              </span>
                                            </Show>
                                            <Show when={velocity().label !== '-' && activeBuyWorldLabel()}>
                                              <span class="shrink-0" aria-hidden="true">·</span>
                                            </Show>
                                            <Show when={activeBuyWorldLabel()}>
                                              <span
                                                class={
                                                  'truncate ' +
                                                  (!activeBuyCell() && isScopeFiltered() ? 'text-amber-700/85' : '')
                                                }
                                              >
                                                {activeBuyWorldLabel()}
                                              </span>
                                            </Show>
                                          </Show>
                                        </div>

                                        <Show
                                          when={n().canBeHq}
                                          fallback={
                                            <Show
                                              when={ready() || activeBuyCell()?.isNpc || props.error}
                                              fallback={<Skeleton class="h-3.5 w-14" />}
                                            >
                                              <Show
                                                when={activeBuyCell()}
                                                fallback={
                                                  <span class={isScopeFiltered() ? 'shrink-0 text-xs font-medium text-amber-700/85' : 'shrink-0 text-xs text-muted-foreground/60'}>
                                                    {isScopeFiltered() ? '无货' : '—'}
                                                  </span>
                                                }
                                              >
                                                {(entry) => (
                                                  <span class="shrink-0 text-right text-[13px] leading-tight font-semibold whitespace-nowrap text-foreground">
                                                    {formatGil(entry().price)}
                                                  </span>
                                                )}
                                              </Show>
                                            </Show>
                                          }
                                        >
                                          <MobileLedgerQualitySwitch
                                            node={n()}
                                            quantity={row.branchQuantity}
                                            disabled={isDisabled()}
                                          />
                                        </Show>
                                      </div>
                                    }
                                  >
                                    <div class="flex min-w-0 items-center gap-1.5 text-[11px] leading-tight tabular-nums">
                                      <Show
                                        when={ready()}
                                        fallback={<Skeleton class="h-3 w-20" />}
                                      >
                                        <Show when={craftTotal() !== null}>
                                          <span
                                            class={
                                              'shrink-0 font-medium ' +
                                              ((totalSavings() ?? 0) >= 1 ? 'text-emerald-700' : 'text-foreground/80')
                                            }
                                          >
                                            自搓 {formatGil(craftTotal()!)}
                                            <Show when={n().craftMissingCount > 0}>+</Show>
                                          </span>
                                        </Show>
                                        <Show when={buyTotal() !== null}>
                                          <span class="truncate text-muted-foreground/65 line-through">
                                            直购 {formatGil(buyTotal()!)}
                                          </span>
                                        </Show>
                                      </Show>
                                      {renderCraftStepBadge()}
                                      <Show when={n().multiRecipeKind === 'crystal-only' && n().evaluatedRecipes.length > 1 && selectedJob() !== undefined}>
                                        <ButtonPrimitive
                                          type="button"
                                          data-mobile-job-cycle={row.itemId}
                                          onClick={cycleCrystalJob}
                                          aria-label={`切换制作职业（当前：${getCraftJobName(selectedJob()!)}，共 ${n().evaluatedRecipes.length} 职业）`}
                                          title={`当前 ${getCraftJobName(selectedJob()!)}，点击切换其他职业`}
                                          class="inline-flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded bg-background ring-1 ring-border/80 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        >
                                          <ItemIcon urls={getIconUrl(getCraftJobIconId(selectedJob()!))} class="size-3.5 rounded-[2px]" />
                                        </ButtonPrimitive>
                                      </Show>
                                      <Show when={n().multiRecipeKind === 'multi-material'}>
                                        <MultiRecipePicker
                                          node={n()}
                                          ready={ready()}
                                          isMobile
                                          onSelectRecipe={(rid) => props.onUpdateOverride?.(row.itemId, { recipeId: rid })}
                                        />
                                      </Show>
                                    </div>
                                  </Show>
                                </div>
                              )
                            }}
                          </Show>
                        </Show>
                      </div>
                    </div>
                  )
                })()}
                </Show>
              </li>
            )
          }}
        </For>
      </ul>

      {/* 余料轻提示 */}
      <Show when={props.result.surplusItems.length > 0}>
        <div class="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/60 px-3 pt-2 text-[11px] text-muted-foreground sm:mt-2.5 sm:px-0">
          <span>整批余料：</span>
          <For each={props.result.surplusItems}>
            {(s) => (
              <span class="inline-flex items-center gap-1 rounded bg-muted/70 px-1.5 py-0.5 tabular-nums">
                <span>{resolveName(s.itemId)}</span>
                <span class="font-medium text-foreground">余 ×{s.surplus}</span>
              </span>
            )}
          </For>
        </div>
      </Show>
    </div>
  )

  // 渲染：采购清单（compactSide=true 为宽屏右列紧凑双行卡片适配；false 为单列全宽表格+移动端边到边账单风）
  const renderShoppingList = (compactSide: boolean) => (
    <div
      data-shopping-group-mode={groupByWorld() ? 'world' : 'category'}
      class={compactSide ? 'min-w-0 space-y-2.5' : 'min-w-0 space-y-0 sm:space-y-2.5'}
    >
      <div
        class={
          compactSide
            ? 'flex flex-wrap items-center justify-between gap-1.5 text-xs'
            : 'flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-muted/15 px-3 py-2 text-xs sm:rounded-lg sm:border sm:border-border/70 sm:bg-muted/25 sm:px-2.5'
        }
      >
        <Show when={!compactSide}>
          <div class="hidden flex-wrap items-center gap-2 tabular-nums sm:flex">
            <span class="font-medium text-foreground">
              实购合计约 {formatGil(props.result.batchTotalCost)}
              <Show when={props.result.batchMissingCount > 0}>+</Show> Gil
            </span>
            <Show when={isMultiYield()}>
              <span
                data-shopping-batch-note
                class="text-[11px] text-muted-foreground"
              >
                {props.result.rootCrafts} 批产×{props.result.rootProduced} · 约 {formatGil(props.result.batchPerUnitCost)}
                <Show when={props.result.batchMissingCount > 0}>+</Show>/件
              </span>
            </Show>
            <Show when={includeTax()}>
              <span class="text-[11px] text-muted-foreground">含 5% 买家税</span>
            </Show>
            <span class="text-[11px] text-muted-foreground">
              共 {props.result.shoppingList.length} 项去重叶子材料
            </span>
          </div>
        </Show>

        <div class={compactSide ? 'flex w-full flex-wrap items-center justify-between gap-1.5' : 'flex w-full flex-wrap items-center justify-between gap-1.5 sm:w-auto sm:justify-end'}>
          <Show when={compactSide}>
            <div class="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
              <span>采购清单</span>
              <span class="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-muted px-1.5 text-[10px] leading-none font-medium tabular-nums text-muted-foreground">
                {props.result.shoppingList.length}
              </span>
              <Show when={interactive() && isMultiYield()}>
                <span
                  data-shopping-batch-note
                  class="text-[11px] font-normal tabular-nums text-muted-foreground"
                >
                  {props.result.rootCrafts} 批产×{props.result.rootProduced} · {formatGil(props.result.batchTotalCost)}
                  <Show when={props.result.batchMissingCount > 0}>+</Show>
                </span>
              </Show>
            </div>
          </Show>
          <Show
            when={interactive()}
            fallback={
              <span class="text-[11px] font-medium tabular-nums text-muted-foreground">
                <Show when={isMultiYield()}>
                  {props.result.rootCrafts} 批产×{props.result.rootProduced} ·{' '}
                </Show>
                合计 {formatGil(props.result.batchTotalCost)}
                <Show when={props.result.batchMissingCount > 0}>+</Show> Gil
                <Show when={includeTax()}> · 含5%税</Show>
              </span>
            }
          >
            <div class="flex items-center gap-1.5">
              <div class="inline-flex rounded-md bg-muted p-0.5 text-[11px]" role="group" aria-label="采购清单分组方式">
                <ButtonPrimitive
                  type="button"
                  data-shopping-mode-btn="world"
                  aria-pressed={groupByWorld()}
                  onClick={() => setGroupByWorld(true)}
                  class={
                    'h-6 cursor-pointer rounded px-2 font-medium transition-colors ' +
                    (groupByWorld() ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground')
                  }
                >
                  按服务器
                </ButtonPrimitive>
                <ButtonPrimitive
                  type="button"
                  data-shopping-mode-btn="category"
                  aria-pressed={!groupByWorld()}
                  onClick={() => setGroupByWorld(false)}
                  class={
                    'h-6 cursor-pointer rounded px-2 font-medium transition-colors ' +
                    (!groupByWorld() ? 'bg-background text-foreground shadow-2xs' : 'text-muted-foreground hover:text-foreground')
                  }
                >
                  按类别
                </ButtonPrimitive>
              </div>

              <ButtonPrimitive
                type="button"
                disabled={props.result.shoppingList.length === 0}
                onClick={handleCopyShoppingList}
                class="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Show
                  when={copiedAll()}
                  fallback={
                    <>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true">
                        <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                        <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                      </svg>
                      <span>{groupByWorld() ? '按服复制' : '复制清单'}</span>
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
          </Show>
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
        <div class={compactSide ? 'space-y-2.5' : 'space-y-0 sm:space-y-3'}>
          <For each={groupedShopping()}>
            {(group) => (
              <div
                data-shopping-group={group.key}
                class={compactSide ? 'overflow-hidden rounded-lg border border-border/80 bg-background' : 'overflow-hidden border-b border-border/70 bg-background last:border-b-0 sm:rounded-lg sm:border sm:border-border/80 sm:last:border-b'}
              >
                <div class="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-1.5 text-xs">
                  <div class="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                    <Show when={group.dcName}>
                      <DcBadge dcName={group.dcName!} class="size-4 text-[10px]" />
                    </Show>
                    <span class="truncate">{group.label}</span>
                    <span class="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground">
                      {group.items.length} 项
                    </span>
                  </div>
                  <span class="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
                    小计 {formatGil(group.subtotal)} Gil
                  </span>
                </div>

                <Show
                  when={compactSide}
                  fallback={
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
                          const itemName = () => resolveName(item.itemId)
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
                                  <Show when={interactive()}>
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
                                  </Show>

                                  <span class="min-w-6 shrink-0 text-right text-xs font-medium tabular-nums text-muted-foreground">
                                    ×{item.quantity}
                                  </span>

                                  <ItemNameLink
                                    href={buildItemHref(item.itemId, props.scope)}
                                    class="flex min-w-0 items-center gap-1.5 rounded-sm py-0.5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    <ItemIcon urls={resolveIconUrl(item.itemId)} loading={iconLoading()} class="size-5 shrink-0 rounded-xs" />
                                    <span class={'truncate text-[13px] font-medium ' + (bought() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                                      {itemName()}
                                    </span>
                                  </ItemNameLink>
                                  <Show when={interactive()}>
                                    <CopyButton
                                      text={itemName()}
                                      resetKey={item.itemId}
                                      size="xs"
                                      tone="subtle"
                                      label="复制名称"
                                      ariaLabel={`复制 ${itemName()}`}
                                    />
                                  </Show>
                                </div>

                                <QualityPriceCell node={node()} hq={false} quantity={item.quantity} />
                                <QualityPriceCell node={node()} hq={true} quantity={item.quantity} />

                                <span
                                  class="pl-1 text-right text-[13px] font-medium whitespace-nowrap tabular-nums text-foreground"
                                  title={
                                    item.unitPrice !== null && item.totalPrice !== null
                                      ? (includeTax() && item.buySource === 'market' && (item.taxAmount ?? 0) > 0
                                          ? `${formatGil(item.unitPrice)} × ${item.quantity} + 税 ${formatGil(item.taxAmount!)} = ${formatGil(item.totalPrice)} Gil`
                                          : item.quantity > 1
                                            ? `${formatGil(item.unitPrice)} × ${item.quantity}`
                                            : undefined)
                                      : undefined
                                  }
                                >
                                  {item.totalPrice !== null ? formatGil(item.totalPrice) : '缺货'}
                                </span>
                              </div>

                              {/* 移动端采购行（边到边账单风：左勾选+图标+名称×数+小计·服名，右单价/NQ|HQ双格+小复制图标） */}
                              <Show when={!forceWide()}>
                                <div class={'flex min-w-0 items-center gap-2 px-3 py-2 sm:hidden ' + (bought() ? 'opacity-45' : '')}>
                                  <Show when={interactive()}>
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
                                  </Show>

                                  <div class="min-w-0 flex-1">
                                    <div class="flex min-w-0 items-center gap-1.5">
                                      <ItemNameLink
                                        href={buildItemHref(item.itemId, props.scope)}
                                        class="flex min-w-0 items-center gap-1.5"
                                      >
                                        <ItemIcon urls={resolveIconUrl(item.itemId)} loading={iconLoading()} class="size-5.5 shrink-0 rounded-xs" />
                                        <span class={'min-w-0 truncate text-[13px] leading-tight font-medium ' + (bought() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                                          {itemName()}
                                        </span>
                                      </ItemNameLink>
                                      <span class="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
                                        ×{item.quantity}
                                      </span>
                                    </div>
                                    <div class="mt-0.5 flex min-w-0 items-center gap-1 pl-7 text-[11px] leading-tight tabular-nums text-muted-foreground">
                                      <span class="shrink-0">
                                        小计 {item.totalPrice !== null ? formatGil(item.totalPrice) : '缺货'}
                                      </span>
                                      {(() => {
                                        const worldLabel = item.buySource === 'npc'
                                          ? 'NPC'
                                          : (item.worldId != null ? dir().worldName(item.worldId) : null)
                                        return worldLabel ? (
                                          <span class="truncate text-muted-foreground/80">· {worldLabel}</span>
                                        ) : null
                                      })()}
                                    </div>
                                  </div>

                                  <div class="flex shrink-0 items-center gap-1">
                                    <Show
                                      when={node()?.canBeHq}
                                      fallback={
                                        <span class="text-right text-[13px] font-semibold whitespace-nowrap tabular-nums text-foreground">
                                          {item.unitPrice !== null ? formatGil(item.unitPrice) : '缺货'}
                                        </span>
                                      }
                                    >
                                      <MobileLedgerQualitySwitch
                                        node={node()}
                                        quantity={item.quantity}
                                      />
                                    </Show>
                                    <Show when={interactive()}>
                                      <CopyButton
                                        text={itemName()}
                                        resetKey={item.itemId}
                                        size="xs"
                                        tone="subtle"
                                        label="复制名称"
                                        ariaLabel={`复制 ${itemName()}`}
                                      />
                                    </Show>
                                  </div>
                                </div>
                              </Show>
                            </li>
                          )
                        }}
                      </For>
                    </ul>
                  }
                >
                  {/* 宽屏右侧栏专属紧凑双行采购列表（~420–450px 零挤压、全名可见、NQ/HQ 可点选联动） */}
                  <ul class="divide-y divide-border/45">
                    <For each={group.items}>
                      {(item) => {
                        const bought = () => checkedShopping().has(item.itemId)
                        const node = () => props.result.nodes.get(item.itemId)
                        const itemName = () => resolveName(item.itemId)
                        return (
                          <li
                            data-shopping-row={item.itemId}
                            class={
                              'flex min-w-0 flex-col gap-1 px-2.5 py-1.5 ' +
                              (interactive() ? 'transition-colors hover:bg-accent/40 ' : '') +
                              (bought() ? 'opacity-45' : '')
                            }
                          >
                            <div class="flex min-w-0 items-center gap-1.5">
                              <Show when={interactive()}>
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
                              </Show>

                              <span class="min-w-5 shrink-0 text-right text-[11px] font-medium tabular-nums text-muted-foreground">
                                ×{item.quantity}
                              </span>

                              <ItemNameLink
                                href={buildItemHref(item.itemId, props.scope)}
                                class={
                                  'flex min-w-0 flex-1 items-center gap-1.5 rounded-sm ' +
                                  (interactive()
                                    ? 'hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                                    : '')
                                }
                              >
                                <ItemIcon urls={resolveIconUrl(item.itemId)} loading={iconLoading()} class="size-4.5 shrink-0 rounded-xs" />
                                <span
                                  class={'min-w-0 flex-1 truncate text-xs font-medium ' + (bought() ? 'line-through text-muted-foreground' : 'text-foreground')}
                                  title={itemName()}
                                >
                                  {itemName()}
                                </span>
                              </ItemNameLink>
                              <Show when={interactive()}>
                                <CopyButton
                                  text={itemName()}
                                  resetKey={item.itemId}
                                  size="xs"
                                  tone="subtle"
                                  label="复制名称"
                                  ariaLabel={`复制 ${itemName()}`}
                                />
                              </Show>
                              <span
                                class="shrink-0 text-right text-xs font-semibold tabular-nums text-foreground"
                                title={
                                  item.unitPrice !== null && item.totalPrice !== null
                                    ? (includeTax() && item.buySource === 'market' && (item.taxAmount ?? 0) > 0
                                        ? `${formatGil(item.unitPrice)} × ${item.quantity} + 税 ${formatGil(item.taxAmount!)} = ${formatGil(item.totalPrice)} Gil`
                                        : item.quantity > 1
                                          ? `${formatGil(item.unitPrice)} × ${item.quantity}`
                                          : undefined)
                                    : undefined
                                }
                              >
                                {item.totalPrice !== null ? formatGil(item.totalPrice) : '缺货'}
                              </span>
                            </div>

                            <div class={'flex flex-wrap items-center gap-1 ' + (interactive() ? 'pl-6' : 'pl-6.5')}>
                              <QualityPriceCell node={node()} hq={false} quantity={item.quantity} mobile />
                              <Show when={node()?.canBeHq}>
                                <QualityPriceCell node={node()} hq={true} quantity={item.quantity} mobile />
                              </Show>
                            </div>
                          </li>
                        )
                      }}
                    </For>
                  </ul>
                </Show>
              </div>
            )}
          </For>
        </div>

        <Show when={includeTax() && props.result.shoppingList.length > 0}>
          <div
            data-shopping-tax-note
            class={
              'flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-muted-foreground ' +
              (compactSide ? 'px-1' : 'px-3 pt-2 sm:px-1 sm:pt-0')
            }
          >
            <span>板子买入已计入 5% 买家税（NPC 免税）</span>
            <Show when={props.result.batchTaxTotal > 0}>
              <span>税额约 {formatGil(props.result.batchTaxTotal)} Gil</span>
            </Show>
          </div>
        </Show>
      </Show>
    </div>
  )

  const showCollapseAll = () =>
    (isWideDesktop() || narrowTab() === 'tree') && hasCraftableChildren()

  const hasAnyActionBtn = () =>
    hasAnyHqCandidate() || hasAnyHqBuyLeaf() || showCollapseAll() || props.hasNodeOverrides

  const renderPrefControls = () => (
    <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="计价口径偏好">
      <Show when={props.isMultiWorldScope && props.purchaseScope && props.onPurchaseScopeChange && props.computeCrossWorldAnalysis}>
        <PurchaseScopePicker
          scope={props.purchaseScope!}
          baseScopeLabel={props.baseScopeLabel ?? ''}
          candidateWorldCount={props.candidateWorldCount ?? 0}
          ready={ready()}
          isMobile={isMobile()}
          includeTax={includeTax()}
          usedWorldCount={props.fullScopeUsedWorldCount ?? 0}
          rootProduced={props.result.rootProduced}
          rootCrafts={props.result.rootCrafts}
          computeAnalysis={props.computeCrossWorldAnalysis!}
          onSelect={props.onPurchaseScopeChange!}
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

      <Checkbox
        checked={includeTax()}
        onChange={props.onIncludeTaxChange}
        data-pref-tax
        title="板子买入计入 5% 买家税，NPC 商店免税"
        class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground transition-colors select-none hover:bg-accent/60 hover:text-foreground focus-within:ring-2 focus-within:ring-ring data-[checked]:text-foreground"
      >
        <Checkbox.Input aria-label="计入 5% 买家税" />
        <Checkbox.Control
          class={
            'flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border transition-colors ' +
            (includeTax()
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
        <Checkbox.Label class="cursor-pointer whitespace-nowrap">含 5% 税</Checkbox.Label>
      </Checkbox>
    </div>
  )

  const renderActionButtons = () => (
    <Show when={hasAnyActionBtn()}>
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

        <Show when={showCollapseAll()}>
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
            title="仅恢复节点的自动最优展开、默认配方与品质，不改变水晶、NPC价、含税和采购范围"
            class="inline-flex h-7 cursor-pointer items-center rounded-md border border-border/70 bg-muted/40 px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            按最优恢复
          </ButtonPrimitive>
        </Show>
      </div>
    </Show>
  )

  return (
    <>
      {/* 移动端（< sm）精简双行控制头：第 1 行单颗职业胶囊 + 元信息，第 2 行严格单行口径 + ⋯ 菜单 */}
      <Show when={interactive() && isMobile()}>
        <header
          data-mobile-crafting-header
          class="flex flex-col gap-1.5 border-b border-border/70 bg-muted/15 px-3 py-2 sm:hidden"
        >
          <div class="flex min-w-0 items-center justify-between gap-2">
            <MobileRootJobPill
              root={root()}
              ready={ready()}
              onSelectRecipe={(recipeId) => props.onUpdateOverride?.(props.itemId, { recipeId })}
            />
            <Show when={activeRootRecipe()}>
              {(recipe) => (
                <a
                  href={buildDbAnchorHref(props.itemId, `recipe-${recipe().id}`)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="在 IceXIV DB 中查看该配方"
                  data-mobile-recipe-meta
                  class="min-w-0 truncate text-right text-[11px] tabular-nums text-muted-foreground hover:text-foreground"
                >
                  <Show when={recipe().level > 0}>
                    <span>
                      Lv.{recipe().level}{recipe().stars ? '★'.repeat(recipe().stars!) : ''}
                    </span>
                    <span class="mx-1">·</span>
                  </Show>
                  <span>产 ×{recipe().yield}</span>
                  <Show when={props.result.craftingSteps.length > 1}>
                    <span data-crafting-step-total> · {props.result.craftingSteps.length} 步</span>
                  </Show>
                </a>
              )}
            </Show>
          </div>

          <div
            data-mobile-toolbar-row
            class="flex min-w-0 flex-nowrap items-center gap-1"
            role="group"
            aria-label="计价口径与更多操作"
          >
            <Show when={props.isMultiWorldScope && props.purchaseScope && props.onPurchaseScopeChange && props.computeCrossWorldAnalysis}>
              <PurchaseScopePicker
                scope={props.purchaseScope!}
                baseScopeLabel={props.baseScopeLabel ?? ''}
                candidateWorldCount={props.candidateWorldCount ?? 0}
                ready={ready()}
                isMobile
                includeTax={includeTax()}
                usedWorldCount={props.fullScopeUsedWorldCount ?? 0}
                rootProduced={props.result.rootProduced}
                rootCrafts={props.result.rootCrafts}
                computeAnalysis={props.computeCrossWorldAnalysis!}
                onSelect={props.onPurchaseScopeChange!}
              />
            </Show>

            <Checkbox
              checked={props.includeCrystals}
              onChange={props.onIncludeCrystalsChange}
              data-pref-crystals
              class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-[11px] font-medium text-muted-foreground transition-colors select-none hover:bg-accent/60 hover:text-foreground focus-within:ring-2 focus-within:ring-ring data-[checked]:text-foreground"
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
              class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-[11px] font-medium text-muted-foreground transition-colors select-none hover:bg-accent/60 hover:text-foreground focus-within:ring-2 focus-within:ring-ring data-[checked]:text-foreground"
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
              <Checkbox.Label class="cursor-pointer whitespace-nowrap">NPC</Checkbox.Label>
            </Checkbox>

            <Checkbox
              checked={includeTax()}
              onChange={props.onIncludeTaxChange}
              data-pref-tax
              title="板子买入计入 5% 买家税，NPC 商店免税"
              class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-[11px] font-medium text-muted-foreground transition-colors select-none hover:bg-accent/60 hover:text-foreground focus-within:ring-2 focus-within:ring-ring data-[checked]:text-foreground"
            >
              <Checkbox.Input aria-label="计入 5% 买家税" />
              <Checkbox.Control
                class={
                  'flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border transition-colors ' +
                  (includeTax()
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
              <Checkbox.Label class="cursor-pointer whitespace-nowrap">含税</Checkbox.Label>
            </Checkbox>

            <MobileOverflowMenu
              hasCraftableChildren={hasCraftableChildren()}
              hasExpandedRows={hasExpandedRows()}
              hasAnyHqCandidate={hasAnyHqCandidate()}
              hasAnyHqBuyLeaf={hasAnyHqBuyLeaf()}
              hasNodeOverrides={Boolean(props.hasNodeOverrides)}
              onCollapseAll={handleCollapseAll}
              onToggleBulkQuality={() => handleBulkQuality(hasAnyHqBuyLeaf() ? 'nq' : 'hq')}
              onResetNodeOverrides={() => props.onResetNodeOverrides?.()}
            />
          </div>
        </header>
      </Show>

      {/* 桌面端（>= sm）统一紧凑卡片顶栏：网页端 100% 保持原样零回归；静态截图由外层卡片头承担 */}
      <Show when={interactive() && !isMobile()}>
        <header
          data-crafting-header
          class="hidden grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 border-b border-border/70 bg-muted/20 px-3.5 py-2 sm:grid sm:px-5 lg:flex lg:flex-nowrap lg:items-center lg:gap-2.5 lg:py-2.5"
        >
        <div class="col-span-2 flex items-center lg:shrink-0">
          <RootRecipeJobSelector
            root={root()}
            ready={ready()}
            isMobile={isMobile()}
            onSelectRecipe={(recipeId) => props.onUpdateOverride?.(props.itemId, { recipeId })}
          />
        </div>

        <Show when={activeRootRecipe()}>
          {(recipe) => (
            <>
              <span class="hidden h-4 w-px shrink-0 bg-border/80 lg:inline-block" aria-hidden="true" />
              <div
                data-crafting-recipe-meta
                title={`${getCraftJobName(recipe().job)}${recipe().level > 0 ? ` Lv.${recipe().level}${recipe().stars ? '★'.repeat(recipe().stars!) : ''}` : ''} · 产 ×${recipe().yield}${props.result.craftingSteps.length > 1 ? ` · 共 ${props.result.craftingSteps.length} 步制作` : ''}`}
                class="flex min-w-0 items-center gap-x-1.5 text-xs whitespace-nowrap lg:mr-auto"
              >
                <a
                  href={buildDbAnchorHref(props.itemId, `recipe-${recipe().id}`)}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="在 IceXIV DB 中查看该配方"
                  class="inline-flex min-w-0 items-center gap-1 font-medium text-foreground transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span class="truncate">{getCraftJobName(recipe().job)}</span>
                  <Show when={recipe().level > 0}>
                    <span class="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground">
                      Lv.{recipe().level}{recipe().stars ? '★'.repeat(recipe().stars!) : ''}
                    </span>
                  </Show>
                </a>
                <span class="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  · 产 ×{recipe().yield}
                </span>
                <Show when={props.result.craftingSteps.length > 1}>
                  <span
                    data-crafting-step-total
                    class="hidden shrink-0 text-[11px] tabular-nums text-muted-foreground sm:inline"
                  >
                    · 共 {props.result.craftingSteps.length} 步
                  </span>
                </Show>
              </div>
            </>
          )}
        </Show>

        <div
          data-crafting-cost-summary
          class="flex shrink-0 items-center justify-end gap-1.5 text-xs tabular-nums sm:gap-2"
        >
          <Show
            when={ready()}
            fallback={<Skeleton class="h-4 w-28 sm:w-36" />}
          >
            {(() => {
              const summaryTitle = () => {
                const prefix = props.hasNodeOverrides ? '当前方案' : '最优自搓'
                const plus = props.result.batchMissingCount > 0 ? '+' : ''
                const taxSuffix = includeTax()
                  ? `（含 5% 买家税${props.result.batchTaxTotal > 0 ? `约 ${formatGil(props.result.batchTaxTotal)} Gil` : ''}，NPC 免税）`
                  : ''
                const parts: string[] = isMultiYield()
                  ? [
                      `${prefix}单件约 ${formatGil(props.result.batchPerUnitCost)}${plus} Gil${taxSuffix}`,
                      `${props.result.rootCrafts} 批产 ${props.result.rootProduced} 件实购合计 ${formatGil(props.result.batchTotalCost)}${plus} Gil`,
                    ]
                  : [`${prefix}约 ${formatGil(props.result.batchTotalCost)}${plus} Gil${taxSuffix}`]
                const surplusNote = intermediateSurplusHint()
                if (surplusNote) parts.push(surplusNote)
                return parts.join(' · ')
              }
              return (
                <>
                  <span
                    class="whitespace-nowrap font-medium text-foreground"
                    data-crafting-batch-total
                    title={summaryTitle()}
                  >
                    <span class="font-normal text-muted-foreground">
                      <span class="hidden sm:inline">{props.hasNodeOverrides ? '当前方案' : '最优自搓'}</span>
                      约{' '}
                    </span>
                    {formatGil(displaySummaryCost())}
                    <Show when={props.result.batchMissingCount > 0}>+</Show>
                    <span class="ml-0.5 font-normal text-muted-foreground">
                      {isMultiYield() ? 'Gil/件' : 'Gil'}
                    </span>
                    <Show when={includeTax()}>
                      <span
                        data-crafting-tax-note
                        class="ml-1 text-[10px] font-normal text-muted-foreground"
                      >
                        含5%税
                      </span>
                    </Show>
                  </span>
                  <Show when={isMultiYield()}>
                    <span
                      data-crafting-batch-subtotal
                      title={`${props.result.rootCrafts} 批产 ${props.result.rootProduced} 件实购合计约 ${formatGil(props.result.batchTotalCost)}${props.result.batchMissingCount > 0 ? '+' : ''} Gil`}
                      class="hidden whitespace-nowrap text-[11px] font-normal text-muted-foreground md:inline"
                    >
                      整批 {formatGil(props.result.batchTotalCost)}
                      <Show when={props.result.batchMissingCount > 0}>+</Show>
                    </span>
                  </Show>
                </>
              )
            })()}

            <Show when={rootComparison()}>
              {(cmp) => {
                const qSuffix = () => (root().canBeHq ? ` ${root().quality.toUpperCase()} ` : '')
                return (
                  <>
                    <Show when={cmp().kind === 'craft-cheaper'}>
                      {(() => {
                        const c = () => cmp() as {
                          diffPerUnit: number
                          diffBatch: number
                          craftBatch: number
                          buyBatch: number
                          produced: number
                          pct: number
                        }
                        const pctText = () => `${c().pct.toFixed(1)}%`
                        const diffVal = () => (isMultiYield() ? c().diffPerUnit : c().diffBatch)
                        const unitSuffix = () => (isMultiYield() ? '/件' : '')
                        const tip = () => {
                          const base = isMultiYield()
                            ? `单件较直购${qSuffix()}省 ${formatGil(c().diffPerUnit)} Gil (${pctText()}) · 整批(×${c().produced}) ${formatGil(c().craftBatch)} vs 直购 ${formatGil(c().buyBatch)} 省 ${formatGil(c().diffBatch)} Gil`
                            : `较直购${qSuffix()}省 ${formatGil(c().diffBatch)} Gil (${pctText()})`
                          const surplusNote = intermediateSurplusHint()
                          return surplusNote ? `${base} · ${surplusNote}` : base
                        }
                        return (
                          <span
                            title={tip()}
                            class="inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-1.5 text-[11px] font-medium text-emerald-700"
                          >
                            <span class="hidden sm:inline">
                              <Show
                                when={!isMultiYield() || Math.round(diffVal()) >= 1}
                                fallback={`较直购${qSuffix()}整批省 ${formatGil(c().diffBatch)} (${pctText()})`}
                              >
                                较直购{qSuffix()}省 {formatGil(diffVal())}{unitSuffix()} ({pctText()})
                              </Show>
                            </span>
                            <span class="sm:hidden">
                              省 {c().pct >= 1 ? pctText() : formatGil(diffVal())}
                            </span>
                          </span>
                        )
                      })()}
                    </Show>
                    <Show when={cmp().kind === 'buy-cheaper'}>
                      {(() => {
                        const c = () => cmp() as {
                          diffPerUnit: number
                          diffBatch: number
                          craftBatch: number
                          buyBatch: number
                          produced: number
                        }
                        const diffVal = () => (isMultiYield() ? -c().diffPerUnit : -c().diffBatch)
                        const unitSuffix = () => (isMultiYield() ? '/件' : '')
                        const tip = () => {
                          const base = isMultiYield()
                            ? `单件较直购${qSuffix()}贵 ${formatGil(-c().diffPerUnit)} Gil · 整批(×${c().produced}) ${formatGil(c().craftBatch)} vs 直购 ${formatGil(c().buyBatch)} 贵 ${formatGil(-c().diffBatch)} Gil · 建议直购`
                            : `较直购${qSuffix()}贵 ${formatGil(-c().diffBatch)} Gil · 建议直购`
                          const surplusNote = intermediateSurplusHint()
                          return surplusNote ? `${base} · ${surplusNote}` : base
                        }
                        return (
                          <span
                            title={tip()}
                            class="inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-md border border-border bg-background px-1.5 text-[11px] text-muted-foreground"
                          >
                            <span class="hidden sm:inline">
                              <Show
                                when={!isMultiYield() || Math.round(diffVal()) >= 1}
                                fallback={`较直购${qSuffix()}整批贵 ${formatGil(-c().diffBatch)} · 建议直购`}
                              >
                                较直购{qSuffix()}贵 {formatGil(diffVal())}{unitSuffix()} · 建议直购
                              </Show>
                            </span>
                            <span class="sm:hidden">建议直购</span>
                          </span>
                        )
                      })()}
                    </Show>
                    <Show when={cmp().kind === 'equal'}>
                      <span
                        title={`与直购${qSuffix()}持平`}
                        class="inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-md border border-border bg-background px-1.5 text-[11px] text-muted-foreground"
                      >
                        与直购持平
                      </span>
                    </Show>
                    <Show when={cmp().kind === 'incomplete'}>
                      <span class="inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-md border border-amber-200/90 bg-amber-50/85 px-1.5 text-[11px] font-medium text-amber-800">
                        含 {(cmp() as { missing: number }).missing} 项{props.allowedWorldIds ? '无货' : '缺货'}
                      </span>
                    </Show>
                    <Show when={cmp().kind === 'no-buy'}>
                      <span
                        title="板子暂无直购报价"
                        class="shrink-0 whitespace-nowrap text-[11px] text-muted-foreground"
                      >
                        <span class="hidden sm:inline">板子暂无直购报价</span>
                        <span class="sm:hidden">无直购价</span>
                      </span>
                    </Show>
                  </>
                )
              }}
            </Show>
          </Show>
        </div>
        </header>
      </Show>

      <section class="flex min-w-0 flex-col gap-0 px-0 pt-0 pb-2 sm:gap-2.5 sm:px-5 sm:pt-3 sm:pb-4" aria-label="制作配方与成本树">
        {/* 工具栏：交互模式展示口径与动作按钮；静态截图模式全部隐藏保持界面纯粹 */}
      <Show when={interactive()}>
        <Show
          when={isWideDesktop()}
          fallback={
            <Show when={!isMobile()}>
              <div class="hidden flex-col gap-2 sm:flex sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <TabsPrimitive
                value={narrowTab()}
                onChange={(val) => setNarrowTab(val as CraftingPanelTab)}
                class="w-full sm:w-auto"
              >
                <TabsPrimitive.List
                  aria-label="合成分析视图"
                  class="grid w-full grid-cols-2 rounded-lg bg-muted p-0.5 text-muted-foreground sm:inline-flex sm:w-auto"
                >
                  <TabsPrimitive.Trigger
                    value="tree"
                    data-narrow-tab="tree"
                    class="inline-flex h-8 cursor-pointer items-center justify-center rounded-md px-3 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs sm:h-7"
                  >
                    成本树
                  </TabsPrimitive.Trigger>
                  <TabsPrimitive.Trigger
                    value="shopping"
                    data-narrow-tab="shopping"
                    class="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md px-3 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs sm:h-7"
                  >
                    <span>采购清单</span>
                    <span class="text-[10px] tabular-nums opacity-70">{props.result.shoppingList.length}</span>
                  </TabsPrimitive.Trigger>
                </TabsPrimitive.List>
              </TabsPrimitive>

              <div class="flex flex-col gap-1.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
                {renderPrefControls()}
                <Show when={hasAnyActionBtn()}>
                  <span class="hidden h-4 w-px bg-border/80 sm:inline-block" aria-hidden="true" />
                </Show>
                {renderActionButtons()}
              </div>
            </div>
            </Show>
          }
        >
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            {renderPrefControls()}
            {renderActionButtons()}
          </div>
        </Show>
      </Show>

      {/* 行情加载错误条 */}
      <Show when={props.error && !ready()}>
        <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/60 px-2.5 py-1.5 text-xs text-muted-foreground" role="status">
          <span>素材行情暂时无法加载</span>
          <Show when={interactive() && props.onRetry}>
            <Button size="xs" variant="ghost" class="cursor-pointer" onClick={() => props.onRetry?.()}>重试</Button>
          </Show>
        </div>
      </Show>

      {/* 主内容区：宽屏（>=1280px）左成本树 + 右采购清单零套娃直排；窄屏（<1280px）单列双 Tab */}
      <Show
        when={isWideDesktop()}
        fallback={
          <div data-crafting-split="single" class="min-w-0">
            <Show when={narrowTab() === 'tree'}>{renderCostTree()}</Show>
            <Show when={narrowTab() === 'shopping'}>{renderShoppingList(false)}</Show>
          </div>
        }
      >
        <div
          data-crafting-split="wide"
          class="grid grid-cols-[minmax(0,1.62fr)_minmax(360px,1fr)] items-start gap-5"
        >
          {/* 左列：始终展示递归成本树（展开节点即制作步骤） */}
          <div data-crafting-pane="tree" class="min-w-0">
            {renderCostTree()}
          </div>

          {/* 右列：直接呈现采购清单，实时联动，无二级套娃 Tab */}
          <aside
            data-crafting-pane="shopping"
            aria-label="采购清单"
            class="min-w-0 rounded-xl border border-border/75 bg-muted/15 p-3"
          >
            {renderShoppingList(true)}
          </aside>
        </div>
      </Show>
    </section>

    {/* 移动端（< sm）吸底浮动汇总 + 大拇指「成本树 ↔ 采购清单」切换条 */}
    <Show when={interactive() && isMobile()}>
      <MobileCraftBottomBar
        ready={ready()}
        rootProduced={props.result.rootProduced}
        batchPerUnitCost={props.result.batchPerUnitCost}
        batchTotalCost={props.result.batchTotalCost}
        batchMissingCount={props.result.batchMissingCount}
        shoppingCount={props.result.shoppingList.length}
        activeTab={narrowTab()}
        onTabChange={setNarrowTab}
        comparison={rootComparison()}
        qualitySuffix={root().canBeHq ? ` ${root().quality.toUpperCase()} ` : ''}
        isScopeFiltered={Boolean(props.allowedWorldIds)}
        includeTax={includeTax()}
      />
    </Show>
    </>
  )
}
