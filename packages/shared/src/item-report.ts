import type { DataCenter, World, MarketData, HistoryData, Listing, AggregatedItemData, WorldQualityMinPrices } from './types'
import type { ItemInfo } from './items'
import {
  decodeRawMarketProfileRecipes,
  type CompactRecipe,
  type ItemSources,
  type RawMarketProfileRecipe,
} from './item-relations'
import {
  buildCraftingGraph,
  evaluateCraftingTree,
  type CraftingDataProvider,
  type CraftingTreeResult,
} from './crafting-tree'
import { normalizeMarketData, normalizeHistoryData } from './market-normalize'

export type MarketQuality = 'nq' | 'hq'
export type ReportViewMode = 'overview' | 'craft'

export function parseMarketQuality(value: unknown): MarketQuality | undefined {
  if (typeof value !== 'string') return undefined
  const quality = value.toLowerCase()
  return quality === 'nq' || quality === 'hq' ? quality : undefined
}

export function parseReportViewMode(value: unknown): ReportViewMode {
  if (typeof value === 'string' && value.toLowerCase() === 'craft') return 'craft'
  return 'overview'
}

export function filterMarketQuality<T extends { hq: boolean }>(rows: T[], quality: MarketQuality): T[] {
  return rows.filter(row => Boolean(row.hq) === (quality === 'hq'))
}

/** 离线合成分析中单件物品的轻量元数据（含可选配方与 NPC/来源信息，无需加载全量 items.json）。 */
export interface ItemReportCraftingItem {
  name: string
  icon: number
  canBeHq: boolean
  /** profiles/market.json 的紧凑配方元组数组（亦兼容已解码 CompactRecipe 对象） */
  recipes?: readonly (RawMarketProfileRecipe | CompactRecipe)[]
  sources?: ItemSources
}

/**
 * JSON 友好的离线行情快照，与 fetchCraftingMarketSnapshots 返回的 AggregatedItemData 结构对齐；
 * worldPrices 允许省略、传入 Map 或纯 JSON 对象（Record<string, WorldQualityMinPrices>）。
 */
export type ItemReportCraftingSnapshot = Omit<AggregatedItemData, 'worldPrices'> & {
  worldPrices?: ReadonlyMap<number, WorldQualityMinPrices> | Record<string, WorldQualityMinPrices>
}

/** 注入给 render.html 的离线合成分析载荷（随 ItemReportData 一起注入，保持零外网数据请求）。 */
export interface ItemReportCraftingData {
  /** 本次配方 DAG 涉及的物品元数据字典（≤200 项，键为 itemId） */
  items: Record<number, ItemReportCraftingItem>
  /** 与 fetchCraftingMarketSnapshots 一致的离线行情快照数组 */
  snapshots: readonly ItemReportCraftingSnapshot[]
  /** 是否计入水晶成本，默认 false */
  includeCrystals?: boolean
  /** 是否对比 NPC 金币商店价，默认 true */
  includeNpcShop?: boolean
  /** 是否计入市场板子 5% 买家税（NPC 免税），默认 true */
  includeTax?: boolean
}

export interface NormalizedCraftingItem {
  itemId: number
  name: string
  icon: number
  canBeHq: boolean
  recipes: readonly CompactRecipe[]
  sources: ItemSources | null
}

export interface NormalizedItemReportCrafting {
  items: ReadonlyMap<number, NormalizedCraftingItem>
  snapshots: ReadonlyMap<number, AggregatedItemData>
  includeCrystals: boolean
  includeNpcShop: boolean
  includeTax: boolean
}

/** Versioned external JSON transport; normalization is shared with browser fetches. */
export interface ItemReportData {
  schemaVersion: 1
  itemId: number
  scope: string
  fetchedAtMs: number
  item: ItemInfo
  /** Optional NPC gil shop reference price; omitted when not sold by gil shops. */
  npcPrice?: number
  /** Optional compact acquisition sources for static chips in image exports. */
  sources?: ItemSources
  /** Optional offline crafting DAG metadata and market snapshots for overview pill and view=craft renders. */
  crafting?: ItemReportCraftingData
  dataCenters: DataCenter[]
  worlds: World[]
  market: Record<string, unknown> & { itemID: number; listings: unknown[] }
  history: Record<string, unknown> & { itemID: number; entries: unknown[] }
  historyCoverage: {
    requestedWindowSeconds: number
    requestedLimit: number
    returnedEntries: number
    earliestTimestamp: number | null
    latestTimestamp: number | null
    possiblyTruncated: boolean
  }
}

