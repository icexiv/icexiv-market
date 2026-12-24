import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { Dialog } from '@kobalte/core/dialog'
import { Popover } from '@kobalte/core/popover'
import {
  cva,
  DB_ORIGIN,
  GATHER_JOB_LABELS,
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  RETAINER_KIND_LABELS,
  type CompactRecipe,
  type ItemExtraEntry,
  type ItemSources,
  type RecipeProductUse,
} from '@xiv-market/shared'
import { ItemIcon } from '../item-icon'
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '../tooltip'
import { useIsMobile } from './crafting-recipe-picker'
import { formatGil } from './format'

const metaChipVariants = cva(
  'group inline-flex h-7 min-w-0 max-w-full shrink items-center gap-1.5 rounded-md border px-2 text-xs font-medium tabular-nums transition-colors',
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
    },
  },
)

const RESTRICTED_LABELS: Record<'housing' | 'tribe' | 'quest', string> = {
  housing: '房屋素材商',
  tribe: '友好部族商店',
  quest: '需任务解锁',
}

function formatRestrictedLabel(restricted: boolean | 'housing' | 'tribe' | 'quest' | undefined): string | undefined {
  if (!restricted) return undefined
  if (restricted === true) return '需前置条件'
  return RESTRICTED_LABELS[restricted]
}

const EXTRA_SOURCE_META: Record<string, { label: string; anchor: string; dotClass: string; category: string }> = {
  d: { label: '副本掉落', anchor: 'source-dungeon', dotClass: 'bg-rose-500', category: '其他来源' },
  du: { label: '副本掉落', anchor: 'source-dungeon', dotClass: 'bg-rose-500', category: '其他来源' },
  tr: { label: '寻宝/探险', anchor: 'item-sources', dotClass: 'bg-amber-600', category: '其他来源' },
  v: { label: '探索/深层迷宫', anchor: 'item-sources', dotClass: 'bg-indigo-500', category: '其他来源' },
  mo: { label: '怪物掉落', anchor: 'item-sources', dotClass: 'bg-rose-500', category: '其他来源' },
  ac: { label: '成就奖励', anchor: 'item-sources', dotClass: 'bg-violet-500', category: '任务与理符' },
  ds: { label: '分解获取', anchor: 'item-sources', dotClass: 'bg-slate-500', category: '其他来源' },
}

const EXTRA_USE_META: Record<string, { label: string; anchor: string; dotClass: string; category: string }> = {
  lv: { label: '理符提交', anchor: 'use-leve', dotClass: 'bg-amber-600', category: '其他用途' },
  q: { label: '任务提交', anchor: 'use-quest', dotClass: 'bg-violet-500', category: '其他用途' },
  e: { label: '兑换素材', anchor: 'use-exchange', dotClass: 'bg-amber-500', category: '其他用途' },
  cc: { label: '部队合建', anchor: 'use-company_craft', dotClass: 'bg-sky-600', category: '其他用途' },
  mo: { label: '收藏/筹备', anchor: 'item-uses', dotClass: 'bg-indigo-500', category: '其他用途' },
  r: { label: '合成配方', anchor: 'use-recipe', dotClass: 'bg-emerald-600', category: '用于合成' },
}

export function buildDbAnchorHref(itemId: number, anchor: string): string {
  return `${DB_ORIGIN}/items/${itemId}.html#${anchor}`
}

export function buildDbItemHref(itemId: number): string {
  return `${DB_ORIGIN}/items/${itemId}.html`
}

export interface ItemSourceChipsProps {
  itemId: number
  sources: ItemSources | null
  /** 制作配方（纳入「来源」单行标签云并直跳 DB 配方锚点） */
  recipes?: readonly CompactRecipe[]
  /** 下游合成用途（渲染为对称的「用途」单行标签云并直跳 DB 物品页） */
  uses?: readonly RecipeProductUse[]
  /** 未来 market.json 增量 u 字段（理符提交/任务提交/兑换素材等） */
  extraUses?: readonly ItemExtraEntry[]
  /** 当前展示口径的最低市场价，用于在 NPC 商店价低于板子时给出轻提示 */
  marketMinPrice?: number | null
  /** 网页端为 true（严格单行 + 折叠 Popover/Bottom Sheet + DB 外链）；截图端为 false（静态来源标签） */
  interactive?: boolean
}

export interface MetaTagEntry {
  key: string
  category: string
  prefix?: string
  label: string
  sub?: string
  tooltip: string
  searchText: string
  href: string
  dotClass: string
  iconUrls: string[]
  gilAlert?: boolean
}

