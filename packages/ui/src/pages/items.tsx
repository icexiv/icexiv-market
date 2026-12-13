import { batch, createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js'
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
  getMarketSubCategoryIconUrls,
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
  type MarketConcreteGroup,
  type MarketRarity,
  type MarketSortKey,
  type MarketSubCategory,
} from '@xiv-market/shared'
import { Button } from '../button'
import { EmptyState } from '../empty-state'
import { Input } from '../input'
import { ItemIcon } from '../item-icon'
import { Pagination } from '../pagination'
import { RefreshButton } from '../refresh-button'
import { Select, SelectContent, SelectItem, SelectPortal, SelectTrigger, SelectValue } from '../select'
import { Skeleton } from '../skeleton'
import { Tabs, TabsList, TabsTrigger } from '../tabs'
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from '../tooltip'
import { useErrorToast } from '../use-error-toast'
import { createHomeMarketListCache, createMarketListAggregates, MarketItemList } from '../market-list'
import { ItemFavoriteSplitButton } from '../personal-market/favorite-controls'

const PAGE_SIZE = 20

const MARKET_BOARD_GROUPS: readonly { id: MarketConcreteGroup; label: string }[] = [
  { id: 'weapon', label: '武器' },
  { id: 'armor', label: '防具' },
  { id: 'item', label: '物品' },
  { id: 'housing', label: '房屋' },
]

const MARKET_BOARD_LEFT_GROUPS: readonly { id: MarketConcreteGroup; label: string }[] = [
  MARKET_BOARD_GROUPS[0], // 武器 (33 = 4 行)
  MARKET_BOARD_GROUPS[1], // 防具 (10 = 1 行) → 合计 5 行
]

const MARKET_BOARD_RIGHT_GROUPS: readonly { id: MarketConcreteGroup; label: string }[] = [
  MARKET_BOARD_GROUPS[2], // 物品 (22 = 3 行)
  MARKET_BOARD_GROUPS[3], // 房屋 (11 = 2 行) → 合计 5 行
]

const filterChipVariants = cva(
  'inline-flex cursor-pointer items-center gap-1.5 rounded-md border text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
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
      size: {
        default: 'h-8 px-2.5',
        compact: 'h-7 px-2',
      },
    },
    defaultVariants: {
      tone: 'neutral',
      size: 'default',
    },
  },
)

function FilterListIcon(props: { class?: string }) {
  return (
    <svg
      class={cn('pointer-events-none size-4 text-muted-foreground', props.class)}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M7 12h10" />
      <path d="M10 18h4" />
    </svg>
  )
}

function SubCategoryIconButton(props: {
  sub: MarketSubCategory
  selected: boolean
  dimmed?: boolean
  count?: number
  onToggle: (pressed: boolean) => void
  iconClass: string
  buttonClass?: string
}) {
  const isEmpty = () => props.count === 0
  const tooltipText = () =>
    props.count !== undefined
      ? `${props.sub.name} · ${props.count.toLocaleString()} 件`
      : props.sub.name

  return (
    <Tooltip openDelay={120} closeDelay={0}>
      <TooltipTrigger
        as={ToggleButton}
        pressed={props.selected}
        onChange={props.onToggle}
        data-cat-id={props.sub.id}
        data-cat-group={props.sub.group}
        aria-label={tooltipText()}
        class={cn(
          'inline-flex aspect-square w-full cursor-pointer items-center justify-center rounded-[5px] transition-[background-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          props.selected
            ? 'bg-background opacity-100 ring-2 ring-primary shadow-xs'
            : cn(
                'hover:bg-background/85',
                isEmpty()
                  ? 'opacity-35 hover:opacity-75'
                  : props.dimmed
                    ? 'opacity-65 hover:opacity-100'
                    : 'opacity-90 hover:opacity-100',
              ),
          props.buttonClass,
        )}
      >
        <ItemIcon
          urls={getMarketSubCategoryIconUrls(props.sub.icon)}
          class={cn('shrink-0 rounded-[4px]', props.iconClass)}
        />
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent>{tooltipText()}</TooltipContent>
      </TooltipPortal>
    </Tooltip>
  )
}

