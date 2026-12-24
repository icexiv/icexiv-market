import { createSignal } from 'solid-js'
import { fetchJsonWithTimeout } from './async'
import { firstAvailable, type DataSource } from './first-available'
import {
  decodeMarketProfileRelations,
  setItemRelationsMaps,
  type RawMarketProfileRecipe,
  type RawMarketProfileSource,
  type RawMarketProfileUses,
} from './item-relations'

export interface ItemInfo {
  name: string
  icon: number
  canBeHq: boolean
  /** ItemSearchCategory ID（仅可交易物品） */
  searchCategory?: number
  /** 物品等级 Level{Item} */
  itemLevel?: number
  /** 装备等级 Level{Equip}（1–100，仅可交易装备） */
  equipLevel?: number
  /** 适用职业分类 ClassJobCategory ID（仅可交易装备） */
  jobCategory?: number
  /** 稀有度：1=普通(白)、2=精良(绿)、3=稀有(蓝)；未提供时视为 1 */
  rarity?: number
}

export interface ItemsVersionInfo {
  commit: string
  date: string
  itemCount: number
}

interface DataManifest {
  source?: {
    commit?: string
    gameVersion?: string
  }
  files?: {
    market?: {
      path?: string
      sha256?: string
      bytes?: number
      count?: number
    }
  }
}

function readEnvOrigin(key: 'VITE_CDN_ORIGIN' | 'VITE_DATA_ORIGIN' | 'VITE_DB_ORIGIN', fallback: string): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env
  const raw = env?.[key]?.trim().replace(/\/+$/, '')
  return raw || fallback
}

export const CDN_ORIGIN = readEnvOrigin('VITE_CDN_ORIGIN', 'https://cdn.icexiv.top')
export const DATA_ORIGIN = readEnvOrigin('VITE_DATA_ORIGIN', CDN_ORIGIN)
export const DB_ORIGIN = readEnvOrigin('VITE_DB_ORIGIN', 'https://db.icexiv.top')
export const ITEMS_MANIFEST_URL = `${DATA_ORIGIN}/data/manifest.json`
export const ITEMS_PROFILE_URL = `${DATA_ORIGIN}/data/profiles/market.json`

const ITEMS_SOURCES: readonly DataSource[] = [
  { id: 'cdn', label: DATA_ORIGIN === 'https://cdn.icexiv.top' ? 'IceXIV CDN' : `Staging CDN (${DATA_ORIGIN})`, url: ITEMS_PROFILE_URL },
]

type ItemsPayload = Record<
  string,
  {
    name: string
    icon: number
    canBeHq?: boolean
    c?: number
    il?: number
    el?: number
    jc?: number
    ra?: number
    r?: readonly RawMarketProfileRecipe[]
    s?: RawMarketProfileSource
    u?: RawMarketProfileUses
  }
>

let itemsCache = new Map<number, ItemInfo>()
let itemsHaveCatalogMeta = false
let itemsHaveEquipMeta = false
let itemsLoaded = false
let itemCount = 0
let itemsCommit = ''
let itemsVersion = ''
let itemsDigest = ''
let itemsSize = 0
let loadPromise: Promise<void> | null = null
const [itemsRevision, setItemsRevision] = createSignal(0)

// 物品数据加载状态：loading/ready/error。失败后可再次调用 loadItems() 重试
// （重试时若已有 loadPromise 在途则复用；失败已将其清空，故会发起新请求）
export type ItemsStatus = 'loading' | 'ready' | 'error'
export const [itemsStatus, setItemsStatus] = createSignal<ItemsStatus>('loading')
export const [loadedItemsSource, setLoadedItemsSource] = createSignal<DataSource | null>(null)

export function getItemsSources(): readonly DataSource[] {
  return ITEMS_SOURCES
}

export function getItemsDigest(): string {
  trackItems()
  return itemsDigest
}

export function getItemsSize(): number {
  trackItems()
  return itemsSize
}

function trackItems() {
  itemsRevision()
}

async function fetchManifest(): Promise<DataManifest | null> {
  try {
    return await fetchJsonWithTimeout<DataManifest>(
      ITEMS_MANIFEST_URL,
      '物品数据清单请求失败',
      undefined,
      { label: '物品数据清单', cache: 'no-cache' },
    )
  } catch {
    return null
  }
}

async function fetchItems(expectedSha256?: string) {
  return firstAvailable(ITEMS_SOURCES, async (source, signal) => {
    const payload = await fetchJsonWithTimeout<ItemsPayload>(
      source.url,
      '物品数据请求失败',
      signal,
      { label: `物品数据 · ${source.label}`, sha256: expectedSha256 || undefined },
    )
    const normalized = normalizeItems(payload)
    return {
      items: normalized.items,
      hasCatalogMeta: normalized.hasCatalogMeta,
      hasEquipMeta: normalized.hasEquipMeta,
      relations: decodeMarketProfileRelations(payload),
    }
  })
}