const DESKTOP_INLINE_LIMIT = 4
const MOBILE_INLINE_LIMIT = 2
const POPOVER_RENDER_LIMIT = 80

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

  const triggerClass =
    'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-muted/45 px-2 text-xs font-medium tabular-nums text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

  const chevron = (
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
            class={triggerClass}
          >
            <span>{props.triggerLabel}</span>
            {chevron}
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
          class={triggerClass}
        >
          <span>{props.triggerLabel}</span>
          {chevron}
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
 * 顶部对称「来源」与「用途」单行可折叠标签云（网页端全部直跳 IceXIV DB，截图端保持纯静态来源展示）。
 * - 覆盖 market.json 全部 8 个来源键（g/e/q/ga/fi/rt/cc/lv）+ 制作配方 + 未来增量来源键；
 * - 「用途」纳入下游合成产物（反推自 r）及未来可选 u 映射；
 * - 桌面与移动端均严格单行展示，超出自动收拢为「+N 项 ▾」触发 Popover / Bottom Sheet 搜索直达 DB。
 */
export function ItemSourceChips(props: ItemSourceChipsProps) {
  const interactive = () => props.interactive !== false
  const isMobile = useIsMobile()

  // 构建「来源」全量条目（含每条独立配方）与单行摘要条目（多配方 > 3 条时单行聚合避免挤占空间）
  const sourceEntries = createMemo<{ inline: MetaTagEntry[]; all: MetaTagEntry[] }>(() => {
    const s = props.sources
    const recipes = props.recipes ?? []
    const inline: MetaTagEntry[] = []
    const all: MetaTagEntry[] = []

    // 1. 制作配方纳入来源（直跳 DB #recipe-{id} / #source-recipe）
    if (recipes.length > 0) {
      const recipeEntries: MetaTagEntry[] = recipes.map((r) => {
        const jobName = getCraftJobName(r.job)
        const levelText = r.level > 0 ? `Lv.${r.level}${r.stars ? '★'.repeat(r.stars) : ''}` : ''
        const label = levelText ? `${jobName} ${levelText}` : jobName
        return {
          key: `recipe-${r.id}`,
          category: '制作配方',
          prefix: '制作',
          label,
          sub: r.yield > 1 ? `产×${r.yield}` : undefined,
          tooltip: `在 IceXIV DB 查看${jobName}制作配方`,
          searchText: `制作 配方 ${jobName} ${levelText} ${r.id}`.toLowerCase(),
          href: buildDbAnchorHref(props.itemId, `recipe-${r.id}`),
          dotClass: 'bg-emerald-600',
          iconUrls: getIconUrl(getCraftJobIconId(r.job)),
        }
      })
      all.push(...recipeEntries)

      if (recipeEntries.length <= 2) {
        inline.push(...recipeEntries)
      } else {
        const first = recipes[0]!
        const minLevel = Math.min(...recipes.map((r) => r.level).filter((l) => l > 0), 0)
        const levelSub = minLevel > 0 ? `Lv.${minLevel}` : undefined
        inline.push({
          key: 'recipes-summary',
          category: '制作配方',
          label: `制作 ×${recipes.length}`,
          sub: levelSub,
          tooltip: `共 ${recipes.length} 条制作配方 · 在 IceXIV DB 中查看`,
          searchText: `制作 配方 ${recipes.map((r) => getCraftJobName(r.job)).join(' ')}`.toLowerCase(),
          href: buildDbAnchorHref(props.itemId, 'source-recipe'),
          dotClass: 'bg-emerald-600',
          iconUrls: getIconUrl(getCraftJobIconId(first.job)),
        })
      }
    }

    const pushBoth = (entry: MetaTagEntry) => {
      inline.push(entry)
      all.push(entry)
    }

    if (s) {
      // 2. 金币商店 (s.g)
      if (s.gilShop && s.gilShop.price > 0) {
        const cheaper = props.marketMinPrice != null && props.marketMinPrice > 0 && s.gilShop.price < props.marketMinPrice
        const restrictText = formatRestrictedLabel(s.gilShop.restricted)
        pushBoth({
          key: 'gil',
          category: 'NPC 商店',
          label: `商店 ${formatGil(s.gilShop.price)} Gil`,
          sub: cheaper ? '低于板子' : restrictText,
          tooltip: '在 IceXIV DB 查看金币商店来源',
          searchText: `商店 金币 npc ${s.gilShop.price} ${restrictText ?? ''}`.toLowerCase(),
          href: buildDbAnchorHref(props.itemId, 'source-shop_gil'),
          dotClass: 'bg-destructive',
          iconUrls: [],
          gilAlert: cheaper,
        })
      }

      // 3. 采集 (s.gathering / s.ga)
      if (s.gathering && s.gathering.length > 0) {
        for (const g of s.gathering) {
          const jobLabel = GATHER_JOB_LABELS[g.job]
          pushBoth({
            key: `gather-${g.job}-${g.level}-${g.limited ? 1 : 0}`,
            category: '采集与探险',
            label: `${jobLabel} Lv.${g.level}`,
            sub: g.limited ? '限时' : undefined,
            tooltip: '在 IceXIV DB 查看采集点',
            searchText: `采集 ${jobLabel} lv.${g.level} ${g.limited ? '限时' : ''}`.toLowerCase(),
            href: buildDbAnchorHref(props.itemId, 'source-gathering'),
            dotClass: 'bg-emerald-600',
            iconUrls: [],
          })
        }
      } else if (s.hasGathering) {
        pushBoth({
          key: 'ga',
          category: '采集与探险',
          label: '采集',
          tooltip: '在 IceXIV DB 查看采集点',
          searchText: '采集 采矿 园艺 gathering',
          href: buildDbAnchorHref(props.itemId, 'source-gathering'),
          dotClass: 'bg-emerald-600',
          iconUrls: [],
        })
      }

      // 4. 捕鱼 / 钓场 (s.fi)
      if (s.hasFishing) {
        pushBoth({
          key: 'fi',
          category: '采集与探险',
          label: '捕鱼',
          tooltip: '在 IceXIV DB 查看钓场与刺鱼来源',
          searchText: '捕鱼 钓鱼 钓场 刺鱼 fishing',
          href: buildDbAnchorHref(props.itemId, 'source-fishing'),
          dotClass: 'bg-cyan-600',
          iconUrls: [],
        })
      }

      // 5. 雇员筹集 (s.retainer / s.rt)
      if (s.retainer) {
        const label = RETAINER_KIND_LABELS[s.retainer.kind]
        pushBoth({
          key: `retainer-${s.retainer.kind}-${s.retainer.level}`,
          category: '采集与探险',
          label: `${label} Lv.${s.retainer.level}`,
          tooltip: '在 IceXIV DB 查看雇员探险',
          searchText: `雇员 探险 ${label} lv.${s.retainer.level}`.toLowerCase(),
          href: buildDbAnchorHref(props.itemId, 'source-retainer'),
          dotClass: 'bg-sky-600',
          iconUrls: [],
        })
      } else if (s.hasRetainer) {
        pushBoth({
          key: 'rt',
          category: '采集与探险',
          label: '雇员筹集',
          tooltip: '在 IceXIV DB 查看雇员筹集',
          searchText: '雇员 筹集 探险 retainer',
          href: buildDbAnchorHref(props.itemId, 'source-retainer'),
          dotClass: 'bg-sky-600',
          iconUrls: [],
        })
      }

      // 6. 部队合建 (s.cc)
      if (s.hasCompanyCraft) {
        pushBoth({
          key: 'cc',
          category: '制作配方',
          label: '部队合建',
          tooltip: '在 IceXIV DB 查看部队合建配方',
          searchText: '部队 合建 飞空艇 潜水艇 company craft',
          href: buildDbAnchorHref(props.itemId, 'source-company_craft'),
          dotClass: 'bg-indigo-600',
          iconUrls: [],
        })
      }

      // 7. 理符奖励 (s.lv)
      if (s.leveCount && s.leveCount > 0) {
        pushBoth({
          key: 'lv',
          category: '任务与理符',
          label: s.leveCount > 1 ? `理符 ×${s.leveCount}` : '理符奖励',
          tooltip: '在 IceXIV DB 查看理符任务奖励',
          searchText: '理符 任务 奖励 leve',
          href: buildDbAnchorHref(props.itemId, 'source-leve'),
          dotClass: 'bg-amber-600',
          iconUrls: [],
        })
      }

      // 8. 任务奖励 (s.q)
      if (s.questCount && s.questCount > 0) {
        pushBoth({
          key: 'quest',
          category: '任务与理符',
          label: s.questCount > 1 ? `任务 ×${s.questCount}` : '任务奖励',
          tooltip: '在 IceXIV DB 查看任务奖励',
          searchText: '任务 奖励 quest',
          href: buildDbAnchorHref(props.itemId, 'source-quest'),
          dotClass: 'bg-violet-500',
          iconUrls: [],
        })
      }

      // 9. 单货币兑换 (s.e)
      for (const ex of s.exchanges ?? []) {
        const currencyName = ex.currencyLabel || (ex.currencyItemId ? getItemName(ex.currencyItemId) : ex.currencyKey)
        const iconUrls = ex.currencyIcon
          ? getIconUrl(ex.currencyIcon)
          : ex.currencyItemId
            ? getItemIconUrl(ex.currencyItemId)
            : []
        pushBoth({
          key: `ex-${ex.currencyKey}-${ex.cost}-${ex.receive ?? 1}`,
          category: '货币兑换',
          prefix: '兑换',
          label: `${currencyName} ×${formatGil(ex.cost)}`,
          sub: ex.receive && ex.receive > 1 ? `得 ×${ex.receive}` : undefined,
          tooltip: `在 IceXIV DB 查看「${currencyName}」兑换详情`,
          searchText: `兑换 ${currencyName} ${ex.currencyKey} ${ex.currencyItemId ?? ''}`.toLowerCase(),
          href: buildDbAnchorHref(props.itemId, 'source-shop_exchange'),
          dotClass: 'bg-amber-500',
          iconUrls,
        })
      }

      // 10. 副本掉落预留与未知前向兼容来源 (s.d / s.extra)
      if (s.dungeonCount && s.dungeonCount > 0) {
        pushBoth({
          key: 'dungeon',
          category: '其他来源',
          label: s.dungeonCount > 1 ? `副本 ×${s.dungeonCount}` : '副本掉落',
          tooltip: '在 IceXIV DB 查看副本来源',
          searchText: '副本 掉落 dungeon',
          href: buildDbAnchorHref(props.itemId, 'source-dungeon'),
          dotClass: 'bg-rose-500',
          iconUrls: [],
        })
      }

      for (const extra of s.extra ?? []) {
        const meta = EXTRA_SOURCE_META[extra.key]
        const baseLabel = meta?.label ?? extra.key
        pushBoth({
          key: `extra-src-${extra.key}`,
          category: meta?.category ?? '其他来源',
          label: extra.count && extra.count > 1 ? `${baseLabel} ×${extra.count}` : baseLabel,
          tooltip: '在 IceXIV DB 查看来源详情',
          searchText: `${baseLabel} ${extra.key}`.toLowerCase(),
          href: buildDbAnchorHref(props.itemId, meta?.anchor ?? 'item-sources'),
          dotClass: meta?.dotClass ?? 'bg-muted-foreground',
          iconUrls: [],
        })
      }
    }

    return { inline, all }
  })

  // 构建「用途」全量条目（下游合成产物 + 未来可选 u 字段，全部直跳 DB）
  const useEntries = createMemo<MetaTagEntry[]>(() => {
    const list: MetaTagEntry[] = []
    const uses = props.uses ?? []

    for (const extra of props.extraUses ?? []) {
      if (extra.key === 'r' && uses.length > 0) continue
      const meta = EXTRA_USE_META[extra.key]
      const baseLabel = meta?.label ?? extra.key
      list.push({
        key: `extra-use-${extra.key}`,
        category: meta?.category ?? '其他用途',
        label: extra.count && extra.count > 1 ? `${baseLabel} ×${extra.count}` : baseLabel,
        tooltip: '在 IceXIV DB 查看该用途详情',
        searchText: `${baseLabel} ${extra.key}`.toLowerCase(),
        href: buildDbAnchorHref(props.itemId, meta?.anchor ?? 'item-uses'),
        dotClass: meta?.dotClass ?? 'bg-muted-foreground',
        iconUrls: [],
      })
    }

    for (const u of uses) {
      const name = getItemName(u.resultItemId)
      const jobText = u.jobs.map(getCraftJobName).join('/')
      list.push({
        key: `use-recipe-${u.resultItemId}`,
        category: '用于合成',
        label: name,
        sub: u.quantity > 1 ? `×${u.quantity}` : undefined,
        tooltip: `在 IceXIV DB 查看「${name}」（${jobText}，每次消耗 ×${u.quantity}）`,
        searchText: `${name} ${u.resultItemId} ${jobText}`.toLowerCase(),
        href: buildDbItemHref(u.resultItemId),
        dotClass: 'bg-emerald-600',
        iconUrls: getItemIconUrl(u.resultItemId),
      })
    }

    return list
  })

  const inlineLimit = () => (isMobile() ? MOBILE_INLINE_LIMIT : DESKTOP_INLINE_LIMIT)

  const visibleSources = createMemo(() => sourceEntries().inline.slice(0, inlineLimit()))
  const sourceOverflowCount = createMemo(() => {
    const allLen = sourceEntries().all.length
    const shownInline = visibleSources()
    // 若行内含「制作 ×N」聚合胶囊，已代表 N 条配方，但在 Popover 中仍允许展开看明细
    const hasCondensedRecipes = shownInline.some((c) => c.key === 'recipes-summary')
    if (hasCondensedRecipes) {
      const remaining = Math.max(0, allLen - shownInline.length)
      return remaining
    }
    return Math.max(0, allLen - shownInline.length)
  })

  const visibleUses = createMemo(() => useEntries().slice(0, inlineLimit()))
  const useOverflowCount = createMemo(() => Math.max(0, useEntries().length - visibleUses().length))

  const renderChipInner = (chip: MetaTagEntry) => (
    <>
      <Show
        when={chip.iconUrls.length > 0}
        fallback={<span class={`size-1.5 shrink-0 rounded-full ${chip.dotClass}`} aria-hidden="true" />}
      >
        <ItemIcon urls={chip.iconUrls} class="size-4 shrink-0 rounded-xs" />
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
      <Show when={interactive()}>
        <ExternalLinkIcon />
      </Show>
    </>
  )

  const hasSources = () => sourceEntries().all.length > 0
  const hasUses = () => interactive() && useEntries().length > 0

  return (
    <Show when={hasSources() || hasUses()}>
      <Show
        when={interactive()}
        fallback={
          <div class="mb-3 flex flex-wrap items-center gap-1.5" role="region" aria-label="物品获取来源">
            <span class="mr-0.5 text-xs font-medium text-muted-foreground">来源</span>
            <For each={sourceEntries().inline.slice(0, 6)}>
              {(chip) => (
                <span class={metaChipVariants({ tone: chip.gilAlert ? 'gilAlert' : 'default', interactive: false })}>
                  {renderChipInner(chip)}
                </span>
              )}
            </For>
          </div>
        }
      >
        <div class="mb-3.5 space-y-1.5 sm:mb-4" data-item-meta-clouds>
          {/* 对称单行 1：来源（覆盖 market.json 全部来源键 + 制作配方，直跳 DB） */}
          <Show when={hasSources()}>
            <div
              class="flex min-w-0 flex-nowrap items-center gap-1.5"
              role="region"
              aria-label="物品获取来源"
              data-meta-row="sources"
            >
              <span class="w-8 shrink-0 text-xs font-medium text-muted-foreground">来源</span>
              <div class="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-hidden">
                <For each={visibleSources()}>
                  {(chip) => (
                    <Tooltip>
                      <TooltipTrigger
                        as="a"
                        href={chip.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-meta-chip="source"
                        class={metaChipVariants({ tone: chip.gilAlert ? 'gilAlert' : 'default', interactive: true })}
                      >
                        {renderChipInner(chip)}
                      </TooltipTrigger>
                      <TooltipPortal>
                        <TooltipContent class="max-w-64 whitespace-normal">{chip.tooltip}</TooltipContent>
                      </TooltipPortal>
                    </Tooltip>
                  )}
                </For>
                <Show when={sourceOverflowCount() > 0}>
                  <MetaOverflowPicker
                    kind="sources"
                    title="全部获取来源"
                    triggerLabel={`+${sourceOverflowCount()} 项`}
                    totalCount={sourceEntries().all.length}
                    entries={sourceEntries().all}
                    isMobile={isMobile()}
                    resetKey={props.itemId}
                  />
                </Show>
              </div>
            </div>
          </Show>

          {/* 对称单行 2：用途（下游合成产物 + 未来扩展用途，直跳 DB） */}
          <Show when={hasUses()}>
            <div
              class="flex min-w-0 flex-nowrap items-center gap-1.5"
              role="region"
              aria-label="物品用途"
              data-meta-row="uses"
            >
              <span class="w-8 shrink-0 text-xs font-medium text-muted-foreground">用途</span>
              <div class="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-hidden">
                <For each={visibleUses()}>
                  {(chip) => (
                    <Tooltip>
                      <TooltipTrigger
                        as="a"
                        href={chip.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-meta-chip="use"
                        class={metaChipVariants({ tone: 'default', interactive: true })}
                      >
                        {renderChipInner(chip)}
                      </TooltipTrigger>
                      <TooltipPortal>
                        <TooltipContent class="max-w-64 whitespace-normal">{chip.tooltip}</TooltipContent>
                      </TooltipPortal>
                    </Tooltip>
                  )}
                </For>
                <Show when={useOverflowCount() > 0}>
                  <MetaOverflowPicker
                    kind="uses"
                    title="全部物品用途"
                    triggerLabel={`+${useOverflowCount()} 项`}
                    totalCount={useEntries().length}
                    entries={useEntries()}
                    isMobile={isMobile()}
                    resetKey={props.itemId}
                  />
                </Show>
              </div>
            </div>
          </Show>
        </div>
      </Show>
    </Show>
  )
}
