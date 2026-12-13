import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { A, useNavigate, useSearchParams } from '@solidjs/router'
import {
  cn,
  createQueryResource,
  fetchMarketableItems,
  getItemIconUrl,
  getItemInfo,
  getItemName,
  getMarketGroupForCategory,
  getMarketSubCategory,
  hasMarketCatalogMetadata,
  itemsStatus,
  loadItems,
  searchQuickItems,
  type MarketConcreteGroup,
} from '@xiv-market/shared'
import { buttonVariants } from '../button'
import { Input } from '../input'
import { ItemIcon } from '../item-icon'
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

function DashboardQuickSearch(props: { marketableItems: readonly number[] | undefined; marketableLoading: boolean }) {
  const navigate = useNavigate()
  const [query, setQuery] = createSignal('')
  const [isComposing, setIsComposing] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  const [activeIndex, setActiveIndex] = createSignal(-1)
  const shortcutLabel = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
  let containerRef: HTMLDivElement | undefined
  let inputRef: HTMLInputElement | undefined

  const trimmed = () => query().trim()
  const requiresNames = () => /[^0-9]/.test(trimmed())
  const ready = () => props.marketableItems !== undefined && (!requiresNames() || itemsStatus() === 'ready')

  const results = createMemo(() => {
    const q = trimmed()
    if (!q || !ready()) return { matches: [] as number[], total: 0 }
    return searchQuickItems(props.marketableItems!, q, 8)
  })

  createEffect(() => {
    // Reset highlighted option whenever query changes.
    trimmed()
    setActiveIndex(-1)
  })

  onMount(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'k' ||
        !inputRef ||
        inputRef.closest('[inert], [aria-hidden="true"]') ||
        document.querySelector('[role="dialog"]:not([hidden]), dialog[open]')
      ) return
      event.preventDefault()
      if (event.repeat) return
      inputRef.focus({ preventScroll: true })
      inputRef.scrollIntoView({ block: 'nearest' })
      inputRef.select()
      if (trimmed()) setOpen(true)
    }
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef && event.target instanceof Node && !containerRef.contains(event.target)) {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onGlobalKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    onCleanup(() => {
      window.removeEventListener('keydown', onGlobalKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
    })
  })

  const goToItemsSearch = () => {
    const q = trimmed()
    setOpen(false)
    navigate(q ? `/items?q=${encodeURIComponent(q)}` : '/items')
  }

  const openItem = (itemId: number) => {
    setOpen(false)
    navigate(`/item/${itemId}`)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || isComposing()) return
    const list = results().matches
    if (event.key === 'Escape') {
      if (open()) {
        event.preventDefault()
        setOpen(false)
      }
      return
    }
    if (event.key === 'ArrowDown') {
      if (!trimmed()) return
      event.preventDefault()
      setOpen(true)
      if (list.length > 0) {
        setActiveIndex((prev) => (prev + 1 >= list.length ? 0 : prev + 1))
      }
      return
    }
    if (event.key === 'ArrowUp') {
      if (!open() || list.length === 0) return
      event.preventDefault()
      setActiveIndex((prev) => (prev <= 0 ? list.length - 1 : prev - 1))
      return
    }
    if (event.key === 'Enter') {
      if (!trimmed()) return
      event.preventDefault()
      const idx = activeIndex()
      if (open() && idx >= 0 && idx < list.length) {
        openItem(list[idx])
      } else {
        goToItemsSearch()
      }
    }
  }

  const dropdownVisible = () => open() && trimmed().length > 0

  return (
    <div ref={containerRef} class="relative mb-6 flex flex-col gap-2 sm:flex-row sm:items-center">
      <div class="relative flex-1">
        <svg
          class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <Input
          ref={(el) => { inputRef = el }}
          type="text"
          role="combobox"
          aria-label="快速搜索可交易物品名称或 ID"
          aria-autocomplete="list"
          aria-expanded={dropdownVisible()}
          aria-controls="dashboard-quick-search-list"
          aria-activedescendant={
            dropdownVisible() && activeIndex() >= 0
              ? `quick-search-option-${results().matches[activeIndex()]}`
              : undefined
          }
          aria-keyshortcuts="Control+K Meta+K"
          placeholder="快速搜索物品名称或 ID，回车进入物品筛选..."
          value={query()}
          onFocus={() => { if (trimmed()) setOpen(true) }}
          onInput={(e) => {
            const val = e.currentTarget.value
            setQuery(val)
            if (!isComposing()) setOpen(val.trim().length > 0)
          }}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={(e) => {
            setIsComposing(false)
            setQuery(e.currentTarget.value)
            setOpen(e.currentTarget.value.trim().length > 0)
          }}
          onKeyDown={handleKeyDown}
          class="scroll-mt-16 pl-10 pr-16"
        />
        <Show
          when={query()}
          fallback={
            <kbd
              aria-hidden="true"
              class="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground sm:block"
            >
              {shortcutLabel}
            </kbd>
          }
        >
          <button
            type="button"
            class="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => {
              setQuery('')
              setOpen(false)
              inputRef?.focus()
            }}
            aria-label="清除搜索"
            title="清除搜索"
          >
            <svg class="size-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </Show>

        <Show when={dropdownVisible()}>
          <div
            id="dashboard-quick-search-list"
            role="listbox"
            aria-label="搜索联想结果"
            class="absolute left-0 right-0 top-[calc(100%+6px)] z-40 overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-md"
          >
            <Show
              when={ready()}
              fallback={
                <div class="flex items-center justify-between px-3 py-3 text-sm text-muted-foreground">
                  <Show
                    when={itemsStatus() === 'error'}
                    fallback={<span>{props.marketableLoading ? '正在加载可交易物品索引...' : '正在加载物品名称...'}</span>}
                  >
                    <span>物品名称加载失败</span>
                    <button
                      type="button"
                      class="cursor-pointer text-xs font-medium text-foreground underline"
                      onClick={() => void loadItems()}
                    >
                      重试
                    </button>
                  </Show>
                </div>
              }
            >
              <Show
                when={results().matches.length > 0}
                fallback={
                  <div class="px-3 py-4 text-center text-sm text-muted-foreground">
                    未找到与「{trimmed()}」匹配的可交易物品
                  </div>
                }
              >
                <ul class="max-h-80 overflow-y-auto py-1">
                  <For each={results().matches}>
                    {(itemId, idx) => {
                      const info = () => getItemInfo(itemId)
                      const subCat = () => getMarketSubCategory(info()?.searchCategory)
                      const isActive = () => activeIndex() === idx()
                      return (
                        <li
                          id={`quick-search-option-${itemId}`}
                          role="option"
                          aria-selected={isActive()}
                        >
                          <A
                            href={`/item/${itemId}`}
                            onMouseEnter={() => setActiveIndex(idx())}
                            onClick={() => setOpen(false)}
                            class={cn(
                              'flex items-center justify-between gap-3 px-3 py-2 text-sm transition-colors',
                              isActive() ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
                            )}
                          >
                            <span class="flex min-w-0 items-center gap-2.5">
                              <ItemIcon urls={getItemIconUrl(itemId)} class="size-6 shrink-0 rounded" />
                              <Show when={info()?.rarity === 2 || info()?.rarity === 3}>
                                <span
                                  class={cn(
                                    'size-1.5 shrink-0 rounded-full',
                                    info()?.rarity === 2 ? 'bg-[#267a36]' : 'bg-[#255ec2]',
                                  )}
                                  aria-hidden="true"
                                />
                              </Show>
                              <span class="truncate font-medium">{getItemName(itemId)}</span>
                            </span>
                            <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
                              <Show when={subCat()}>{cat => <>{cat().name} · </>}</Show>
                              <Show when={info()?.itemLevel}>{ilvl => <>品级 {ilvl()} · </>}</Show>
                              #{itemId}
                            </span>
                          </A>
                        </li>
                      )
                    }}
                  </For>
                </ul>
                <div class="border-t bg-muted/30 px-3 py-2">
                  <button
                    type="button"
                    onClick={goToItemsSearch}
                    class="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>在物品页查看全部 {results().total.toLocaleString()} 条匹配结果</span>
                    <span aria-hidden="true">Enter ↵</span>
                  </button>
                </div>
              </Show>
            </Show>
          </div>
        </Show>
      </div>

      <A
        href={trimmed() ? `/items?q=${encodeURIComponent(trimmed())}` : '/items'}
        class={cn(buttonVariants({ variant: 'outline' }), 'h-9 shrink-0 justify-center gap-1.5 px-3')}
      >
        <span>{trimmed() ? '筛选全部结果' : '物品筛选'}</span>
        <svg class="size-3.5 text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 12h14" />
          <path d="m12 5 7 7-7 7" />
        </svg>
      </A>
    </div>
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
    <div class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title="市场总览"
        description="快速检索交易物品，回到收藏与常查的行情。"
      />

      <DashboardQuickSearch
        marketableItems={marketableItems()}
        marketableLoading={marketable.loading()}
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
