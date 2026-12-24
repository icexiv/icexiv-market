import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { Dialog } from '@kobalte/core/dialog'
import { Popover } from '@kobalte/core/popover'
import {
  getLegacyChinaDcGroup,
  worldDirectory,
  type CraftingPurchaseScope,
  type CrossWorldPlanSummary,
  type CrossWorldPurchaseAnalysis,
} from '@xiv-market/shared'
import { formatGil } from '../format'
import { DcBadge } from '../world-badge'

function formatDelta(delta: number | null, isSameAsAll: boolean): string | null {
  if (isSameAsAll) return '同最低'
  if (delta === null || !Number.isFinite(delta) || delta <= 0) return null
  return `+${formatGil(delta)}`
}

function isScopeSelected(current: CraftingPurchaseScope, plan: CrossWorldPlanSummary): boolean {
  if (plan.kind === 'all') return current.kind === 'all'
  if (plan.kind === 'limit') {
    return current.kind === 'limit' && current.maxWorlds === plan.maxWorlds
  }
  return current.kind === 'world' && current.worldId === plan.worldIds[0]
}

function toPurchaseScope(plan: CrossWorldPlanSummary): CraftingPurchaseScope {
  if (plan.kind === 'all') return { kind: 'all' }
  if (plan.kind === 'limit' && plan.maxWorlds) {
    return { kind: 'limit', maxWorlds: plan.maxWorlds, worldIds: plan.usedWorldIds }
  }
  return { kind: 'world', worldId: plan.worldIds[0]! }
}

