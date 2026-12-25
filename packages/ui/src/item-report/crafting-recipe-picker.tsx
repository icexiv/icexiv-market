import { createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { Dialog } from '@kobalte/core/dialog'
import { Popover } from '@kobalte/core/popover'
import {
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  isCrystalItem,
  type EvaluatedCraftingNode,
  type EvaluatedRecipe,
  type RecipeIngredient,
} from '@xiv-market/shared'
import { formatGil } from '../format'
import { ItemIcon } from '../item-icon'

/** 响应式断点信号：与 Tailwind `sm` (< 640px) 严格对齐 */
export function useIsMobile(): () => boolean {
  const query = '(max-width: 639px)'
  const [isMobile, setIsMobile] = createSignal(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false,
  )

  onMount(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(query)
    setIsMobile(mql.matches)
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches)
    mql.addEventListener('change', handler)
    onCleanup(() => mql.removeEventListener('change', handler))
  })

  return isMobile
}

/** 宽屏双列断点信号：与 Tailwind `xl` (>= 1280px) 严格对齐 */
export function useIsWideDesktop(): () => boolean {
  const query = '(min-width: 1280px)'
  const [isWide, setIsWide] = createSignal(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false,
  )

  onMount(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(query)
    setIsWide(mql.matches)
    const handler = (e: MediaQueryListEvent) => setIsWide(e.matches)
    mql.addEventListener('change', handler)
    onCleanup(() => mql.removeEventListener('change', handler))
  })

  return isWide
}

/**
 * 提取多条配方之间「真正差异化」的非水晶材料（隐藏所有配方都完全相同的公共材料，如幻象棱晶的「纯净棱晶 ×1」），
 * 让用户一眼看出各候选配方到底差在哪里。
 */
function computeDiffIngredients(
  recipes: readonly EvaluatedRecipe[],
  target: EvaluatedRecipe,
): RecipeIngredient[] {
  const nonCrystals = target.recipe.ingredients.filter(([id]) => !isCrystalItem(id))
  if (recipes.length <= 1) return nonCrystals

  // 统计每个 "itemId:qty" 在多少条配方里出现
  const freq = new Map<string, number>()
  for (const r of recipes) {
    const seenInRecipe = new Set<string>()
    for (const [id, qty] of r.recipe.ingredients) {
      if (isCrystalItem(id)) continue
      const key = `${id}:${qty}`
      if (!seenInRecipe.has(key)) {
        seenInRecipe.add(key)
        freq.set(key, (freq.get(key) ?? 0) + 1)
      }
    }
  }

  const diff = nonCrystals.filter(([id, qty]) => (freq.get(`${id}:${qty}`) ?? 0) < recipes.length)
  return diff.length > 0 ? diff : nonCrystals
}

/**
 * 同构配方（仅水晶不同的多职业配方）行内职业图标切换栏：复用 FFXIV 能工巧匠职业图标一键切换，
 * 固定宽高零布局抖动，并在悬浮 tooltip 与 aria-label 中保留完整职业名、等级与单件成本。
 */
