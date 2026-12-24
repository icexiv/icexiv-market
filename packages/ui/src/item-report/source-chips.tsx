import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { Dialog } from '@kobalte/core/dialog'
import { Popover } from '@kobalte/core/popover'
import {
  cva,
  type CompactRecipe,
  type ItemExtraEntry,
  type ItemSources,
  type RecipeProductUse,
} from '@xiv-market/shared'
import { ItemIcon } from '../item-icon'
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '../tooltip'
import { useIsMobile } from './crafting-recipe-picker'
import {
  buildDbAnchorHref,
  buildDbItemHref,
  buildSourceTagEntries,
  buildUseTagEntries,
  CHIP_ROW_GAP_PX,
  computeSingleRowVisibleCount,
  MAX_MEASURED_META_CHIPS,
  type MetaTagEntry,
} from './meta-cloud-layout'

export {
  buildDbAnchorHref,
  buildDbItemHref,
  buildSourceTagEntries,
  buildUseTagEntries,
  computeSingleRowVisibleCount,
  MAX_MEASURED_META_CHIPS,
  type MetaTagEntry,
}

const metaChipVariants = cva(
  'group inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border px-2 text-xs font-medium whitespace-nowrap tabular-nums transition-colors',
  {
    variants: {
      tone: {
        default: 'border-border bg-card text-foreground',
        gilAlert: 'border-destructive/35 bg-destructive/5 text-foreground',
      },
      interactive: {
        true: 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        false: 'cursor-default',
      },
      allowShrink: {
        true: 'min-w-0 shrink',
        false: 'shrink-0',
      },
    },
    compoundVariants: [
      {
        tone: 'default',
        interactive: true,
        class: 'hover:border-foreground/20 hover:bg-accent/50',
      },
      {
        tone: 'gilAlert',
        interactive: true,
        class: 'hover:border-destructive/50 hover:bg-destructive/10',
      },
    ],
    defaultVariants: {
      tone: 'default',
      interactive: true,
      allowShrink: false,
    },
  },
)

const OVERFLOW_TRIGGER_CLASS =
  'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-muted/45 px-2 text-xs font-medium whitespace-nowrap tabular-nums text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const POPOVER_RENDER_LIMIT = 80

export interface ItemSourceChipsProps {
  itemId: number
  sources: ItemSources | null
  /** 制作配方（每条配方作为独立标签参与单行动态宽度排布，直跳 DB 对应配方锚点） */
  recipes?: readonly CompactRecipe[]
  /** 下游合成用途（渲染为对称的「用途」单行动态宽度标签云，直跳 DB 物品页） */
  uses?: readonly RecipeProductUse[]
  /** 未来 market.json 增量 u 字段（理符提交/任务提交/兑换素材等） */
  extraUses?: readonly ItemExtraEntry[]
  /** 当前展示口径的最低市场价，用于在 NPC 商店价低于板子时给出轻提示 */
  marketMinPrice?: number | null
  /** 网页端为 true（按容器真实宽度动态单行折叠 + Popover/Bottom Sheet + DB 外链）；截图端为 false（静态来源标签） */
  interactive?: boolean
}

function ExternalLinkIcon(props: { class?: string }) {
  return (
    <svg
      class={props.class ?? 'size-3 shrink-0 text-muted-foreground/55 transition-colors group-hover:text-foreground'}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  )
}

