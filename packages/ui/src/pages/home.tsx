import { batch, createEffect, createSignal, createMemo, on, onCleanup, onMount, For, Show } from 'solid-js'
import { useSearchParams } from '@solidjs/router'
import { createQueryResource, fetchMarketableItems, getItemName, itemsStatus, loadItems } from '@xiv-market/shared'
import { Button } from '../button'
import { Input } from '../input'
import { Skeleton } from '../skeleton'
import { Pagination } from '../pagination'
import { PageHeader } from '../page-header'
import { EmptyState } from '../empty-state'
import { RefreshButton } from '../refresh-button'
import { useErrorToast } from '../use-error-toast'
import { createHomeMarketListCache, createMarketListAggregates, MarketItemList, type HomeMarketListCache } from '../market-list'
import { MarketShortcuts } from '../personal-market/market-shortcuts'
import { ItemFavoriteSplitButton } from '../personal-market/favorite-controls'

// 骨架行数跟随当前页行数：翻页/搜索导致的重新加载不产生高度跳动
function TableSkeleton(props: { rows: number }) {
  return (
    <div class="px-6 space-y-4" role="status">
      <span class="sr-only">加载中</span>
      <For each={Array.from({ length: props.rows })}>
        {() => <Skeleton class="h-10 w-full" />}
      </For>
    </div>
  )
}

function parsePage(value: unknown): number {
  const page = Number(value)
  return Number.isInteger(page) && page > 0 ? page : 1
}

export default function Home() {
  const [searchParams, setSearchParams] = useSearchParams()
  const marketCache = createHomeMarketListCache()
  const initialSearchQuery = typeof searchParams.q === 'string' ? searchParams.q : ''
  const [searchQuery, setSearchQuery] = createSignal(initialSearchQuery)
  const [debouncedQuery, setDebouncedQuery] = createSignal(initialSearchQuery)
  const [isComposing, setIsComposing] = createSignal(false)
  const [page, setPage] = createSignal(parsePage(searchParams.page))
  const searching = () => searchQuery().trim().length > 0
  const shortcutLabel = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
  let searchInput: HTMLInputElement | undefined
  let searchTimer: number | undefined
  onCleanup(() => window.clearTimeout(searchTimer))

  onMount(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || !searchInput ||
        searchInput.closest('[inert], [aria-hidden="true"]') ||
        document.querySelector('[role="dialog"]:not([hidden]), dialog[open]')) return
      event.preventDefault()
      if (event.repeat) return
      searchInput.focus({ preventScroll: true })
      searchInput.scrollIntoView({ block: 'nearest' })
      searchInput.select()
    }
    window.addEventListener('keydown', focusSearch)
    onCleanup(() => window.removeEventListener('keydown', focusSearch))
  })

  // Only navigation updates the draft; typing must not restore the old URL query.
  createEffect(on(() => searchParams.q, (value) => {
    window.clearTimeout(searchTimer)
    const q = typeof value === 'string' ? value : ''
    batch(() => {
      setSearchQuery(q)
      setDebouncedQuery(q)
      setPage(parsePage(searchParams.page))
    })
  }))

  const setSearch = (value: string) => {
    window.clearTimeout(searchTimer)
    if (isComposing()) return
    setSearchQuery(value)
    if (!value.trim()) {
      batch(() => {
        setDebouncedQuery('')
        setPage(1)
      })
      setSearchParams({ q: undefined, page: undefined }, { replace: true })
      return
    }
    searchTimer = window.setTimeout(() => {
      batch(() => {
        setDebouncedQuery(value)
        setPage(1)
      })
      setSearchParams({ q: value, page: undefined }, { replace: true })
    }, 300)
  }

  const handleInput = (e: InputEvent & { currentTarget: HTMLInputElement }) => {
    setSearch(e.currentTarget.value)
  }

  const handleCompositionEnd = (e: CompositionEvent & { currentTarget: HTMLInputElement }) => {
    setIsComposing(false)
    setSearch(e.currentTarget.value)
  }

  const clearSearch = () => {
    setSearch('')
    searchInput?.focus()
  }

  const changePage = (next: number) => {
    setPage(next)
    setSearchParams({ page: next > 1 ? next : undefined }, { replace: true })
  }

  return (
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <PageHeader
        title="市场总览"
        description="搜索交易物品，快速回到常查的行情。"
      />

      <div class="flex flex-col gap-4 mb-6">
        <div class="flex flex-col sm:flex-row gap-3">
          <div class="relative flex-1">
            <svg class="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
            </svg>
            <Input
              ref={element => { searchInput = element }}
              type="text"
              aria-label="搜索物品名称或 ID"
              aria-keyshortcuts="Control+K Meta+K"
              placeholder="搜索物品名称或 ID..."
              value={searchQuery()}
              onInput={handleInput}
              onCompositionStart={() => {
                setIsComposing(true)
                window.clearTimeout(searchTimer)
              }}
              onCompositionEnd={handleCompositionEnd}
              class="scroll-mt-16 pl-10 pr-16"
            />
            <Show when={searchQuery()} fallback={
              <kbd aria-hidden="true" class="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground sm:block">
                {shortcutLabel}
              </kbd>
            }>
              <button
                type="button"
                class="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={clearSearch}
                aria-label="清除搜索"
                title="清除搜索"
              >
                <svg class="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </Show>
          </div>
        </div>
      </div>

      <div
        class="grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200 motion-safe:ease-out"
        classList={{
          'grid-rows-[1fr] opacity-100': !searching(),
          'grid-rows-[0fr] opacity-0': searching(),
        }}
        inert={searching()}
        aria-hidden={searching() ? 'true' : undefined}
      >
        <div class="-mx-1 min-h-0 overflow-hidden px-1"><MarketShortcuts active={!searching()} cache={marketCache} /></div>
      </div>
      <SearchResults
        cache={marketCache}
        draft={searchQuery().trim()}
        query={debouncedQuery().trim()}
        page={page()}
        onPageChange={changePage}
        onClear={clearSearch}
      />
    </div>
  )
}

