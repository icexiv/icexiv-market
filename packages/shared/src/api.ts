import { normalizeMarketData, normalizeHistoryData } from './market-normalize'
import type { DataCenter, World, MarketData, HistoryData, AggregatedItemData, WorldQualityMinPrices } from './types'
import { fetchJsonWithTimeout, HttpError } from './async'
import { canItemBeHq } from './items'

// 主地址：开发走 Vite 反向代理，线上由构建时的 VITE_UNIVERSALIS_BASE 决定。
// 国内站构建成 /api/universalis（源站 Rust 缓存反代），国际站保持直连上游。
export const UNIVERSALIS_BASE_URL =
  import.meta.env?.VITE_UNIVERSALIS_BASE || (import.meta.env?.DEV ? '/api/universalis' : 'https://universalis.app')

const DIRECT_BASE = 'https://universalis.app'
// 主地址失败后，短时间内直接走上游，避免每个请求都先撞一次坏路径
const FALLBACK_COOLDOWN_MS = 60_000
let directUntil = 0

/**
 * 依次尝试的请求基地址。
 * - 本来就是直连：只有直连。
 * - 开发环境：只有主地址（本地代理坏了应该暴露出来，而不是悄悄回源）。
 * - 线上同源构建：主地址 → 直连；主地址刚失败过则先直连。
 */
export function universalisBaseCandidates(now = Date.now()): string[] {
  if (UNIVERSALIS_BASE_URL === DIRECT_BASE) return [DIRECT_BASE]
  if (import.meta.env?.DEV) return [UNIVERSALIS_BASE_URL]
  if (now < directUntil) return [DIRECT_BASE]
  return [UNIVERSALIS_BASE_URL, DIRECT_BASE]
}

function shouldFallback(error: unknown, primary: boolean): boolean {
  // 4xx 是请求本身的问题，换地址也没用；但主地址的 404 通常是路由没配好，值得回源
  if (error instanceof HttpError) {
    if (error.status >= 500 || error.status === 429) return true
    return primary && error.status === 404
  }
  // 网络失败，或 fetchJsonWithTimeout 的整段超时
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
}

async function fetchUniversalis<T>(path: string, errorMessage: string, signal?: AbortSignal): Promise<T> {
  const bases = universalisBaseCandidates()
  let lastError: unknown
  for (const base of bases) {
    try {
      const data = await fetchJsonWithTimeout<T>(`${base}${path}`, errorMessage, signal)
      // 回源成功不立刻恢复主地址：让冷却窗口内的请求继续直连，到期后再试
      return data
    } catch (error) {
      // 调用方主动取消（切查询/刷新）时不要换地址重试
      if (signal?.aborted || !shouldFallback(error, base !== DIRECT_BASE)) throw error
      lastError = error
      if (base !== DIRECT_BASE) directUntil = Date.now() + FALLBACK_COOLDOWN_MS
    }
  }
  throw lastError
}

const STATIC_CACHE_TTL = 24 * 60 * 60 * 1000
const DC_CACHE_KEY = 'xiv_data_centers'
const WORLDS_CACHE_KEY = 'xiv_worlds'

async function fetchWithLocalCache<T>(
  cacheKey: string,
  path: string,
  errorMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  const cached = localStorage.getItem(cacheKey)
  if (cached) {
    try {
      const { data, ts } = JSON.parse(cached)
      if (Date.now() - ts < STATIC_CACHE_TTL) return data as T
    } catch { /* ignore */ }
  }
  const data = await fetchUniversalis<T>(path, errorMessage, signal)
  try {
    localStorage.setItem(cacheKey, JSON.stringify({ data, ts: Date.now() }))
  } catch { /* quota exceeded */ }
  return data
}

export function fetchDataCenters(signal?: AbortSignal): Promise<DataCenter[]> {
  return fetchWithLocalCache(DC_CACHE_KEY, '/api/v2/data-centers', '数据中心列表请求失败', signal)
}

export function fetchWorlds(signal?: AbortSignal): Promise<World[]> {
  return fetchWithLocalCache(WORLDS_CACHE_KEY, '/api/v2/worlds', '服务器列表请求失败', signal)
}

const MARKETABLE_CACHE_KEY = 'xiv_marketable_items'
const MARKETABLE_CACHE_TTL = 24 * 60 * 60 * 1000

