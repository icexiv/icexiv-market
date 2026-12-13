import { getItemInfo, type ItemInfo } from './items'
import { getItemNpcShopPrice, getItemRecipes } from './item-relations'
import { baseUrl } from './utils'

export type MarketCategoryGroup = 'all' | 'weapon' | 'armor' | 'item' | 'housing'
export type MarketConcreteGroup = Exclude<MarketCategoryGroup, 'all'>
export type MarketRarity = 'all' | '1' | '2' | '3'
export type MarketSortKey = 'default' | 'ilvl-desc' | 'ilvl-asc' | 'id-desc' | 'id-asc'

export interface MarketCategoryGroupOption {
  id: MarketCategoryGroup
  label: string
}

export interface MarketSubCategory {
  id: number
  name: string
  group: MarketConcreteGroup
  /** FFXIV ItemSearchCategory.Icon 官方图标 ID（601xx 系列） */
  icon: number
}

export interface MarketRarityOption {
  value: MarketRarity
  label: string
  shortLabel: string
}

export interface MarketSortOption {
  value: MarketSortKey
  label: string
}

export interface MarketCatalogFilter {
  query: string
  group: MarketCategoryGroup
  category: number | null
  rarity: MarketRarity
  ilvlMin: number | null
  ilvlMax: number | null
  hqOnly: boolean
  craftableOnly: boolean
  npcShopOnly: boolean
  sort: MarketSortKey
}

export interface MarketCatalogLookup {
  getInfo: (itemId: number) => ItemInfo | null
  hasRecipe: (itemId: number) => boolean
  hasNpcShop: (itemId: number) => boolean
  hasCatalogMeta?: boolean
}

export const MARKET_CATEGORY_GROUPS: readonly MarketCategoryGroupOption[] = [
  { id: 'all', label: '全部' },
  { id: 'weapon', label: '武器' },
  { id: 'armor', label: '防具' },
  { id: 'item', label: '物品' },
  { id: 'housing', label: '房屋' },
]

/**
 * FFXIV 国服市场布告板 76 个有效细类（来自 ItemSearchCategory.csv，按游戏内 Order 排序）。
 */