function SearchResults(props: {
  cache: HomeMarketListCache
  draft: string
  query: string
  page: number
  onPageChange: (page: number) => void
  onClear: () => void
}) {
  const PAGE_SIZE = 20
  const resultsFadeClass = 'opacity-100 motion-safe:transition-opacity motion-safe:duration-150 motion-safe:starting:opacity-0'
  const query = () => props.draft === props.query ? props.query : undefined
  const marketable = createQueryResource(() => true, (_, signal) => fetchMarketableItems(signal))
  const marketableItems = () => marketable.res()?.data
  const requiresItemNames = () => /[^0-9]/.test(query() ?? '')
  const matchedItems = createMemo(() => {
    const q = query()?.toLowerCase()
    if (q === undefined || (requiresItemNames() && itemsStatus() !== 'ready')) return undefined
    const items = marketableItems()
    return q ? items?.filter(id => id.toString().includes(q) ||
      getItemName(id).toLowerCase().includes(q))
      : items
  })

  const totalPages = createMemo(() => Math.max(1, Math.ceil((matchedItems()?.length ?? 0) / PAGE_SIZE)))
  const page = () => Math.min(props.page, totalPages())
  const currentItems = createMemo(() => {
    const start = (page() - 1) * PAGE_SIZE
    return matchedItems()?.slice(start, start + PAGE_SIZE)
  })

  // Only use market data for the settled query's visible IDs and the current region.
  const agg = createMarketListAggregates(props.cache, currentItems)
  const aggMap = agg.data
  useErrorToast(agg.error, () => aggMap() !== undefined, agg.refetch)
  const namesError = () => requiresItemNames() && itemsStatus() === 'error'
  const tableError = () => query() === undefined ? null : namesError()
    ? '物品名称与图标数据暂时无法获取，请检查网络后重试'
    : marketable.error() ?? (currentItems() ? agg.error() : null)
  const refreshing = () => query() === undefined || agg.loading() || marketable.loading() || (requiresItemNames() && itemsStatus() === 'loading')
  const handleRefresh = () => {
    if (itemsStatus() === 'error') void loadItems()
    if (marketableItems() === undefined) marketable.refetch()
    else if (currentItems()) agg.refetch()
  }

  const itemPath = (itemId: number) => {
    const params = new URLSearchParams()
    if (query()) params.set('q', query()!)
    if (page() > 1) params.set('page', String(page()))
    const suffix = params.size ? `?${params.toString()}` : ''
    return `/item/${itemId}${suffix}`
  }
  return (
    <section aria-labelledby="market-search-results">
      <div class="mb-3 flex min-h-8 items-center justify-between gap-3">
        <h2 id="market-search-results" class="text-base font-semibold">{props.draft ? '搜索结果' : '可交易物品'}</h2>
        <div class="flex items-center gap-2">
          <Show when={matchedItems()}>{items =>
            <span class="text-sm text-muted-foreground">共 {items().length.toLocaleString()} 个物品</span>
          }</Show>
          <RefreshButton loading={refreshing()} onClick={handleRefresh} />
        </div>
      </div>
      <div class="pb-2">
        <Show
          when={aggMap() !== undefined}
          fallback={
            <Show
              when={!tableError()}
              fallback={
                <EmptyState
                  variant="error"
                  title={namesError() ? '物品名称加载失败' : marketable.error() ? '物品列表加载失败' : '市场数据加载失败'}
                  description={tableError() ?? undefined}
                  action={
                    <RefreshButton loading={refreshing()} onClick={handleRefresh} />
                  }
                />
              }
            >
              <TableSkeleton rows={currentItems()?.length || 10} />
            </Show>
          }
        >
          <Show
            when={currentItems()?.length}
            fallback={
              <EmptyState
                title={query() ? '未找到物品' : '暂无可交易物品'}
                description={query() ? `未找到与「${query()}」匹配的物品` : '该区域暂无市场数据'}
                action={
                  <Show when={query()}>
                    <Button variant="link" onClick={props.onClear}>清除搜索</Button>
                  </Show>
                }
              />
            }
          >
            <MarketItemList class={resultsFadeClass}
              itemIds={currentItems() ?? []} data={aggMap()} itemHref={itemPath}
              label={props.draft ? '搜索结果行情' : '可交易物品行情'}
              itemAction={itemId => <ItemFavoriteSplitButton itemId={itemId} name={getItemName(itemId)} />}
            />
          </Show>
        </Show>
      </div>

      <Show when={totalPages() > 1}>
        <div class="mt-4 flex flex-col items-center gap-2">
          <span class="text-xs text-muted-foreground">
            第 {page()} / {totalPages()} 页
          </span>
          <Pagination page={page()} totalPages={totalPages()} onChange={props.onPageChange} />
        </div>
      </Show>
    </section>
  )
}
