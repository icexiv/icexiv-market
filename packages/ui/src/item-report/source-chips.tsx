import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import {
  cva,
  DB_ORIGIN,
  GATHER_JOB_LABELS,
  RETAINER_KIND_LABELS,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  type ItemSources,
} from '@xiv-market/shared'
import { ItemIcon } from '../item-icon'
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '../tooltip'
import { formatGil } from './format'

const sourceChipVariants = cva(
  'group inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium tabular-nums transition-colors sm:h-8 sm:px-2.5',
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

export function buildDbAnchorHref(itemId: number, anchor: string): string {
  return `${DB_ORIGIN}/items/${itemId}.html#${anchor}`
}

const MAX_VISIBLE_EXCHANGE_CHIPS = 4

export interface ItemSourceChipsProps {
  itemId: number
  sources: ItemSources | null
  /** 当前展示口径的最低市场价，用于在 NPC 商店价低于板子时给出轻提示 */
  marketMinPrice?: number | null
  /** 网页端为 true（渲染外链、Tooltip 与新标签图标）；截图端为 false（渲染纯静态标签） */
  interactive?: boolean
}

interface SourceChipItem {
  key: string
  prefix?: string
  label: string
  sub?: string
  tooltip: string
  href: string
  dotClass: string
  iconUrls: string[]
  gilAlert?: boolean
}

/** 极简来源小卡片行：网页与截图共用，通过 interactive 控制是否附带 DB 锚点外链与悬停提示。 */
export function ItemSourceChips(props: ItemSourceChipsProps) {
  const interactive = () => props.interactive !== false
  const [expanded, setExpanded] = createSignal(false)

  createEffect(() => {
    props.itemId
    setExpanded(false)
  })

  const chips = createMemo<SourceChipItem[]>(() => {
    const s = props.sources
    if (!s) return []

    const list: SourceChipItem[] = []

    if (s.gilShop && s.gilShop.price > 0) {
      const cheaper = props.marketMinPrice != null && props.marketMinPrice > 0 && s.gilShop.price < props.marketMinPrice
      const restrictText = formatRestrictedLabel(s.gilShop.restricted)
      list.push({
        key: 'gil',
        label: `商店 ${formatGil(s.gilShop.price)} Gil`,
        sub: cheaper ? '低于板子' : restrictText,
        tooltip: '在 icexiv-db 中查看',
        href: buildDbAnchorHref(props.itemId, 'source-shop_gil'),
        dotClass: 'bg-destructive',
        iconUrls: [],
        gilAlert: cheaper,
      })
    }

    const exchanges = s.exchanges ?? []
    const visibleExchanges = exchanges.slice(0, MAX_VISIBLE_EXCHANGE_CHIPS)
    for (const ex of visibleExchanges) {
      const currencyName = ex.currencyLabel || (ex.currencyItemId ? getItemName(ex.currencyItemId) : ex.currencyKey)
      const iconUrls = ex.currencyIcon
        ? getIconUrl(ex.currencyIcon)
        : ex.currencyItemId
          ? getItemIconUrl(ex.currencyItemId)
          : []
      list.push({
        key: `ex-${ex.currencyKey}-${ex.cost}-${ex.receive ?? 1}`,
        prefix: '兑换：',
        label: `${currencyName} ×${formatGil(ex.cost)}`,
        sub: ex.receive && ex.receive > 1 ? `得 ×${ex.receive}` : undefined,
        tooltip: '在 icexiv-db 中查看',
        href: buildDbAnchorHref(props.itemId, 'source-shop_exchange'),
        dotClass: 'bg-amber-500',
        iconUrls,
      })
    }
    if (exchanges.length > MAX_VISIBLE_EXCHANGE_CHIPS) {
      const rest = exchanges.length - MAX_VISIBLE_EXCHANGE_CHIPS
      list.push({
        key: 'ex-more',
        label: `+${rest} 项兑换`,
        tooltip: `共 ${exchanges.length} 项兑换 · 在 icexiv-db 中查看`,
        href: buildDbAnchorHref(props.itemId, 'source-shop_exchange'),
        dotClass: 'bg-amber-500',
        iconUrls: [],
      })
    }

    if (s.questCount && s.questCount > 0) {
      list.push({
        key: 'quest',
        label: `任务 ×${s.questCount}`,
        tooltip: '在 icexiv-db 中查看',
        href: buildDbAnchorHref(props.itemId, 'source-quest'),
        dotClass: 'bg-violet-500',
        iconUrls: [],
      })
    }

    for (const g of s.gathering ?? []) {
      const jobLabel = GATHER_JOB_LABELS[g.job]
      list.push({
        key: `gather-${g.job}-${g.level}-${g.limited ? 1 : 0}`,
        label: `${jobLabel} Lv.${g.level}`,
        sub: g.limited ? '限时' : undefined,
        tooltip: '在 icexiv-db 中查看',
        href: buildDbAnchorHref(props.itemId, 'item-sources'),
        dotClass: 'bg-emerald-600',
        iconUrls: [],
      })
    }

    if (s.retainer) {
      const label = RETAINER_KIND_LABELS[s.retainer.kind]
      list.push({
        key: `retainer-${s.retainer.kind}-${s.retainer.level}`,
        label: `${label} Lv.${s.retainer.level}`,
        tooltip: '在 icexiv-db 中查看',
        href: buildDbAnchorHref(props.itemId, 'item-sources'),
        dotClass: 'bg-sky-600',
        iconUrls: [],
      })
    }

    return list
  })

  const renderChipInner = (chip: SourceChipItem) => (
    <>
      <Show when={chip.prefix}>
        <span class="inline-flex items-center gap-1.5 font-normal text-muted-foreground">
          <Show when={chip.iconUrls.length === 0}>
            <span class={`size-1.5 shrink-0 rounded-full ${chip.dotClass}`} aria-hidden="true" />
          </Show>
          <span class="-mr-1">{chip.prefix}</span>
        </span>
      </Show>
      <Show
        when={chip.iconUrls.length > 0}
        fallback={
          <Show when={!chip.prefix}>
            <span class={`size-1.5 shrink-0 rounded-full ${chip.dotClass}`} aria-hidden="true" />
          </Show>
        }
      >
        <ItemIcon urls={chip.iconUrls} class="size-4 shrink-0 rounded-xs" />
      </Show>
      <span>{chip.label}</span>
      <Show when={chip.sub}>
        <span class={chip.gilAlert ? 'font-normal text-destructive' : 'font-normal text-muted-foreground'}>
          {chip.sub}
        </span>
      </Show>
      <Show when={interactive()}>
        <svg
          class="size-3 shrink-0 text-muted-foreground/55 transition-colors group-hover:text-foreground"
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
      </Show>
    </>
  )

  const canExpandOnMobile = () => interactive() && chips().length > 2

  return (
    <Show when={chips().length > 0}>
      <Show
        when={interactive()}
        fallback={
          <div class="mb-3 flex flex-wrap items-center gap-1.5" role="region" aria-label="物品获取来源">
            <span class="mr-0.5 text-xs font-medium text-muted-foreground">来源</span>
            <For each={chips()}>
              {(chip) => (
                <span class={sourceChipVariants({ tone: chip.gilAlert ? 'gilAlert' : 'default', interactive: false })}>
                  {renderChipInner(chip)}
                </span>
              )}
            </For>
          </div>
        }
      >
        {/* 移动端默认单行横向滑动（可选展开为换行），避免多个来源胶囊占满 3-4 行首屏；桌面端保持自然换行 */}
        <div
          class={
            'mb-3 flex gap-1.5 sm:flex-wrap sm:items-center ' +
            (expanded() ? 'flex-col sm:flex-row' : 'items-center')
          }
          role="region"
          aria-label="物品获取来源"
        >
          <div class={expanded() ? 'flex items-center justify-between sm:contents' : 'contents'}>
            <span class="shrink-0 text-xs font-medium text-muted-foreground sm:mr-0.5">来源</span>
            <Show when={canExpandOnMobile() && expanded()}>
              <ButtonPrimitive
                type="button"
                aria-expanded={true}
                onClick={() => setExpanded(false)}
                class="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:hidden"
              >
                <span>收起</span>
                <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="m18 15-6-6-6 6" />
                </svg>
              </ButtonPrimitive>
            </Show>
          </div>
          <div
            class={
              expanded()
                ? 'flex flex-wrap items-center gap-1.5 sm:contents'
                : 'flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto pr-2 [mask-image:linear-gradient(to_right,black_calc(100%-12px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:contents sm:pr-0 sm:[mask-image:none]'
            }
          >
            <For each={chips()}>
              {(chip) => (
                <Tooltip>
                  <TooltipTrigger
                    as="a"
                    href={chip.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    class={sourceChipVariants({ tone: chip.gilAlert ? 'gilAlert' : 'default', interactive: true })}
                  >
                    {renderChipInner(chip)}
                  </TooltipTrigger>
                  <TooltipPortal>
                    <TooltipContent class="max-w-64 whitespace-normal">{chip.tooltip}</TooltipContent>
                  </TooltipPortal>
                </Tooltip>
              )}
            </For>
          </div>
          <Show when={canExpandOnMobile() && !expanded()}>
            <ButtonPrimitive
              type="button"
              aria-expanded={false}
              aria-label={`展开全部 ${chips().length} 项来源`}
              onClick={() => setExpanded(true)}
              class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md border border-border bg-muted/40 px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:hidden"
            >
              <span>全部</span>
              <svg class="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </ButtonPrimitive>
          </Show>
        </div>
      </Show>
    </Show>
  )
}
