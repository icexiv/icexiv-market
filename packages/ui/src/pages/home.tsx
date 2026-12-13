import { createEffect, createMemo, For, Show } from 'solid-js'
import { A, useNavigate, useSearchParams } from '@solidjs/router'
import {
  cn,
  createQueryResource,
  fetchMarketableItems,
  getItemInfo,
  getMarketGroupForCategory,
  hasMarketCatalogMetadata,
  itemsStatus,
  type MarketConcreteGroup,
} from '@xiv-market/shared'
import { PageHeader } from '../page-header'
import { createHomeMarketListCache } from '../market-list'
import { MarketShortcuts } from '../personal-market/market-shortcuts'

interface CategoryCardSpec {
  group: MarketConcreteGroup
  label: string
  hint: string
  href: string
}

const CATEGORY_CARDS: readonly CategoryCardSpec[] = [
  { group: 'weapon', label: '武器', hint: '战斗武器、生产采集工具、钓饵', href: '/items?group=weapon' },
  { group: 'armor', label: '防具', hint: '护甲、盾牌、首饰与外观装', href: '/items?group=armor' },
  { group: 'item', label: '物品', hint: '食药、素材、魔晶石、宠物与乐谱', href: '/items?group=item' },
  { group: 'housing', label: '房屋', hint: '家具、庭具、建材、绘画与栽培', href: '/items?group=housing' },
]

interface QuickPreset {
  label: string
  href: string
  dot?: 'green' | 'blue'
}

const QUICK_PRESETS: readonly QuickPreset[] = [
  { label: '魔晶石行情', href: '/materia' },
  { label: '满级绿装（710+）', href: '/items?rarity=2&ilvlMin=710&sort=ilvl-desc', dot: 'green' },
  { label: '蛮神发光武器', href: '/items?group=weapon&rarity=3', dot: 'blue' },
  { label: '食品', href: '/items?group=item&cat=45' },
  { label: '药品', href: '/items?group=item&cat=43' },
  { label: '可交易鱼王', href: '/items?group=item&cat=46&rarity=2', dot: 'green' },
  { label: '宠物', href: '/items?group=item&cat=75' },
  { label: '管弦乐琴乐谱', href: '/items?group=item&cat=80' },
  { label: '稀有染料', href: '/items?group=item&cat=54&rarity=2', dot: 'green' },
]

function CategoryGroupIcon(props: { group: MarketConcreteGroup }) {
  return (
    <svg
      class="size-4 text-muted-foreground transition-colors group-hover:text-foreground"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <Show when={props.group === 'weapon'}>
        <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
        <path d="m13 19 6-6" />
        <path d="m16 16 4 4" />
        <path d="m19 21 2-2" />
      </Show>
      <Show when={props.group === 'armor'}>
        <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      </Show>
      <Show when={props.group === 'item'}>
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
        <path d="m3.3 7 8.7 5 8.7-5" />
        <path d="M12 22V12" />
      </Show>
      <Show when={props.group === 'housing'}>
        <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
        <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </Show>
    </svg>
  )
}

export default function Home() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const marketCache = createHomeMarketListCache()

  // Preserve legacy `/?q=...&page=...` bookmarks by redirecting to `/items`.
  createEffect(() => {
    const q = typeof searchParams.q === 'string' ? searchParams.q.trim() : ''
    const page = typeof searchParams.page === 'string' ? searchParams.page.trim() : ''
    if (!q && !page) return
    const next = new URLSearchParams()
    if (q) next.set('q', q)
    if (page && page !== '1') next.set('page', page)
    const suffix = next.size ? `?${next.toString()}` : ''
    navigate(`/items${suffix}`, { replace: true })
  })

  const marketable = createQueryResource(() => true, (_, signal) => fetchMarketableItems(signal))
  const marketableItems = () => marketable.res()?.data

  const groupCounts = createMemo(() => {
    const ids = marketableItems()
    if (!ids || itemsStatus() !== 'ready' || !hasMarketCatalogMetadata()) return null
    const counts: Record<MarketConcreteGroup, number> = { weapon: 0, armor: 0, item: 0, housing: 0 }
    for (const id of ids) {
      const grp = getMarketGroupForCategory(getItemInfo(id)?.searchCategory)
      if (grp) counts[grp] += 1
    }
    return counts
  })

  return (
    <div class="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        title="市场总览"
        description="回到收藏与常查的行情，或按分类浏览交易板。"
        class="mb-5 sm:mb-6"
      />

      <MarketShortcuts active={true} cache={marketCache} />

      <section aria-labelledby="market-browse-heading" class="mt-2">
        <div class="mb-3 flex items-center justify-between gap-3">
          <h2 id="market-browse-heading" class="text-base font-semibold">浏览交易板</h2>
          <A
            href="/items"
            class="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>全部可交易物品</span>
            <Show when={marketableItems()}>{ids =>
              <span class="tabular-nums">({ids().length.toLocaleString()})</span>
            }</Show>
            <span aria-hidden="true">→</span>
          </A>
        </div>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <For each={CATEGORY_CARDS}>
            {(card) => (
              <A
                href={card.href}
                class="group flex flex-col justify-between gap-2 rounded-xl border bg-card p-4 text-card-foreground shadow-xs transition-colors hover:border-foreground/25 hover:bg-accent/30 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <CategoryGroupIcon group={card.group} />
                    <span class="text-sm font-semibold">{card.label}</span>
                  </div>
                  <Show when={groupCounts()}>
                    {(counts) => (
                      <span class="text-xs text-muted-foreground tabular-nums">
                        {counts()[card.group].toLocaleString()} 件
                      </span>
                    )}
                  </Show>
                </div>
                <p class="text-xs text-muted-foreground">{card.hint}</p>
              </A>
            )}
          </For>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-1.5" aria-label="常用快捷筛选">
          <span class="mr-1 text-xs text-muted-foreground">快捷入口</span>
          <For each={QUICK_PRESETS}>
            {(preset) => (
              <A
                href={preset.href}
                class="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Show when={preset.dot}>
                  {(dot) => (
                    <span
                      class={cn(
                        'size-1.5 rounded-full',
                        dot() === 'green' ? 'bg-[#267a36]' : 'bg-[#255ec2]',
                      )}
                      aria-hidden="true"
                    />
                  )}
                </Show>
                {preset.label}
              </A>
            )}
          </For>
        </div>
      </section>
    </div>
  )
}