function ChevronDownIcon() {
  return (
    <svg
      class="size-3 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function MetaOverflowContent(props: {
  entries: readonly MetaTagEntry[]
  placeholder: string
  searchAriaLabel: string
  touchFriendly?: boolean
}) {
  const [query, setQuery] = createSignal('')

  const filtered = createMemo(() => {
    const q = query().trim().toLowerCase()
    if (!q) return props.entries
    return props.entries.filter((e) => e.searchText.includes(q))
  })

  const visibleEntries = createMemo(() => filtered().slice(0, POPOVER_RENDER_LIMIT))
  const omittedCount = () => Math.max(0, filtered().length - visibleEntries().length)

  const grouped = createMemo(() => {
    const map = new Map<string, MetaTagEntry[]>()
    for (const item of visibleEntries()) {
      const list = map.get(item.category) ?? []
      list.push(item)
      map.set(item.category, list)
    }
    return Array.from(map.entries())
  })

  const showSearch = () => props.entries.length > 5

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <Show when={showSearch()}>
        <div class="border-b border-border/70 bg-muted/25 px-3 py-2">
          <input
            type="search"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder={props.placeholder}
            aria-label={props.searchAriaLabel}
            class="h-7 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          />
        </div>
      </Show>

      <div
        class={
          props.touchFriendly
            ? 'min-h-0 flex-1 overflow-y-auto pb-[max(0.75rem,env(safe-area-inset-bottom))]'
            : 'min-h-0 max-h-80 flex-1 overflow-y-auto'
        }
      >
        <Show
          when={grouped().length > 0}
          fallback={
            <div class="px-4 py-6 text-center text-xs text-muted-foreground">
              没有匹配「{query()}」的条目
            </div>
          }
        >
          <For each={grouped()}>
            {([category, list]) => (
              <div>
                <Show when={grouped().length > 1}>
                  <div class="sticky top-0 z-10 border-y border-border/60 bg-muted/45 px-3 py-1 text-[10px] font-medium text-muted-foreground first:border-t-0">
                    {category} ({list.length})
                  </div>
                </Show>
                <div class="divide-y divide-border/50">
                  <For each={list}>
                    {(entry) => (
                      <a
                        href={entry.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-meta-popover-link
                        class={
                          'group flex min-w-0 items-center justify-between gap-2 text-xs transition-colors hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ' +
                          (props.touchFriendly ? 'min-h-10 px-3.5 py-2' : 'px-3 py-1.5')
                        }
                      >
                        <div class="flex min-w-0 flex-1 items-center gap-2">
                          <Show
                            when={entry.iconUrls.length > 0}
                            fallback={<span class={`size-1.5 shrink-0 rounded-full ${entry.dotClass}`} aria-hidden="true" />}
                          >
                            <ItemIcon urls={entry.iconUrls} class="size-4.5 shrink-0 rounded-xs" />
                          </Show>
                          <div class="flex min-w-0 flex-1 items-baseline gap-1.5">
                            <Show when={entry.prefix}>
                              <span class="shrink-0 text-[11px] text-muted-foreground">{entry.prefix}</span>
                            </Show>
                            <span class="min-w-0 truncate font-medium text-foreground" title={entry.label}>
                              {entry.label}
                            </span>
                            <Show when={entry.sub}>
                              <span class={'shrink-0 text-[11px] tabular-nums ' + (entry.gilAlert ? 'text-destructive' : 'text-muted-foreground')}>
                                {entry.sub}
                              </span>
                            </Show>
                          </div>
                        </div>
                        <ExternalLinkIcon class="size-3.5 shrink-0 text-muted-foreground/55 transition-colors group-hover:text-foreground" />
                      </a>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
          <Show when={omittedCount() > 0}>
            <div class="border-t border-border/60 bg-muted/20 px-3 py-2 text-center text-[11px] text-muted-foreground">
              还有 {omittedCount()} 项未展开，输入关键词快速筛选
            </div>
          </Show>
        </Show>
      </div>
    </div>
  )
}

function MetaOverflowPicker(props: {
  kind: 'sources' | 'uses'
  title: string
  triggerLabel: string
  totalCount: number
  entries: readonly MetaTagEntry[]
  isMobile: boolean
  resetKey: number
}) {
  const [open, setOpen] = createSignal(false)

  createEffect(() => {
    props.resetKey
    setOpen(false)
  })

  const placeholder = () => (props.kind === 'sources' ? '筛选来源、货币或职业...' : '筛选用途或产物名称...')
  const searchAria = () => (props.kind === 'sources' ? '筛选物品来源' : '筛选物品用途')

  return (
    <Show
      when={props.isMobile}
      fallback={
        <Popover open={open()} onOpenChange={setOpen} placement="bottom-start" gutter={6}>
          <Popover.Trigger
            type="button"
            data-meta-more={props.kind}
            aria-label={`查看全部 ${props.totalCount} 项${props.kind === 'sources' ? '来源' : '用途'}`}
            class={OVERFLOW_TRIGGER_CLASS}
          >
            <span>{props.triggerLabel}</span>
            <ChevronDownIcon />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              data-meta-popover={props.kind}
              class="z-50 flex max-h-[min(28rem,calc(var(--kb-popper-content-available-height,100vh)-1rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-md outline-none"
            >
              <div class="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
                <div class="min-w-0">
                  <Popover.Title class="text-xs font-semibold text-foreground">
                    {props.title} ({props.totalCount})
                  </Popover.Title>
                  <p class="text-[10px] text-muted-foreground">点击条目在新标签页打开 IceXIV DB</p>
                </div>
              </div>
              <MetaOverflowContent
                entries={props.entries}
                placeholder={placeholder()}
                searchAriaLabel={searchAria()}
              />
            </Popover.Content>
          </Popover.Portal>
        </Popover>
      }
    >
      <Dialog open={open()} onOpenChange={setOpen}>
        <Dialog.Trigger
          type="button"
          data-meta-more={props.kind}
          aria-label={`查看全部 ${props.totalCount} 项${props.kind === 'sources' ? '来源' : '用途'}`}
          class={OVERFLOW_TRIGGER_CLASS}
        >
          <span>{props.triggerLabel}</span>
          <ChevronDownIcon />
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay class="fixed inset-0 z-50 bg-black/45" />
          <div class="pointer-events-none fixed inset-0 z-50 flex items-end justify-center">
            <Dialog.Content
              data-meta-popover={props.kind}
              class="pointer-events-auto flex max-h-[78dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-border bg-card text-card-foreground shadow-lg outline-none"
            >
              <div class="flex justify-center pt-2 pb-0.5" aria-hidden="true">
                <span class="h-1 w-9 rounded-full bg-muted-foreground/25" />
              </div>
              <div class="flex items-center justify-between gap-2 border-b border-border px-3.5 pt-0.5 pb-2">
                <div class="min-w-0">
                  <Dialog.Title class="text-sm font-semibold text-foreground">
                    {props.title} ({props.totalCount})
                  </Dialog.Title>
                  <Dialog.Description class="text-[11px] text-muted-foreground">
                    点击条目在新标签页打开 IceXIV DB
                  </Dialog.Description>
                </div>
                <Dialog.CloseButton
                  type="button"
                  aria-label={`关闭${props.title}面板`}
                  class="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="size-4" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </Dialog.CloseButton>
              </div>
              <MetaOverflowContent
                entries={props.entries}
                placeholder={placeholder()}
                searchAriaLabel={searchAria()}
                touchFriendly
              />
            </Dialog.Content>
          </div>
        </Dialog.Portal>
      </Dialog>
    </Show>
  )
}

/**
 * 基于容器真实宽度的动态单行标签行：
 * - 通过隐藏同样式探针测量前 MAX_MEASURED_META_CHIPS 项的真实宽度 + ResizeObserver 响应容器缩放；
 * - 全部放得下时直接全铺开、零折叠按钮；真正超出单行宽度时才把放不下的项收拢为「+N 项 ▾」；
 * - 隐藏探针使用等宽占位代替 <img>，避免产生额外图片请求或大列表 DOM 卡顿。
 */
function DynamicSingleRowMetaCloud(props: {
  kind: 'sources' | 'uses'
  rowLabel: string
  regionAriaLabel: string
  popoverTitle: string
  entries: readonly MetaTagEntry[]
  isMobile: boolean
  resetKey: number
}) {
  let trackRef!: HTMLDivElement
  let measureRef!: HTMLDivElement
  const [visibleCount, setVisibleCount] = createSignal(
    Math.min(props.entries.length, props.isMobile ? 2 : 6),
  )

  const measuredCandidates = createMemo(() => props.entries.slice(0, MAX_MEASURED_META_CHIPS))

  const remeasure = () => {
    if (!trackRef || !measureRef) return
    const total = props.entries.length
    if (total === 0) {
      setVisibleCount(0)
      return
    }
    const containerWidth = trackRef.clientWidth
    if (containerWidth <= 0) return

    const chipEls = measureRef.querySelectorAll<HTMLElement>('[data-measure-chip]')
    const chipWidths: number[] = []
    for (let i = 0; i < chipEls.length; i++) {
      chipWidths.push(chipEls[i]!.getBoundingClientRect().width)
    }
    const moreEl = measureRef.querySelector<HTMLElement>('[data-measure-more]')
    const moreButtonWidth = moreEl ? moreEl.getBoundingClientRect().width : 72

    const next = computeSingleRowVisibleCount({
      containerWidth,
      chipWidths,
      totalCount: total,
      gap: CHIP_ROW_GAP_PX,
      moreButtonWidth,
    })
    setVisibleCount(next)
  }

  onMount(() => {
    remeasure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => remeasure()) : null
    if (ro && trackRef) ro.observe(trackRef)
    let cancelled = false
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) remeasure()
      })
    }
    onCleanup(() => {
      cancelled = true
      ro?.disconnect()
    })
  })

  createEffect(() => {
    props.entries
    props.isMobile
    queueMicrotask(() => remeasure())
  })

  const visibleEntries = createMemo(() => props.entries.slice(0, visibleCount()))
  const overflowCount = createMemo(() => Math.max(0, props.entries.length - visibleEntries().length))
  const allowChipShrink = () => visibleEntries().length === 1 && overflowCount() > 0

  const renderChipInner = (chip: MetaTagEntry, forMeasure = false) => (
    <>
      <Show
        when={chip.iconUrls.length > 0}
        fallback={<span class={`size-1.5 shrink-0 rounded-full ${chip.dotClass}`} aria-hidden="true" />}
      >
        <Show
          when={!forMeasure}
          fallback={<span class="size-4 shrink-0" aria-hidden="true" />}
        >
          <ItemIcon urls={chip.iconUrls} class="size-4 shrink-0 rounded-xs" />
        </Show>
      </Show>
      <Show when={chip.prefix}>
        <span class="hidden shrink-0 font-normal text-muted-foreground sm:inline">{chip.prefix}</span>
      </Show>
      <span class="min-w-0 truncate">{chip.label}</span>
      <Show when={chip.sub}>
        <span class={'shrink-0 ' + (chip.gilAlert ? 'font-normal text-destructive' : 'font-normal text-muted-foreground')}>
          {chip.sub}
        </span>
      </Show>
      <ExternalLinkIcon />
    </>
  )

  return (
    <div
      class="flex min-w-0 flex-nowrap items-center gap-1.5"
      role="region"
      aria-label={props.regionAriaLabel}
      data-meta-row={props.kind}
      data-meta-total={props.entries.length}
      data-meta-visible={visibleEntries().length}
      data-meta-overflow={overflowCount()}
    >
      <span class="w-8 shrink-0 text-xs font-medium text-muted-foreground">{props.rowLabel}</span>
      <div
        ref={trackRef}
        class="relative flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-hidden"
      >
        {/* 隐藏同样式宽度测量探针（脱离文档流、不占高度、不触发图片加载） */}
        <div
          ref={measureRef}
          aria-hidden="true"
          class="pointer-events-none invisible absolute top-0 left-0 flex flex-nowrap items-center gap-1.5 whitespace-nowrap"
        >
          <For each={measuredCandidates()}>
            {(chip) => (
              <span
                data-measure-chip
                class={metaChipVariants({ tone: chip.gilAlert ? 'gilAlert' : 'default', interactive: false, allowShrink: false })}
              >
                {renderChipInner(chip, true)}
              </span>
            )}
          </For>
          <span data-measure-more class={OVERFLOW_TRIGGER_CLASS}>
            <span>+{props.entries.length} 项</span>
            <ChevronDownIcon />
          </span>
        </div>

        <For each={visibleEntries()}>
          {(chip) => (
            <Tooltip>
              <TooltipTrigger
                as="a"
                href={chip.href}
                target="_blank"
                rel="noopener noreferrer"
                data-meta-chip={props.kind === 'sources' ? 'source' : 'use'}
                class={metaChipVariants({
                  tone: chip.gilAlert ? 'gilAlert' : 'default',
                  interactive: true,
                  allowShrink: allowChipShrink(),
                })}
              >
                {renderChipInner(chip, false)}
              </TooltipTrigger>
              <TooltipPortal>
                <TooltipContent class="max-w-64 whitespace-normal">{chip.tooltip}</TooltipContent>
              </TooltipPortal>
            </Tooltip>
          )}
        </For>

        <Show when={overflowCount() > 0}>
          <MetaOverflowPicker
            kind={props.kind}
            title={props.popoverTitle}
            triggerLabel={`+${overflowCount()} 项`}
            totalCount={props.entries.length}
            entries={props.entries}
            isMobile={props.isMobile}
            resetKey={props.resetKey}
          />
        </Show>
      </div>
    </div>
  )
}

