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
  equipLevelMin: number | null
  equipLevelMax: number | null
  ilvlMin: number | null
  ilvlMax: number | null
  job: number | null
  hqOnly: boolean
  craftableOnly: boolean
  npcShopOnly: boolean
  sort: MarketSortKey
}

export interface MarketGroupFilterCapabilities {
  equipLevel: boolean
  ilvl: boolean
  job: boolean
  hq: boolean
  rarity: boolean
  craftable: boolean
  npc: boolean
}

export interface MarketJobOption {
  id: number
  name: string
  abbr: string
  role: string
}

export interface MarketJobRoleGroup {
  role: string
  jobs: readonly MarketJobOption[]
}

export interface MarketCatalogLookup {
  getInfo: (itemId: number) => ItemInfo | null
  hasRecipe: (itemId: number) => boolean
  hasNpcShop: (itemId: number) => boolean
  hasCatalogMeta?: boolean
  hasEquipMeta?: boolean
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
  equipLevelMin: null,
  equipLevelMax: null,
  ilvlMin: null,
  ilvlMax: null,
  job: null,
  hqOnly: false,
  craftableOnly: false,
  npcShopOnly: false,
  sort: 'default',
}

/**
 * 面向防具职业下拉选择器的职能分组列表（34 个特职与生产/采集职业，不含 2.0 基础职业以防重复刷屏）。
 * 来源：icexiv-db `ClassJob.csv` + `ClassJobCategory.csv`。
 */
export const MARKET_JOB_ROLE_GROUPS: readonly MarketJobRoleGroup[] = [
  {
    role: '防护',
    jobs: [
      { id: 19, name: '骑士', abbr: 'PLD', role: '防护' },
      { id: 21, name: '战士', abbr: 'WAR', role: '防护' },
      { id: 32, name: '暗黑骑士', abbr: 'DRK', role: '防护' },
      { id: 37, name: '绝枪战士', abbr: 'GNB', role: '防护' },
    ],
  },
  {
    role: '治疗',
    jobs: [
      { id: 24, name: '白魔法师', abbr: 'WHM', role: '治疗' },
      { id: 28, name: '学者', abbr: 'SCH', role: '治疗' },
      { id: 33, name: '占星术士', abbr: 'AST', role: '治疗' },
      { id: 40, name: '贤者', abbr: 'SGE', role: '治疗' },
    ],
  },
  {
    role: '近战',
    jobs: [
      { id: 20, name: '武僧', abbr: 'MNK', role: '近战' },
      { id: 22, name: '龙骑士', abbr: 'DRG', role: '近战' },
      { id: 30, name: '忍者', abbr: 'NIN', role: '近战' },
      { id: 34, name: '武士', abbr: 'SAM', role: '近战' },
      { id: 39, name: '钐镰客', abbr: 'RPR', role: '近战' },
      { id: 41, name: '蝰蛇剑士', abbr: 'VPR', role: '近战' },
      { id: 43, name: '驯兽师', abbr: 'BST', role: '近战' },
    ],
  },
  {
    role: '远敏',
    jobs: [
      { id: 23, name: '吟游诗人', abbr: 'BRD', role: '远敏' },
      { id: 31, name: '机工士', abbr: 'MCH', role: '远敏' },
      { id: 38, name: '舞者', abbr: 'DNC', role: '远敏' },
    ],
  },
  {
    role: '法系',
    jobs: [
      { id: 25, name: '黑魔法师', abbr: 'BLM', role: '法系' },
      { id: 27, name: '召唤师', abbr: 'SMN', role: '法系' },
      { id: 35, name: '赤魔法师', abbr: 'RDM', role: '法系' },
      { id: 42, name: '绘灵法师', abbr: 'PCT', role: '法系' },
      { id: 36, name: '青魔法师', abbr: 'BLU', role: '法系' },
    ],
  },
  {
    role: '能工巧匠',
    jobs: [
      { id: 8, name: '刻木匠', abbr: 'CRP', role: '能工巧匠' },
      { id: 9, name: '锻铁匠', abbr: 'BSM', role: '能工巧匠' },
      { id: 10, name: '铸甲匠', abbr: 'ARM', role: '能工巧匠' },
      { id: 11, name: '雕金匠', abbr: 'GSM', role: '能工巧匠' },
      { id: 12, name: '制革匠', abbr: 'LTW', role: '能工巧匠' },
      { id: 13, name: '裁衣匠', abbr: 'WVR', role: '能工巧匠' },
      { id: 14, name: '炼金术士', abbr: 'ALC', role: '能工巧匠' },
      { id: 15, name: '烹调师', abbr: 'CUL', role: '能工巧匠' },
    ],
  },
  {
    role: '大地使者',
    jobs: [
      { id: 16, name: '采矿工', abbr: 'MIN', role: '大地使者' },
      { id: 17, name: '园艺工', abbr: 'BTN', role: '大地使者' },
      { id: 18, name: '捕鱼人', abbr: 'FSH', role: '大地使者' },
    ],
  },
]