export const MARKET_SUBCATEGORIES: readonly MarketSubCategory[] = [
  // 武器 (Category = 1)
  { id: 10, name: '剑', group: 'weapon', icon: 60102 },
  { id: 11, name: '斧', group: 'weapon', icon: 60103 },
  { id: 76, name: '双手剑', group: 'weapon', icon: 60170 },
  { id: 86, name: '枪刃', group: 'weapon', icon: 60181 },
  { id: 13, name: '长枪', group: 'weapon', icon: 60104 },
  { id: 88, name: '双手镰刀', group: 'weapon', icon: 60183 },
  { id: 9, name: '格斗武器', group: 'weapon', icon: 60101 },
  { id: 83, name: '武士刀', group: 'weapon', icon: 60177 },
  { id: 73, name: '双剑', group: 'weapon', icon: 60106 },
  { id: 91, name: '蝰蛇对剑', group: 'weapon', icon: 60187 },
  { id: 12, name: '弓', group: 'weapon', icon: 60105 },
  { id: 77, name: '火枪', group: 'weapon', icon: 60172 },
  { id: 87, name: '投掷武器', group: 'weapon', icon: 60182 },
  { id: 14, name: '咒杖', group: 'weapon', icon: 60108 },
  { id: 16, name: '魔导书', group: 'weapon', icon: 60109 },
  { id: 84, name: '刺剑', group: 'weapon', icon: 60176 },
  { id: 92, name: '画笔', group: 'weapon', icon: 60188 },
  { id: 15, name: '幻杖', group: 'weapon', icon: 60107 },
  { id: 85, name: '魔导书（学者专用）', group: 'weapon', icon: 60178 },
  { id: 78, name: '天球仪', group: 'weapon', icon: 60171 },
  { id: 89, name: '贤具', group: 'weapon', icon: 60184 },
  { id: 19, name: '刻木工具', group: 'weapon', icon: 60112 },
  { id: 20, name: '锻铁工具', group: 'weapon', icon: 60113 },
  { id: 21, name: '铸甲工具', group: 'weapon', icon: 60114 },
  { id: 22, name: '雕金工具', group: 'weapon', icon: 60115 },
  { id: 23, name: '制革工具', group: 'weapon', icon: 60116 },
  { id: 24, name: '裁衣工具', group: 'weapon', icon: 60117 },
  { id: 25, name: '炼金工具', group: 'weapon', icon: 60118 },
  { id: 26, name: '烹调工具', group: 'weapon', icon: 60119 },
  { id: 27, name: '采矿工具', group: 'weapon', icon: 60120 },
  { id: 28, name: '园艺工具', group: 'weapon', icon: 60121 },
  { id: 29, name: '捕鱼用具', group: 'weapon', icon: 60122 },
  { id: 30, name: '钓饵', group: 'weapon', icon: 60123 },

  // 防具 (Category = 2)
  { id: 17, name: '盾', group: 'armor', icon: 60110 },
  { id: 31, name: '头部防具', group: 'armor', icon: 60124 },
  { id: 33, name: '身体防具', group: 'armor', icon: 60126 },
  { id: 36, name: '手部防具', group: 'armor', icon: 60129 },
  { id: 35, name: '腿部防具', group: 'armor', icon: 60128 },
  { id: 37, name: '脚部防具', group: 'armor', icon: 60130 },
  { id: 40, name: '耳饰', group: 'armor', icon: 60133 },
  { id: 39, name: '项链', group: 'armor', icon: 60132 },
  { id: 41, name: '手镯', group: 'armor', icon: 60134 },
  { id: 42, name: '戒指', group: 'armor', icon: 60135 },

  // 物品 (Category = 3)
  { id: 43, name: '药品', group: 'item', icon: 60136 },
  { id: 44, name: '食材', group: 'item', icon: 60137 },
  { id: 45, name: '食品', group: 'item', icon: 60146 },
  { id: 46, name: '水产品', group: 'item', icon: 60138 },
  { id: 47, name: '石材', group: 'item', icon: 60139 },
  { id: 48, name: '金属', group: 'item', icon: 60140 },
  { id: 49, name: '木材', group: 'item', icon: 60141 },
  { id: 50, name: '布料', group: 'item', icon: 60142 },
  { id: 51, name: '皮革', group: 'item', icon: 60143 },
  { id: 52, name: '骨材', group: 'item', icon: 60144 },
  { id: 53, name: '炼金原料', group: 'item', icon: 60145 },
  { id: 54, name: '染料', group: 'item', icon: 60147 },
  { id: 55, name: '部件', group: 'item', icon: 60148 },
  { id: 57, name: '魔晶石', group: 'item', icon: 60150 },
  { id: 58, name: '水晶', group: 'item', icon: 60151 },
  { id: 59, name: '触媒', group: 'item', icon: 60152 },
  { id: 60, name: '杂货', group: 'item', icon: 60153 },
  { id: 74, name: '杂货（季节活动）', group: 'item', icon: 60154 },
  { id: 90, name: '杂货（学习/收录类）', group: 'item', icon: 60185 },
  { id: 75, name: '宠物', group: 'item', icon: 60155 },
  { id: 79, name: '飞空艇/潜水艇部件', group: 'item', icon: 60169 },
  { id: 80, name: '管弦乐琴关联物品', group: 'item', icon: 60173 },

  // 房屋 (Category = 4)
  { id: 65, name: '室外建材', group: 'housing', icon: 60160 },
  { id: 66, name: '室内建材', group: 'housing', icon: 60161 },
  { id: 67, name: '庭具', group: 'housing', icon: 60168 },
  { id: 56, name: '一般家具', group: 'housing', icon: 60164 },
  { id: 68, name: '椅子睡床', group: 'housing', icon: 60165 },
  { id: 69, name: '桌台', group: 'housing', icon: 60162 },
  { id: 70, name: '桌上', group: 'housing', icon: 60163 },
  { id: 71, name: '壁挂', group: 'housing', icon: 60166 },
  { id: 72, name: '地毯', group: 'housing', icon: 60167 },
  { id: 81, name: '栽培用品', group: 'housing', icon: 60174 },
  { id: 82, name: '绘画作品', group: 'housing', icon: 60175 },
]

/**
 * 市场分类图标 URL 列表：优先使用站点同源打包的 40×40 WebP（兼容国内根路径与国际站子路径），
 * 失败时退回 XIVAPI 高清 PNG。
 */
export function getMarketSubCategoryIconUrls(iconId: number): string[] {
  if (!iconId) return []
  const folder = Math.floor(iconId / 1000) * 1000
  const paddedFolder = String(folder).padStart(6, '0')
  const paddedFile = String(iconId).padStart(6, '0')
  return [
    `${baseUrl()}category-icons/${iconId}.webp`,
    `https://xivapi.com/i/${paddedFolder}/${paddedFile}_hr1.png`,
  ]
}

