import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { A } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { Checkbox } from '@kobalte/core/checkbox'
import { Tabs as TabsPrimitive } from '@kobalte/core/tabs'
import {
  CRAFT_JOB_ICON_IDS,
  computeCraftingNodeTotalSavings,
  formatShoppingListText,
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  getLegacyChinaDcLabel,
  selectedRegion,
  worldDirectory,
  type CraftingNodeMode,
  type CraftingNodeOverride,
  type CraftingShoppingCategory,
  type CraftingShoppingItem,
  type CraftingTreeResult,
  type EvaluatedCraftingNode,
  type EvaluatedIngredientEdge,
} from '@xiv-market/shared'
import { Button } from '../button'
import { formatGil } from '../format'
import { ItemIcon } from '../item-icon'
import { Skeleton } from '../skeleton'
import { DcBadge } from '../world-badge'
import { CrystalJobPills, MultiRecipePicker, useIsMobile } from './crafting-recipe-picker'
import { formatTime } from './format'
import { buildDbAnchorHref } from './source-chips'

export type CraftingPanelTab = 'tree' | 'shopping' | 'steps'

function buildItemHref(itemId: number, scope?: string): string {
  if (!scope) return `/item/${itemId}`
  return `/item/${itemId}?scope=${encodeURIComponent(scope)}`
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 退回到兼容方案（例如局域网/Tailscale HTTP 预览）
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    textarea.style.pointerEvents = 'none'
    document.body.appendChild(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}

function nextDecisionMode(node: EvaluatedCraftingNode): CraftingNodeMode {
  if (node.mode === 'auto') {
    return node.autoDecision === 'craft' ? 'buy' : 'craft'
  }
  if (node.autoDecision === 'craft') {
    return node.mode === 'buy' ? 'craft' : 'auto'
  }
  return node.mode === 'craft' ? 'buy' : 'auto'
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
  collapsedChildCount: number
}

function CopyIconButton(props: { text: string; label: string; class?: string }) {
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  const handleCopy = async (e: MouseEvent) => {
    e.stopPropagation()
    const ok = await copyTextSafe(props.text)
    if (!ok) return
    setCopied(true)
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => setCopied(false), 1600)
  }

  return (
    <ButtonPrimitive
      type="button"
      onClick={handleCopy}
      aria-label={props.label}
      title={copied() ? '已复制' : props.label}
      class={
        'inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
        (props.class ?? '')
      }
    >
      <Show
        when={copied()}
        fallback={
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true">
            <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
          </svg>
        }
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 text-emerald-700" aria-hidden="true">
          <path d="m5 12 4 4L19 6" />
        </svg>
      </Show>
    </ButtonPrimitive>
  )
}

