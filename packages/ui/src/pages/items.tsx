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
  getGroupFilterCapabilities,
  getItemInfo,
  getItemName,
  getItemNpcShopPrice,
  getItemRecipes,
  getMarketGroupForCategory,
  getMarketGroupLabel,
  getMarketJobLabel,
  getMarketSubCategory,
  getMarketSubCategoryIconUrls,
  getRarityLabel,
  getSortLabel,
  getSubCategoriesForGroup,
  hasAnyMarketFilter,
  hasMarketCatalogMetadata,
  hasMarketEquipMetadata,
  itemsStatus,
  loadItems,
  MARKET_CATEGORY_GROUPS,
  MARKET_JOB_ROLE_GROUPS,
  MARKET_RARITIES,
  MARKET_SORT_OPTIONS,
  parseMarketCatalogParams,
  sanitizeMarketCatalogFilter,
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
import { Select, SelectContent, SelectItem, SelectPortal, SelectSection, SelectTrigger, SelectValue } from '../select'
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
        tight: 'h-7 px-1.5',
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
  const [open, setOpen] = createSignal(false)
  createEffect(() => {
    if (!open()) return
    const close = () => setOpen(false)
    window.addEventListener('resize', close, { passive: true })
    onCleanup(() => window.removeEventListener('resize', close))
  })

  const isEmpty = () => props.count === 0
  const tooltipText = () =>
    props.count !== undefined
      ? `${props.sub.name} · ${props.count.toLocaleString()} 件`
      : props.sub.name

  return (
    <Tooltip open={open()} onOpenChange={setOpen} openDelay={120} closeDelay={0}>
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
        class="grid grid-cols-[repeat(auto-fill,27px)] justify-start gap-0.5"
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
                iconClass={props.iconClass ?? 'size-[23px]'}
                buttonClass="size-[27px]"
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

function parseEquipLevelInput(raw: string): number | null {
  const num = parseOptionalIntInput(raw)
  return num !== null ? Math.min(100, Math.max(1, num)) : null
}

function formatRangeChip(prefix: string, min: number | null, max: number | null): string {
  if (min !== null && max !== null) {
    return min === max ? `${prefix}: ${min}` : `${prefix}: ${min}–${max}`
  }
  if (min !== null) return `${prefix}: ≥${min}`
  return `${prefix}: ≤${max}`
}

function filtersEqual(a: MarketCatalogFilter, b: MarketCatalogFilter): boolean {
  return (
    a.query === b.query &&
    a.group === b.group &&
    a.category === b.category &&
    a.rarity === b.rarity &&
    a.equipLevelMin === b.equipLevelMin &&
    a.equipLevelMax === b.equipLevelMax &&
    a.ilvlMin === b.ilvlMin &&
    a.ilvlMax === b.ilvlMax &&
    a.job === b.job &&
    a.hqOnly === b.hqOnly &&
    a.craftableOnly === b.craftableOnly &&
    a.npcShopOnly === b.npcShopOnly &&
    a.sort === b.sort
  )
}

interface JobSelectOption {
  value: string
  label: string
}

interface JobSelectGroup {
  label: string
  options: readonly JobSelectOption[]
}

const JOB_SELECT_GROUPS: readonly JobSelectGroup[] = [
  { label: '', options: [{ value: 'all', label: '全部职业' }] },
  ...MARKET_JOB_ROLE_GROUPS.map((g) => ({
    label: g.role,
    options: g.jobs.map((j) => ({ value: String(j.id), label: j.name })),
  })),
]

const JOB_SELECT_OPTIONS_BY_VALUE = new Map<string, JobSelectOption>(
  JOB_SELECT_GROUPS.flatMap((g) => g.options.map((o) => [o.value, o] as const)),
)

function ArmorJobSelect(props: {
  value: number | null
  onChange: (jobId: number | null) => void
  triggerClass?: string
}) {
  const selectedOption = () =>
    JOB_SELECT_OPTIONS_BY_VALUE.get(props.value !== null ? String(props.value) : 'all') ??
    JOB_SELECT_GROUPS[0].options[0]

  return (
    <Select<JobSelectOption, JobSelectGroup>
      options={JOB_SELECT_GROUPS as JobSelectGroup[]}
      optionValue="value"
      optionTextValue="label"
      optionGroupChildren="options"
      value={selectedOption()}
      onChange={(opt) => {
        const raw = opt?.value ?? 'all'
        const nextJob = raw === 'all' ? null : Number(raw)
        if (nextJob !== props.value) props.onChange(nextJob)
      }}
      sectionComponent={(sectionProps) => (
        <Show when={sectionProps.section.rawValue.label}>
          <SelectSection>{sectionProps.section.rawValue.label}</SelectSection>
        </Show>
      )}
      itemComponent={(itemProps) => (
        <SelectItem item={itemProps.item} class="py-1 text-xs">
          {itemProps.item.rawValue.label}
        </SelectItem>
      )}
    >
      <SelectTrigger
        aria-label="适用职业"
        data-job-select=""
        class={cn('justify-between text-xs', props.triggerClass)}
      >
        <SelectValue<JobSelectOption>>
          {(state) => state.selectedOption()?.label ?? '全部职业'}
        </SelectValue>
      </SelectTrigger>
      <SelectPortal>
        <SelectContent class="min-w-[9rem]" />
      </SelectPortal>
    </Select>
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
  const [elMinDraft, setElMinDraft] = createSignal(initial.filter.equipLevelMin ? String(initial.filter.equipLevelMin) : '')
  const [elMaxDraft, setElMaxDraft] = createSignal(initial.filter.equipLevelMax ? String(initial.filter.equipLevelMax) : '')
  const [ilvlMinDraft, setIlvlMinDraft] = createSignal(initial.filter.ilvlMin ? String(initial.filter.ilvlMin) : '')
  const [ilvlMaxDraft, setIlvlMaxDraft] = createSignal(initial.filter.ilvlMax ? String(initial.filter.ilvlMax) : '')

  let desktopSearchInput: HTMLInputElement | undefined
  let tabletSearchInput: HTMLInputElement | undefined
  let mobileSearchInput: HTMLInputElement | undefined
  let searchTimer: number | undefined
  let elTimer: number | undefined
  let ilvlTimer: number | undefined
  onCleanup(() => {
    window.clearTimeout(searchTimer)
    window.clearTimeout(elTimer)
    window.clearTimeout(ilvlTimer)
  })

  // Sync URL navigation (e.g. clicking Ctrl+K "查看全部" or browser Back/Forward) back into local state.
  const paramsSignature = () =>
    [
      searchParams.q,
      searchParams.group,
      searchParams.cat,
      searchParams.rarity,
      searchParams.elMin,
      searchParams.elMax,
      searchParams.ilvlMin,
      searchParams.ilvlMax,
      searchParams.job,
      searchParams.hq,
      searchParams.craft,
      searchParams.npc,
      searchParams.sort,
      searchParams.page,
    ].join('\u0000')

  createEffect(on(paramsSignature, () => {
    const parsed = parseMarketCatalogParams(searchParams)
    if (filtersEqual(parsed.filter, filter()) && parsed.page === page()) return
    window.clearTimeout(searchTimer)
    window.clearTimeout(elTimer)
    window.clearTimeout(ilvlTimer)
    searchTimer = undefined
    elTimer = undefined
    ilvlTimer = undefined
    batch(() => {
      setFilter(parsed.filter)
      setQueryDraft(parsed.filter.query)
      setElMinDraft(parsed.filter.equipLevelMin ? String(parsed.filter.equipLevelMin) : '')
      setElMaxDraft(parsed.filter.equipLevelMax ? String(parsed.filter.equipLevelMax) : '')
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
    const merged: MarketCatalogFilter = { ...current }

    // Flush pending debounced range inputs before applying another filter control
    // (e.g. typing 100 in 装备等级 and immediately selecting 职业).
    if (elTimer !== undefined && patch.equipLevelMin === undefined && patch.equipLevelMax === undefined) {
      window.clearTimeout(elTimer)
      elTimer = undefined
      merged.equipLevelMin = parseEquipLevelInput(elMinDraft())
      merged.equipLevelMax = parseEquipLevelInput(elMaxDraft())
    }
    if (ilvlTimer !== undefined && patch.ilvlMin === undefined && patch.ilvlMax === undefined) {
      window.clearTimeout(ilvlTimer)
      ilvlTimer = undefined
      merged.ilvlMin = parseOptionalIntInput(ilvlMinDraft())
      merged.ilvlMax = parseOptionalIntInput(ilvlMaxDraft())
    }
    Object.assign(merged, patch)

    if (patch.category !== undefined && patch.category !== null) {
      const catGroup = getMarketGroupForCategory(patch.category)
      if (catGroup) merged.group = catGroup
    } else if (patch.group !== undefined && patch.group !== current.group) {
      if (merged.category !== null && getMarketGroupForCategory(merged.category) !== patch.group) {
        merged.category = null
      }
    }

    const next = sanitizeMarketCatalogFilter(merged)
    const nextCaps = getGroupFilterCapabilities(next.group)
    if (!nextCaps.equipLevel) {
      window.clearTimeout(elTimer)
      elTimer = undefined
      setElMinDraft('')
      setElMaxDraft('')
    }
    if (!nextCaps.ilvl) {
      window.clearTimeout(ilvlTimer)
      ilvlTimer = undefined
      setIlvlMinDraft('')
      setIlvlMaxDraft('')
    }

    commitState(next, 1)
  }

  const setSearch = (value: string) => {
    window.clearTimeout(searchTimer)
    searchTimer = undefined
    if (isComposing()) return
    setQueryDraft(value)
    if (!value.trim()) {
      commitState({ ...filter(), query: '' }, 1)
      return
    }
    searchTimer = window.setTimeout(() => {
      searchTimer = undefined
      commitState({ ...filter(), query: value }, 1)
    }, 250)
  }

  const scheduleElUpdate = (nextMin: string, nextMax: string) => {
    window.clearTimeout(elTimer)
    elTimer = window.setTimeout(() => {
      elTimer = undefined
      updateFilter({
        equipLevelMin: parseEquipLevelInput(nextMin),
        equipLevelMax: parseEquipLevelInput(nextMax),
      })
    }, 300)
  }

  const scheduleIlvlUpdate = (nextMin: string, nextMax: string) => {
    window.clearTimeout(ilvlTimer)
    ilvlTimer = window.setTimeout(() => {
      ilvlTimer = undefined
      updateFilter({
        ilvlMin: parseOptionalIntInput(nextMin),
        ilvlMax: parseOptionalIntInput(nextMax),
      })
    }, 300)
  }

  const resetAllFilters = () => {
    window.clearTimeout(searchTimer)
    window.clearTimeout(elTimer)
    window.clearTimeout(ilvlTimer)
    searchTimer = undefined
    elTimer = undefined
    ilvlTimer = undefined
    batch(() => {
      setQueryDraft('')
      setElMinDraft('')
      setElMaxDraft('')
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
  const equipControlsEnabled = () => itemsStatus() !== 'ready' || hasMarketEquipMetadata()
  const settledDraft = () => queryDraft().trim() === filter().query.trim()
  const needsItemData = () => {
    const f = filter()
    return (
      /[^0-9]/.test(f.query.trim()) ||
      f.group !== 'all' ||
      f.category !== null ||
      f.rarity !== 'all' ||
      f.equipLevelMin !== null ||
      f.equipLevelMax !== null ||
      f.ilvlMin !== null ||
      f.ilvlMax !== null ||
      f.job !== null ||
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
      hasEquipMeta: hasMarketEquipMetadata(),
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

  const groupCaps = createMemo(() => getGroupFilterCapabilities(filter().group))

  const sortOptions = createMemo<MarketSortKey[]>(() => {
    if (groupCaps().ilvl && catalogControlsEnabled()) {
      return MARKET_SORT_OPTIONS.map((o) => o.value)
    }
    return MARKET_SORT_OPTIONS
      .filter((o) => o.value !== 'ilvl-desc' && o.value !== 'ilvl-asc')
      .map((o) => o.value)
  })

  const advancedCount = () => countActiveAdvancedFilters(filter())
  const showRarity = () => catalogControlsEnabled() && groupCaps().rarity
  const showEquipLevel = () => equipControlsEnabled() && groupCaps().equipLevel
  const showIlvl = () => catalogControlsEnabled() && groupCaps().ilvl
  const showJob = () => equipControlsEnabled() && groupCaps().job
  const showHq = () => groupCaps().hq

  const itemPath = (itemId: number) => {
    const search = buildMarketCatalogUrlSearch(filter(), currentPage())
    const back = search ? `/items?${search}` : '/items'
    return `/item/${itemId}?back=${encodeURIComponent(back)}`
  }

  return (
    <div class="mx-auto max-w-[1440px] px-4 py-4 sm:px-5 sm:py-5 lg:px-6 lg:py-5">
      <h1 class="sr-only xl:hidden">交易物品</h1>

      <div class="xl:grid xl:grid-cols-[360px_minmax(0,1fr)] xl:items-start xl:gap-4">
        {/* Tier 1 — Wide Desktop (xl+, >= 1280px): FFXIV Market Board 4-group 11-column compact sidebar */}
        <aside
          data-market-sidebar="desktop"
          aria-label="市场分类与筛选"
          class="hidden xl:sticky xl:top-[4.25rem] xl:flex xl:max-h-[calc(100dvh-5rem)] xl:flex-col xl:overflow-y-auto xl:rounded-xl xl:border xl:bg-card/95 xl:p-2 xl:shadow-xs"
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
          <div data-desktop-filters="" class="mt-2.5 space-y-2 border-t border-border/60 pt-2.5">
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

            <Show when={showJob()}>
              <div class="flex items-center gap-1.5">
                <span class="w-10 shrink-0 text-xs text-muted-foreground">职业</span>
                <ArmorJobSelect
                  value={filter().job}
                  onChange={(job) => updateFilter({ job })}
                  triggerClass="h-7 w-40 px-2"
                />
              </div>
            </Show>

            <Show when={showEquipLevel()}>
              <div class="flex items-center gap-1.5">
                <span class="w-10 shrink-0 text-xs text-muted-foreground">等级</span>
                <div class="flex items-center gap-1.5">
                  <Input
                    type="text"
                    inputmode="numeric"
                    aria-label="最低装备等级"
                    placeholder="最低"
                    value={elMinDraft()}
                    onInput={(e) => {
                      const val = e.currentTarget.value.replace(/[^\d]/g, '').slice(0, 3)
                      setElMinDraft(val)
                      scheduleElUpdate(val, elMaxDraft())
                    }}
                    class="h-7 w-20 px-2 text-center text-xs tabular-nums"
                  />
                  <span class="text-xs text-muted-foreground" aria-hidden="true">–</span>
                  <Input
                    type="text"
                    inputmode="numeric"
                    aria-label="最高装备等级"
                    placeholder="最高"
                    value={elMaxDraft()}
                    onInput={(e) => {
                      const val = e.currentTarget.value.replace(/[^\d]/g, '').slice(0, 3)
                      setElMaxDraft(val)
                      scheduleElUpdate(elMinDraft(), val)
                    }}
                    class="h-7 w-20 px-2 text-center text-xs tabular-nums"
                  />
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
                <Show when={showHq()}>
                  <ToggleButton
                    pressed={filter().hqOnly}
                    onChange={(pressed) => {
                      if (pressed !== filter().hqOnly) updateFilter({ hqOnly: pressed })
                    }}
                    class={filterChipVariants({ tone: 'neutral', size: 'compact' })}
                  >
                    仅可 HQ
                  </ToggleButton>
                </Show>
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
          {/* Block 1 for Medium / Tablet (md ~ xl, 768px–1279px): Unified filter panel card (header + list search + 2-col 4-group 11+ col board + full-width filters) */}
          <div
            data-market-board="tablet"
            aria-label="市场分类与筛选"
            class="mb-3 hidden rounded-xl border bg-card/95 p-2 shadow-xs md:block xl:hidden"
          >
            {/* 顶行：分类标题/当前范围 + 嵌入卡内的列表筛选框 + 全部重置 */}
            <div class="flex items-center justify-between gap-2 px-0.5">
              <div class="flex min-w-0 items-center gap-2 text-xs">
                <span class="shrink-0 font-semibold text-foreground/90">分类筛选</span>
                <Show when={catalogControlsEnabled()}>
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
                </Show>
              </div>

              <div class="flex shrink-0 items-center gap-2">
                <div class="relative w-56 lg:w-64">
                  <FilterListIcon class="absolute left-2 top-1/2 size-3.5 -translate-y-1/2" />
                  <Input
                    ref={(el) => { tabletSearchInput = el }}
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
                    class="h-7.5 pl-7.5 pr-7 text-xs"
                  />
                  <Show when={queryDraft()}>
                    <button
                      type="button"
                      class="absolute right-1 top-1/2 flex size-5.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() => {
                        setSearch('')
                        tabletSearchInput?.focus()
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

                <Show when={catalogControlsEnabled()}>
                  <ToggleButton
                    pressed={filter().group === 'all' && filter().category === null}
                    onChange={() => {
                      if (filter().group !== 'all' || filter().category !== null) {
                        updateFilter({ group: 'all', category: null })
                      }
                    }}
                    class={cn(
                      'inline-flex h-7.5 shrink-0 cursor-pointer items-center rounded-md px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      filter().group === 'all' && filter().category === null
                        ? 'bg-secondary font-medium text-foreground ring-1 ring-border'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    全部
                  </ToggleButton>
                </Show>
              </div>
            </div>

            <Show when={catalogControlsEnabled()}>
              {/* 中段：纯净两列 4 组 11+ 列图标区（左：武器3行+防具1行，右：物品2行+房屋1行） */}
              <div class="mt-2 grid grid-cols-2 items-start gap-2">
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
                </div>
              </div>

              {/* 底段：通栏横排「筛选条件」条，统领上方全部 4 个大类 */}
              <div
                data-tablet-filters=""
                aria-label="筛选条件"
                class="mt-2 flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-t border-border/60 pt-2"
              >
                <Show when={showRarity()}>
                  <div class="flex items-center gap-1">
                    <span class="shrink-0 text-xs text-muted-foreground">稀有度</span>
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
                            class={filterChipVariants({ tone: rarityChipTone(opt.value), size: 'tight' })}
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
                </Show>

                <Show when={showJob()}>
                  <div class="flex items-center gap-1">
                    <span class="shrink-0 text-xs text-muted-foreground">职业</span>
                    <ArmorJobSelect
                      value={filter().job}
                      onChange={(job) => updateFilter({ job })}
                      triggerClass="h-7 w-24 px-2"
                    />
                  </div>
                </Show>

                <Show when={showEquipLevel()}>
                  <div class="flex items-center gap-1">
                    <span class="shrink-0 text-xs text-muted-foreground">等级</span>
                    <Input
                      type="text"
                      inputmode="numeric"
                      aria-label="最低装备等级"
                      placeholder="最低"
                      value={elMinDraft()}
                      onInput={(e) => {
                        const val = e.currentTarget.value.replace(/[^\d]/g, '').slice(0, 3)
                        setElMinDraft(val)
                        scheduleElUpdate(val, elMaxDraft())
                      }}
                      class="h-7 w-11 px-1 text-center text-xs tabular-nums"
                    />
                    <span class="text-xs text-muted-foreground" aria-hidden="true">–</span>
                    <Input
                      type="text"
                      inputmode="numeric"
                      aria-label="最高装备等级"
                      placeholder="最高"
                      value={elMaxDraft()}
                      onInput={(e) => {
                        const val = e.currentTarget.value.replace(/[^\d]/g, '').slice(0, 3)
                        setElMaxDraft(val)
                        scheduleElUpdate(elMinDraft(), val)
                      }}
                      class="h-7 w-11 px-1 text-center text-xs tabular-nums"
                    />
                  </div>
                </Show>

                <Show when={showIlvl()}>
                  <div class="flex items-center gap-1">
                    <span class="shrink-0 text-xs text-muted-foreground">品级</span>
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
                      class="h-7 w-12 px-1 text-center text-xs tabular-nums"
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
                      class="h-7 w-12 px-1 text-center text-xs tabular-nums"
                    />
                  </div>
                </Show>

                <div class="flex items-center gap-1">
                  <span class="shrink-0 text-xs text-muted-foreground">属性</span>
                  <Show when={showHq()}>
                    <ToggleButton
                      pressed={filter().hqOnly}
                      onChange={(pressed) => {
                        if (pressed !== filter().hqOnly) updateFilter({ hqOnly: pressed })
                      }}
                      class={filterChipVariants({ tone: 'neutral', size: 'tight' })}
                    >
                      仅可 HQ
                    </ToggleButton>
                  </Show>
                  <ToggleButton
                    pressed={filter().craftableOnly}
                    onChange={(pressed) => {
                      if (pressed !== filter().craftableOnly) updateFilter({ craftableOnly: pressed })
                    }}
                    class={filterChipVariants({ tone: 'neutral', size: 'tight' })}
                  >
                    可制作
                  </ToggleButton>
                  <ToggleButton
                    pressed={filter().npcShopOnly}
                    onChange={(pressed) => {
                      if (pressed !== filter().npcShopOnly) updateFilter({ npcShopOnly: pressed })
                    }}
                    class={filterChipVariants({ tone: 'neutral', size: 'tight' })}
                  >
                    有 NPC 店售
                  </ToggleButton>
                </div>

                <Show when={hasAnyMarketFilter(filter())}>
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    class="ml-auto shrink-0 cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    重置全部
                  </button>
                </Show>
              </div>
            </Show>
          </div>

          {/* Block 1 for Narrow / Mobile (< md, < 768px): Single cohesive filter panel card (list search + filter toggle + 5 group tabs + icon grid + collapsible advanced filters) */}
          <div
            data-market-panel="mobile"
            aria-label="市场分类与筛选"
            class="mb-3 rounded-xl border bg-card/95 p-2.5 shadow-xs md:hidden"
          >
            {/* 顶行：列表筛选框 + 高级筛选折叠按钮 */}
            <div class="flex items-center gap-2">
              <div class="relative min-w-0 flex-1">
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

              <Show when={catalogControlsEnabled()}>
                <ToggleButton
                  pressed={filtersOpen()}
                  onChange={setFiltersOpen}
                  data-mobile-filter-toggle=""
                  aria-label={filtersOpen() ? '收起筛选面板' : '展开筛选面板'}
                  class={cn(
                    'inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap shadow-xs transition-colors outline-none sm:px-3 sm:text-sm',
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
              </Show>
            </div>

            {/* 中段：5 段大类 Tab + 轻盈内嵌固定 34px auto-fill 纯图标区 */}
            <Show when={catalogControlsEnabled()}>
              <div class="mt-2.5 space-y-2">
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
                    class="flex w-full flex-col rounded-lg border border-border/50 bg-muted/35 p-2"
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

              {/* 底段：卡内分隔线下方，随顶行 [筛选 ▾] 平滑展开/收起的高级筛选区 */}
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
                  <div
                    data-mobile-filters=""
                    class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/60 pt-2.5"
                  >
                    <Show when={showRarity()}>
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="mr-0.5 text-xs font-medium text-muted-foreground">稀有度</span>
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

                    <Show when={showJob()}>
                      <div class="flex items-center gap-1.5">
                        <span class="mr-0.5 text-xs font-medium text-muted-foreground">职业</span>
                        <ArmorJobSelect
                          value={filter().job}
                          onChange={(job) => updateFilter({ job })}
                          triggerClass="h-8 w-36 px-2.5"
                        />
                      </div>
                    </Show>

                    <Show when={showEquipLevel()}>
                      <div class="flex items-center gap-1.5">
                        <span class="mr-0.5 text-xs font-medium text-muted-foreground">等级</span>
                        <Input
                          type="text"
                          inputmode="numeric"
                          aria-label="最低装备等级"
                          placeholder="最低"
                          value={elMinDraft()}
                          onInput={(e) => {
                            const val = e.currentTarget.value.replace(/[^\d]/g, '').slice(0, 3)
                            setElMinDraft(val)
                            scheduleElUpdate(val, elMaxDraft())
                          }}
                          class="h-8 w-16 px-2 text-center text-xs tabular-nums"
                        />
                        <span class="text-xs text-muted-foreground" aria-hidden="true">–</span>
                        <Input
                          type="text"
                          inputmode="numeric"
                          aria-label="最高装备等级"
                          placeholder="最高"
                          value={elMaxDraft()}
                          onInput={(e) => {
                            const val = e.currentTarget.value.replace(/[^\d]/g, '').slice(0, 3)
                            setElMaxDraft(val)
                            scheduleElUpdate(elMinDraft(), val)
                          }}
                          class="h-8 w-16 px-2 text-center text-xs tabular-nums"
                        />
                      </div>
                    </Show>

                    <Show when={showIlvl()}>
                      <div class="flex items-center gap-1.5">
                        <span class="mr-0.5 text-xs font-medium text-muted-foreground">品级</span>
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
                      <span class="mr-0.5 text-xs font-medium text-muted-foreground">属性</span>
                      <Show when={showHq()}>
                        <ToggleButton
                          pressed={filter().hqOnly}
                          onChange={(pressed) => {
                            if (pressed !== filter().hqOnly) updateFilter({ hqOnly: pressed })
                          }}
                          class={filterChipVariants({ tone: 'neutral' })}
                        >
                          仅可 HQ
                        </ToggleButton>
                      </Show>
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

              {/* 收起态已生效高级筛选摘要胶囊（留在同张筛选卡片底边） */}
              <Show when={!filtersOpen() && advancedCount() > 0}>
                <div
                  data-mobile-active-chips=""
                  class="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2"
                  aria-label="已生效的筛选条件"
                >
                  <Show when={showRarity() && filter().rarity !== 'all'}>
                    <ActiveChip
                      label={`稀有度: ${getRarityLabel(filter().rarity)}`}
                      dot={filter().rarity === '1' ? 'common' : filter().rarity === '2' ? 'uncommon' : 'rare'}
                      onRemove={() => updateFilter({ rarity: 'all' })}
                    />
                  </Show>
                  <Show when={showJob() && filter().job !== null}>
                    <ActiveChip
                      label={`职业: ${getMarketJobLabel(filter().job)}`}
                      onRemove={() => updateFilter({ job: null })}
                    />
                  </Show>
                  <Show when={showEquipLevel() && (filter().equipLevelMin !== null || filter().equipLevelMax !== null)}>
                    <ActiveChip
                      label={formatRangeChip('等级', filter().equipLevelMin, filter().equipLevelMax)}
                      onRemove={() => {
                        setElMinDraft('')
                        setElMaxDraft('')
                        updateFilter({ equipLevelMin: null, equipLevelMax: null })
                      }}
                    />
                  </Show>
                  <Show when={showIlvl() && (filter().ilvlMin !== null || filter().ilvlMax !== null)}>
                    <ActiveChip
                      label={formatRangeChip('品级', filter().ilvlMin, filter().ilvlMax)}
                      onRemove={() => {
                        setIlvlMinDraft('')
                        setIlvlMaxDraft('')
                        updateFilter({ ilvlMin: null, ilvlMax: null })
                      }}
                    />
                  </Show>
                  <Show when={showHq() && filter().hqOnly}>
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
                    class="ml-auto cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    重置全部
                  </button>
                </div>
              </Show>
            </Show>
          </div>

          {/* Block 2 (Unified across < md, md ~ xl, and xl+): Results control bar directly above the item list */}
          <div
            data-results-toolbar=""
            class="mb-2.5 flex items-center justify-between gap-2 md:mb-3 md:flex-wrap md:gap-3 md:border-b md:border-border/60 md:pb-2.5"
          >
            <div class="flex min-w-0 flex-wrap items-center gap-2">
              <h1 class="hidden min-w-0 items-center gap-1.5 text-lg font-semibold tracking-tight text-foreground md:flex">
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

              <Show when={matchedItems()} fallback={<span />}>
                {(items) => (
                  <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
                    共 {items().length.toLocaleString()} 个物品
                  </span>
                )}
              </Show>

              <Show when={filter().query.trim().length > 0 || advancedCount() > 0}>
                <div class="hidden flex-wrap items-center gap-1.5 md:flex" aria-label="已生效的筛选条件">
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
                  <Show when={showJob() && filter().job !== null}>
                    <ActiveChip
                      label={`职业: ${getMarketJobLabel(filter().job)}`}
                      onRemove={() => updateFilter({ job: null })}
                    />
                  </Show>
                  <Show when={showEquipLevel() && (filter().equipLevelMin !== null || filter().equipLevelMax !== null)}>
                    <ActiveChip
                      label={formatRangeChip('等级', filter().equipLevelMin, filter().equipLevelMax)}
                      onRemove={() => {
                        setElMinDraft('')
                        setElMaxDraft('')
                        updateFilter({ equipLevelMin: null, equipLevelMax: null })
                      }}
                    />
                  </Show>
                  <Show when={showIlvl() && (filter().ilvlMin !== null || filter().ilvlMax !== null)}>
                    <ActiveChip
                      label={formatRangeChip('品级', filter().ilvlMin, filter().ilvlMax)}
                      onRemove={() => {
                        setIlvlMinDraft('')
                        setIlvlMaxDraft('')
                        updateFilter({ ilvlMin: null, ilvlMax: null })
                      }}
                    />
                  </Show>
                  <Show when={showHq() && filter().hqOnly}>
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
                <SelectTrigger aria-label="排序方式" class="h-8.5 w-36 justify-between text-xs sm:w-40 sm:text-sm">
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
