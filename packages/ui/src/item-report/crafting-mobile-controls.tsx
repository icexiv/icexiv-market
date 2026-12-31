import { createMemo, createSignal, Show } from 'solid-js'
import { Dialog } from '@kobalte/core/dialog'
import { DropdownMenu } from '@kobalte/core/dropdown-menu'
import { Tabs as TabsPrimitive } from '@kobalte/core/tabs'
import {
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  type CraftingRootComparison,
  type EvaluatedCraftingNode,
} from '@xiv-market/shared'
import { formatGil } from '../format'
import { ItemIcon } from '../item-icon'
import { Skeleton } from '../skeleton'
import { RecipeOptionList } from './crafting-recipe-picker'

export type MobileCraftComparison = CraftingRootComparison | null

/**
 * 移动端顶部单颗职业胶囊：
 * - 多配方（同构多职业或不同材料多配方）：展示 `[图标 职业 · 1/N ▾]`，点击拉起统一配方对比 Bottom Sheet；
 * - 单配方：展示静态 `[图标 职业]`。
 */
export function MobileRootJobPill(props: {
  root: EvaluatedCraftingNode
  ready: boolean
  onSelectRecipe: (recipeId: number) => void
}) {
  const [open, setOpen] = createSignal(false)

  const activeRecipe = () => props.root.selectedRecipe?.recipe ?? null
  const totalCount = () => props.root.rankedRecipes.length
  const selectedIndex = createMemo(() => {
    const id = activeRecipe()?.id
    const idx = props.root.rankedRecipes.findIndex((r) => r.recipe.id === id)
    return idx >= 0 ? idx + 1 : 1
  })
  const jobName = () => (activeRecipe() ? getCraftJobName(activeRecipe()!.job) : '制作')
  const jobIconId = () => (activeRecipe() ? getCraftJobIconId(activeRecipe()!.job) : 0)

  const handleSelect = (recipeId: number) => {
    props.onSelectRecipe(recipeId)
    setOpen(false)
  }

  return (
    <Show
      when={totalCount() > 1}
      fallback={
        <span
          data-mobile-job-pill="static"
          class="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-muted/65 px-2 text-xs font-medium text-foreground"
        >
          <Show when={jobIconId() > 0}>
            <ItemIcon urls={getIconUrl(jobIconId())} class="size-4 shrink-0 rounded-[3px]" />
          </Show>
          <span class="whitespace-nowrap">{jobName()}</span>
        </span>
      }
    >
      <Dialog open={open()} onOpenChange={setOpen}>
        <Dialog.Trigger
          type="button"
          data-mobile-job-pill="picker"
          aria-label={`选择制作职业与配方（当前：${jobName()}，第 ${selectedIndex()}/${totalCount()} 个）`}
          class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Show when={jobIconId() > 0}>
            <ItemIcon urls={getIconUrl(jobIconId())} class="size-4 shrink-0 rounded-[3px]" />
          </Show>
          <span class="whitespace-nowrap">{jobName()}</span>
          <span class="text-[11px] font-normal tabular-nums text-muted-foreground">
            · {selectedIndex()}/{totalCount()}
          </span>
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
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay class="fixed inset-0 z-50 bg-black/45" />
          <div class="pointer-events-none fixed inset-0 z-50 flex items-end justify-center">
            <Dialog.Content
              data-mobile-job-sheet
              class="pointer-events-auto flex max-h-[78dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card text-card-foreground shadow-lg outline-none"
              onClick={(e: MouseEvent) => e.stopPropagation()}
            >
              <div class="flex justify-center pt-2.5 pb-1" aria-hidden="true">
                <span class="h-1 w-9 rounded-full bg-muted-foreground/25" />
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-border px-4 pt-1 pb-2.5">
                <div class="flex min-w-0 items-center gap-2">
                  <ItemIcon urls={getItemIconUrl(props.root.itemId)} class="size-5 shrink-0 rounded-xs" />
                  <div class="min-w-0">
                    <Dialog.Title class="truncate text-sm font-semibold text-foreground">
                      切换职业与配方 · {getItemName(props.root.itemId)}
                    </Dialog.Title>
                    <Dialog.Description class="text-[11px] text-muted-foreground">
                      共 {totalCount()} 条候选配方，按实时单件成本升序排列
                    </Dialog.Description>
                  </div>
                </div>
                <Dialog.CloseButton
                  type="button"
                  aria-label="关闭配方选择"
                  class="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="size-4" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </Dialog.CloseButton>
              </div>
              <div class="flex-1 overflow-y-auto pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <RecipeOptionList
                  node={props.root}
                  ready={props.ready}
                  onSelect={handleSelect}
                  touchFriendly
                />
              </div>
            </Dialog.Content>
          </div>
        </Dialog.Portal>
      </Dialog>
    </Show>
  )
}