const MARKET_JOBS_BY_ID = new Map<number, MarketJobOption>(
  MARKET_JOB_ROLE_GROUPS.flatMap((g) => g.jobs.map((j) => [j.id, j] as const)),
)

/**
 * 可交易装备涉及的 53 个 ClassJobCategory ID → 可装备该类的职业 ID 集合。
 */
const CLASS_JOB_CATEGORY_RAW: Readonly<Record<number, readonly number[]>> = {
  1: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43],
  9: [8],
  10: [9],
  11: [10],
  12: [11],
  13: [12],
  14: [13],
  15: [14],
  16: [15],
  17: [16],
  18: [17],
  19: [18],
  29: [28],
  30: [1, 2, 3, 4, 5, 19, 20, 21, 22, 23, 29, 30, 31, 32, 34, 37, 38, 39, 41, 43],
  31: [6, 7, 24, 25, 26, 27, 28, 33, 35, 36, 40, 42],
  32: [16, 17, 18],
  33: [8, 9, 10, 11, 12, 13, 14, 15],
  34: [1, 2, 3, 4, 5, 6, 7, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43],
  38: [1, 19],
  41: [2, 20],
  44: [3, 21],
  47: [4, 22],
  50: [5, 23],
  53: [6, 24],
  55: [7, 25],
  56: [1, 6, 7, 19, 24, 25, 43],
  57: [1, 7, 19, 25, 43],
  58: [1, 6, 19, 24, 43],
  59: [1, 3, 19, 21, 32, 37],
  60: [1, 3, 4, 19, 21, 22, 32, 37, 39],
  63: [7, 25, 26, 27, 35, 36, 42],
  64: [6, 24, 28, 33, 40],
  65: [2, 20, 34, 43],
  66: [5, 23, 31, 38],
  68: [26, 27, 28],
  69: [26, 27],
  76: [4, 22, 39],
  84: [2, 4, 20, 22, 34, 39, 43],
  93: [29, 30],
  96: [31],
  98: [32],
  99: [33],
  102: [2, 20, 29, 30, 34, 41, 43],
  103: [29, 30, 41],
  105: [5, 23, 29, 30, 31, 38, 41],
  111: [34],
  112: [35],
  149: [37],
  150: [38],
  180: [39],
  181: [40],
  196: [41],
  197: [42],
}

export const CLASS_JOB_CATEGORY_JOBS: ReadonlyMap<number, ReadonlySet<number>> = new Map(
  Object.entries(CLASS_JOB_CATEGORY_RAW).map(([id, jobs]) => [Number(id), new Set(jobs)]),
)

export function getMarketJobOption(jobId: number | null | undefined): MarketJobOption | undefined {
  if (jobId == null) return undefined
  return MARKET_JOBS_BY_ID.get(jobId)
}

export function getMarketJobLabel(jobId: number | null | undefined): string {
  return getMarketJobOption(jobId)?.name ?? '全部职业'
}