const SUBCATEGORY_BY_ID = new Map<number, MarketSubCategory>(
  MARKET_SUBCATEGORIES.map((cat) => [cat.id, cat]),
)

const SUBCATEGORIES_BY_GROUP: Record<MarketConcreteGroup, readonly MarketSubCategory[]> = {
  weapon: MARKET_SUBCATEGORIES.filter((c) => c.group === 'weapon'),
  armor: MARKET_SUBCATEGORIES.filter((c) => c.group === 'armor'),
  item: MARKET_SUBCATEGORIES.filter((c) => c.group === 'item'),
  housing: MARKET_SUBCATEGORIES.filter((c) => c.group === 'housing'),
}

/**
 * 仅保留交易板上实际存在的 3 档稀有度（圣物/紫与以太/粉在可交易物品中均为 0）。
 */
export const MARKET_RARITIES: readonly MarketRarityOption[] = [
  { value: 'all', label: '全部稀有度', shortLabel: '全部' },
  { value: '1', label: '普通（白）', shortLabel: '普通' },
  { value: '2', label: '精良（绿）', shortLabel: '精良' },
  { value: '3', label: '稀有（蓝）', shortLabel: '稀有' },
]

export const MARKET_SORT_OPTIONS: readonly MarketSortOption[] = [
  { value: 'default', label: '默认（最新/相关）' },
  { value: 'ilvl-desc', label: '装等 · 高到低' },
  { value: 'ilvl-asc', label: '装等 · 低到高' },
  { value: 'id-desc', label: '编号 · 新到旧' },
  { value: 'id-asc', label: '编号 · 旧到新' },
]

export const DEFAULT_MARKET_CATALOG_FILTER: MarketCatalogFilter = {
  query: '',
  group: 'all',
  category: null,
  rarity: 'all',
  ilvlMin: null,
  ilvlMax: null,
  hqOnly: false,
  craftableOnly: false,
  npcShopOnly: false,
  sort: 'default',
}

export function getMarketSubCategory(id: number | null | undefined): MarketSubCategory | undefined {
  if (id == null) return undefined
  return SUBCATEGORY_BY_ID.get(id)
}

export function getMarketGroupForCategory(id: number | null | undefined): MarketConcreteGroup | undefined {
  return getMarketSubCategory(id)?.group
}

export function getMarketGroupLabel(group: MarketCategoryGroup): string {
  return MARKET_CATEGORY_GROUPS.find((g) => g.id === group)?.label ?? '全部'
}

export function getSubCategoriesForGroup(group: MarketCategoryGroup): readonly MarketSubCategory[] {
  return group === 'all' ? MARKET_SUBCATEGORIES : SUBCATEGORIES_BY_GROUP[group]
}

/** 房屋类可交易物品 100% 为普通（白）品质，不展示稀有度筛选避免空筛。 */
export function groupSupportsRarity(group: MarketCategoryGroup): boolean {
  return group !== 'housing'
}

/** 仅武器与防具拥有装等（ilvl），物品/房屋大类下不展示装等筛选。 */
export function groupSupportsItemLevel(group: MarketCategoryGroup): boolean {
  return group === 'all' || group === 'weapon' || group === 'armor'
}

export function getRarityLabel(rarity: MarketRarity): string {
  return MARKET_RARITIES.find((r) => r.value === rarity)?.shortLabel ?? '全部'
}

export function getSortLabel(sort: MarketSortKey): string {
  return MARKET_SORT_OPTIONS.find((s) => s.value === sort)?.label ?? MARKET_SORT_OPTIONS[0].label
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).trim()
  if (!/^\d+$/.test(text)) return null
  const num = Number(text)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

function parseGroup(value: unknown): MarketCategoryGroup {
  if (value === 'weapon' || value === 'armor' || value === 'item' || value === 'housing') return value
  return 'all'
}

function parseRarity(value: unknown): MarketRarity {
  if (value === '1' || value === '2' || value === '3') return value
  return 'all'
}

function parseSort(value: unknown): MarketSortKey {
  if (value === 'ilvl-desc' || value === 'ilvl-asc' || value === 'id-desc' || value === 'id-asc') return value
  return 'default'
}

function parseFlag(value: unknown): boolean {
  return value === '1' || value === 'true'
}

export type RawSearchParams = Record<string, string | string[] | undefined>

function readParam(params: RawSearchParams | URLSearchParams, key: string): string | undefined {
  if (params instanceof URLSearchParams) return params.get(key) ?? undefined
  const value = params[key]
  return Array.isArray(value) ? value[0] : value
}