/**
 * 移动端第 2 行单行工具栏右侧 `[ ⋯ ]` 更多操作菜单：
 * 收纳低频动作（全部收起、叶子优先 HQ / 全 NQ、有覆写时的按最优恢复），消灭孤儿换行。
 */
export function MobileOverflowMenu(props: {
  hasCraftableChildren: boolean
  hasExpandedRows: boolean
  hasAnyHqCandidate: boolean
  hasAnyHqBuyLeaf: boolean
  hasNodeOverrides: boolean
  onCollapseAll: () => void
  onToggleBulkQuality: () => void
  onResetNodeOverrides: () => void
}) {
  return (
    <DropdownMenu placement="bottom-end" gutter={6}>
      <DropdownMenu.Trigger
        type="button"
        data-mobile-more-actions
        aria-label={props.hasNodeOverrides ? '更多操作（当前含手动调整）' : '更多操作'}
        title="更多配方操作"
        class="relative ml-auto inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg viewBox="0 0 24 24" fill="currentColor" class="size-4" aria-hidden="true">
          <circle cx="5" cy="12" r="1.75" />
          <circle cx="12" cy="12" r="1.75" />
          <circle cx="19" cy="12" r="1.75" />
        </svg>
        <Show when={props.hasNodeOverrides}>
          <span
            data-mobile-override-dot
            class="absolute top-1 right-1 size-1.5 rounded-full bg-emerald-600"
            aria-hidden="true"
          />
        </Show>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          data-mobile-more-menu
          class="z-50 min-w-44 overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none"
        >
          <DropdownMenu.Item
            disabled={!props.hasCraftableChildren || !props.hasExpandedRows}
            onSelect={props.onCollapseAll}
            class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40"
          >
            <span>全部收起</span>
            <span class="text-[10px] font-normal text-muted-foreground">改为直购</span>
          </DropdownMenu.Item>

          <DropdownMenu.Item
            disabled={!props.hasAnyHqCandidate && !props.hasAnyHqBuyLeaf}
            onSelect={props.onToggleBulkQuality}
            class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40"
          >
            <span>{props.hasAnyHqBuyLeaf ? '全部复原 NQ' : '叶子优先 HQ'}</span>
            <span class="text-[10px] font-normal text-amber-700/85">
              {props.hasAnyHqBuyLeaf ? '当前含 HQ' : '批量切品质'}
            </span>
          </DropdownMenu.Item>

          <Show when={props.hasNodeOverrides}>
            <DropdownMenu.Separator class="my-1 h-px bg-border/80" />
            <DropdownMenu.Item
              data-reset-overrides
              onSelect={props.onResetNodeOverrides}
              class="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-emerald-700 outline-none transition-colors data-[highlighted]:bg-emerald-50"
            >
              <span>按最优恢复</span>
              <span class="text-[10px] font-normal text-emerald-700/80">清除节点覆写</span>
            </DropdownMenu.Item>
          </Show>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu>
  )
}

/**
 * 移动端（< sm）合成分析吸底浮动汇总 + 大拇指「成本树 ↔ 采购清单」切换条：
 * z-40 低于 Bottom Sheet / DropdownMenu（z-50），带 safe-area-inset-bottom 适配。
 */