export function jobMatchesClassJobCategory(jobCategory: number | undefined, jobId: number): boolean {
  if (!jobCategory) return false
  return CLASS_JOB_CATEGORY_JOBS.get(jobCategory)?.has(jobId) ?? false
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

/**
 * 大类筛选能力矩阵：决定各市场大类支持哪些筛选维度，并在切换大类时自动清除不适用条件。
 */
export function getGroupFilterCapabilities(group: MarketCategoryGroup): MarketGroupFilterCapabilities {
  switch (group) {
    case 'all':
      return { equipLevel: true, ilvl: true, job: false, hq: true, rarity: true, craftable: true, npc: true }
    case 'weapon':
      return { equipLevel: true, ilvl: true, job: false, hq: true, rarity: true, craftable: true, npc: true }
    case 'armor':
      return { equipLevel: true, ilvl: true, job: true, hq: true, rarity: true, craftable: true, npc: true }
    case 'item':
      return { equipLevel: false, ilvl: true, job: false, hq: true, rarity: true, craftable: true, npc: true }
    case 'housing':
      return { equipLevel: false, ilvl: false, job: false, hq: false, rarity: true, craftable: true, npc: true }
  }
}

export function groupSupportsRarity(group: MarketCategoryGroup): boolean {
  return getGroupFilterCapabilities(group).rarity
}

export function groupSupportsItemLevel(group: MarketCategoryGroup): boolean {
  return getGroupFilterCapabilities(group).ilvl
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

function parseEquipLevel(value: unknown): number | null {
  const num = parsePositiveInt(value)
  if (num === null) return null
  return Math.min(100, Math.max(1, num))
}

function parseJobId(value: unknown): number | null {
  const num = parsePositiveInt(value)
  return num !== null && MARKET_JOBS_BY_ID.has(num) ? num : null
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

/**
 * 根据目标大类的能力矩阵清洗筛选状态，杜绝跨组切换后残留不适用条件（防幽灵筛选）。
 */
export function sanitizeMarketCatalogFilter(filter: MarketCatalogFilter): MarketCatalogFilter {
  const validCat = filter.category !== null && SUBCATEGORY_BY_ID.has(filter.category) ? filter.category : null
  const group: MarketCategoryGroup = validCat !== null ? SUBCATEGORY_BY_ID.get(validCat)!.group : filter.group
  const caps = getGroupFilterCapabilities(group)
  const sort: MarketSortKey =
    !caps.ilvl && (filter.sort === 'ilvl-desc' || filter.sort === 'ilvl-asc')
      ? 'default'
      : filter.sort

  return {
    query: filter.query,
    group,
    category: validCat,
    rarity: caps.rarity ? filter.rarity : 'all',
    equipLevelMin: caps.equipLevel ? parseEquipLevel(filter.equipLevelMin) : null,
    equipLevelMax: caps.equipLevel ? parseEquipLevel(filter.equipLevelMax) : null,
    ilvlMin: caps.ilvl ? parsePositiveInt(filter.ilvlMin) : null,
    ilvlMax: caps.ilvl ? parsePositiveInt(filter.ilvlMax) : null,
    job: caps.job ? parseJobId(filter.job) : null,
    hqOnly: caps.hq ? filter.hqOnly : false,
    craftableOnly: caps.craftable ? filter.craftableOnly : false,
    npcShopOnly: caps.npc ? filter.npcShopOnly : false,
    sort,
  }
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
    ? SUBCATEGORY_BY_ID.get(validCat)!.group
    : rawGroup
  const page = parsePositiveInt(readParam(params, 'page')) ?? 1

  const filter = sanitizeMarketCatalogFilter({
    query,
    group,
    category: validCat,
    rarity: parseRarity(readParam(params, 'rarity')),
    equipLevelMin: parseEquipLevel(readParam(params, 'elMin')),
    equipLevelMax: parseEquipLevel(readParam(params, 'elMax')),
    ilvlMin: parsePositiveInt(readParam(params, 'ilvlMin')),
    ilvlMax: parsePositiveInt(readParam(params, 'ilvlMax')),
    job: parseJobId(readParam(params, 'job')),
    hqOnly: parseFlag(readParam(params, 'hq')),
    craftableOnly: parseFlag(readParam(params, 'craft')),
    npcShopOnly: parseFlag(readParam(params, 'npc')),
    sort: parseSort(readParam(params, 'sort')),
  })

  return { filter, page }
}

export function buildMarketCatalogParamsRecord(
  filter: MarketCatalogFilter,
  page = 1,
): Record<string, string | undefined> {
  const clean = sanitizeMarketCatalogFilter(filter)
  const q = clean.query.trim()

  return {
    q: q || undefined,
    group: clean.group !== 'all' ? clean.group : undefined,
    cat: clean.category !== null ? String(clean.category) : undefined,
    rarity: clean.rarity !== 'all' ? clean.rarity : undefined,
    elMin: clean.equipLevelMin !== null ? String(clean.equipLevelMin) : undefined,
    elMax: clean.equipLevelMax !== null ? String(clean.equipLevelMax) : undefined,
    ilvlMin: clean.ilvlMin !== null ? String(clean.ilvlMin) : undefined,
    ilvlMax: clean.ilvlMax !== null ? String(clean.ilvlMax) : undefined,
    job: clean.job !== null ? String(clean.job) : undefined,
    hq: clean.hqOnly ? '1' : undefined,
    craft: clean.craftableOnly ? '1' : undefined,
    npc: clean.npcShopOnly ? '1' : undefined,
    sort: clean.sort !== 'default' ? clean.sort : undefined,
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
  const caps = getGroupFilterCapabilities(filter.group)
  let count = 0
  if (caps.rarity && filter.rarity !== 'all') count++
  if (caps.equipLevel && (filter.equipLevelMin !== null || filter.equipLevelMax !== null)) count++
  if (caps.ilvl && (filter.ilvlMin !== null || filter.ilvlMax !== null)) count++
  if (caps.job && filter.job !== null) count++
  if (caps.hq && filter.hqOnly) count++
  if (caps.craftable && filter.craftableOnly) count++
  if (caps.npc && filter.npcShopOnly) count++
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
 * 当 `lookup.hasCatalogMeta === false`（旧版不含 c/il/ra）或 `lookup.hasEquipMeta === false`（旧版不含 el/jc）时，
 * 对应维度的过滤会自动宽容降级而非误杀全部结果。
 */
export function filterMarketCatalogItems(
  marketableIds: readonly number[],
  filter: MarketCatalogFilter,
  lookup: MarketCatalogLookup = DEFAULT_LOOKUP,
): number[] {
  const q = filter.query.trim().toLowerCase()
  const useCatalogMeta = lookup.hasCatalogMeta !== false
  const useEquipMeta = useCatalogMeta && lookup.hasEquipMeta !== false
  const caps = getGroupFilterCapabilities(filter.group)

  const effectiveRarity = useCatalogMeta && caps.rarity && filter.rarity !== 'all'
    ? Number(filter.rarity)
    : null
  const elMin = useEquipMeta && caps.equipLevel ? filter.equipLevelMin : null
  const elMax = useEquipMeta && caps.equipLevel ? filter.equipLevelMax : null
  const ilvlMin = useCatalogMeta && caps.ilvl ? filter.ilvlMin : null
  const ilvlMax = useCatalogMeta && caps.ilvl ? filter.ilvlMax : null
  const targetJob = useEquipMeta && caps.job ? filter.job : null
  const effectiveHqOnly = caps.hq && filter.hqOnly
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

    const equipLevel = info?.equipLevel ?? 0
    if (elMin !== null && (equipLevel <= 0 || equipLevel < elMin)) continue
    if (elMax !== null && (equipLevel <= 0 || equipLevel > elMax)) continue

    const ilvl = info?.itemLevel ?? 0
    if (ilvlMin !== null && (ilvl <= 0 || ilvl < ilvlMin)) continue
    if (ilvlMax !== null && (ilvl <= 0 || ilvl > ilvlMax)) continue

    if (targetJob !== null && !jobMatchesClassJobCategory(info?.jobCategory, targetJob)) continue

    if (effectiveHqOnly && !info?.canBeHq) continue
    if (caps.craftable && filter.craftableOnly && !lookup.hasRecipe(id)) continue
    if (caps.npc && filter.npcShopOnly && !lookup.hasNpcShop(id)) continue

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