function PurchaseScopeContent(props: {
  analysis: CrossWorldPurchaseAnalysis
  scope: CraftingPurchaseScope
  baseScopeLabel: string
  ready: boolean
  touchFriendly?: boolean
  onSelect: (next: CraftingPurchaseScope) => void
}) {
  const [query, setQuery] = createSignal('')
  const dir = () => worldDirectory()

  const worldNameOf = (id: number) => dir().worldName(id) ?? `#${id}`
  const isUnifiedWorld = (id: number) => dir().isUnifiedWorldId(id)
  const dcNameOf = (id: number) => (isUnifiedWorld(id) ? null : dir().dcNameById(id))

  const filteredSingleWorlds = createMemo(() => {
    const q = query().trim().toLowerCase()
    const list = props.analysis.singleWorlds
    if (!q) return list
    return list.filter((plan) => {
      const wid = plan.worldIds[0]
      if (wid == null) return false
      const name = worldNameOf(wid)
      if (name.toLowerCase().includes(q)) return true
      const legacy = getLegacyChinaDcGroup(name)
      if (legacy && (
        legacy.dcName.toLowerCase().includes(q) ||
        legacy.label.toLowerCase().includes(q) ||
        legacy.shortName.toLowerCase().includes(q)
      )) {
        return true
      }
      const dc = dcNameOf(wid)
      return Boolean(dc && dc.toLowerCase().includes(q))
    })
  })

  const rowPad = () => (props.touchFriendly ? 'min-h-12 px-4 py-2.5' : 'px-3 py-2')

  const renderPlanRow = (plan: CrossWorldPlanSummary, title: string, subtitle?: string, showDc?: boolean) => {
    const selected = () => isScopeSelected(props.scope, plan)
    const deltaLabel = () => formatDelta(plan.deltaFromAll, plan.isSameAsAll)
    const singleWid = () => (plan.kind === 'world' ? plan.worldIds[0] : undefined)
    const dc = () => (showDc && singleWid() != null ? dcNameOf(singleWid()!) : null)

    return (
      <ButtonPrimitive
        type="button"
        data-purchase-option={plan.id}
        aria-pressed={selected()}
        onClick={() => props.onSelect(toPurchaseScope(plan))}
        class={
          'flex w-full cursor-pointer items-center justify-between gap-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ' +
          rowPad() +
          ' ' +
          (selected() ? 'bg-accent/80' : 'hover:bg-accent/50')
        }
      >
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5">
            <Show when={dc()}>
              {(dcName) => <DcBadge dcName={dcName()} class="size-3.5 shrink-0 border-transparent text-[9px]" />}
            </Show>
            <span class="truncate text-xs font-medium text-foreground">{title}</span>
            <Show when={plan.missingCount > 0}>
              <span class="shrink-0 rounded border border-amber-200/90 bg-amber-50/90 px-1 py-px text-[10px] font-medium tabular-nums text-amber-800">
                缺 {plan.missingCount} 项
              </span>
            </Show>
          </div>
          <Show when={subtitle}>
            <div class="mt-0.5 truncate text-[11px] text-muted-foreground">{subtitle}</div>
          </Show>
        </div>

        <div class="flex shrink-0 items-center gap-2 tabular-nums">
          <div class="flex flex-col items-end">
            <span class="text-xs font-medium text-foreground">
              {props.ready
                ? (plan.coveredCount > 0 ? formatGil(plan.totalCost) : '—')
                : '…'}
              <Show when={props.ready && plan.missingCount > 0 && plan.coveredCount > 0}>
                <span class="text-muted-foreground">+</span>
              </Show>
            </span>
            <Show when={props.ready && plan.kind === 'all'}>
              <span class="text-[10px] font-medium text-emerald-700">最低</span>
            </Show>
            <Show when={props.ready && plan.kind !== 'all' && plan.missingCount <= props.analysis.all.missingCount && deltaLabel()}>
              {(label) => (
                <span class={'text-[10px] ' + (plan.isSameAsAll ? 'font-medium text-emerald-700' : 'text-muted-foreground')}>
                  {label()}
                </span>
              )}
            </Show>
          </div>

          <span class="flex size-3.5 shrink-0 items-center justify-center text-foreground" aria-hidden="true">
            <Show when={selected()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="size-3.5">
                <path d="m5 12 4 4L19 6" />
              </svg>
            </Show>
          </span>
        </div>
      </ButtonPrimitive>
    )
  }

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      {/* 跨服策略对比 */}
      <div class="border-b border-border/70 bg-muted/30 px-3 py-1 text-[10px] font-medium text-muted-foreground">
        跨服策略对比
      </div>
      <div class="divide-y divide-border/60">
        {renderPlanRow(
          props.analysis.all,
          `${props.baseScopeLabel}最低（不限跨服）`,
          props.analysis.all.usedWorldIds.length > 1
            ? `需跨 ${props.analysis.all.usedWorldIds.length} 服`
            : props.analysis.all.usedWorldIds.length === 1
              ? `仅需 1 服（${worldNameOf(props.analysis.all.usedWorldIds[0]!)}）`
              : '当前无板子采购项',
        )}
        <For each={props.analysis.limitPlans}>
          {(plan) => {
            const label = () =>
              plan.maxWorlds === 1
                ? '单服买齐最优 (1 服)'
                : `最多 ${plan.maxWorlds} 服`
            const worldsText = () => plan.usedWorldIds.map(worldNameOf).join(' + ')
            return renderPlanRow(plan, label(), worldsText())
          }}
        </For>
      </div>

      {/* 指定单服买齐 */}
      <div class="flex items-center justify-between gap-2 border-y border-border/70 bg-muted/30 px-3 py-1.5">
        <span class="shrink-0 text-[10px] font-medium text-muted-foreground">
          指定单服买齐 ({props.analysis.singleWorlds.length})
        </span>
        <input
          type="search"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          placeholder="搜索服务器..."
          aria-label="搜索指定单服"
          class="h-6 w-32 rounded border border-input bg-background px-2 text-[11px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:w-36"
        />
      </div>

      <div class={props.touchFriendly ? 'flex-1 overflow-y-auto pb-[max(0.75rem,env(safe-area-inset-bottom))]' : 'max-h-60 overflow-y-auto'}>
        <Show
          when={filteredSingleWorlds().length > 0}
          fallback={
            <div class="px-3 py-4 text-center text-xs text-muted-foreground">
              没有匹配「{query()}」的服务器
            </div>
          }
        >
          <div class="divide-y divide-border/50">
            <For each={filteredSingleWorlds()}>
              {(plan) => {
                const wid = plan.worldIds[0]!
                return renderPlanRow(plan, worldNameOf(wid), undefined, true)
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}

export interface PurchaseScopePickerProps {
  scope: CraftingPurchaseScope
  baseScopeLabel: string
  candidateWorldCount: number
  ready: boolean
  isMobile: boolean
  /** 仅打开或需要展示涉及服数时提供求解结果 */
  usedWorldCount: number
  computeAnalysis: () => CrossWorldPurchaseAnalysis
  onSelect: (next: CraftingPurchaseScope) => void
}

/**
 * 采购范围与跨服方案一体化下拉对比选择器：
 * - 桌面端：Kobalte Popover（分组对比 + 服务器搜索）
 * - 移动端：Kobalte Dialog 底部抽屉（Bottom Sheet）
 */
export function PurchaseScopePicker(props: PurchaseScopePickerProps) {
  const [open, setOpen] = createSignal(false)
  const dir = () => worldDirectory()

  // 仅当打开面板时再运行完整跨服求解，平时零开销
  const analysis = createMemo(() => (open() ? props.computeAnalysis() : null))

  // 若父级范围切换为全区，收起可能残留的面板
  createEffect(() => {
    props.baseScopeLabel
    setOpen(false)
  })

  const isFiltered = () => props.scope.kind !== 'all'

  const triggerLabel = () => {
    const s = props.scope
    if (s.kind === 'all') {
      if (props.ready && props.usedWorldCount > 1) {
        return `采购: ${props.baseScopeLabel} · ${props.usedWorldCount}服`
      }
      return `采购: ${props.baseScopeLabel}`
    }
    if (s.kind === 'limit') {
      if (s.maxWorlds === 1) {
        const w = s.worldIds[0] != null ? dir().worldName(s.worldIds[0]) : null
        return w ? `采购: ${w}` : '采购: 单服最优'
      }
      return `采购: 最多 ${s.maxWorlds} 服`
    }
    const w = dir().worldName(s.worldId) ?? `#${s.worldId}`
    return `采购: ${w}`
  }

  const triggerTitle = () => {
    const s = props.scope
    if (s.kind === 'all') {
      return `当前按${props.baseScopeLabel}最低价采购，点击对比跨服上限与单服买齐方案`
    }
    if (s.kind === 'limit') {
      const names = s.worldIds.map((id) => dir().worldName(id) ?? `#${id}`).join(' + ')
      return `已限定在 ${names} 采购（点击切换其他跨服/单服方案）`
    }
    const name = dir().worldName(s.worldId) ?? `#${s.worldId}`
    return `已限定单服「${name}」采购（点击切换其他方案）`
  }

  const triggerClass = () =>
    'inline-flex h-7 max-w-44 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-none ' +
    (isFiltered()
      ? 'border-foreground/25 bg-secondary text-foreground hover:bg-accent'
      : 'border-border bg-background text-foreground hover:bg-accent')

  const chevron = (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-3 shrink-0 text-muted-foreground"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )

  const handleSelect = (next: CraftingPurchaseScope) => {
    props.onSelect(next)
    setOpen(false)
  }

  return (
    <Show
      when={props.isMobile}
      fallback={
        <Popover open={open()} onOpenChange={setOpen} placement="bottom-start" gutter={6}>
          <Popover.Trigger
            type="button"
            data-purchase-scope-trigger
            class={triggerClass()}
            title={triggerTitle()}
            aria-label={`切换材料采购范围，当前：${triggerLabel()}`}
          >
            <span class="truncate">{triggerLabel()}</span>
            {chevron}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              data-purchase-scope-panel
              class="z-50 flex max-h-[min(32rem,calc(100vh-4rem))] w-[min(23rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-md outline-none"
              onClick={(e: MouseEvent) => e.stopPropagation()}
            >
              <div class="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
                <div class="min-w-0">
                  <Popover.Title class="text-xs font-semibold text-foreground">
                    采购范围与跨服方案
                  </Popover.Title>
                  <p class="text-[10px] text-muted-foreground">
                    基于已加载的 {props.candidateWorldCount} 服挂单估算
                  </p>
                </div>
                <span class="shrink-0 text-[10px] text-muted-foreground">总价 / 差价</span>
              </div>
              <Show when={analysis()}>
                {(a) => (
                  <PurchaseScopeContent
                    analysis={a()}
                    scope={props.scope}
                    baseScopeLabel={props.baseScopeLabel}
                    ready={props.ready}
                    onSelect={handleSelect}
                  />
                )}
              </Show>
            </Popover.Content>
          </Popover.Portal>
        </Popover>
      }
    >
      <Dialog open={open()} onOpenChange={setOpen}>
        <Dialog.Trigger
          type="button"
          data-purchase-scope-trigger
          class={triggerClass()}
          title={triggerTitle()}
          aria-label={`切换材料采购范围，当前：${triggerLabel()}`}
        >
          <span class="truncate">{triggerLabel()}</span>
          {chevron}
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay class="fixed inset-0 z-50 bg-black/45" />
          <div class="pointer-events-none fixed inset-0 z-50 flex items-end justify-center">
            <Dialog.Content
              data-purchase-scope-panel
              class="pointer-events-auto flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card text-card-foreground shadow-lg outline-none"
              onClick={(e: MouseEvent) => e.stopPropagation()}
            >
              <div class="flex justify-center pt-2.5 pb-1" aria-hidden="true">
                <span class="h-1 w-9 rounded-full bg-muted-foreground/25" />
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-border px-4 pt-1 pb-2.5">
                <div class="min-w-0">
                  <Dialog.Title class="text-sm font-semibold text-foreground">
                    采购范围与跨服方案
                  </Dialog.Title>
                  <Dialog.Description class="text-[11px] text-muted-foreground">
                    基于已加载的 {props.candidateWorldCount} 服实时挂单对比，零额外请求
                  </Dialog.Description>
                </div>
                <Dialog.CloseButton
                  type="button"
                  aria-label="关闭采购范围面板"
                  class="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="size-4" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </Dialog.CloseButton>
              </div>
              <Show when={analysis()}>
                {(a) => (
                  <PurchaseScopeContent
                    analysis={a()}
                    scope={props.scope}
                    baseScopeLabel={props.baseScopeLabel}
                    ready={props.ready}
                    touchFriendly
                    onSelect={handleSelect}
                  />
                )}
              </Show>
            </Dialog.Content>
          </div>
        </Dialog.Portal>
      </Dialog>
    </Show>
  )
}