export function MobileCraftBottomBar(props: {
  ready: boolean
  rootProduced: number
  batchPerUnitCost: number
  batchTotalCost: number
  batchMissingCount: number
  shoppingCount: number
  activeTab: 'tree' | 'shopping'
  onTabChange: (tab: 'tree' | 'shopping') => void
  comparison: MobileCraftComparison
  qualitySuffix: string
  isScopeFiltered: boolean
  includeTax?: boolean
}) {
  const isMulti = () => props.rootProduced > 1
  const displayCost = () => (isMulti() ? props.batchPerUnitCost : props.batchTotalCost)

  return (
    <div
      data-mobile-craft-bar
      class="fixed inset-x-0 bottom-0 z-40 border-t border-border/80 bg-background/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_-6px_rgba(0,0,0,0.08)] backdrop-blur-md sm:hidden"
    >
      <div class="flex items-center justify-between gap-2.5">
        <div class="min-w-0 flex-1 tabular-nums">
          <Show
            when={props.ready}
            fallback={
              <div class="space-y-1">
                <Skeleton class="h-4 w-24" />
                <Skeleton class="h-3 w-32" />
              </div>
            }
          >
            <div
              data-mobile-bottom-total
              class="truncate text-sm leading-tight font-semibold text-foreground"
            >
              {formatGil(displayCost())}
              <Show when={props.batchMissingCount > 0}>+</Show>
              <span class="ml-0.5 text-xs font-normal text-muted-foreground">
                {isMulti() ? 'Gil/件' : 'Gil'}
              </span>
              <Show when={isMulti()}>
                <span
                  data-mobile-bottom-batch
                  class="ml-1 text-[11px] font-normal text-muted-foreground"
                >
                  · 批 {formatGil(props.batchTotalCost)}
                  <Show when={props.batchMissingCount > 0}>+</Show>
                </span>
              </Show>
              <Show when={props.includeTax}>
                <span data-mobile-tax-note class="ml-1 text-[10px] font-normal text-muted-foreground">
                  含5%税
                </span>
              </Show>
            </div>
            <div
              data-mobile-bottom-diff
              class="mt-0.5 truncate text-[11px] leading-tight"
            >
              <Show when={props.comparison}>
                {(cmp) => (
                  <>
                    <Show when={cmp().kind === 'craft-cheaper'}>
                      {(() => {
                        const c = () => cmp() as { diffPerUnit: number; diffBatch: number; pct: number }
                        const diffVal = () => (isMulti() ? c().diffPerUnit : c().diffBatch)
                        const unitSuffix = () => (isMulti() ? '/件' : '')
                        return (
                          <span class="font-medium text-emerald-700">
                            <Show
                              when={!isMulti() || Math.round(diffVal()) >= 1}
                              fallback={`较直购${props.qualitySuffix}整批省 ${formatGil(c().diffBatch)} (${c().pct.toFixed(1)}%)`}
                            >
                              较直购{props.qualitySuffix}省 {formatGil(diffVal())}{unitSuffix()} ({c().pct.toFixed(1)}%)
                            </Show>
                          </span>
                        )
                      })()}
                    </Show>
                    <Show when={cmp().kind === 'buy-cheaper'}>
                      {(() => {
                        const c = () => cmp() as { diffPerUnit: number; diffBatch: number }
                        const diffVal = () => (isMulti() ? -c().diffPerUnit : -c().diffBatch)
                        const unitSuffix = () => (isMulti() ? '/件' : '')
                        return (
                          <span class="text-muted-foreground">
                            <Show
                              when={!isMulti() || Math.round(diffVal()) >= 1}
                              fallback={`较直购${props.qualitySuffix}整批贵 ${formatGil(-c().diffBatch)} · 建议直购`}
                            >
                              较直购{props.qualitySuffix}贵 {formatGil(diffVal())}{unitSuffix()} · 建议直购
                            </Show>
                          </span>
                        )
                      })()}
                    </Show>
                    <Show when={cmp().kind === 'incomplete'}>
                      <span class="font-medium text-amber-800">
                        含 {(cmp() as { missing: number }).missing} 项{props.isScopeFiltered ? '无货' : '缺货'}
                      </span>
                    </Show>
                    <Show when={cmp().kind === 'no-buy'}>
                      <span class="text-muted-foreground">板子暂无直购报价</span>
                    </Show>
                    <Show when={cmp().kind === 'equal'}>
                      <span class="text-muted-foreground">与直购持平</span>
                    </Show>
                  </>
                )}
              </Show>
            </div>
          </Show>
        </div>

        <TabsPrimitive
          value={props.activeTab}
          onChange={(val) => props.onTabChange(val as 'tree' | 'shopping')}
          class="shrink-0"
          data-mobile-view-switch
        >
          <TabsPrimitive.List
            aria-label="切换成本树与采购清单"
            class="inline-flex items-center rounded-lg bg-muted p-0.5 text-muted-foreground"
          >
            <TabsPrimitive.Trigger
              value="tree"
              data-mobile-tab="tree"
              class="inline-flex h-8 cursor-pointer items-center justify-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs"
            >
              成本树
            </TabsPrimitive.Trigger>
            <TabsPrimitive.Trigger
              value="shopping"
              data-mobile-tab="shopping"
              class="inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected]:bg-background data-[selected]:text-foreground data-[selected]:shadow-2xs"
            >
              <span>采购清单</span>
              <span class="text-[10px] tabular-nums opacity-75">{props.shoppingCount}</span>
            </TabsPrimitive.Trigger>
          </TabsPrimitive.List>
        </TabsPrimitive>
      </div>
    </div>
  )
}