export function parseMarketCatalogParams(params: RawSearchParams | URLSearchParams): {
  filter: MarketCatalogFilter
  page: number
} {
  const query = readParam(params, 'q') ?? ''
  const rawCat = parsePositiveInt(readParam(params, 'cat'))
  const validCat = rawCat !== null && SUBCATEGORY_BY_ID.has(rawCat) ? rawCat : null
  const rawGroup = parseGroup(readParam(params, 'group'))
  const group: MarketCategoryGroup = validCat !== null
    ? (SUBCATEGORY_BY_ID.get(validCat)!.group)
    : rawGroup
  const rawRarity = parseRarity(readParam(params, 'rarity'))
  const rarity: MarketRarity = groupSupportsRarity(group) ? rawRarity : 'all'
  const ilvlMin = groupSupportsItemLevel(group) ? parsePositiveInt(readParam(params, 'ilvlMin')) : null
  const ilvlMax = groupSupportsItemLevel(group) ? parsePositiveInt(readParam(params, 'ilvlMax')) : null
  const hqOnly = parseFlag(readParam(params, 'hq'))
  const craftableOnly = parseFlag(readParam(params, 'craft'))
  const npcShopOnly = parseFlag(readParam(params, 'npc'))
  const sort = parseSort(readParam(params, 'sort'))
  const page = parsePositiveInt(readParam(params, 'page')) ?? 1

  return {
    filter: {
      query,
      group,
      category: validCat,
      rarity,
      ilvlMin,
      ilvlMax,
      hqOnly,
      craftableOnly,
      npcShopOnly,
      sort,
    },
    page,
  }
}

export function buildMarketCatalogParamsRecord(
  filter: MarketCatalogFilter,
  page = 1,
): Record<string, string | undefined> {
  const q = filter.query.trim()
  const cat = filter.category !== null && SUBCATEGORY_BY_ID.has(filter.category) ? filter.category : null
  const group = cat !== null ? SUBCATEGORY_BY_ID.get(cat)!.group : filter.group
  const rarity = groupSupportsRarity(group) ? filter.rarity : 'all'
  const ilvlMin = groupSupportsItemLevel(group) ? filter.ilvlMin : null
  const ilvlMax = groupSupportsItemLevel(group) ? filter.ilvlMax : null

  return {
    q: q || undefined,
    group: group !== 'all' ? group : undefined,
    cat: cat !== null ? String(cat) : undefined,
    rarity: rarity !== 'all' ? rarity : undefined,
    ilvlMin: ilvlMin !== null ? String(ilvlMin) : undefined,
    ilvlMax: ilvlMax !== null ? String(ilvlMax) : undefined,
    hq: filter.hqOnly ? '1' : undefined,
    craft: filter.craftableOnly ? '1' : undefined,
    npc: filter.npcShopOnly ? '1' : undefined,
    sort: filter.sort !== 'default' ? filter.sort : undefined,
    page: page > 1 ? String(page) : undefined,
  }
}

export function buildMarketCatalogUrlSearch(filter: MarketCatalogFilter, page = 1): string {
  const record = buildMarketCatalogParamsRecord(filter, page)
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) params.set(key, value)
  }
  return params.toString()
}

export function countActiveAdvancedFilters(filter: MarketCatalogFilter): number {
  let count = 0
  if (groupSupportsRarity(filter.group) && filter.rarity !== 'all') count++
  if (groupSupportsItemLevel(filter.group) && (filter.ilvlMin !== null || filter.ilvlMax !== null)) count++
  if (filter.hqOnly) count++
  if (filter.craftableOnly) count++
  if (filter.npcShopOnly) count++
  return count
}

export function hasAnyMarketFilter(filter: MarketCatalogFilter): boolean {
  return (
    filter.query.trim().length > 0 ||
    filter.group !== 'all' ||
    filter.category !== null ||
    countActiveAdvancedFilters(filter) > 0
  )
}

const DEFAULT_LOOKUP: MarketCatalogLookup = {
  getInfo: getItemInfo,
  hasRecipe: (id) => getItemRecipes(id).length > 0,
  hasNpcShop: (id) => getItemNpcShopPrice(id) !== null,
}

function matchRelevanceScore(itemId: number, nameLower: string, queryLower: string): number {
  if (!queryLower) return 0
  const idText = String(itemId)
  if (idText === queryLower) return 4
  if (nameLower === queryLower) return 3
  if (nameLower.startsWith(queryLower)) return 2
  if (idText.startsWith(queryLower)) return 2
  return 1
}