/**
 * 顶部对称「来源」与「用途」动态宽度单行可折叠标签云（网页端全部直跳 IceXIV DB，截图端保持纯静态来源展示）。
 * - 每条制作配方均为独立标签平铺排布，完整覆盖 market.json 全部 8 个来源键（g/e/q/ga/fi/rt/cc/lv）及未来增量键；
 * - 仅当标签总宽真正超出单行可用宽度时才收拢为「+N 项 ▾」（严格满足 visibleCount + overflowCount === total）。
 */
export function ItemSourceChips(props: ItemSourceChipsProps) {
  const interactive = () => props.interactive !== false
  const isMobile = useIsMobile()

  const sourceEntries = createMemo<MetaTagEntry[]>(() =>
    buildSourceTagEntries({
      itemId: props.itemId,
      sources: props.sources,
      recipes: props.recipes,
      marketMinPrice: props.marketMinPrice,
    }),
  )

  const useEntries = createMemo<MetaTagEntry[]>(() =>
    buildUseTagEntries({
      itemId: props.itemId,
      uses: props.uses,
      extraUses: props.extraUses,
    }),
  )

  const hasSources = () => sourceEntries().length > 0
  const hasUses = () => interactive() && useEntries().length > 0

  return (
    <Show when={hasSources() || hasUses()}>
      <Show
        when={interactive()}
        fallback={
          <div class="mb-3 flex flex-wrap items-center gap-1.5" role="region" aria-label="物品获取来源">
            <span class="mr-0.5 text-xs font-medium text-muted-foreground">来源</span>
            <For each={sourceEntries().slice(0, 6)}>
              {(chip) => (
                <span class={metaChipVariants({ tone: chip.gilAlert ? 'gilAlert' : 'default', interactive: false, allowShrink: false })}>
                  <Show
                    when={chip.iconUrls.length > 0}
                    fallback={<span class={`size-1.5 shrink-0 rounded-full ${chip.dotClass}`} aria-hidden="true" />}
                  >
                    <ItemIcon urls={chip.iconUrls} class="size-4 shrink-0 rounded-xs" />
                  </Show>
                  <Show when={chip.prefix}>
                    <span class="font-normal text-muted-foreground">{chip.prefix}</span>
                  </Show>
                  <span>{chip.label}</span>
                  <Show when={chip.sub}>
                    <span class={chip.gilAlert ? 'font-normal text-destructive' : 'font-normal text-muted-foreground'}>
                      {chip.sub}
                    </span>
                  </Show>
                </span>
              )}
            </For>
          </div>
        }
      >
        <div class="mb-3.5 space-y-1.5 sm:mb-4" data-item-meta-clouds>
          <Show when={hasSources()}>
            <DynamicSingleRowMetaCloud
              kind="sources"
              rowLabel="来源"
              regionAriaLabel="物品获取来源"
              popoverTitle="全部获取来源"
              entries={sourceEntries()}
              isMobile={isMobile()}
              resetKey={props.itemId}
            />
          </Show>

          <Show when={hasUses()}>
            <DynamicSingleRowMetaCloud
              kind="uses"
              rowLabel="用途"
              regionAriaLabel="物品用途"
              popoverTitle="全部物品用途"
              entries={useEntries()}
              isMobile={isMobile()}
              resetKey={props.itemId}
            />
          </Show>
        </div>
      </Show>
    </Show>
  )
}
