import { batch, createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js'
import { useSearchParams } from '@solidjs/router'
import { ToggleButton } from '@kobalte/core/toggle-button'
import {
  buildMarketCatalogParamsRecord,
  buildMarketCatalogUrlSearch,
  cn,
  countActiveAdvancedFilters,
  createQueryResource,
  cva,
  DEFAULT_MARKET_CATALOG_FILTER,
  fetchMarketableItems,
  filterMarketCatalogItems,
  getItemInfo,
  getItemName,
  getItemNpcShopPrice,
  getItemRecipes,
  getMarketGroupForCategory,
  getMarketGroupLabel,
  getMarketSubCategory,
  getRarityLabel,
  getSortLabel,
  getSubCategoriesForGroup,
  groupSupportsItemLevel,
  groupSupportsRarity,
  hasAnyMarketFilter,
  hasMarketCatalogMetadata,
  itemsStatus,
  loadItems,
  MARKET_CATEGORY_GROUPS,
  MARKET_RARITIES,
  MARKET_SORT_OPTIONS,
  parseMarketCatalogParams,
  type MarketCatalogFilter,
  type MarketCategoryGroup,
  type MarketRarity,
  type MarketSortKey,
} from '@xiv-market/shared'
import { Button } from '../button'
import { EmptyState } from '../empty-state'
import { Input } from '../input'
import { PageHeader } from '../page-header'
import { Pagination } from '../pagination'
import { RefreshButton } from '../refresh-button'
import { Select, SelectContent, SelectItem, SelectPortal, SelectTrigger, SelectValue } from '../select'
import { Skeleton } from '../skeleton'
import { Tabs, TabsList, TabsTrigger } from '../tabs'
import { useErrorToast } from '../use-error-toast'
import { createHomeMarketListCache, createMarketListAggregates, MarketItemList } from '../market-list'
import { ItemFavoriteSplitButton } from '../personal-market/favorite-controls'

const PAGE_SIZE = 20

const filterChipVariants = cva(
  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      tone: {
        neutral:
          'border-input bg-background text-muted-foreground hover:bg-accent hover:text-foreground data-[pressed]:border-primary data-[pressed]:bg-primary data-[pressed]:text-primary-foreground',
        common:
          'border-[#d4d4d4] bg-[#f7f7f7] text-[#525252] hover:border-[#a3a3a3] hover:bg-[#efefef] data-[pressed]:border-[#525252] data-[pressed]:bg-[#525252] data-[pressed]:text-white',
        uncommon:
          'border-[#b8e2c0] bg-[#eef9f0] text-[#267a36] hover:border-[#7cc48a] hover:bg-[#e0f4e4] data-[pressed]:border-[#267a36] data-[pressed]:bg-[#267a36] data-[pressed]:text-white',
        rare:
          'border-[#bdd6fa] bg-[#eef5ff] text-[#255ec2] hover:border-[#7eaef2] hover:bg-[#dfecff] data-[pressed]:border-[#255ec2] data-[pressed]:bg-[#255ec2] data-[pressed]:text-white',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
)

const subCategoryChipVariants = cva(
  'inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-muted/60 text-foreground/80 hover:border-border hover:bg-accent hover:text-foreground data-[pressed]:border-primary data-[pressed]:bg-primary data-[pressed]:text-primary-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

const WEAPON_TOOL_CATEGORY_IDS = new Set([19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])

function rarityChipTone(rarity: MarketRarity): 'neutral' | 'common' | 'uncommon' | 'rare' {
  if (rarity === '1') return 'common'
  if (rarity === '2') return 'uncommon'
  if (rarity === '3') return 'rare'
  return 'neutral'
}

function TableSkeleton(props: { rows: number }) {
  return (
    <div class="space-y-4 px-2 sm:px-6" role="status">
      <span class="sr-only">加载中</span>
      <For each={Array.from({ length: props.rows })}>
        {() => <Skeleton class="h-10 w-full" />}
      </For>
    </div>
  )
}

function parseOptionalIntInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed || !/^\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

function filtersEqual(a: MarketCatalogFilter, b: MarketCatalogFilter): boolean {
  return (
    a.query === b.query &&
    a.group === b.group &&
    a.category === b.category &&
    a.rarity === b.rarity &&
    a.ilvlMin === b.ilvlMin &&
    a.ilvlMax === b.ilvlMax &&
    a.hqOnly === b.hqOnly &&
    a.craftableOnly === b.craftableOnly &&
    a.npcShopOnly === b.npcShopOnly &&
    a.sort === b.sort
  )
}

function ActiveChip(props: { label: string; dot?: 'common' | 'uncommon' | 'rare'; onRemove: () => void }) {
  return (
    <span class="inline-flex h-6 items-center gap-1.5 rounded-md border bg-secondary/70 pl-2 pr-1 text-xs text-secondary-foreground">
      <Show when={props.dot}>
        {(dot) => (
          <span
            class={cn(
              'size-1.5 rounded-full',
              dot() === 'common' && 'bg-[#525252]',
              dot() === 'uncommon' && 'bg-[#267a36]',
              dot() === 'rare' && 'bg-[#255ec2]',
            )}
            aria-hidden="true"
          />
        )}
      </Show>
      <span>{props.label}</span>
      <button
        type="button"
        onClick={props.onRemove}
        class="inline-flex size-4 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-background hover:text-foreground"
        aria-label={`移除筛选：${props.label}`}
      >
        <svg class="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </span>
  )
}

export default function ItemsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const marketCache = createHomeMarketListCache()
  const initial = parseMarketCatalogParams(searchParams)

  const defaultExpanded = typeof window === 'undefined' || window.matchMedia('(min-width: 640px)').matches
  const [queryDraft, setQueryDraft] = createSignal(initial.filter.query)
  const [isComposing, setIsComposing] = createSignal(false)
  const [filter, setFilter] = createSignal<MarketCatalogFilter>(initial.filter)
  const [page, setPage] = createSignal(initial.page)
  const [filtersOpen, setFiltersOpen] = createSignal(defaultExpanded)
  const [ilvlMinDraft, setIlvlMinDraft] = createSignal(initial.filter.ilvlMin ? String(initial.filter.ilvlMin) : '')
  const [ilvlMaxDraft, setIlvlMaxDraft] = createSignal(initial.filter.ilvlMax ? String(initial.filter.ilvlMax) : '')

  const shortcutLabel = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
  let searchInput: HTMLInputElement | undefined
  let searchTimer: number | undefined
  let ilvlTimer: number | undefined
  onCleanup(() => {
    window.clearTimeout(searchTimer)
    window.clearTimeout(ilvlTimer)
  })

  // Sync URL navigation (e.g. clicking a preset or browser Back/Forward) back into local state.
  const paramsSignature = () =>
    [
      searchParams.q,
      searchParams.group,
      searchParams.cat,
      searchParams.rarity,
      searchParams.ilvlMin,
      searchParams.ilvlMax,
      searchParams.hq,
      searchParams.craft,
      searchParams.npc,
      searchParams.sort,
      searchParams.page,
    ].join('\u0000')

  createEffect(on(paramsSignature, () => {
    window.clearTimeout(searchTimer)
    window.clearTimeout(ilvlTimer)
    const parsed = parseMarketCatalogParams(searchParams)
    if (filtersEqual(parsed.filter, filter()) && parsed.page === page()) return
    batch(() => {
      setFilter(parsed.filter)
      setQueryDraft(parsed.filter.query)
      setIlvlMinDraft(parsed.filter.ilvlMin ? String(parsed.filter.ilvlMin) : '')
      setIlvlMaxDraft(parsed.filter.ilvlMax ? String(parsed.filter.ilvlMax) : '')
      setPage(parsed.page)
    })
  }, { defer: true }))

  onMount(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'k' ||
        !searchInput ||
        searchInput.closest('[inert], [aria-hidden="true"]') ||
        document.querySelector('[role="dialog"]:not([hidden]), dialog[open]')
      ) return
      event.preventDefault()
      if (event.repeat) return
      searchInput.focus({ preventScroll: true })
      searchInput.scrollIntoView({ block: 'nearest' })
      searchInput.select()
    }
    window.addEventListener('keydown', focusSearch)
    onCleanup(() => window.removeEventListener('keydown', focusSearch))
  })

  const commitState = (nextFilter: MarketCatalogFilter, nextPage = 1) => {
    if (filtersEqual(nextFilter, filter()) && nextPage === page()) return
    batch(() => {
      setFilter(nextFilter)
      setPage(nextPage)
    })
    setSearchParams(buildMarketCatalogParamsRecord(nextFilter, nextPage), { replace: true })
  }

  const updateFilter = (patch: Partial<MarketCatalogFilter>) => {
    const current = filter()
    let next: MarketCatalogFilter = { ...current, ...patch }

    if (patch.category !== undefined && patch.category !== null) {
      const catGroup = getMarketGroupForCategory(patch.category)
      if (catGroup) next.group = catGroup
    } else if (patch.group !== undefined && patch.group !== current.group) {
      if (next.category !== null && getMarketGroupForCategory(next.category) !== patch.group) {
        next.category = null
      }
    }

    if (!groupSupportsRarity(next.group)) {
      next.rarity = 'all'
    }
    if (!groupSupportsItemLevel(next.group)) {
      next.ilvlMin = null
      next.ilvlMax = null
      setIlvlMinDraft('')
      setIlvlMaxDraft('')
      if (next.sort === 'ilvl-desc' || next.sort === 'ilvl-asc') {
        next.sort = 'default'
      }
    }

    commitState(next, 1)
  }

  const setSearch = (value: string) => {
    window.clearTimeout(searchTimer)
    if (isComposing()) return
    setQueryDraft(value)
    if (!value.trim()) {
      commitState({ ...filter(), query: '' }, 1)
      return
    }
    searchTimer = window.setTimeout(() => {
      commitState({ ...filter(), query: value }, 1)
    }, 250)
  }

  const scheduleIlvlUpdate = (nextMin: string, nextMax: string) => {
    window.clearTimeout(ilvlTimer)
    ilvlTimer = window.setTimeout(() => {
      updateFilter({
        ilvlMin: parseOptionalIntInput(nextMin),
        ilvlMax: parseOptionalIntInput(nextMax),
      })
    }, 300)
  }

  const resetAllFilters = () => {
    window.clearTimeout(searchTimer)
    window.clearTimeout(ilvlTimer)
    batch(() => {
      setQueryDraft('')
      setIlvlMinDraft('')
      setIlvlMaxDraft('')
    })
    commitState({ ...DEFAULT_MARKET_CATALOG_FILTER }, 1)
  }

  const changePage = (nextPage: number) => {
    commitState(filter(), nextPage)
  }

  const marketable = createQueryResource(() => true, (_, signal) => fetchMarketableItems(signal))
  const marketableItems = () => marketable.res()?.data

  const catalogMetaReady = () => itemsStatus() === 'ready' && hasMarketCatalogMetadata()
  // Keep catalog controls mounted while items are loading to avoid layout shift & Select option churn;
  // only hide them if items finished loading from a legacy payload that lacks catalog metadata.
  const catalogControlsEnabled = () => itemsStatus() !== 'ready' || hasMarketCatalogMetadata()
  const settledDraft = () => queryDraft().trim() === filter().query.trim()
  const needsItemData = () => {
    const f = filter()
    return (
      /[^0-9]/.test(f.query.trim()) ||
      f.group !== 'all' ||
      f.category !== null ||
      f.rarity !== 'all' ||
      f.ilvlMin !== null ||
      f.ilvlMax !== null ||
      f.hqOnly ||
      f.craftableOnly ||
      f.npcShopOnly ||
      f.sort === 'ilvl-desc' ||
      f.sort === 'ilvl-asc'
    )
  }

  const groupCounts = createMemo(() => {
    const ids = marketableItems()
    if (!ids || !catalogMetaReady()) return null
    const counts: Record<MarketCategoryGroup, number> = {
      all: ids.length,
      weapon: 0,
      armor: 0,
      item: 0,
      housing: 0,
    }
    for (const id of ids) {
      const grp = getMarketGroupForCategory(getItemInfo(id)?.searchCategory)
      if (grp) counts[grp] += 1
    }
    return counts
  })

  const matchedItems = createMemo(() => {
    if (!settledDraft()) return undefined
    const ids = marketableItems()
    if (!ids) return undefined
    if (needsItemData() && itemsStatus() !== 'ready') return undefined
    return filterMarketCatalogItems(ids, filter(), {
      getInfo: getItemInfo,
      hasRecipe: (id) => getItemRecipes(id).length > 0,
      hasNpcShop: (id) => getItemNpcShopPrice(id) !== null,
      hasCatalogMeta: hasMarketCatalogMetadata(),
    })
  })

  const totalPages = createMemo(() => Math.max(1, Math.ceil((matchedItems()?.length ?? 0) / PAGE_SIZE)))
  const currentPage = () => Math.min(page(), totalPages())
  const currentItems = createMemo(() => {
    const start = (currentPage() - 1) * PAGE_SIZE
    return matchedItems()?.slice(start, start + PAGE_SIZE)
  })

  const agg = createMarketListAggregates(marketCache, currentItems)
  const aggMap = agg.data
  useErrorToast(agg.error, () => aggMap() !== undefined, agg.refetch)

  const itemsDataError = () => needsItemData() && itemsStatus() === 'error'
  const tableError = () => {
    if (!settledDraft()) return null
    if (itemsDataError()) return '物品名称与分类数据暂时无法获取，请检查网络后重试'
    return marketable.error() ?? (currentItems() ? agg.error() : null)
  }
  const refreshing = () =>
    !settledDraft() ||
    agg.loading() ||
    marketable.loading() ||
    (needsItemData() && itemsStatus() === 'loading')

  const handleRefresh = () => {
    if (itemsStatus() === 'error') void loadItems()
    if (marketableItems() === undefined) marketable.refetch()
    else if (currentItems()) agg.refetch()
  }

  const activeSubCategories = createMemo(() => {
    const grp = filter().group
    return grp === 'all' ? [] : getSubCategoriesForGroup(grp)
  })

  const weaponCombatCategories = createMemo(() =>
    filter().group === 'weapon'
      ? activeSubCategories().filter((c) => !WEAPON_TOOL_CATEGORY_IDS.has(c.id))
      : [],
  )

  const weaponToolCategories = createMemo(() =>
    filter().group === 'weapon'
      ? activeSubCategories().filter((c) => WEAPON_TOOL_CATEGORY_IDS.has(c.id))
      : [],
  )

  const sortOptions = createMemo<MarketSortKey[]>(() => {
    if (groupSupportsItemLevel(filter().group) && catalogControlsEnabled()) {
      return MARKET_SORT_OPTIONS.map((o) => o.value)
    }
    return MARKET_SORT_OPTIONS
      .filter((o) => o.value !== 'ilvl-desc' && o.value !== 'ilvl-asc')
      .map((o) => o.value)
  })

  const advancedCount = () => countActiveAdvancedFilters(filter())
  const panelActiveCount = () => advancedCount() + (filter().category !== null ? 1 : 0)
  const showRarity = () => catalogControlsEnabled() && groupSupportsRarity(filter().group)
  const showIlvl = () => catalogControlsEnabled() && groupSupportsItemLevel(filter().group)
  const anyChipVisible = () => panelActiveCount() > 0

  const itemPath = (itemId: number) => {
    const search = buildMarketCatalogUrlSearch(filter(), currentPage())
    const back = search ? `/items?${search}` : '/items'
    return `/item/${itemId}?back=${encodeURIComponent(back)}`
  }

  return (
    <div class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title="交易物品"
        description="按市场分类、稀有度与装等浏览可交易物品并查看实时行情。"
      />

      {/* Row 1: Market category group tabs */}
      <Show when={catalogControlsEnabled()}>
        <div class="mb-3">
          <Tabs
            value={filter().group}
            onChange={(value) => {
              const next = value as MarketCategoryGroup
              if (next !== filter().group) updateFilter({ group: next })
            }}
          >
            <TabsList aria-label="市场大类" class="w-full justify-between sm:w-fit sm:justify-start">
              <For each={MARKET_CATEGORY_GROUPS}>
                {(grp) => (
                  <TabsTrigger value={grp.id} class="flex-1 cursor-pointer gap-1.5 px-2.5 sm:flex-none sm:px-3">
                    <span>{grp.label}</span>
                    <Show when={groupCounts()}>
                      {(counts) => (
                        <span class="hidden text-xs font-normal text-muted-foreground tabular-nums sm:inline">
                          {counts()[grp.id].toLocaleString()}
                        </span>
                      )}
                    </Show>
                  </TabsTrigger>
                )}
              </For>
            </TabsList>
          </Tabs>
        </div>
      </Show>

      {/* Row 2: Search + Sort + Unified filter panel toggle */}
      <div class="mb-3 flex flex-col gap-2.5">
        <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
          <div class="relative col-span-2 min-w-0 sm:col-span-1">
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
              ref={(el) => { searchInput = el }}
              type="text"
              aria-label="搜索物品名称或 ID"
              aria-keyshortcuts="Control+K Meta+K"
              placeholder="搜索物品名称或 ID..."
              value={queryDraft()}
              onInput={(e) => setSearch(e.currentTarget.value)}
              onCompositionStart={() => {
                setIsComposing(true)
                window.clearTimeout(searchTimer)
              }}
              onCompositionEnd={(e) => {
                setIsComposing(false)
                setSearch(e.currentTarget.value)
              }}
              class="scroll-mt-16 pl-10 pr-16"
            />
            <Show
              when={queryDraft()}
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
                  setSearch('')
                  searchInput?.focus()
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
          </div>

          <Select<MarketSortKey>
            options={sortOptions()}
            value={filter().sort}
            onChange={(value) => {
              const nextSort = value ?? 'default'
              if (nextSort !== filter().sort) updateFilter({ sort: nextSort })
            }}
            itemComponent={(props) => (
              <SelectItem item={props.item}>{getSortLabel(props.item.rawValue)}</SelectItem>
            )}
          >
            <SelectTrigger aria-label="排序方式" class="w-full justify-between sm:w-40">
              <SelectValue<MarketSortKey>>
                {(state) => getSortLabel(state.selectedOption() ?? 'default')}
              </SelectValue>
            </SelectTrigger>
            <SelectPortal>
              <SelectContent />
            </SelectPortal>
          </Select>

          <ToggleButton
            pressed={filtersOpen()}
            onChange={setFiltersOpen}
            aria-label={filtersOpen() ? '收起筛选面板' : '展开筛选面板'}
            class={cn(
              'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium whitespace-nowrap shadow-xs transition-colors outline-none',
              'focus-visible:ring-2 focus-visible:ring-ring',
              !filtersOpen() && panelActiveCount() > 0
                ? 'border-foreground/25 bg-accent/70 text-foreground hover:bg-accent'
                : 'border-input bg-background text-foreground hover:bg-accent',
            )}
          >
            <span>{filtersOpen() ? '收起筛选' : '展开筛选'}</span>
            <Show when={!filtersOpen() && panelActiveCount() > 0}>
              <span class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground tabular-nums">
                {panelActiveCount()}
              </span>
            </Show>
            <svg
              class={cn(
                'size-3.5 text-muted-foreground motion-safe:transition-transform motion-safe:duration-200',
                filtersOpen() && 'rotate-180',
              )}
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
          </ToggleButton>
        </div>

        {/* Unified collapsible filter panel: subcategory tag cloud + rarity / ilvl / attributes */}
        <div
          class="grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200 motion-safe:ease-out"
          classList={{
            'grid-rows-[1fr] opacity-100': filtersOpen(),
            'grid-rows-[0fr] opacity-0': !filtersOpen(),
          }}
          inert={!filtersOpen()}
          aria-hidden={!filtersOpen() ? 'true' : undefined}
        >
          <div class="min-h-0 overflow-hidden">
            <div class="divide-y divide-border/60 rounded-lg border bg-card/60">
              <Show when={catalogControlsEnabled() && filter().group !== 'all'}>
                <div
                  role="group"
                  aria-label={`${getMarketGroupLabel(filter().group)}细分品类`}
                  class="px-3.5 py-2.5"
                >
                  <Show
                    when={filter().group === 'weapon'}
                    fallback={
                      <div class="flex flex-wrap items-center gap-1.5">
                        <ToggleButton
                          pressed={filter().category === null}
                          onChange={() => {
                            if (filter().category !== null) updateFilter({ category: null })
                          }}
                          class={subCategoryChipVariants()}
                        >
                          全部{getMarketGroupLabel(filter().group)}
                        </ToggleButton>
                        <For each={activeSubCategories()}>
                          {(sub) => (
                            <ToggleButton
                              pressed={filter().category === sub.id}
                              onChange={(pressed) => {
                                const nextCat = pressed ? sub.id : null
                                if (nextCat !== filter().category) updateFilter({ category: nextCat })
                              }}
                              class={subCategoryChipVariants()}
                            >
                              {sub.name}
                            </ToggleButton>
                          )}
                        </For>
                      </div>
                    }
                  >
                    <div class="space-y-2">
                      <div class="grid grid-cols-[2.25rem_minmax(0,1fr)] items-baseline gap-2">
                        <span class="text-xs text-muted-foreground">战斗</span>
                        <div class="flex flex-wrap items-center gap-1.5">
                          <ToggleButton
                            pressed={filter().category === null}
                            onChange={() => {
                              if (filter().category !== null) updateFilter({ category: null })
                            }}
                            class={subCategoryChipVariants()}
                          >
                            全部武器
                          </ToggleButton>
                          <For each={weaponCombatCategories()}>
                            {(sub) => (
                              <ToggleButton
                                pressed={filter().category === sub.id}
                                onChange={(pressed) => {
                                  const nextCat = pressed ? sub.id : null
                                  if (nextCat !== filter().category) updateFilter({ category: nextCat })
                                }}
                                class={subCategoryChipVariants()}
                              >
                                {sub.name}
                              </ToggleButton>
                            )}
                          </For>
                        </div>
                      </div>
                      <div class="grid grid-cols-[2.25rem_minmax(0,1fr)] items-baseline gap-2 border-t border-border/60 pt-2">
                        <span class="text-xs text-muted-foreground">工具</span>
                        <div class="flex flex-wrap items-center gap-1.5">
                          <For each={weaponToolCategories()}>
                            {(sub) => (
                              <ToggleButton
                                pressed={filter().category === sub.id}
                                onChange={(pressed) => {
                                  const nextCat = pressed ? sub.id : null
                                  if (nextCat !== filter().category) updateFilter({ category: nextCat })
                                }}
                                class={subCategoryChipVariants()}
                              >
                                {sub.name}
                              </ToggleButton>
                            )}
                          </For>
                        </div>
                      </div>
                    </div>
                  </Show>
                </div>
              </Show>

              <div class="flex flex-wrap items-center gap-x-5 gap-y-2.5 bg-muted/20 px-3.5 py-2.5">
                {/* Rarity */}
                <Show when={showRarity()}>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="mr-1 text-xs font-medium text-muted-foreground">稀有度</span>
                    <For each={MARKET_RARITIES}>
                      {(opt) => {
                        const pressed = () => filter().rarity === opt.value
                        return (
                          <ToggleButton
                            pressed={pressed()}
                            onChange={(isPressed) => {
                              const nextRarity: MarketRarity =
                                opt.value === 'all' ? 'all' : isPressed ? opt.value : 'all'
                              if (nextRarity !== filter().rarity) updateFilter({ rarity: nextRarity })
                            }}
                            class={filterChipVariants({ tone: rarityChipTone(opt.value) })}
                          >
                            <Show when={opt.value !== 'all'}>
                              <span
                                class="size-1.5 rounded-full bg-current"
                                aria-hidden="true"
                              />
                            </Show>
                            <span>{opt.shortLabel}</span>
                          </ToggleButton>
                        )
                      }}
                    </For>
                  </div>
                </Show>

                {/* Item level range */}
                <Show when={showIlvl()}>
                  <div class="flex items-center gap-1.5">
                    <span class="mr-1 text-xs font-medium text-muted-foreground">品级</span>
                    <Input
                      type="text"
                      inputmode="numeric"
                      aria-label="最低品级"
                      placeholder="最低"
                      value={ilvlMinDraft()}
                      onInput={(e) => {
                        const val = e.currentTarget.value.replace(/[^\d]/g, '')
                        setIlvlMinDraft(val)
                        scheduleIlvlUpdate(val, ilvlMaxDraft())
                      }}
                      class="h-8 w-18 px-2 text-center text-xs tabular-nums"
                    />
                    <span class="text-xs text-muted-foreground" aria-hidden="true">–</span>
                    <Input
                      type="text"
                      inputmode="numeric"
                      aria-label="最高品级"
                      placeholder="最高"
                      value={ilvlMaxDraft()}
                      onInput={(e) => {
                        const val = e.currentTarget.value.replace(/[^\d]/g, '')
                        setIlvlMaxDraft(val)
                        scheduleIlvlUpdate(ilvlMinDraft(), val)
                      }}
                      class="h-8 w-18 px-2 text-center text-xs tabular-nums"
                    />
                  </div>
                </Show>

                {/* Market attributes */}
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="mr-1 text-xs font-medium text-muted-foreground">属性</span>
                  <ToggleButton
                    pressed={filter().hqOnly}
                    onChange={(pressed) => {
                      if (pressed !== filter().hqOnly) updateFilter({ hqOnly: pressed })
                    }}
                    class={filterChipVariants({ tone: 'neutral' })}
                  >
                    仅可 HQ
                  </ToggleButton>
                  <ToggleButton
                    pressed={filter().craftableOnly}
                    onChange={(pressed) => {
                      if (pressed !== filter().craftableOnly) updateFilter({ craftableOnly: pressed })
                    }}
                    class={filterChipVariants({ tone: 'neutral' })}
                  >
                    可制作
                  </ToggleButton>
                  <ToggleButton
                    pressed={filter().npcShopOnly}
                    onChange={(pressed) => {
                      if (pressed !== filter().npcShopOnly) updateFilter({ npcShopOnly: pressed })
                    }}
                    class={filterChipVariants({ tone: 'neutral' })}
                  >
                    有 NPC 店售
                  </ToggleButton>
                </div>

                <Show when={hasAnyMarketFilter(filter())}>
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    class="ml-auto cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    重置全部
                  </button>
                </Show>
              </div>
            </div>
          </div>
        </div>

        {/* Active filter summary chips (shown when the unified filter panel is collapsed) */}
        <Show when={!filtersOpen() && anyChipVisible()}>
          <div class="flex flex-wrap items-center gap-1.5 pt-0.5" aria-label="已生效的筛选条件">
            <Show when={filter().category !== null}>
              <ActiveChip
                label={`分类: ${getMarketSubCategory(filter().category)?.name ?? ''}`}
                onRemove={() => updateFilter({ category: null })}
              />
            </Show>
            <Show when={showRarity() && filter().rarity !== 'all'}>
              <ActiveChip
                label={`稀有度: ${getRarityLabel(filter().rarity)}`}
                dot={filter().rarity === '1' ? 'common' : filter().rarity === '2' ? 'uncommon' : 'rare'}
                onRemove={() => updateFilter({ rarity: 'all' })}
              />
            </Show>
            <Show when={showIlvl() && (filter().ilvlMin !== null || filter().ilvlMax !== null)}>
              <ActiveChip
                label={
                  filter().ilvlMin !== null && filter().ilvlMax !== null
                    ? `品级: ${filter().ilvlMin}–${filter().ilvlMax}`
                    : filter().ilvlMin !== null
                      ? `品级: ≥${filter().ilvlMin}`
                      : `品级: ≤${filter().ilvlMax}`
                }
                onRemove={() => {
                  setIlvlMinDraft('')
                  setIlvlMaxDraft('')
                  updateFilter({ ilvlMin: null, ilvlMax: null })
                }}
              />
            </Show>
            <Show when={filter().hqOnly}>
              <ActiveChip label="仅可 HQ" onRemove={() => updateFilter({ hqOnly: false })} />
            </Show>
            <Show when={filter().craftableOnly}>
              <ActiveChip label="可制作" onRemove={() => updateFilter({ craftableOnly: false })} />
            </Show>
            <Show when={filter().npcShopOnly}>
              <ActiveChip label="有 NPC 店售" onRemove={() => updateFilter({ npcShopOnly: false })} />
            </Show>
            <button
              type="button"
              onClick={resetAllFilters}
              class="ml-1 cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              重置全部
            </button>
          </div>
        </Show>
      </div>

      {/* Results list */}
      <section aria-labelledby="market-items-results" class="mt-4">
        <div class="mb-3 flex min-h-8 items-center justify-between gap-3">
          <h2 id="market-items-results" class="text-base font-semibold">
            {hasAnyMarketFilter(filter()) ? '筛选结果' : '可交易物品'}
          </h2>
          <div class="flex items-center gap-2">
            <Show when={matchedItems()}>
              {(items) => (
                <span class="text-sm text-muted-foreground tabular-nums">
                  共 {items().length.toLocaleString()} 个物品
                </span>
              )}
            </Show>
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
                    title={itemsDataError() ? '物品数据加载失败' : marketable.error() ? '物品列表加载失败' : '市场数据加载失败'}
                    description={tableError() ?? undefined}
                    action={<RefreshButton loading={refreshing()} onClick={handleRefresh} />}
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
                  title="未找到匹配的物品"
                  description={
                    hasAnyMarketFilter(filter())
                      ? '当前关键词或筛选条件下没有可交易物品，试试放宽条件。'
                      : '该区域暂无市场数据'
                  }
                  action={
                    <Show when={hasAnyMarketFilter(filter())}>
                      <Button variant="outline" size="sm" onClick={resetAllFilters}>
                        重置筛选
                      </Button>
                    </Show>
                  }
                />
              }
            >
              <MarketItemList
                class="opacity-100 motion-safe:transition-opacity motion-safe:duration-150 motion-safe:starting:opacity-0"
                itemIds={currentItems() ?? []}
                data={aggMap()}
                itemHref={itemPath}
                label="可交易物品行情"
                itemAction={(itemId) => <ItemFavoriteSplitButton itemId={itemId} name={getItemName(itemId)} />}
              />
            </Show>
          </Show>
        </div>

        <Show when={totalPages() > 1}>
          <div class="mt-4 flex flex-col items-center gap-2">
            <span class="text-xs text-muted-foreground tabular-nums">
              第 {currentPage()} / {totalPages()} 页
            </span>
            <Pagination page={currentPage()} totalPages={totalPages()} onChange={changePage} />
          </div>
        </Show>
      </section>
    </div>
  )
}