function LockIcon(props: { class?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={props.class ?? 'size-2.5 shrink-0'}
      aria-hidden="true"
    >
      <rect width="14" height="10" x="5" y="11" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

function formatVelocityShort(value: number | undefined): string | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null
  if (value < 0.01) return '<0.01/天'
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k/天`
  if (value >= 10) return `${Math.round(value)}/天`
  return `${value.toFixed(1)}/天`
}

function buildNodeTooltip(node: EvaluatedCraftingNode | undefined, quantity: number): string {
  if (!node) return ''
  const parts: string[] = [getItemName(node.itemId)]
  if (node.buySource === 'npc' && node.npcUnitPrice !== null) {
    parts.push(`NPC 商店 ${formatGil(node.npcUnitPrice)} Gil`)
    if (node.marketUnitPrice !== null) {
      parts.push(`板子 ${formatGil(node.marketUnitPrice)} Gil`)
    }
  } else if (node.marketUnitPrice !== null) {
    const dir = worldDirectory()
    const world = node.marketWorldId != null ? dir.worldName(node.marketWorldId) : null
    const dc = node.marketWorldId != null ? dir.dcNameById(node.marketWorldId) : null
    const unified =
      node.marketWorldId != null
        ? dir.isUnifiedWorldId(node.marketWorldId)
        : dir.isUnifiedScopeRegion(selectedRegion())
    const legacy = unified && world ? getLegacyChinaDcLabel(world) : null
    const loc = unified
      ? (world ? (legacy ? `${world}（${legacy}）` : world) : null)
      : (dc && world ? `${dc}·${world}` : world || dc)
    parts.push(`${node.quality === 'hq' ? 'HQ' : 'NQ'} 最低 ${formatGil(node.marketUnitPrice)} Gil${loc ? ` (${loc})` : ''}`)
  }
  const qData = node.quality === 'hq' ? node.marketData?.hq : node.marketData?.nq
  if (qData?.averageSalePrice && qData.averageSalePrice > 0) {
    parts.push(`均价 ${formatGil(qData.averageSalePrice)}`)
  }
  const vel = formatVelocityShort(qData?.dailySaleVelocity)
  if (vel) parts.push(`日销 ${vel}`)
  if (node.marketData?.lastUploadTime) {
    parts.push(`更新于 ${formatTime(node.marketData.lastUploadTime)}`)
  }
  if (quantity > 1 && node.effectiveUnitPrice !== null && node.effectiveUnitPrice > 0) {
    parts.push(`单价约 ${formatGil(node.effectiveUnitPrice)} × ${quantity}`)
  }
  return parts.join(' · ')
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
  targetCount: number
  onTargetCountChange: (count: number) => void
  includeCrystals: boolean
  onIncludeCrystalsChange: (val: boolean) => void
  includeNpcShop: boolean
  onIncludeNpcShopChange: (val: boolean) => void
  overrides: ReadonlyMap<number, CraftingNodeOverride>
  onUpdateOverride: (itemId: number, patch: Partial<CraftingNodeOverride>) => void
  onResetCustomizations: () => void
  hasCustomizations: boolean
}

export function CraftingTreePanel(props: CraftingTreePanelProps) {
  const isMobile = useIsMobile()
  const [manualExpand, setManualExpand] = createSignal<ReadonlyMap<string, boolean>>(new Map())
  const [checkedShopping, setCheckedShopping] = createSignal<ReadonlySet<number>>(new Set())
  const [checkedSteps, setCheckedSteps] = createSignal<ReadonlySet<number>>(new Set())
  const [groupByWorld, setGroupByWorld] = createSignal(false)
  const [copiedAll, setCopiedAll] = createSignal(false)

  createEffect(() => {
    props.itemId
    setManualExpand(new Map())
    setCheckedShopping(new Set<number>())
    setCheckedSteps(new Set<number>())
  })

  const root = () => props.result.root
  const activeRootRecipe = () => root().selectedRecipe?.recipe ?? null
  const ready = () => props.result.ready

  // 按职业分组根节点所有配方（不丢弃同职业多配方！）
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
    // 若点击已选职业且该职业有多条配方，则顺次切换；否则选该职业成本最低的配方
    const currentIdx = list.findIndex((r) => r.recipe.id === currentId)
    if (currentIdx >= 0 && list.length > 1) {
      const next = list[(currentIdx + 1) % list.length]!
      props.onUpdateOverride(props.itemId, { recipeId: next.recipe.id })
      return
    }
    const sorted = [...list].sort((a, b) => a.unitCost - b.unitCost || a.recipe.id - b.recipe.id)
    props.onUpdateOverride(props.itemId, { recipeId: sorted[0]!.recipe.id })
  }

  const toggleExpand = (pathKey: string, currentlyExpanded: boolean) => {
    const nextExpanded = !currentlyExpanded
    setManualExpand((prev) => {
      const next = new Map(prev)
      next.set(pathKey, nextExpanded)
      return next
    })
    if (nextExpanded && props.isCompactDesktop) {
      props.onRequestFullWidth()
    }
  }

  // 智能默认剪枝 + 展平树节点列表
  const visibleRows = createMemo<VisibleTreeRow[]>(() => {
    const res = props.result
    const rootSelected = res.root.selectedRecipe
    if (!rootSelected) return []

    const rootYield = Math.max(1, rootSelected.recipe.yield)
    const rootCrafts = Math.ceil(res.targetCount / rootYield)
    const expandMap = manualExpand()
    const compactDesk = props.isCompactDesktop && !isMobile()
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

        let expanded = false
        if (canExpand && childNode) {
          if (expandMap.has(pathKey)) {
            expanded = expandMap.get(pathKey)!
          } else if (compactDesk) {
            // 桌面默认双栏紧凑态：第 1 层保持收起，点开任意节点即平滑展开全宽
            expanded = false
          } else {
            // 智能默认剪枝：买更省默认折叠为直购叶子；搓更省默认展开到第 2 层（第 3 层起折叠）
            expanded = childNode.decision === 'craft' && depth < 2
          }
        }

        const childVisibleCount = childSelected
          ? childSelected.edges.filter((ce) => !ce.isCrystal || props.includeCrystals).length
          : 0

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
          collapsedChildCount: canExpand && !expanded ? childVisibleCount : 0,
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
      title: `${getItemName(props.itemId)} ×${props.targetCount} 采购清单`,
      getItemName,
      getWorldName: (id) => dir.worldName(id),
      getDcName: (id) => (dir.isUnifiedWorldId(id) ? null : dir.dcNameById(id)),
      groupByWorld: groupByWorld(),
    })
    const ok = await copyTextSafe(text)
    if (ok) {
      setCopiedAll(true)
      setTimeout(() => setCopiedAll(false), 1800)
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

  const DecisionPill = (p: { node: EvaluatedCraftingNode; quantity: number; mobile?: boolean }) => {
    const isLocked = () => p.node.mode !== 'auto'
    const isCraft = () => p.node.decision === 'craft'
    const totalSavings = () => computeCraftingNodeTotalSavings(p.node, p.quantity)

    const label = () => {
      if (isLocked()) {
        return isCraft() ? '自搓' : '直购'
      }
      if (!ready()) return '待估价'
      if (isCraft()) {
        const s = totalSavings()
        if (s !== null && s >= 1) return `自搓省 ${formatGil(s)}`
        return '自搓'
      }
      return '直购'
    }

    const toneClass = () => {
      if (isLocked()) {
        return isCraft()
          ? 'border-emerald-300 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100/80'
          : 'border-foreground/25 bg-secondary text-foreground hover:bg-accent'
      }
      if (!ready()) {
        return 'border-border bg-muted/50 text-muted-foreground'
      }
      if (isCraft()) {
        return 'border-emerald-200 bg-emerald-50/75 text-emerald-800 hover:bg-emerald-100/70'
      }
      return 'border-border bg-secondary/75 text-secondary-foreground hover:bg-accent'
    }

    const title = () => {
      const currentDesc = isLocked()
        ? `当前已锁定为${isCraft() ? '自搓' : '直购'}`
        : `当前自动选择${isCraft() ? '自搓' : '直购'}`
      const next = nextDecisionMode(p.node)
      const nextDesc = next === 'auto' ? '恢复自动' : next === 'craft' ? '锁定自搓' : '锁定直购'
      const s = totalSavings()
      if (ready() && isCraft() && s !== null && s >= 1) {
        const detail =
          p.quantity > 1 && p.node.savingsPerUnit !== null && p.node.savingsPerUnit >= 1
            ? `自搓 ×${p.quantity} 共省 ${formatGil(s)} Gil（单件约省 ${formatGil(p.node.savingsPerUnit)} Gil）`
            : `自搓省 ${formatGil(s)} Gil`
        return `${detail} · ${currentDesc}（点击${nextDesc}）`
      }
      return `${currentDesc}（点击${nextDesc}）`
    }

    return (
      <ButtonPrimitive
        type="button"
        onClick={(e: MouseEvent) => {
          e.stopPropagation()
          props.onUpdateOverride(p.node.itemId, { mode: nextDecisionMode(p.node) })
        }}
        title={title()}
        aria-label={`${getItemName(p.node.itemId)}：${label()}，点击切换买搓模式`}
        class={
          'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
          (p.mobile ? 'min-h-6.5 px-2 text-[11px]' : 'h-6 px-2 text-[11px]') +
          ' ' +
          toneClass()
        }
      >
        <Show when={isLocked()}>
          <LockIcon class="size-2.5 shrink-0 opacity-75" />
        </Show>
        <span>{label()}</span>
      </ButtonPrimitive>
    )
  }

  const QualityChip = (p: { node: EvaluatedCraftingNode; mobile?: boolean }) => {
    const isHq = () => p.node.quality === 'hq'
    return (
      <ButtonPrimitive
        type="button"
        onClick={(e: MouseEvent) => {
          e.stopPropagation()
          props.onUpdateOverride(p.node.itemId, { quality: isHq() ? 'nq' : 'hq' })
        }}
        aria-pressed={isHq()}
        title={`当前按 ${isHq() ? 'HQ' : 'NQ'} 计价，点击切换为 ${isHq() ? 'NQ' : 'HQ'}`}
        aria-label={`切换 ${getItemName(p.node.itemId)} 为 ${isHq() ? 'NQ' : 'HQ'}`}
        class={
          'inline-flex shrink-0 cursor-pointer items-center justify-center rounded border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
          (p.mobile ? 'min-h-6.5 px-1.5 text-[11px]' : 'h-5.5 px-1.5 text-[10px]') +
          ' ' +
          (isHq()
            ? 'border-amber-200 bg-amber-100/80 text-amber-900 font-semibold'
            : 'border-border bg-muted/60 text-muted-foreground hover:bg-accent hover:text-foreground')
        }
      >
        {isHq() ? 'HQ' : 'NQ'}
      </ButtonPrimitive>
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

        {/* 熟悉的 8 职业切换条 + 多材料配方比价选择器 */}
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

          <Show when={root().multiRecipeKind === 'multi-material' || root().evaluatedRecipes.length > 1 && (rootRecipesByJob().get(activeRootRecipe()?.job ?? -1)?.length ?? 0) > 1}>
            <MultiRecipePicker
              node={root()}
              ready={ready()}
              isMobile={isMobile()}
              onSelectRecipe={(recipeId) => props.onUpdateOverride(props.itemId, { recipeId })}
            />
          </Show>
        </div>
      </div>

      {/* 根节点摘要条：职业/等级/产出 + 最优自搓价 + 较直购省 Y% */}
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
              <Show when={props.scope}>
                <span class="hidden text-[11px] text-muted-foreground/80 sm:inline">
                  · 素材按全区最低价估算
                </span>
              </Show>
            </div>

            <div class="flex flex-wrap items-center gap-2 tabular-nums">
              <Show
                when={ready()}
                fallback={<Skeleton class="h-4 w-32" />}
              >
                <span class="font-medium text-foreground">
                  <span class="font-normal text-muted-foreground">最优自搓约 </span>
                  {formatGil(props.result.batchTotalCost)}
                  <Show when={props.result.batchMissingCount > 0}>+</Show>
                  <span class="ml-0.5 font-normal text-muted-foreground">Gil</span>
                  <Show when={props.targetCount > 1}>
                    <span class="ml-1 text-[11px] font-normal text-muted-foreground">
                      ({formatGil(props.result.batchPerUnitCost)}/件)
                    </span>
                  </Show>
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
                          <span class="inline-flex h-5 items-center rounded-md border border-border bg-background px-1.5 text-[11px] text-muted-foreground">
                            含 {(cmp() as { missing: number }).missing} 项缺货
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

        {/* 轻量参数控制条 */}
        <div class="flex flex-wrap items-center gap-1.5 text-xs">
          {/* 制作件数步进器 */}
          <div class="inline-flex h-7 items-center rounded-md border border-border bg-background text-xs">
            <span class="px-2 text-[11px] text-muted-foreground">件数</span>
            <ButtonPrimitive
              type="button"
              disabled={props.targetCount <= 1}
              onClick={() => props.onTargetCountChange(Math.max(1, props.targetCount - 1))}
              aria-label="减少制作件数"
              class="inline-flex size-6.5 cursor-pointer items-center justify-center border-l border-border text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              −
            </ButtonPrimitive>
            <input
              type="number"
              min="1"
              max="999"
              value={props.targetCount}
              aria-label="制作件数"
              onInput={(e) => {
                const parsed = Number.parseInt(e.currentTarget.value, 10)
                if (Number.isFinite(parsed) && parsed >= 1) {
                  props.onTargetCountChange(Math.min(999, parsed))
                }
              }}
              class="h-full w-10 border-x border-border bg-transparent text-center text-xs font-medium tabular-nums text-foreground outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <ButtonPrimitive
              type="button"
              disabled={props.targetCount >= 999}
              onClick={() => props.onTargetCountChange(Math.min(999, props.targetCount + 1))}
              aria-label="增加制作件数"
              class="inline-flex size-6.5 cursor-pointer items-center justify-center text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              +
            </ButtonPrimitive>
          </div>

          <ButtonPrimitive
            type="button"
            aria-pressed={props.includeCrystals}
            onClick={() => props.onIncludeCrystalsChange(!props.includeCrystals)}
            class={
              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
              (props.includeCrystals
                ? 'border-border bg-secondary text-foreground'
                : 'border-border bg-background text-muted-foreground hover:bg-accent')
            }
          >
            <span class={'size-1.5 rounded-full ' + (props.includeCrystals ? 'bg-foreground' : 'bg-muted-foreground/35')} aria-hidden="true" />
            <span>计入水晶</span>
          </ButtonPrimitive>

          <ButtonPrimitive
            type="button"
            aria-pressed={props.includeNpcShop}
            onClick={() => props.onIncludeNpcShopChange(!props.includeNpcShop)}
            class={
              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
              (props.includeNpcShop
                ? 'border-border bg-secondary text-foreground'
                : 'border-border bg-background text-muted-foreground hover:bg-accent')
            }
          >
            <span class={'size-1.5 rounded-full ' + (props.includeNpcShop ? 'bg-foreground' : 'bg-muted-foreground/35')} aria-hidden="true" />
            <span>含 NPC 商店价</span>
          </ButtonPrimitive>

          <Show when={props.hasCustomizations}>
            <ButtonPrimitive
              type="button"
              onClick={props.onResetCustomizations}
              class="inline-flex h-7 cursor-pointer items-center rounded-md px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              重置自定义
            </ButtonPrimitive>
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

      {/* ═══ Tab 1: 成本树 ═══ */}
      <Show when={props.activeTab === 'tree'}>
        <div class="min-w-0" aria-busy={props.loading}>
          {/* 桌面端列头 */}
          <div class="hidden items-center justify-between border-b border-border/70 px-1.5 pb-1.5 text-[11px] font-medium text-muted-foreground sm:flex">
            <span>材料层级</span>
            <div class="flex shrink-0 items-center gap-2">
              <span>买/搓决策</span>
              <span class="w-28 text-right">估算小计 (Gil)</span>
            </div>
          </div>

          <ul class="divide-y divide-border/45 sm:divide-y-0 sm:space-y-0.5 sm:pt-1" role="tree" aria-label="递归合成成本树">
            <For each={visibleRows()}>
              {(row) => {
                const node = () => row.node
                const isDisabled = () => Boolean(node()?.disabled)
                const isCrystal = () => row.edge.isCrystal
                const isCraftable = () => Boolean(!row.edge.isCycle && node()?.hasRecipes)
                const effectiveUnit = () => node()?.effectiveUnitPrice ?? null
                const subtotal = () => {
                  if (isDisabled()) return 0
                  const u = effectiveUnit()
                  return u !== null ? u * row.branchQuantity : null
                }
                const dir = () => worldDirectory()
                const worldName = () => {
                  const n = node()
                  if (!n || n.decision !== 'buy' || n.buySource !== 'market' || n.marketWorldId == null) return null
                  return dir().worldName(n.marketWorldId)
                }
                const dcName = () => {
                  const n = node()
                  if (!n || n.decision !== 'buy' || n.buySource !== 'market' || n.marketWorldId == null) return null
                  if (dir().isUnifiedWorldId(n.marketWorldId)) return null
                  return dir().dcNameById(n.marketWorldId)
                }

                // 对照价提示（买更省时显示「搓 Y」，自搓时显示「直购 X」）
                const contrastText = createMemo(() => {
                  const n = node()
                  if (!n || !ready() || !isCraftable() || isDisabled()) return null
                  if (n.decision === 'buy' && n.craftUnitPrice !== null && n.craftUnitPrice > 0) {
                    return `搓 ${formatGil(n.craftUnitPrice * row.branchQuantity)}${n.craftMissingCount > 0 ? '+' : ''}`
                  }
                  if (n.decision === 'craft' && n.buyUnitPrice !== null && n.buyUnitPrice > 0) {
                    return `直购 ${formatGil(n.buyUnitPrice * row.branchQuantity)}`
                  }
                  return null
                })

                const rowTone = () =>
                  isDisabled()
                    ? 'opacity-45'
                    : isCrystal()
                      ? 'opacity-75 hover:opacity-100'
                      : ''

                const desktopIndentPx = () => (row.depth - 1) * 20
                const mobileIndentPx = () => Math.min(row.depth - 1, 4) * 12

                const expandButton = (mobile: boolean) => (
                  <Show
                    when={row.canExpand}
                    fallback={
                      <span
                        class={mobile ? 'inline-block w-5 shrink-0' : 'inline-block w-5 shrink-0'}
                        aria-hidden="true"
                      />
                    }
                  >
                    <ButtonPrimitive
                      type="button"
                      onClick={(e: MouseEvent) => {
                        e.stopPropagation()
                        toggleExpand(row.pathKey, row.expanded)
                      }}
                      aria-expanded={row.expanded}
                      aria-label={`${row.expanded ? '折叠' : '展开'} ${getItemName(row.itemId)} 子配方`}
                      class={
                        'inline-flex shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                        (mobile ? 'size-6' : 'size-5')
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
                  </Show>
                )

                const stockCheckbox = (
                  <Checkbox
                    checked={!isDisabled()}
                    onChange={(checked) => props.onUpdateOverride(row.itemId, { disabled: !checked })}
                    class="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
                  >
                    <Checkbox.Input aria-label={`将 ${getItemName(row.itemId)} 计入成本`} />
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

                return (
                  <li role="treeitem" aria-level={row.depth} aria-expanded={row.canExpand ? row.expanded : undefined} class="min-w-0">
                    {/* ── 桌面端单行（>= 640px） ── */}
                    <div
                      class={
                        'hidden min-h-9 items-center justify-between gap-2 rounded-md px-1.5 py-1 transition-colors hover:bg-accent/45 sm:flex ' +
                        rowTone()
                      }
                      title={buildNodeTooltip(node(), row.branchQuantity)}
                    >
                      {/* 左侧：缩进导轨 + 折叠箭头 + 复选框 + 物品 + 数量 + 多配方控件 */}
                      <div
                        class="relative flex min-w-0 flex-1 items-center gap-1.5"
                        style={{ 'padding-left': `${desktopIndentPx()}px` }}
                      >
                        <Show when={row.depth > 1}>
                          <For each={Array.from({ length: row.depth - 1 }, (_, i) => i)}>
                            {(lvl) => (
                              <span
                                class="pointer-events-none absolute top-0 bottom-0 w-px bg-border/70"
                                style={{ left: `${lvl * 20 + 9}px` }}
                                aria-hidden="true"
                              />
                            )}
                          </For>
                        </Show>

                        {expandButton(false)}
                        {stockCheckbox}

                        <A
                          href={buildItemHref(row.itemId, props.scope)}
                          class="flex min-w-0 items-center gap-1.5 rounded-sm py-0.5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <ItemIcon urls={getItemIconUrl(row.itemId)} class="size-5 shrink-0 rounded-xs" />
                          <span class={'truncate text-[13px] font-medium ' + (isDisabled() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                            {getItemName(row.itemId)}
                          </span>
                        </A>

                        <span
                          class="shrink-0 text-xs font-medium tabular-nums text-muted-foreground"
                          title={row.totalDemand > row.branchQuantity ? `本支路需 ${row.branchQuantity}，全树合并共需 ${row.totalDemand}` : `需要 ${row.branchQuantity} 个`}
                        >
                          ×{row.branchQuantity}
                        </span>

                        <Show when={row.collapsedChildCount > 0}>
                          <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                            含 {row.collapsedChildCount} 项
                          </span>
                        </Show>

                        <Show when={row.edge.isCycle}>
                          <span class="shrink-0 rounded border border-border bg-muted/60 px-1 py-0.5 text-[10px] text-muted-foreground" title="检测到循环依赖，已自动截断为直购">
                            环·直购
                          </span>
                        </Show>

                        {/* 多配方切换：仅水晶不同 -> 行内职业胶囊；非水晶不同 -> 迷你 Popover */}
                        <Show when={isCraftable() && !isDisabled() && node()}>
                          {(n) => (
                            <>
                              <Show when={n().multiRecipeKind === 'crystal-only'}>
                                <CrystalJobPills
                                  node={n()}
                                  onSelectRecipe={(rid) => props.onUpdateOverride(row.itemId, { recipeId: rid })}
                                />
                              </Show>
                              <Show when={n().multiRecipeKind === 'multi-material'}>
                                <MultiRecipePicker
                                  node={n()}
                                  ready={ready()}
                                  isMobile={false}
                                  onSelectRecipe={(rid) => props.onUpdateOverride(row.itemId, { recipeId: rid })}
                                />
                              </Show>
                            </>
                          )}
                        </Show>
                      </div>

                      {/* 右侧：对照价 + 买/搓胶囊 + 品质切换 + 总价 */}
                      <div class="flex shrink-0 items-center gap-2">
                        <Show when={contrastText()}>
                          {(text) => (
                            <span class="hidden text-[11px] tabular-nums text-muted-foreground/80 lg:inline">
                              {text()}
                            </span>
                          )}
                        </Show>

                        <Show when={isCraftable() && !isDisabled() && node()}>
                          {(n) => <DecisionPill node={n()} quantity={row.branchQuantity} />}
                        </Show>

                        <Show when={!isCraftable() && !isDisabled() && node()?.buySource === 'npc'}>
                          <span
                            class="inline-flex h-5 items-center rounded border border-border bg-muted/70 px-1.5 text-[10px] font-medium text-muted-foreground"
                            title={
                              node()?.marketUnitPrice
                                ? `NPC 商店更便宜（板子 ${formatGil(node()!.marketUnitPrice!)} Gil）`
                                : 'NPC 金币商店直购'
                            }
                          >
                            NPC
                          </span>
                        </Show>

                        <Show when={!isDisabled() && node()?.canBeHq && (node()?.decision === 'buy' || node()?.quality === 'hq')}>
                          <QualityChip node={node()!} />
                        </Show>

                        <div class="flex w-28 flex-col items-end tabular-nums">
                          <Show
                            when={ready() || node()?.buySource === 'npc' || isDisabled()}
                            fallback={<Skeleton class="h-4 w-16" />}
                          >
                            <Show
                              when={!isDisabled()}
                              fallback={<span class="text-xs text-muted-foreground">已有库存</span>}
                            >
                              <div class="flex items-center gap-1">
                                <span class="text-[13px] font-medium text-foreground">
                                  {subtotal() !== null ? formatGil(subtotal()!) : '—'}
                                  <Show when={node()?.effectiveMissingCount && (node()?.effectiveMissingCount ?? 0) > 0}>
                                    <span class="text-muted-foreground">+</span>
                                  </Show>
                                </span>
                                <Show when={dcName()}>
                                  {(dc) => (
                                    <DcBadge
                                      dcName={dc()}
                                      class="size-3.5 border-transparent text-[9px] opacity-85"
                                    />
                                  )}
                                </Show>
                              </div>
                              <Show when={row.branchQuantity > 1 && effectiveUnit() !== null && effectiveUnit()! > 0}>
                                <span class="text-[10px] text-muted-foreground">
                                  {formatGil(effectiveUnit()!)}/个{worldName() ? ` · ${worldName()}` : ''}
                                </span>
                              </Show>
                              <Show when={row.branchQuantity === 1 && worldName()}>
                                <span class="max-w-28 truncate text-[10px] text-muted-foreground">
                                  {worldName()}
                                </span>
                              </Show>
                            </Show>
                          </Show>
                        </div>
                      </div>
                    </div>

                    {/* ── 移动端双行紧凑树行（< 640px，绝不横向溢出） ── */}
                    <div
                      class={'relative flex flex-col py-2 pr-1 sm:hidden ' + rowTone()}
                      style={{ 'padding-left': `${mobileIndentPx()}px` }}
                    >
                      {/* 移动端细竖导轨线（12px/层，封顶 4 层） */}
                      <Show when={row.depth > 1}>
                        <For each={Array.from({ length: Math.min(row.depth - 1, 4) }, (_, i) => i)}>
                          {(lvl) => (
                            <span
                              class="pointer-events-none absolute top-0 bottom-0 w-px bg-border/75"
                              style={{ left: `${lvl * 12 + 5}px` }}
                              aria-hidden="true"
                            />
                          )}
                        </For>
                      </Show>

                      {/* 第 1 行：[▸] [☑] [图标] 物品名 ×数量 (左) + 当前最优总价 (右) */}
                      <div class="flex min-w-0 items-center gap-1.5">
                        {expandButton(true)}
                        {stockCheckbox}
                        <A
                          href={buildItemHref(row.itemId, props.scope)}
                          class="flex min-w-0 flex-1 items-center gap-1.5"
                        >
                          <ItemIcon urls={getItemIconUrl(row.itemId)} class="size-5 shrink-0 rounded-xs" />
                          <span class={'min-w-0 flex-1 truncate text-[13px] font-medium ' + (isDisabled() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                            {getItemName(row.itemId)}
                          </span>
                        </A>
                        <span class="shrink-0 text-xs tabular-nums text-muted-foreground">
                          ×{row.branchQuantity}
                        </span>
                        <span class="ml-1 shrink-0 text-right text-[13px] font-medium tabular-nums text-foreground">
                          <Show
                            when={ready() || node()?.buySource === 'npc' || isDisabled()}
                            fallback={<Skeleton class="h-3.5 w-12" />}
                          >
                            <Show when={!isDisabled()} fallback={<span class="text-xs font-normal text-muted-foreground">已有</span>}>
                              {subtotal() !== null ? formatGil(subtotal()!) : '—'}
                              <Show when={(node()?.effectiveMissingCount ?? 0) > 0}>+</Show>
                            </Show>
                          </Show>
                        </span>
                      </div>

                      {/* 第 2 行（对齐物品图标/名称左缘）：触摸友好的决策胶囊 + 多配方胶囊 + 弱化对照价 */}
                      <Show when={!isDisabled() && (isCraftable() || node()?.buySource === 'npc' || node()?.canBeHq || row.collapsedChildCount > 0 || worldName())}>
                        <div class="mt-1.5 flex flex-wrap items-center gap-1.5 pl-13">
                          <Show when={isCraftable() && node()}>
                            {(n) => <DecisionPill node={n()} quantity={row.branchQuantity} mobile />}
                          </Show>

                          <Show when={isCraftable() && node()}>
                            {(n) => (
                              <>
                                <Show when={n().multiRecipeKind === 'crystal-only'}>
                                  <CrystalJobPills
                                    node={n()}
                                    compact
                                    onSelectRecipe={(rid) => props.onUpdateOverride(row.itemId, { recipeId: rid })}
                                  />
                                </Show>
                                <Show when={n().multiRecipeKind === 'multi-material'}>
                                  <MultiRecipePicker
                                    node={n()}
                                    ready={ready()}
                                    isMobile={true}
                                    onSelectRecipe={(rid) => props.onUpdateOverride(row.itemId, { recipeId: rid })}
                                  />
                                </Show>
                              </>
                            )}
                          </Show>

                          <Show when={node()?.canBeHq && (node()?.decision === 'buy' || node()?.quality === 'hq')}>
                            <QualityChip node={node()!} mobile />
                          </Show>

                          <Show when={!isCraftable() && node()?.buySource === 'npc'}>
                            <span class="inline-flex h-5 items-center rounded border border-border bg-muted/70 px-1.5 text-[10px] font-medium text-muted-foreground">
                              NPC {node()?.npcUnitPrice ? `${formatGil(node()!.npcUnitPrice!)}${row.branchQuantity > 1 ? '/个' : ''}` : ''}
                            </span>
                          </Show>

                          <Show when={row.collapsedChildCount > 0}>
                            <span class="text-[11px] tabular-nums text-muted-foreground">
                              含 {row.collapsedChildCount} 项
                            </span>
                          </Show>

                          <Show when={contrastText()}>
                            {(text) => (
                              <span class="text-[11px] tabular-nums text-muted-foreground">
                                {text()}
                              </span>
                            )}
                          </Show>

                          <Show when={worldName() && !isCraftable()}>
                            <span class="text-[11px] text-muted-foreground">
                              {worldName()}
                            </span>
                          </Show>
                        </div>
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

      {/* ═══ Tab 2: 采购清单 ═══ */}
      <Show when={props.activeTab === 'shopping'}>
        <div class="min-w-0 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2 text-xs">
            <div class="flex flex-wrap items-center gap-2 tabular-nums">
              <span class="font-medium text-foreground">
                实购合计约 {formatGil(props.result.batchTotalCost)}
                <Show when={props.result.batchMissingCount > 0}>+</Show> Gil
              </span>
              <span class="text-[11px] text-muted-foreground">
                共 {props.result.shoppingList.length} 项去重材料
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

                    <ul class="divide-y divide-border/50">
                      <For each={group.items}>
                        {(item) => {
                          const bought = () => checkedShopping().has(item.itemId)
                          const dir = () => worldDirectory()
                          const worldName = () => item.worldId != null ? dir().worldName(item.worldId) : null
                          const dcName = () =>
                            item.worldId != null && !dir().isUnifiedWorldId(item.worldId)
                              ? dir().dcNameById(item.worldId)
                              : null
                          return (
                            <li
                              class={
                                'flex min-w-0 items-center justify-between gap-2 px-2.5 py-2 transition-colors hover:bg-accent/40 sm:px-3 ' +
                                (bought() ? 'opacity-45' : '')
                              }
                            >
                              <div class="flex min-w-0 flex-1 items-center gap-2">
                                <Checkbox
                                  checked={bought()}
                                  onChange={() => toggleShoppingChecked(item.itemId)}
                                  class="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
                                >
                                  <Checkbox.Input aria-label={`标记 ${getItemName(item.itemId)} 已购`} />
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
                                  <span class={'truncate text-[13px] font-medium ' + (bought() ? 'line-through text-muted-foreground' : 'text-foreground')}>
                                    {getItemName(item.itemId)}
                                  </span>
                                </A>

                                <Show when={item.quality === 'hq'}>
                                  <span class="shrink-0 rounded border border-amber-200 bg-amber-100/80 px-1 py-px text-[10px] font-semibold text-amber-900">
                                    HQ
                                  </span>
                                </Show>

                                <span class="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                                  ×{item.quantity}
                                </span>
                              </div>

                              <div class="flex shrink-0 items-center gap-1.5 tabular-nums">
                                <div class="flex flex-col items-end">
                                  <span class="text-[13px] font-medium text-foreground">
                                    {item.totalPrice !== null ? formatGil(item.totalPrice) : '缺货'}
                                  </span>
                                  <span class="flex items-center gap-1 text-[10px] text-muted-foreground">
                                    <Show when={item.unitPrice !== null && item.quantity > 1}>
                                      <span>{formatGil(item.unitPrice!)}/个</span>
                                    </Show>
                                    <Show when={!groupByWorld() && worldName()}>
                                      <Show when={dcName()}>
                                        {(dc) => <DcBadge dcName={dc()} class="size-3 border-transparent text-[8px]" />}
                                      </Show>
                                      <span>{worldName()}</span>
                                    </Show>
                                    <Show when={item.category === 'npc'}>
                                      <span>NPC 商店</span>
                                    </Show>
                                  </span>
                                </div>
                                <CopyIconButton
                                  text={getItemName(item.itemId)}
                                  label={`复制 ${getItemName(item.itemId)}`}
                                />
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

      {/* ═══ Tab 3: 制作工序（逆拓扑序：底层半成品 → 最终成品） ═══ */}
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
                            class="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded focus-within:ring-2 focus-within:ring-ring"
                          >
                            <Checkbox.Input aria-label={`标记 ${getItemName(step.itemId)} 工序已完成`} />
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
                              {getItemName(step.itemId)}
                            </span>
                          </A>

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