export function CrystalJobPills(props: {
  node: EvaluatedCraftingNode
  onSelectRecipe: (recipeId: number) => void
  compact?: boolean
  resolveItemName?: (itemId: number) => string
}) {
  const resolveName = (id: number) => props.resolveItemName?.(id) ?? getItemName(id)
  const selectedId = () => props.node.selectedRecipe?.recipe.id
  const bestId = () => props.node.bestRecipe?.recipe.id

  return (
    <span
      class="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-muted/65 p-0.5"
      role="group"
      aria-label={`${resolveName(props.node.itemId)} 可选制作职业`}
    >
      <For each={props.node.evaluatedRecipes}>
        {(entry) => {
          const active = () => entry.recipe.id === selectedId()
          const isCheapest = () =>
            entry.recipe.id === bestId() &&
            props.node.evaluatedRecipes.length > 1 &&
            entry.missingCount === 0 &&
            entry.unitCost > 0
          const jobName = () => getCraftJobName(entry.recipe.job)
          const iconId = () => getCraftJobIconId(entry.recipe.job)
          const starsText = () => (entry.recipe.stars ? '★'.repeat(entry.recipe.stars) : '')
          const title = () => {
            const costText =
              entry.unitCost > 0
                ? `约 ${formatGil(entry.unitCost)} Gil/件${entry.missingCount > 0 ? '+' : ''}`
                : '暂无报价'
            return `${jobName()} · Lv.${entry.recipe.level}${starsText()} · ${costText}${isCheapest() ? ' · 最省' : ''}`
          }

          return (
            <ButtonPrimitive
              type="button"
              data-job={entry.recipe.job}
              data-recipe-id={entry.recipe.id}
              aria-pressed={active()}
              aria-label={`切换为${jobName()}配方（Lv.${entry.recipe.level}${starsText()}${isCheapest() ? '，最省' : ''}）`}
              title={title()}
              onClick={(e: MouseEvent) => {
                e.stopPropagation()
                props.onSelectRecipe(entry.recipe.id)
              }}
              class={
                'relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded transition-[background-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
                (props.compact ? 'size-6.5' : 'size-5.5') +
                ' ' +
                (active()
                  ? 'bg-background opacity-100 shadow-2xs ring-1 ring-foreground/20'
                  : 'opacity-55 hover:bg-background/70 hover:opacity-100')
              }
            >
              <ItemIcon
                urls={getIconUrl(iconId())}
                class={props.compact ? 'size-4.5 rounded-[3px]' : 'size-4 rounded-[3px]'}
              />
              <Show when={isCheapest() && !active()}>
                <span
                  class="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-emerald-600"
                  aria-hidden="true"
                />
              </Show>
            </ButtonPrimitive>
          )
        }}
      </For>
    </span>
  )
}

export function RecipeOptionList(props: {
  node: EvaluatedCraftingNode
  ready: boolean
  onSelect: (recipeId: number) => void
  touchFriendly?: boolean
  resolveItemName?: (itemId: number) => string
  resolveItemIconUrl?: (itemId: number) => string[]
}) {
  const resolveName = (id: number) => props.resolveItemName?.(id) ?? getItemName(id)
  const resolveIconUrl = (id: number) => props.resolveItemIconUrl?.(id) ?? getItemIconUrl(id)
  const selectedId = () => props.node.selectedRecipe?.recipe.id
  const recipes = () => props.node.rankedRecipes
  const bestUnitCost = createMemo(() => {
    const first = recipes()[0]
    return first && first.missingCount === 0 && props.ready ? first.unitCost : null
  })

  return (
    <div class="divide-y divide-border/70">
      <For each={recipes()}>
        {(entry, idx) => {
          const active = () => entry.recipe.id === selectedId()
          const isBest = () => entry.isBest && entry.missingCount === 0 && props.ready
          const diffIngs = createMemo(() => computeDiffIngredients(recipes(), entry))
          const delta = createMemo(() => {
            const best = bestUnitCost()
            if (best === null || entry.missingCount > 0 || !props.ready) return null
            const d = Math.round(entry.unitCost - best)
            return d > 0 ? d : null
          })

          return (
            <ButtonPrimitive
              type="button"
              onClick={() => props.onSelect(entry.recipe.id)}
              aria-pressed={active()}
              class={
                'flex w-full cursor-pointer items-center gap-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ' +
                (props.touchFriendly ? 'min-h-13 px-3.5 py-2.5' : 'px-2.5 py-2') +
                ' ' +
                (active() ? 'bg-accent/80' : 'hover:bg-accent/50')
              }
            >
              <ItemIcon
                urls={getIconUrl(getCraftJobIconId(entry.recipe.job))}
                class="size-5 shrink-0 rounded-xs"
              />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-medium text-foreground">
                    {getCraftJobName(entry.recipe.job)}
                  </span>
                  <Show when={entry.recipe.level > 0}>
                    <span class="text-[11px] tabular-nums text-muted-foreground">
                      Lv.{entry.recipe.level}{entry.recipe.stars ? '★'.repeat(entry.recipe.stars!) : ''}
                    </span>
                  </Show>
                  <Show when={entry.recipe.yield > 1}>
                    <span class="text-[11px] tabular-nums text-muted-foreground">
                      产×{entry.recipe.yield}
                    </span>
                  </Show>
                  <Show when={isBest()}>
                    <span class="inline-flex h-4 items-center rounded bg-emerald-50 px-1 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                      最省
                    </span>
                  </Show>
                </div>
                <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                  <For each={diffIngs()}>
                    {([ingId, qty]) => (
                      <span class="inline-flex items-center gap-1 truncate">
                        <ItemIcon urls={resolveIconUrl(ingId)} class="size-3.5 shrink-0 rounded-[2px]" />
                        <span class="truncate">{resolveName(ingId)}</span>
                        <span class="tabular-nums">×{qty}</span>
                      </span>
                    )}
                  </For>
                  <Show when={diffIngs().length === 0}>
                    <span>配方 #{idx() + 1}</span>
                  </Show>
                </div>
              </div>

              <div class="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
                <Show
                  when={props.ready}
                  fallback={<span class="text-xs text-muted-foreground">…</span>}
                >
                  <span class={'text-xs font-medium ' + (isBest() ? 'text-emerald-700' : 'text-foreground')}>
                    {entry.unitCost > 0 ? formatGil(entry.unitCost) : '—'}
                    <Show when={entry.missingCount > 0}>
                      <span class="text-muted-foreground">+</span>
                    </Show>
                  </span>
                  <Show when={delta() !== null}>
                    <span class="text-[10px] text-muted-foreground">
                      +{formatGil(delta()!)}
                    </span>
                  </Show>
                  <Show when={entry.missingCount > 0}>
                    <span class="text-[10px] text-muted-foreground">
                      缺 {entry.missingCount} 项
                    </span>
                  </Show>
                </Show>
              </div>

              <span class="flex size-4 shrink-0 items-center justify-center text-foreground" aria-hidden="true">
                <Show when={active()}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="size-3.5">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                </Show>
              </span>
            </ButtonPrimitive>
          )
        }}
      </For>
    </div>
  )
}