export async function fetchMarketableItems(signal?: AbortSignal): Promise<number[]> {
  const cached = localStorage.getItem(MARKETABLE_CACHE_KEY)
  if (cached) {
    try {
      const { data, ts } = JSON.parse(cached)
      if (Date.now() - ts < MARKETABLE_CACHE_TTL) return data
    } catch { /* ignore */ }
  }
  const data = await fetchUniversalis<number[]>('/api/v2/marketable', '可交易物品列表请求失败', signal)
  try {
    localStorage.setItem(MARKETABLE_CACHE_KEY, JSON.stringify({ data, ts: Date.now() }))
  } catch { /* quota exceeded */ }
  return data
}

export async function fetchAggregatedData(
  worldDcRegion: string,
  itemIds: string,
  scope: 'region' | 'dc' | 'world' = 'region',
  signal?: AbortSignal,
): Promise<AggregatedItemData[]> {
  const json: any = await fetchUniversalis(
    `/api/v2/aggregated/${encodeURIComponent(worldDcRegion)}/${itemIds}`,
    '聚合行情请求失败',
    signal,
  )
  const scopeKey = scope === 'region' ? 'region' : scope === 'dc' ? 'dc' : 'world'
  const results: AggregatedItemData[] = (json.results ?? []).map((item: any) => ({
    itemId: item.itemId,
    nq: {
      minListingPrice: item.nq?.minListing?.[scopeKey]?.price,
      minListingWorldId: item.nq?.minListing?.[scopeKey]?.worldId,
      recentPurchasePrice: item.nq?.recentPurchase?.[scopeKey]?.price,
      recentPurchaseTimestamp: item.nq?.recentPurchase?.[scopeKey]?.timestamp,
      recentPurchaseWorldId: item.nq?.recentPurchase?.[scopeKey]?.worldId,
      averageSalePrice: item.nq?.averageSalePrice?.[scopeKey]?.price,
      dailySaleVelocity: item.nq?.dailySaleVelocity?.[scopeKey]?.quantity,
    },
    // Universalis 存在上传端脏数据：不可 HQ 的物品（如水晶）也可能带 hq 统计，
    // 这里直接丢弃，避免展示不可能的 HQ 均价/销量
    hq: canItemBeHq(item.itemId)
      ? {
          minListingPrice: item.hq?.minListing?.[scopeKey]?.price,
          minListingWorldId: item.hq?.minListing?.[scopeKey]?.worldId,
          recentPurchasePrice: item.hq?.recentPurchase?.[scopeKey]?.price,
          recentPurchaseTimestamp: item.hq?.recentPurchase?.[scopeKey]?.timestamp,
          recentPurchaseWorldId: item.hq?.recentPurchase?.[scopeKey]?.worldId,
          averageSalePrice: item.hq?.averageSalePrice?.[scopeKey]?.price,
          dailySaleVelocity: item.hq?.dailySaleVelocity?.[scopeKey]?.quantity,
        }
      : {},
    lastUploadTime: item.worldUploadTimes?.[0]?.timestamp,
  }))
  return results
}

export async function fetchMarketData(
  worldDcRegion: string,
  itemIds: string,
  signal?: AbortSignal,
): Promise<Record<number, MarketData>> {
  const raw: any = await fetchUniversalis(
    `/api/v2/${encodeURIComponent(worldDcRegion)}/${itemIds}`,
    '市场数据请求失败',
    signal,
  )
  const result: Record<number, MarketData> = {}

  if (raw && typeof raw === 'object' && 'items' in raw) {
    for (const key of Object.keys(raw.items)) {
      const item = raw.items[key]
      if (item) {
        const id = item.itemID ?? item.itemId ?? Number(key)
        result[id] = normalizeMarketData(item)
      }
    }
  } else if (raw && (raw.itemID != null || raw.itemId != null)) {
    const id = raw.itemID ?? raw.itemId
    result[id] = normalizeMarketData(raw)
  }

  return result
}

export async function fetchHistoryData(
  worldDcRegion: string,
  itemIds: string,
  signal?: AbortSignal,
): Promise<HistoryData> {
  const entriesWithin = 30 * 24 * 60 * 60 // 30 days
  const raw = await fetchUniversalis(
    `/api/v2/history/${encodeURIComponent(worldDcRegion)}/${itemIds}?entriesWithin=${entriesWithin}`,
    '历史成交请求失败',
    signal,
  )
  return normalizeHistoryData(raw)
}

export const CRAFTING_SNAPSHOT_FIELDS = [
  'itemID',
  'worldID',
  'lastUploadTime',
  'nqSaleVelocity',
  'hqSaleVelocity',
  'currentAveragePriceNQ',
  'currentAveragePriceHQ',
  'listings.pricePerUnit',
  'listings.hq',
  'listings.worldID',
  'items.itemID',
  'items.worldID',
  'items.lastUploadTime',
  'items.nqSaleVelocity',
  'items.hqSaleVelocity',
  'items.currentAveragePriceNQ',
  'items.currentAveragePriceHQ',
  'items.listings.pricePerUnit',
  'items.listings.hq',
  'items.listings.worldID',
].join(',')