function posNum(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

function normalizeQualityBucket(raw: unknown): AggregatedItemData['nq'] {
  if (!raw || typeof raw !== 'object') return {}
  const b = raw as Record<string, unknown>
  const worldId = Number(b.minListingWorldId)
  const recentWorldId = Number(b.recentPurchaseWorldId)
  return {
    minListingPrice: posNum(b.minListingPrice),
    minListingWorldId: Number.isSafeInteger(worldId) && worldId > 0 ? worldId : undefined,
    recentPurchasePrice: posNum(b.recentPurchasePrice),
    recentPurchaseTimestamp: posNum(b.recentPurchaseTimestamp),
    recentPurchaseWorldId: Number.isSafeInteger(recentWorldId) && recentWorldId > 0 ? recentWorldId : undefined,
    averageSalePrice: posNum(b.averageSalePrice),
    dailySaleVelocity: posNum(b.dailySaleVelocity),
  }
}

function normalizeWorldPrices(
  raw: ItemReportCraftingSnapshot['worldPrices'],
  allowHq: boolean,
): ReadonlyMap<number, WorldQualityMinPrices> | undefined {
  if (!raw) return undefined
  const entries: [number, WorldQualityMinPrices][] = []
  if (raw instanceof Map) {
    for (const [wid, val] of raw.entries()) {
      if (!Number.isSafeInteger(wid) || wid <= 0 || !val || typeof val !== 'object') continue
      const nq = posNum(val.nq)
      const hq = allowHq ? posNum(val.hq) : undefined
      if (nq !== undefined || hq !== undefined) {
        entries.push([wid, { ...(nq !== undefined ? { nq } : {}), ...(hq !== undefined ? { hq } : {}) }])
      }
    }
  } else if (typeof raw === 'object') {
    for (const [key, val] of Object.entries(raw)) {
      const wid = Number(key)
      if (!Number.isSafeInteger(wid) || wid <= 0 || !val || typeof val !== 'object') continue
      const nq = posNum(val.nq)
      const hq = allowHq ? posNum(val.hq) : undefined
      if (nq !== undefined || hq !== undefined) {
        entries.push([wid, { ...(nq !== undefined ? { nq } : {}), ...(hq !== undefined ? { hq } : {}) }])
      }
    }
  }
  return entries.length > 0 ? new Map(entries) : undefined
}

function normalizeReportCrafting(
  raw: unknown,
  rootItemId: number,
  rootItem: ItemInfo,
  rootSources?: ItemSources,
): NormalizedItemReportCrafting {
  if (!raw || typeof raw !== 'object') {
    throw new Error('报表合成数据格式无效')
  }
  const crafting = raw as Partial<ItemReportCraftingData>
  if (!crafting.items || typeof crafting.items !== 'object' || !Array.isArray(crafting.snapshots)) {
    throw new Error('报表合成数据缺少 items 或 snapshots')
  }

  const items = new Map<number, NormalizedCraftingItem>()
  for (const [key, entry] of Object.entries(crafting.items)) {
    const id = Number(key)
    if (!Number.isSafeInteger(id) || id <= 0 || !entry || typeof entry !== 'object') continue
    const item = entry as Partial<ItemReportCraftingItem>
    items.set(id, {
      itemId: id,
      name: typeof item.name === 'string' && item.name ? item.name : `物品 #${id}`,
      icon: typeof item.icon === 'number' && Number.isFinite(item.icon) ? item.icon : 0,
      canBeHq: Boolean(item.canBeHq),
      recipes: decodeRawMarketProfileRecipes(item.recipes),
      sources: item.sources && typeof item.sources === 'object' ? item.sources : null,
    })
  }

  // 确保根节点基本信息兜底存在（若 crafting.items 未重复写入根名称/来源）
  const existingRoot = items.get(rootItemId)
  if (!existingRoot) {
    items.set(rootItemId, {
      itemId: rootItemId,
      name: rootItem.name,
      icon: rootItem.icon,
      canBeHq: Boolean(rootItem.canBeHq),
      recipes: [],
      sources: rootSources ?? null,
    })
  } else if (!existingRoot.sources && rootSources) {
    items.set(rootItemId, { ...existingRoot, sources: rootSources })
  }

  const snapshots = new Map<number, AggregatedItemData>()
  for (const rawSnap of crafting.snapshots) {
    if (!rawSnap || typeof rawSnap !== 'object') continue
    const snap = rawSnap as Partial<ItemReportCraftingSnapshot>
    const id = Number(snap.itemId)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    const meta = items.get(id)
    const allowHq = meta ? meta.canBeHq : true
    const worldPrices = normalizeWorldPrices(snap.worldPrices, allowHq)
    snapshots.set(id, {
      itemId: id,
      nq: normalizeQualityBucket(snap.nq),
      hq: allowHq ? normalizeQualityBucket(snap.hq) : {},
      lastUploadTime: posNum(snap.lastUploadTime),
      ...(worldPrices ? { worldPrices } : {}),
    })
  }

  return {
    items,
    snapshots,
    includeCrystals: crafting.includeCrystals === true,
    includeNpcShop: crafting.includeNpcShop !== false,
    includeTax: crafting.includeTax !== false,
  }
}

export function normalizeItemReport(value: unknown) {
  const report = value as ItemReportData | undefined
  if (!report || report.schemaVersion !== 1 || !Number.isInteger(report.itemId) || report.itemId < 1 ||
      typeof report.scope !== 'string' || !report.scope || !Number.isFinite(report.fetchedAtMs) ||
      typeof report.item?.name !== 'string' || !Array.isArray(report.dataCenters) || !Array.isArray(report.worlds) ||
      report.market?.itemID !== report.itemId || report.history?.itemID !== report.itemId ||
      !Array.isArray(report.market.listings) || !Array.isArray(report.history.entries)) {
    throw new Error('报表数据不完整或版本不匹配')
  }
  const crafting = report.crafting !== undefined
    ? normalizeReportCrafting(report.crafting, report.itemId, report.item, report.sources)
    : undefined
  return {
    ...report,
    crafting,
    market: normalizeMarketData(report.market),
    history: normalizeHistoryData(report.history),
  }
}

export type NormalizedItemReport = ReturnType<typeof normalizeItemReport>

/** 根据离线报表中的 crafting 元数据构建纯内存 CraftingDataProvider（零全局 store 依赖）。 */
export function createOfflineCraftingDataProvider(
  crafting: NormalizedItemReportCrafting,
): CraftingDataProvider {
  return {
    getRecipes: (itemId) => crafting.items.get(itemId)?.recipes ?? [],
    getSources: (itemId) => crafting.items.get(itemId)?.sources ?? null,
    canItemBeHq: (itemId) => crafting.items.get(itemId)?.canBeHq ?? false,
  }
}

/**
 * 基于离线注入的 report.crafting 同步求解最优合成树（默认 DP 最优展开）。
 * 无 crafting 数据或根物品无配方时返回 null。
 */
export function evaluateReportCrafting(
  report: Pick<NormalizedItemReport, 'itemId' | 'item' | 'crafting'>,
  quality: MarketQuality,
  rootMarketPriceOverride?: { nq?: number | null; hq?: number | null },
): CraftingTreeResult | null {
  const crafting = report.crafting
  if (!crafting) return null
  const provider = createOfflineCraftingDataProvider(crafting)
  if (provider.getRecipes(report.itemId).length === 0) return null
  const graph = buildCraftingGraph(report.itemId, provider.getRecipes)
  const effectiveQuality: MarketQuality = report.item.canBeHq ? quality : 'nq'
  return evaluateCraftingTree(
    report.itemId,
    crafting.snapshots,
    {
      rootQuality: effectiveQuality,
      includeCrystals: crafting.includeCrystals,
      includeNpcShop: crafting.includeNpcShop,
      includeTax: crafting.includeTax,
      rootMarketPriceOverride,
    },
    provider,
    graph,
  )
}

export function percentile(sortedValues: number[], ratio: number): number {
  if (!sortedValues.length) return 0
  return sortedValues[Math.floor((sortedValues.length - 1) * ratio)]
}

/** The live page's NQ/HQ statistics, also used by image exports. */
export function computeItemStats(data: MarketData | null, listings: Listing[], canBeHq: boolean) {
  if (!data) return null
  if (!canBeHq) listings = filterMarketQuality(listings, 'nq')
  const priceOf = (listing: Listing) => Number(listing.pricePerUnit ?? 0)
  const isValid = (listing: Listing) => Number.isFinite(priceOf(listing)) && priceOf(listing) > 0
  const byPriceAsc = (a: Listing, b: Listing) =>
    Number(a.pricePerUnit) - Number(b.pricePerUnit) || Number(a.total ?? 0) - Number(b.total ?? 0)
  const minListingOf = (hq: boolean) =>
    listings.filter(l => isValid(l) && Boolean(l.hq) === hq).slice().sort(byPriceAsc)[0] ?? null
  const distOf = (hq: boolean) => {
    const sorted = listings.filter(l => isValid(l) && Boolean(l.hq) === hq).map(priceOf).sort((a, b) => a - b)
    if (!sorted.length) return null
    return { min: sorted[0], p25: percentile(sorted, 0.25), p50: percentile(sorted, 0.5), p75: percentile(sorted, 0.75) }
  }
  return {
    velocity: data.regularSaleVelocity,
    nqVelocity: data.nqSaleVelocity,
    hqVelocity: canBeHq ? data.hqSaleVelocity : 0,
    lastUploadTime: data.lastUploadTime,
    listingCount: listings.length,
    nqMinListing: minListingOf(false),
    hqMinListing: minListingOf(true),
    nqDist: distOf(false),
    hqDist: distOf(true),
  }
}

export type ReportQueryState<T> = {
  // undefined = not loaded for this query; null = a successful empty result.
  data: T | undefined
  loading: boolean
  error: string | null
  retry?: () => void
}

export type ItemReportMarketState = ReportQueryState<MarketData | null>
export type ItemReportHistoryState = ReportQueryState<HistoryData>
