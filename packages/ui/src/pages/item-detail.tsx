import { createEffect, createMemo, createSignal, on, onCleanup, Show } from 'solid-js'
import { A, useParams, useSearchParams } from '@solidjs/router'
import {
  fetchMarketData, fetchHistoryData, createQueryResource, matchedData,
  selectedRegion, worldsReady, worldsLoadFailed, worldDirectory, getItemInfo, getItemName,
  isItemsLoaded, isMarketItemId, parseMarketQuality, computeItemStats,
  getItemRecipes, getItemProductUses, getItemExtraUses, getItemSources, getItemNpcShopPrice,
  type MarketQuality,
} from '@xiv-market/shared'
import { ItemReportView, type ItemDetailMainTab } from '../item-report/view'
import {
  CraftingAnalysisCard,
  createCraftingWorkbench,
  ItemSourceChips,
} from '../item-report/item-relations'
import { ScopeSelect } from '../scope-select'
import { RefreshButton } from '../refresh-button'
import { useErrorToast } from '../use-error-toast'
import { ItemFavoriteSplitButton } from '../personal-market/favorite-controls'
import { changePersonalMarket } from '../personal-market/store'

/** Web controller: routing, acquisition and refresh policy stay outside the view. */
export default function ItemDetail() {
  const params = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const [relationsRefreshTick, setRelationsRefreshTick] = createSignal(0)
  const itemId = () => params.id ?? ''
  const queryScope = () => typeof searchParams.scope === 'string' ? searchParams.scope.trim() : ''
  const normalizedQueryScope = createMemo(() => {
    const raw = queryScope()
    if (!raw) return ''
    return worldDirectory().normalizeScope(raw, selectedRegion())
  })
  const scope = () => normalizedQueryScope() || selectedRegion()
  createEffect(() => {
    const raw = queryScope()
    const normalized = normalizedQueryScope()
    if (raw && normalized && raw !== normalized) {
      setSearchParams({ scope: normalized }, { replace: true })
    }
  })
  createEffect(on(selectedRegion, () => setSearchParams({ scope: undefined }), { defer: true }))
  const changeScope = (value: string) => setSearchParams({ scope: value })
  createEffect(() => { document.title = `XIV Market - ${getItemName(Number(itemId()))}` })
  onCleanup(() => { document.title = 'XIV Market' })

  const market = createQueryResource(
    () => itemId() ? { scope: scope(), id: itemId() } : null,
    ({ scope, id }, signal) => fetchMarketData(scope, id, signal),
  )
  const history = createQueryResource(
    () => itemId() ? { scope: scope(), id: itemId() } : null,
    ({ scope, id }, signal) => fetchHistoryData(scope, id, signal),
  )
  // Metadata loads in parallel in Navbar; preserve its failure fallback.
  const resolved = () => worldsReady() || worldsLoadFailed()
  const marketMatched = () => resolved()
    ? matchedData(market.res(), q => q.scope === scope() && q.id === itemId()) : undefined
  const historyMatched = () => resolved()
    ? matchedData(history.res(), q => q.scope === scope() && q.id === itemId()) : undefined
  const knownItemId = createMemo(() => {
    const id = Number(itemId())
    if (!/^\d+$/.test(itemId()) || !isMarketItemId(id)) return undefined
    return getItemInfo(id) || marketMatched()?.[id] ? id : undefined
  })
  let recordedRoute: string | undefined
  createEffect(on([itemId, knownItemId], ([routeId, id]) => {
    if (recordedRoute !== routeId) recordedRoute = undefined
    if (!id || recordedRoute === routeId) return
    recordedRoute = routeId
    try {
      changePersonalMarket({ type: 'record-visit', itemId: id, visitedAt: Date.now() })
    } catch {
      // A blocked or unreadable local store must not interrupt the market report.
    }
  }))
  useErrorToast(market.error, () => marketMatched() !== undefined, market.refetch)
  useErrorToast(history.error, () => historyMatched() !== undefined, history.refetch)
  const item = createMemo(() => getItemInfo(Number(itemId())) ?? {
    name: getItemName(Number(itemId())), icon: 0, canBeHq: true,
  })
  const numericItemId = () => Number(itemId())
  const itemSources = createMemo(() => getItemSources(numericItemId()))
  const itemRecipes = createMemo(() => getItemRecipes(numericItemId()))
  const itemUses = createMemo(() => getItemProductUses(numericItemId()))
  const itemExtraUses = createMemo(() => getItemExtraUses(numericItemId()))
  const npcPrice = createMemo(() => getItemNpcShopPrice(numericItemId()))
  const scopedMarketStats = createMemo(() => {
    const data = marketMatched()?.[numericItemId()] ?? null
    if (!data) return null
    const rows = worldDirectory().filterRows(data.listings ?? [], scope())
    return computeItemStats(data, rows, item().canBeHq)
  })
  const nqMarketMinPrice = createMemo(() => {
    const min = scopedMarketStats()?.nqMinListing?.pricePerUnit
    return typeof min === 'number' && Number.isFinite(min) && min > 0 ? min : null
  })
  const hqMarketMinPrice = createMemo(() => {
    const min = scopedMarketStats()?.hqMinListing?.pricePerUnit
    return typeof min === 'number' && Number.isFinite(min) && min > 0 ? min : null
  })
  const explicitQuality = () => parseMarketQuality(searchParams.quality)
  const effectiveRootQuality = createMemo<MarketQuality>(() => {
    if (!item().canBeHq) return 'nq'
    const explicit = explicitQuality()
    if (explicit) return explicit
    return hqMarketMinPrice() !== null ? 'hq' : 'nq'
  })

  // 顶层双 Tab 状态同步（?tab=craft，默认 market 不污染 URL；切换至无配方物品自动回落市场概览）
  const hasRecipes = () => itemRecipes().length > 0
  const activeMainTab = createMemo<ItemDetailMainTab>(() =>
    hasRecipes() && searchParams.tab === 'craft' ? 'craft' : 'market',
  )
  const handleMainTabChange = (tab: ItemDetailMainTab) => {
    setSearchParams({ tab: tab === 'craft' ? 'craft' : undefined })
  }
  createEffect(() => {
    if (searchParams.tab === 'craft' && isItemsLoaded() && !hasRecipes()) {
      setSearchParams({ tab: undefined }, { replace: true })
    }
  })

  // 后台轻量计算合成成本树，为「合成分析」Tab 提供实时成本/省率徽标并在切换时秒开工作台
  const craftingWorkbench = createCraftingWorkbench({
    itemId: numericItemId,
    scope: () => normalizedQueryScope() || undefined,
    quality: effectiveRootQuality,
    rootMarketPrice: () => ({ nq: nqMarketMinPrice(), hq: hqMarketMinPrice() }),
    recipes: itemRecipes,
    refreshTick: relationsRefreshTick,
  })

  const backHref = () => {
    const rawBack = typeof searchParams.back === 'string' ? searchParams.back.trim() : ''
    if (rawBack.startsWith('/') && !rawBack.startsWith('//')) {
      return rawBack
    }
    const params = new URLSearchParams()
    const q = typeof searchParams.q === 'string' ? searchParams.q.trim() : ''
    const page = Number(searchParams.page)
    if (q) params.set('q', q)
    if (Number.isInteger(page) && page > 1) params.set('page', String(page))
    if (params.size) return `/items?${params.toString()}`
    return '/'
  }

  return (
    <ItemReportView
      itemId={numericItemId()}
      item={item()}
      scope={scope()}
      directory={worldDirectory()}
      quality={explicitQuality()}
      onQualityChange={quality => setSearchParams({ quality })}
      npcPrice={npcPrice()}
      beforeStats={() => (
        <ItemSourceChips
          itemId={numericItemId()}
          sources={itemSources()}
          recipes={itemRecipes()}
          uses={itemUses()}
          extraUses={itemExtraUses()}
          marketMinPrice={nqMarketMinPrice()}
        />
      )}
      craftTab={
        hasRecipes()
          ? {
              activeTab: activeMainTab(),
              onTabChange: handleMainTabChange,
              badge: craftingWorkbench.tabBadge(),
              render: () => <CraftingAnalysisCard state={craftingWorkbench} />,
            }
          : undefined
      }
      market={{
        data: marketMatched() === undefined ? undefined : marketMatched()![numericItemId()] ?? null,
        loading: market.loading(), error: market.error(), retry: market.refetch,
      }}
      history={{ data: historyMatched(), loading: history.loading(), error: history.error(), retry: history.refetch }}
      sticky
      backLink={
        <A href={backHref()}
          class="flex-shrink-0 rounded-md hover:bg-accent/50 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors duration-300 h-8 w-8"
          title="返回市场">
          <svg class="h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </A>
      }
      itemActions={() => (
        <Show when={knownItemId()} keyed>{id =>
          <ItemFavoriteSplitButton itemId={id} name={item().name} class="h-8" />
        }</Show>
      )}
      refreshAction={() => (
        <RefreshButton variant="ghost" label="刷新行情" loading={market.loading() || history.loading()}
          onClick={() => { market.refetch(); history.refetch(); setRelationsRefreshTick((n) => n + 1) }}
          class="size-8! cursor-pointer text-muted-foreground hover:text-foreground focus-visible:ring-inset" />
      )}
      actions={() => (
        <div class="flex min-w-0 items-center gap-1.5">
          <span class="hidden text-xs whitespace-nowrap text-muted-foreground md:inline" aria-hidden="true">范围</span>
          <ScopeSelect value={scope()} onChange={changeScope} region={selectedRegion()}
            class="max-w-36 cursor-pointer gap-1.5! px-2.5! shadow-none! hover:bg-accent focus-visible:ring-2! md:max-w-none md:gap-2! md:px-3! [&_[data-slot=select-value]]:min-w-0 [&_[data-slot=select-value]]:truncate" />
        </div>
      )}
    />
  )
}