/**
 * 多材料配方切换器：
 * - 桌面端（>= 640px）：Kobalte Popover（迷你配方对比条）
 * - 移动端（< 640px）：Kobalte Dialog 底部抽屉（Bottom Sheet），大拇指友好操作
 */
export function MultiRecipePicker(props: {
  node: EvaluatedCraftingNode
  ready: boolean
  isMobile: boolean
  onSelectRecipe: (recipeId: number) => void
  labelOverride?: string
  triggerClass?: string
  resolveItemName?: (itemId: number) => string
  resolveItemIconUrl?: (itemId: number) => string[]
}) {
  const resolveName = (id: number) => props.resolveItemName?.(id) ?? getItemName(id)
  const resolveIconUrl = (id: number) => props.resolveItemIconUrl?.(id) ?? getItemIconUrl(id)
  const [open, setOpen] = createSignal(false)

  const totalCount = () => props.node.rankedRecipes.length
  const selectedIndex = createMemo(() => {
    const id = props.node.selectedRecipe?.recipe.id
    const idx = props.node.rankedRecipes.findIndex((r) => r.recipe.id === id)
    return idx >= 0 ? idx + 1 : 1
  })
  const selectedJobName = () => {
    const recipe = props.node.selectedRecipe?.recipe
    return recipe ? getCraftJobName(recipe.job) : '配方'
  }
  const selectedJobIconId = () => {
    const recipe = props.node.selectedRecipe?.recipe
    return recipe ? getCraftJobIconId(recipe.job) : 0
  }

  const handleSelect = (recipeId: number) => {
    props.onSelectRecipe(recipeId)
    setOpen(false)
  }

  const baseTriggerClass = () =>
    'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-background font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
    (props.isMobile ? 'min-h-6.5 px-1.5 text-[11px]' : 'h-6 px-1.5 text-[11px]') +
    ' ' +
    (props.triggerClass ?? '')

  const triggerContent = () => (
    <Show
      when={!props.labelOverride}
      fallback={<span>{props.labelOverride}</span>}
    >
      <>
        <Show when={selectedJobIconId() > 0}>
          <ItemIcon
            urls={getIconUrl(selectedJobIconId())}
            class="size-4 shrink-0 rounded-[3px]"
          />
        </Show>
        <span class="tabular-nums">
          {selectedIndex()}/{totalCount()}
        </span>
      </>
    </Show>
  )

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

  return (
    <Show
      when={props.isMobile}
      fallback={
        <Popover open={open()} onOpenChange={setOpen} placement="bottom-start" gutter={6}>
          <Popover.Trigger
            type="button"
            class={baseTriggerClass()}
            onClick={(e: MouseEvent) => e.stopPropagation()}
            aria-label={`选择 ${resolveName(props.node.itemId)} 的制作配方（当前：${selectedJobName()}，第 ${selectedIndex()}/${totalCount()} 个）`}
            title={`${selectedJobName()} · 共 ${totalCount()} 个不同材料配方，点击对比切换`}
          >
            {triggerContent()}
            {chevron}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              class="z-50 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-md outline-none"
              onClick={(e: MouseEvent) => e.stopPropagation()}
            >
              <div class="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
                <div class="flex min-w-0 items-center gap-1.5">
                  <ItemIcon urls={resolveIconUrl(props.node.itemId)} class="size-4.5 shrink-0 rounded-xs" />
                  <Popover.Title class="truncate text-xs font-semibold text-foreground">
                    {resolveName(props.node.itemId)}
                  </Popover.Title>
                  <span class="shrink-0 text-[11px] text-muted-foreground">
                    {totalCount()} 配方
                  </span>
                </div>
                <span class="shrink-0 text-[10px] text-muted-foreground">单件成本</span>
              </div>
              <div class="max-h-96 overflow-y-auto">
                <RecipeOptionList
                  node={props.node}
                  ready={props.ready}
                  onSelect={handleSelect}
                  resolveItemName={props.resolveItemName}
                  resolveItemIconUrl={props.resolveItemIconUrl}
                />
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover>
      }
    >
      {/* 移动端：底部抽屉（Bottom Sheet） */}
      <Dialog open={open()} onOpenChange={setOpen}>
        <Dialog.Trigger
          type="button"
          class={baseTriggerClass()}
          onClick={(e: MouseEvent) => e.stopPropagation()}
          aria-label={`选择 ${resolveName(props.node.itemId)} 的制作配方（当前：${selectedJobName()}，第 ${selectedIndex()}/${totalCount()} 个）`}
          title={`${selectedJobName()} · 共 ${totalCount()} 个不同材料配方，点击对比切换`}
        >
          {triggerContent()}
          {chevron}
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay class="fixed inset-0 z-50 bg-black/45" />
          <div class="pointer-events-none fixed inset-0 z-50 flex items-end justify-center">
            <Dialog.Content
              class="pointer-events-auto flex max-h-[78dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card text-card-foreground shadow-lg outline-none"
              onClick={(e: MouseEvent) => e.stopPropagation()}
            >
              {/* 顶部抓手指示条 */}
              <div class="flex justify-center pt-2.5 pb-1" aria-hidden="true">
                <span class="h-1 w-9 rounded-full bg-muted-foreground/25" />
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-border px-4 pt-1 pb-2.5">
                <div class="flex min-w-0 items-center gap-2">
                  <ItemIcon urls={resolveIconUrl(props.node.itemId)} class="size-5 shrink-0 rounded-xs" />
                  <div class="min-w-0">
                    <Dialog.Title class="truncate text-sm font-semibold text-foreground">
                      切换配方 · {resolveName(props.node.itemId)}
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
                  node={props.node}
                  ready={props.ready}
                  onSelect={handleSelect}
                  touchFriendly
                  resolveItemName={props.resolveItemName}
                  resolveItemIconUrl={props.resolveItemIconUrl}
                />
              </div>
            </Dialog.Content>
          </div>
        </Dialog.Portal>
      </Dialog>
    </Show>
  )
}