/**
 * 纯函数过滤并排序可交易物品列表。
 * 当 `lookup.hasCatalogMeta === false`（旧版不含 c/il/ra 的 market.json）时，
 * 依赖分类/装等/稀有度的条件会自动宽容降级而非误杀全部结果。
 */
export function filterMarketCatalogItems(
  marketableIds: readonly number[],
  filter: MarketCatalogFilter,
  lookup: MarketCatalogLookup = DEFAULT_LOOKUP,
): number[] {
  const q = filter.query.trim().toLowerCase()
  const useCatalogMeta = lookup.hasCatalogMeta !== false
  const effectiveRarity = useCatalogMeta && groupSupportsRarity(filter.group) && filter.rarity !== 'all'
    ? Number(filter.rarity)
    : null
  const useIlvl = useCatalogMeta && groupSupportsItemLevel(filter.group)
  const ilvlMin = useIlvl ? filter.ilvlMin : null
  const ilvlMax = useIlvl ? filter.ilvlMax : null
  const targetCategory = useCatalogMeta ? filter.category : null
  const targetGroup = useCatalogMeta && targetCategory === null && filter.group !== 'all' ? filter.group : null

  interface Candidate {
    id: number
    ilvl: number
    relevance: number
  }

  const matched: Candidate[] = []

  for (const id of marketableIds) {
    const info = lookup.getInfo(id)
    const nameLower = info?.name ? info.name.toLowerCase() : ''

    if (q) {
      const idMatch = String(id).includes(q)
      const nameMatch = nameLower.includes(q)
      if (!idMatch && !nameMatch) continue
    }

    if (targetCategory !== null) {
      if (info?.searchCategory !== targetCategory) continue
    } else if (targetGroup !== null) {
      const sub = info?.searchCategory ? SUBCATEGORY_BY_ID.get(info.searchCategory) : undefined
      if (!sub || sub.group !== targetGroup) continue
    }

    if (effectiveRarity !== null) {
      const itemRarity = info?.rarity ?? 1
      if (itemRarity !== effectiveRarity) continue
    }

    const ilvl = info?.itemLevel ?? 0
    if (ilvlMin !== null && (ilvl <= 0 || ilvl < ilvlMin)) continue
    if (ilvlMax !== null && (ilvl <= 0 || ilvl > ilvlMax)) continue

    if (filter.hqOnly && !info?.canBeHq) continue
    if (filter.craftableOnly && !lookup.hasRecipe(id)) continue
    if (filter.npcShopOnly && !lookup.hasNpcShop(id)) continue

    matched.push({
      id,
      ilvl,
      relevance: q ? matchRelevanceScore(id, nameLower, q) : 0,
    })
  }

  matched.sort((a, b) => {
    if (filter.sort === 'id-asc') return a.id - b.id
    if (filter.sort === 'id-desc') return b.id - a.id
    if (filter.sort === 'ilvl-desc') {
      if (a.ilvl > 0 && b.ilvl > 0) return b.ilvl - a.ilvl || b.id - a.id
      if (a.ilvl > 0) return -1
      if (b.ilvl > 0) return 1
      return b.id - a.id
    }
    if (filter.sort === 'ilvl-asc') {
      if (a.ilvl > 0 && b.ilvl > 0) return a.ilvl - b.ilvl || b.id - a.id
      if (a.ilvl > 0) return -1
      if (b.ilvl > 0) return 1
      return b.id - a.id
    }
    // default: relevance desc (when searching) -> ilvl desc (only among items with query) -> newest ID desc
    if (q) {
      return b.relevance - a.relevance || b.ilvl - a.ilvl || b.id - a.id
    }
    return b.id - a.id
  })

  return matched.map((c) => c.id)
}

export interface QuickSearchResult {
  matches: number[]
  total: number
}

/**
 * 首页快速搜索联想：纯本地匹配并按相关性 + 最新程度排序，仅返回前 `limit` 条和命中总数。
 */
export function searchQuickItems(
  marketableIds: readonly number[],
  query: string,
  limit = 8,
  getInfo: (itemId: number) => ItemInfo | null = getItemInfo,
): QuickSearchResult {
  const q = query.trim().toLowerCase()
  if (!q) return { matches: [], total: 0 }

  const all = filterMarketCatalogItems(
    marketableIds,
    { ...DEFAULT_MARKET_CATALOG_FILTER, query: q, sort: 'default' },
    {
      getInfo,
      hasRecipe: () => false,
      hasNpcShop: () => false,
      hasCatalogMeta: true,
    },
  )

  return {
    matches: all.slice(0, limit),
    total: all.length,
  }
}