function normalizeItems(payload: ItemsPayload): {
  items: Map<number, ItemInfo>
  hasCatalogMeta: boolean
  hasEquipMeta: boolean
} {
  const map = new Map<number, ItemInfo>()
  let hasCatalogMeta = false
  let hasEquipMeta = false

  for (const [id, info] of Object.entries(payload)) {
    const itemId = Number(id)
    if (Number.isSafeInteger(itemId) && itemId > 0 && typeof info?.name === 'string' && info.name.trim()) {
      const searchCategory = Number.isSafeInteger(info.c) && (info.c as number) > 0 ? (info.c as number) : undefined
      const itemLevel = Number.isSafeInteger(info.il) && (info.il as number) > 0 ? (info.il as number) : undefined
      const equipLevel = Number.isSafeInteger(info.el) && (info.el as number) > 0 ? (info.el as number) : undefined
      const jobCategory = Number.isSafeInteger(info.jc) && (info.jc as number) > 0 ? (info.jc as number) : undefined
      const rarity = Number.isSafeInteger(info.ra) && (info.ra as number) > 1 ? (info.ra as number) : undefined
      if (searchCategory !== undefined) hasCatalogMeta = true
      if (equipLevel !== undefined || jobCategory !== undefined) hasEquipMeta = true
      map.set(itemId, {
        name: info.name,
        icon: Number(info.icon ?? 0),
        canBeHq: info.canBeHq === true,
        ...(searchCategory !== undefined ? { searchCategory } : {}),
        ...(itemLevel !== undefined ? { itemLevel } : {}),
        ...(equipLevel !== undefined ? { equipLevel } : {}),
        ...(jobCategory !== undefined ? { jobCategory } : {}),
        ...(rarity !== undefined ? { rarity } : {}),
      })
    }
  }
  if (!map.size) throw new Error('物品数据为空或格式不正确')
  return { items: map, hasCatalogMeta, hasEquipMeta }
}

export async function loadItems(): Promise<void> {
  if (itemsLoaded) return
  if (loadPromise) return loadPromise

  // 失败后的重试重新进入 loading：页面从错误屏切回骨架，给出加载反馈
  // （重复调用由上面的 loadPromise 复用去重，不会并发请求）
  setItemsStatus('loading')
  loadPromise = (async () => {
    try {
      const manifest = await fetchManifest()
      const marketMeta = manifest?.files?.market
      const sha256 = typeof marketMeta?.sha256 === 'string' ? marketMeta.sha256 : ''
      const result = await fetchItems(sha256 || undefined)
      itemsCache = result.data.items
      itemsHaveCatalogMeta = result.data.hasCatalogMeta
      itemsHaveEquipMeta = result.data.hasEquipMeta
      if (result.data.relations.hasData) {
        setItemRelationsMaps(
          result.data.relations.recipesByResult,
          result.data.relations.sourcesByItem,
          result.data.relations.extraUsesByItem,
        )
      }
      setLoadedItemsSource(result.source)
      itemCount = itemsCache.size
      itemsCommit = manifest?.source?.commit?.slice(0, 12) ?? ''
      itemsVersion = manifest?.source?.gameVersion ?? ''
      itemsDigest = sha256
      itemsSize = typeof marketMeta?.bytes === 'number' ? marketMeta.bytes : 0
      itemsLoaded = true
      setItemsStatus('ready')
      console.log('[Items] Loaded %d items (commit: %s)', itemCount, itemsCommit || 'unknown')
    } catch (err) {
      // 失败时不标记 loaded，下次调用 loadItems() 可重试
      console.error('[Items] Failed to load: %s', err instanceof Error ? err.message : err)
      itemsCache = new Map()
      itemsHaveCatalogMeta = false
      itemsHaveEquipMeta = false
      itemCount = 0
      setItemsStatus('error')
    } finally {
      setItemsRevision((version) => version + 1)
    }
  })().finally(() => { loadPromise = null })

  return loadPromise
}

export function getItemsVersionInfo(): ItemsVersionInfo | null {
  trackItems()
  if (!itemsLoaded) return null
  return {
    commit: itemsCommit,
    date: itemsVersion,
    itemCount,
  }
}

export function getItemInfo(itemId: number): ItemInfo | null {
  trackItems()
  return itemsCache.get(itemId) ?? null
}

export function getAllItems(): { id: number; name: string; icon: number }[] {
  trackItems()
  return Array.from(itemsCache.entries()).map(([id, info]) => ({
    id,
    name: info.name,
    icon: info.icon,
  }))
}

export function getItemName(itemId: number): string {
  trackItems()
  return itemsCache.get(itemId)?.name ?? `物品 #${itemId}`
}

// 物品是否可 HQ。物品未加载/不存在时默认 true（不过滤），
// 避免 items.json 缺失时误伤正常 HQ 物品的数据展示。
export function canItemBeHq(itemId: number): boolean {
  return itemsCache.get(itemId)?.canBeHq ?? true
}

export function getIconUrl(iconId: number): string[] {
  if (!iconId) return []
  const folder = Math.floor(iconId / 1000) * 1000
  const paddedFolder = String(folder).padStart(6, '0')
  const paddedFile = String(iconId).padStart(6, '0')
  // 首选自家 IceXIV DB 发布到 TOS CDN 的 webp，失败再退回公共图源
  return [
    `${CDN_ORIGIN}/assets/icons/${iconId}.webp`,
    `https://xivapi.com/i/${paddedFolder}/${paddedFile}.png`,
    `https://www.garlandtools.org/files/icons/item/t/${iconId}.png`,
  ]
}

export function getIconUrlString(iconId: number): string {
  const urls = getIconUrl(iconId)
  return urls[0] ?? ''
}

export function getItemIconUrl(itemId: number): string[] {
  const info = getItemInfo(itemId)
  if (!info || !info.icon) return []
  return getIconUrl(info.icon)
}

export function isItemsLoaded(): boolean {
  trackItems()
  return itemsLoaded
}

export function hasMarketCatalogMetadata(): boolean {
  trackItems()
  return itemsHaveCatalogMeta
}

export function hasMarketEquipMetadata(): boolean {
  trackItems()
  return itemsHaveEquipMeta
}