function extractSnapshotItem(raw: any, fallbackItemId?: number): AggregatedItemData | null {
  if (!raw || typeof raw !== 'object') return null
  const itemId = Number(raw.itemID ?? raw.itemId ?? fallbackItemId ?? 0)
  if (!Number.isSafeInteger(itemId) || itemId <= 0) return null

  const allowHq = canItemBeHq(itemId)
  const fallbackWorldId =
    typeof raw.worldID === 'number' && Number.isSafeInteger(raw.worldID) && raw.worldID > 0
      ? raw.worldID
      : undefined

  let nqMinPrice: number | undefined
  let nqMinWorldId: number | undefined
  let hqMinPrice: number | undefined
  let hqMinWorldId: number | undefined
  const worldPrices = new Map<number, WorldQualityMinPrices>()

  const listings = Array.isArray(raw.listings) ? raw.listings : []
  for (const listing of listings) {
    const price = Number(listing?.pricePerUnit)
    if (!Number.isFinite(price) || price <= 0) continue
    const isHq = Boolean(listing?.hq)
    if (isHq && !allowHq) continue

    const rawWid = listing?.worldID ?? listing?.worldId ?? fallbackWorldId
    const worldId =
      typeof rawWid === 'number' && Number.isSafeInteger(rawWid) && rawWid > 0
        ? rawWid
        : undefined

    if (isHq) {
      if (hqMinPrice === undefined || price < hqMinPrice) {
        hqMinPrice = price
        hqMinWorldId = worldId
      }
      if (worldId !== undefined) {
        const entry = worldPrices.get(worldId) ?? {}
        if (entry.hq === undefined || price < entry.hq) {
          entry.hq = price
          worldPrices.set(worldId, entry)
        }
      }
    } else {
      if (nqMinPrice === undefined || price < nqMinPrice) {
        nqMinPrice = price
        nqMinWorldId = worldId
      }
      if (worldId !== undefined) {
        const entry = worldPrices.get(worldId) ?? {}
        if (entry.nq === undefined || price < entry.nq) {
          entry.nq = price
          worldPrices.set(worldId, entry)
        }
      }
    }
  }

  const posNum = (v: unknown): number | undefined => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : undefined
  }

  return {
    itemId,
    nq: {
      minListingPrice: nqMinPrice,
      minListingWorldId: nqMinWorldId,
      averageSalePrice: posNum(raw.currentAveragePriceNQ),
      dailySaleVelocity: posNum(raw.nqSaleVelocity),
    },
    hq: allowHq
      ? {
          minListingPrice: hqMinPrice,
          minListingWorldId: hqMinWorldId,
          averageSalePrice: posNum(raw.currentAveragePriceHQ),
          dailySaleVelocity: posNum(raw.hqSaleVelocity),
        }
      : {},
    lastUploadTime: posNum(raw.lastUploadTime),
    worldPrices,
  }
}

/**
 * 批量拉取配方树精简挂单快照（单次请求同时返回全区最低价、销量均值及各服务器最低 NQ/HQ 价），
 * 供「采购范围 / 跨服方案」在内存中零额外请求完成多服优化与单服切换。
 */
export async function fetchCraftingMarketSnapshots(
  worldDcRegion: string,
  itemIds: string,
  signal?: AbortSignal,
): Promise<AggregatedItemData[]> {
  // 不传 entries=0（Universalis 在 entries=0 时会把 nqSaleVelocity/hqSaleVelocity 置零），
  // 仅通过 fields 白名单裁剪 recentHistory 负载，兼顾日均销量与精简体积。
  const raw: any = await fetchUniversalis(
    `/api/v2/${encodeURIComponent(worldDcRegion)}/${itemIds}?fields=${CRAFTING_SNAPSHOT_FIELDS}`,
    '配方行情请求失败',
    signal,
  )
  const results: AggregatedItemData[] = []

  if (raw && typeof raw === 'object' && raw.items && typeof raw.items === 'object') {
    for (const [key, item] of Object.entries(raw.items)) {
      const parsed = extractSnapshotItem(item, Number(key))
      if (parsed) results.push(parsed)
    }
  } else {
    const parsed = extractSnapshotItem(raw)
    if (parsed) results.push(parsed)
  }

  return results
}