function MarketBoardGroupTray(props: {
  group: { id: MarketConcreteGroup; label: string }
  activeGroup: MarketCategoryGroup
  activeCategory: number | null
  selectedSubCategory: MarketSubCategory | null
  groupCount?: number
  subCategoryCounts?: ReadonlyMap<number, number>
  onSelectGroup: (group: MarketCategoryGroup) => void
  onSelectCategory: (category: number | null) => void
  iconClass?: string
}) {
  const subs = getSubCategoriesForGroup(props.group.id)
  const isWholeGroupSelected = () =>
    props.activeGroup === props.group.id && props.activeCategory === null
  const activeSubInGroup = () => {
    const sub = props.selectedSubCategory
    return sub && sub.group === props.group.id ? sub : null
  }
  const isOtherGroupActive = () =>
    props.activeGroup !== 'all' && props.activeGroup !== props.group.id

  return (
    <div
      class={cn(
        'rounded-lg border p-1.5 transition-colors',
        isWholeGroupSelected()
          ? 'border-primary/45 bg-primary/[0.04]'
          : 'border-border/70 bg-muted/35',
      )}
    >
      <ToggleButton
        pressed={isWholeGroupSelected()}
        onChange={(pressed) => {
          props.onSelectGroup(pressed ? props.group.id : 'all')
        }}
        data-board-group-header={props.group.id}
        class={cn(
          'mb-1 flex h-6 w-full cursor-pointer items-center justify-between gap-2 rounded px-1 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
          isWholeGroupSelected()
            ? 'bg-primary/12 font-semibold text-primary'
            : activeSubInGroup()
              ? 'font-semibold text-foreground hover:bg-background/70'
              : 'font-medium text-muted-foreground hover:bg-background/70 hover:text-foreground',
        )}
      >
        <span class="flex min-w-0 items-center gap-1">
          <span class="shrink-0">{props.group.label}</span>
          <Show when={activeSubInGroup()}>
            {(sub) => (
              <span class="truncate font-normal text-muted-foreground">
                · {sub().name}
              </span>
            )}
          </Show>
        </span>
        <Show when={props.groupCount !== undefined}>
          <span
            class={cn(
              'shrink-0 text-[11px] font-normal tabular-nums',
              isWholeGroupSelected() ? 'text-primary/80' : 'text-muted-foreground/80',
            )}
          >
            {props.groupCount!.toLocaleString()}
          </span>
        </Show>
      </ToggleButton>

      <div
        role="group"
        aria-label={`${props.group.label}子分类`}
        data-board-group={props.group.id}
        class="grid grid-cols-[repeat(auto-fill,28px)] justify-start gap-0.5"
      >
        <For each={subs}>
          {(sub) => {
            const count = () =>
              props.subCategoryCounts ? (props.subCategoryCounts.get(sub.id) ?? 0) : undefined
            return (
              <SubCategoryIconButton
                sub={sub}
                selected={props.activeCategory === sub.id}
                dimmed={props.activeCategory !== null || isOtherGroupActive()}
                count={count()}
                onToggle={(pressed) => {
                  props.onSelectCategory(pressed ? sub.id : null)
                }}
                iconClass={props.iconClass ?? 'size-6'}
                buttonClass="size-7"
              />
            )
          }}
        </For>
      </div>
    </div>
  )
}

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

  const [queryDraft, setQueryDraft] = createSignal(initial.filter.query)
  const [isComposing, setIsComposing] = createSignal(false)
  const [filter, setFilter] = createSignal<MarketCatalogFilter>(initial.filter)
  const [page, setPage] = createSignal(initial.page)
  const [filtersOpen, setFiltersOpen] = createSignal(countActiveAdvancedFilters(initial.filter) > 0)
  const [ilvlMinDraft, setIlvlMinDraft] = createSignal(initial.filter.ilvlMin ? String(initial.filter.ilvlMin) : '')
  const [ilvlMaxDraft, setIlvlMaxDraft] = createSignal(initial.filter.ilvlMax ? String(initial.filter.ilvlMax) : '')

  let desktopSearchInput: HTMLInputElement | undefined
  let mobileSearchInput: HTMLInputElement | undefined
  let searchTimer: number | undefined
  let ilvlTimer: number | undefined
  onCleanup(() => {
    window.clearTimeout(searchTimer)
    window.clearTimeout(ilvlTimer)
  })

  // Sync URL navigation (e.g. clicking Ctrl+K "查看全部" or browser Back/Forward) back into local state.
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

  const catalogCounts = createMemo(() => {
    const ids = marketableItems()
    if (!ids || !catalogMetaReady()) return null
    const groups: Record<MarketCategoryGroup, number> = {
      all: ids.length,
      weapon: 0,
      armor: 0,
      item: 0,
      housing: 0,
    }
    const subCategories = new Map<number, number>()
    for (const id of ids) {
      const catId = getItemInfo(id)?.searchCategory
      if (!catId) continue
      subCategories.set(catId, (subCategories.get(catId) ?? 0) + 1)
      const grp = getMarketGroupForCategory(catId)
      if (grp) groups[grp] += 1
    }
    return { groups, subCategories }
  })

  const groupCounts = () => catalogCounts()?.groups ?? null

  const activeSubCategories = createMemo(() => {
    const grp = filter().group
    return grp === 'all' ? [] : getSubCategoriesForGroup(grp)
  })

  const selectedSubCategory = createMemo(() => {
    const cat = filter().category
    return cat !== null ? (getMarketSubCategory(cat) ?? null) : null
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

  const sortOptions = createMemo<MarketSortKey[]>(() => {
    if (groupSupportsItemLevel(filter().group) && catalogControlsEnabled()) {
      return MARKET_SORT_OPTIONS.map((o) => o.value)
    }
    return MARKET_SORT_OPTIONS
      .filter((o) => o.value !== 'ilvl-desc' && o.value !== 'ilvl-asc')
      .map((o) => o.value)
  })

  const advancedCount = () => countActiveAdvancedFilters(filter())
  const showRarity = () => catalogControlsEnabled() && groupSupportsRarity(filter().group)
  const showIlvl = () => catalogControlsEnabled() && groupSupportsItemLevel(filter().group)

  const itemPath = (itemId: number) => {
    const search = buildMarketCatalogUrlSearch(filter(), currentPage())
    const back = search ? `/items?${search}` : '/items'
    return `/item/${itemId}?back=${encodeURIComponent(back)}`
  }

  return (
    <div class="mx-auto max-w-[1440px] px-4 py-4 sm:px-6 sm:py-5 lg:px-6 lg:py-5">
      <h1 class="sr-only lg:hidden">交易物品</h1>

      <div class="lg:grid lg:grid-cols-[362px_minmax(0,1fr)] lg:items-start lg:gap-4">
        {/* Tier 1 — Desktop (lg+): FFXIV Market Board 4-group 11-column compact sidebar */}
        <aside
          data-market-sidebar="desktop"
          aria-label="市场分类与筛选"
          class="hidden lg:sticky lg:top-[4.25rem] lg:flex lg:max-h-[calc(100dvh-5rem)] lg:flex-col lg:overflow-y-auto lg:rounded-xl lg:border lg:bg-card/95 lg:p-2 lg:shadow-xs"
        >
          {/* Sidebar filter input */}
          <div class="relative">
            <FilterListIcon class="absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              ref={(el) => { desktopSearchInput = el }}
              type="text"
              aria-label="筛选当前列表（名称或 ID）"
              placeholder="筛选当前列表（名称 / ID）..."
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
              class="h-8.5 pl-8.5 pr-7.5 text-sm"
            />
            <Show when={queryDraft()}>
              <button
                type="button"
                class="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => {
                  setSearch('')
                  desktopSearchInput?.focus()
                }}
                aria-label="清除列表筛选"
                title="清除列表筛选"
              >
                <svg class="size-3.5" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </Show>
          </div>

          {/* 4-group 10-column pure icon matrix */}
          <Show when={catalogControlsEnabled()}>
            <div class="mt-2.5">
              <div class="mb-1.5 flex h-6 items-center justify-between gap-2 px-0.5">
                <span class="text-xs font-semibold text-foreground/90">分类筛选</span>
                <ToggleButton
                  pressed={filter().group === 'all' && filter().category === null}
                  onChange={() => {
                    if (filter().group !== 'all' || filter().category !== null) {
                      updateFilter({ group: 'all', category: null })
                    }
                  }}
                  class={cn(
                    'inline-flex h-6 shrink-0 cursor-pointer items-center rounded px-2 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    filter().group === 'all' && filter().category === null
                      ? 'bg-secondary font-medium text-foreground ring-1 ring-border'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  全部
                </ToggleButton>
              </div>

              <div class="space-y-1.5">
                <For each={MARKET_BOARD_GROUPS}>
                  {(grp) => (
                    <MarketBoardGroupTray
                      group={grp}
                      activeGroup={filter().group}
                      activeCategory={filter().category}
                      selectedSubCategory={selectedSubCategory()}
                      groupCount={groupCounts()?.[grp.id]}
                      subCategoryCounts={catalogCounts()?.subCategories}
                      onSelectGroup={(nextGroup) => updateFilter({ group: nextGroup, category: null })}
                      onSelectCategory={(nextCat) => {
                        if (nextCat !== null) updateFilter({ category: nextCat })
                        else updateFilter({ group: 'all', category: null })
                      }}
                    />
                  )}
                </For>
              </div>
            </div>
          </Show>

          {/* Desktop orthogonal filters inside sidebar */}
          <div class="mt-2.5 space-y-2 border-t border-border/60 pt-2.5">
            <div class="flex h-5 items-center justify-between px-0.5">
              <span class="text-xs font-semibold text-foreground/90">筛选条件</span>
              <Show when={hasAnyMarketFilter(filter())}>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  class="cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                >
                  重置全部
                </button>
              </Show>
            </div>

            <Show when={showRarity()}>
              <div class="flex items-center gap-1.5">
                <span class="w-10 shrink-0 text-xs text-muted-foreground">稀有度</span>
                <div class="flex flex-wrap items-center gap-1">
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
                          class={filterChipVariants({ tone: rarityChipTone(opt.value), size: 'compact' })}
                        >
                          <Show when={opt.value !== 'all'}>
                            <span class="size-1.5 rounded-full bg-current" aria-hidden="true" />
                          </Show>
                          <span>{opt.shortLabel}</span>
                        </ToggleButton>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            <Show when={showIlvl()}>
              <div class="flex items-center gap-1.5">
                <span class="w-10 shrink-0 text-xs text-muted-foreground">品级</span>
                <div class="flex items-center gap-1.5">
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
                    class="h-7 w-20 px-2 text-center text-xs tabular-nums"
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
                    class="h-7 w-20 px-2 text-center text-xs tabular-nums"
                  />
                </div>
              </div>
            </Show>

            <div class="flex items-center gap-1.5">
              <span class="w-10 shrink-0 text-xs text-muted-foreground">属性</span>
              <div class="flex flex-wrap items-center gap-1">
                <ToggleButton
                  pressed={filter().hqOnly}
                  onChange={(pressed) => {
                    if (pressed !== filter().hqOnly) updateFilter({ hqOnly: pressed })
                  }}
                  class={filterChipVariants({ tone: 'neutral', size: 'compact' })}
                >
                  仅可 HQ
                </ToggleButton>
                <ToggleButton
                  pressed={filter().craftableOnly}
                  onChange={(pressed) => {
                    if (pressed !== filter().craftableOnly) updateFilter({ craftableOnly: pressed })
                  }}
                  class={filterChipVariants({ tone: 'neutral', size: 'compact' })}
                >
                  可制作
                </ToggleButton>
                <ToggleButton
                  pressed={filter().npcShopOnly}
                  onChange={(pressed) => {
                    if (pressed !== filter().npcShopOnly) updateFilter({ npcShopOnly: pressed })
                  }}
                  class={filterChipVariants({ tone: 'neutral', size: 'compact' })}
                >
                  有 NPC 店售
                </ToggleButton>
              </div>
            </div>
          </div>
        </aside>

        {/* Main / Right column */}
        <div class="min-w-0">
          {/* Narrow & Tablet (< lg) category + toolbar controls */}
          <div class="lg:hidden">
            <Show when={catalogControlsEnabled()}>
              {/* Tier 2 — Tablet / Half-screen (md ~ lg, 768px–1023px): Balanced 2-column 4-group 11+ col board + right-col filters (no Tabs) */}
              <div
                data-market-board="tablet"
                aria-label="市场分类筛选"
                class="mb-3 hidden rounded-xl border bg-card/95 p-2 shadow-xs md:block"
              >
                <div class="mb-2 flex h-6 items-center justify-between gap-2 px-0.5">
                  <div class="flex min-w-0 items-center gap-2 text-xs">
                    <span class="shrink-0 font-semibold text-foreground/90">分类筛选</span>
                    <span class="text-border" aria-hidden="true">|</span>
                    <Show
                      when={selectedSubCategory()}
                      fallback={
                        <span class="truncate text-muted-foreground">
                          {filter().group === 'all' ? '全部可交易物品' : `全部${getMarketGroupLabel(filter().group)}`}
                        </span>
                      }
                    >
                      {(sub) => {
                        const subCount = () => {
                          const counts = catalogCounts()
                          return counts ? (counts.subCategories.get(sub().id) ?? 0) : undefined
                        }
                        return (
                          <span class="flex min-w-0 items-center gap-1.5">
                            <ItemIcon
                              urls={getMarketSubCategoryIconUrls(sub().icon)}
                              class="size-4 shrink-0 rounded-[3px]"
                            />
                            <span class="shrink-0 text-muted-foreground">
                              {getMarketGroupLabel(sub().group)} ·
                            </span>
                            <span class="truncate font-medium text-foreground">{sub().name}</span>
                            <Show when={subCount() !== undefined}>
                              <span class="shrink-0 text-muted-foreground tabular-nums">
                                ({subCount()!.toLocaleString()} 件)
                              </span>
                            </Show>
                          </span>
                        )
                      }}
                    </Show>
                  </div>

                  <ToggleButton
                    pressed={filter().group === 'all' && filter().category === null}
                    onChange={() => {
                      if (filter().group !== 'all' || filter().category !== null) {
                        updateFilter({ group: 'all', category: null })
                      }
                    }}
                    class={cn(
                      'inline-flex h-6 shrink-0 cursor-pointer items-center rounded px-2 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      filter().group === 'all' && filter().category === null
                        ? 'bg-secondary font-medium text-foreground ring-1 ring-border'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    全部
                  </ToggleButton>
                </div>

                {/* 11+ 列无孤儿尾行：左列 武器(3行)+防具(1行)；右列 物品(2行)+房屋(1行)+常驻筛选条件 */}
                <div class="grid grid-cols-2 items-start gap-2">
                  <div data-board-col="left" class="space-y-2">
                    <For each={MARKET_BOARD_LEFT_GROUPS}>
                      {(grp) => (
                        <MarketBoardGroupTray
                          group={grp}
                          activeGroup={filter().group}
                          activeCategory={filter().category}
                          selectedSubCategory={selectedSubCategory()}
                          groupCount={groupCounts()?.[grp.id]}
                          subCategoryCounts={catalogCounts()?.subCategories}
                          onSelectGroup={(nextGroup) => updateFilter({ group: nextGroup, category: null })}
                          onSelectCategory={(nextCat) => {
                            if (nextCat !== null) updateFilter({ category: nextCat })
                            else updateFilter({ group: 'all', category: null })
                          }}
                        />
                      )}
                    </For>
                  </div>

                  <div data-board-col="right" class="space-y-2">
                    <For each={MARKET_BOARD_RIGHT_GROUPS}>
                      {(grp) => (
                        <MarketBoardGroupTray
                          group={grp}
                          activeGroup={filter().group}
                          activeCategory={filter().category}
                          selectedSubCategory={selectedSubCategory()}
                          groupCount={groupCounts()?.[grp.id]}
                          subCategoryCounts={catalogCounts()?.subCategories}
                          onSelectGroup={(nextGroup) => updateFilter({ group: nextGroup, category: null })}
                          onSelectCategory={(nextCat) => {
                            if (nextCat !== null) updateFilter({ category: nextCat })
                            else updateFilter({ group: 'all', category: null })
                          }}
                        />
                      )}
                    </For>

                    {/* 中屏常驻筛选条件区：填补右列省出的空间，无需额外点击「筛选 ▾」 */}
                    <div
                      data-tablet-filters=""
                      aria-label="筛选条件"
                      class="space-y-1.5 rounded-lg border border-border/70 bg-muted/25 p-1.5"
                    >
                      <div class="flex h-6 items-center justify-between gap-2 px-1">
                        <div class="flex min-w-0 items-center gap-2">
                          <span class="shrink-0 text-xs font-semibold text-foreground/90">筛选条件</span>
                          <Show when={showIlvl()}>
                            <div class="flex items-center gap-1">
                              <span class="text-xs text-muted-foreground">品级</span>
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
                                class="h-6 w-14 px-1.5 text-center text-xs tabular-nums"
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
                                class="h-6 w-14 px-1.5 text-center text-xs tabular-nums"
                              />
                            </div>
                          </Show>
                        </div>
                        <Show when={hasAnyMarketFilter(filter())}>
                          <button
                            type="button"
                            onClick={resetAllFilters}
                            class="shrink-0 cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                          >
                            重置全部
                          </button>
                        </Show>
                      </div>

                      <Show when={showRarity()}>
                        <div class="flex items-center gap-1.5 px-1">
                          <span class="w-9 shrink-0 text-xs text-muted-foreground">稀有度</span>
                          <div class="flex flex-wrap items-center gap-1">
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
                                    class={filterChipVariants({ tone: rarityChipTone(opt.value), size: 'compact' })}
                                  >
                                    <Show when={opt.value !== 'all'}>
                                      <span class="size-1.5 rounded-full bg-current" aria-hidden="true" />
                                    </Show>
                                    <span>{opt.shortLabel}</span>
                                  </ToggleButton>
                                )
                              }}
                            </For>
                          </div>
                        </div>
                      </Show>

                      <div class="flex items-center gap-1.5 px-1">
                        <span class="w-9 shrink-0 text-xs text-muted-foreground">属性</span>
                        <div class="flex flex-wrap items-center gap-1">
                          <ToggleButton
                            pressed={filter().hqOnly}
                            onChange={(pressed) => {
                              if (pressed !== filter().hqOnly) updateFilter({ hqOnly: pressed })
                            }}
                            class={filterChipVariants({ tone: 'neutral', size: 'compact' })}
                          >
                            仅可 HQ
                          </ToggleButton>
                          <ToggleButton
                            pressed={filter().craftableOnly}
                            onChange={(pressed) => {
                              if (pressed !== filter().craftableOnly) updateFilter({ craftableOnly: pressed })
                            }}
                            class={filterChipVariants({ tone: 'neutral', size: 'compact' })}
                          >
                            可制作
                          </ToggleButton>
                          <ToggleButton
                            pressed={filter().npcShopOnly}
                            onChange={(pressed) => {
                              if (pressed !== filter().npcShopOnly) updateFilter({ npcShopOnly: pressed })
                            }}
                            class={filterChipVariants({ tone: 'neutral', size: 'compact' })}
                          >
                            有 NPC 店售
                          </ToggleButton>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Tier 3 — Mobile & Narrow Window (< md, < 768px): Group Tabs + fixed compact auto-fill pure icon grid */}
              <div class="mb-3 space-y-2 md:hidden">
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
                        <TabsTrigger
                          value={grp.id}
                          onClick={() => {
                            if (grp.id === filter().group && filter().category !== null) {
                              updateFilter({ category: null })
                            }
                          }}
                          class="flex-1 cursor-pointer gap-1.5 px-2.5 sm:flex-none sm:px-3"
                        >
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

                <Show when={filter().group !== 'all'}>
                  <div
                    role="group"
                    data-market-subcategories="mobile"
                    aria-label={`${getMarketGroupLabel(filter().group)}子分类`}
                    class="flex w-full flex-col rounded-lg border bg-muted/40 p-2"
                  >
                    {/* 固定高度状态行：零垂直位移展示当前选中子类名与件数 */}
                    <div class="mb-1.5 flex h-5 min-w-0 items-center justify-between gap-2 border-b border-border/50 px-0.5 pb-1">
                      <div class="flex min-w-0 items-center gap-1.5 text-xs">
                        <Show
                          when={selectedSubCategory()}
                          fallback={
                            <>
                              <span class="truncate text-muted-foreground">
                                全部{getMarketGroupLabel(filter().group)}
                              </span>
                              <Show when={groupCounts()}>
                                {(counts) => (
                                  <span class="shrink-0 text-muted-foreground/80 tabular-nums">
                                    · {counts()[filter().group].toLocaleString()} 件
                                  </span>
                                )}
                              </Show>
                            </>
                          }
                        >
                          {(sub) => {
                            const subCount = () => {
                              const counts = catalogCounts()
                              return counts ? (counts.subCategories.get(sub().id) ?? 0) : undefined
                            }
                            return (
                              <>
                                <span class="truncate font-medium text-foreground">{sub().name}</span>
                                <Show when={subCount() !== undefined}>
                                  <span class="shrink-0 text-muted-foreground tabular-nums">
                                    · {subCount()!.toLocaleString()} 件
                                  </span>
                                </Show>
                              </>
                            )
                          }}
                        </Show>
                      </div>
                      <Show when={filter().category !== null}>
                        <button
                          type="button"
                          onClick={() => updateFilter({ category: null })}
                          class="inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded px-1.5 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                          aria-label="重置子分类筛选"
                        >
                          <span>全部</span>
                        </button>
                      </Show>
                    </div>

                    {/* 100% 纯图标固定紧凑格子 + auto-fill 自动折行（杜绝宽窗下被拉成大空隙） */}
                    <div
                      data-mobile-icon-grid={filter().group}
                      class="grid grid-cols-[repeat(auto-fill,34px)] justify-start gap-1"
                    >
                      <For each={activeSubCategories()}>
                        {(sub) => {
                          const count = () => {
                            const counts = catalogCounts()
                            return counts ? (counts.subCategories.get(sub.id) ?? 0) : undefined
                          }
                          return (
                            <SubCategoryIconButton
                              sub={sub}
                              selected={filter().category === sub.id}
                              dimmed={filter().category !== null}
                              count={count()}
                              onToggle={(pressed) => {
                                const nextCat = pressed ? sub.id : null
                                if (nextCat !== filter().category) updateFilter({ category: nextCat })
                              }}
                              iconClass="size-[26px]"
                              buttonClass="size-[34px] rounded-md"
                            />
                          )
                        }}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>

            {/* Mobile & Tablet Row 2: Compact list filter toolbar + sort + orthogonal filters toggle + count/refresh */}
            <div class="mb-3 flex flex-col gap-2.5">
              <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:flex-wrap sm:items-center">
                  <div class="relative col-span-2 min-w-0 sm:w-64 md:w-64">
                    <FilterListIcon class="absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <Input
                      ref={(el) => { mobileSearchInput = el }}
                      type="text"
                      aria-label="筛选当前列表（名称或 ID）"
                      placeholder="筛选当前列表（名称 / ID）..."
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
                      class="h-9 scroll-mt-16 pl-8.5 pr-8 text-sm"
                    />
                    <Show when={queryDraft()}>
                      <button
                        type="button"
                        class="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                        onClick={() => {
                          setSearch('')
                          mobileSearchInput?.focus()
                        }}
                        aria-label="清除列表筛选"
                        title="清除列表筛选"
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
                    <SelectTrigger aria-label="排序方式" class="h-9 w-full justify-between sm:w-40">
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
                    data-mobile-filter-toggle=""
                    aria-label={filtersOpen() ? '收起筛选面板' : '展开筛选面板'}
                    class={cn(
                      'inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-3 text-sm font-medium whitespace-nowrap shadow-xs transition-colors outline-none md:hidden',
                      'focus-visible:ring-2 focus-visible:ring-ring',
                      !filtersOpen() && advancedCount() > 0
                        ? 'border-foreground/25 bg-accent/70 text-foreground hover:bg-accent'
                        : 'border-input bg-background text-foreground hover:bg-accent',
                    )}
                  >
                    <span>{filtersOpen() ? '收起筛选' : '筛选'}</span>
                    <Show when={!filtersOpen() && advancedCount() > 0}>
                      <span class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground tabular-nums">
                        {advancedCount()}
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

                <div class="flex shrink-0 items-center justify-between gap-2">
                  <Show when={matchedItems()} fallback={<span />}>
                    {(items) => (
                      <span class="text-xs text-muted-foreground tabular-nums sm:text-sm">
                        共 {items().length.toLocaleString()} 个物品
                      </span>
                    )}
                  </Show>
                  <RefreshButton loading={refreshing()} onClick={handleRefresh} />
                </div>
              </div>

              {/* Collapsible orthogonal filter panel: rarity / ilvl / attributes (< md only; md renders filters inside right board column) */}
              <div
                class="grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200 motion-safe:ease-out md:hidden"
                classList={{
                  'grid-rows-[1fr] opacity-100': filtersOpen(),
                  'grid-rows-[0fr] opacity-0': !filtersOpen(),
                }}
                inert={!filtersOpen()}
                aria-hidden={!filtersOpen() ? 'true' : undefined}
              >
                <div class="min-h-0 overflow-hidden">
                  <div class="flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-lg border bg-card/60 px-3.5 py-2.5">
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

              {/* Active filter summary chips (shown on < md when the orthogonal filter panel is collapsed) */}
              <Show when={!filtersOpen() && advancedCount() > 0}>
                <div class="flex flex-wrap items-center gap-1.5 pt-0.5 md:hidden" aria-label="已生效的筛选条件">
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
          </div>

          {/* Desktop (lg+): Clean single-row results header toolbar */}
          <div class="mb-3 hidden flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-2.5 lg:flex">
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <h1 class="flex min-w-0 items-center gap-1.5 text-lg font-semibold tracking-tight text-foreground">
                <Show
                  when={selectedSubCategory()}
                  fallback={
                    <span class="truncate">
                      {filter().group === 'all' ? '全部可交易物品' : getMarketGroupLabel(filter().group)}
                    </span>
                  }
                >
                  {(sub) => (
                    <>
                      <ItemIcon
                        urls={getMarketSubCategoryIconUrls(sub().icon)}
                        class="size-5 shrink-0 rounded-[4px]"
                      />
                      <button
                        type="button"
                        onClick={() => updateFilter({ category: null })}
                        class="shrink-0 cursor-pointer font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {getMarketGroupLabel(sub().group)}
                      </button>
                      <span class="text-muted-foreground/50" aria-hidden="true">/</span>
                      <span class="truncate">{sub().name}</span>
                    </>
                  )}
                </Show>
              </h1>

              <Show when={matchedItems()}>
                {(items) => (
                  <span class="text-xs text-muted-foreground tabular-nums">
                    共 {items().length.toLocaleString()} 个物品
                  </span>
                )}
              </Show>

              <Show when={filter().query.trim().length > 0 || advancedCount() > 0}>
                <div class="flex flex-wrap items-center gap-1.5" aria-label="已生效的筛选条件">
                  <Show when={filter().query.trim().length > 0}>
                    <ActiveChip
                      label={`关键词: ${filter().query.trim()}`}
                      onRemove={() => setSearch('')}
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
                </div>
              </Show>
            </div>

            <div class="flex shrink-0 items-center gap-2">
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
                <SelectTrigger aria-label="排序方式" class="h-8.5 w-40 justify-between">
                  <SelectValue<MarketSortKey>>
                    {(state) => getSortLabel(state.selectedOption() ?? 'default')}
                  </SelectValue>
                </SelectTrigger>
                <SelectPortal>
                  <SelectContent />
                </SelectPortal>
              </Select>
              <RefreshButton loading={refreshing()} onClick={handleRefresh} />
            </div>
          </div>

          {/* Results list */}
          <section aria-labelledby="market-items-results">
            <h2 id="market-items-results" class="sr-only">
              {hasAnyMarketFilter(filter()) ? '筛选结果' : '可交易物品'}
            </h2>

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
      </div>
    </div>
  )
}
