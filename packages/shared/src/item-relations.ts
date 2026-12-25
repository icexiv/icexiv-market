import { createSignal } from 'solid-js'
import type { AggregatedItemData } from './types'
import type { MarketQuality } from './item-report'

/**
 * 物品关联配方与来源契约及索引逻辑。
 *
 * 正式数据由 icexiv-db 从 canonical icexiv.sqlite 直接投影进 profiles/market.json
 * （每条物品附带可选 `r` 与 `s` 字段，保持与旧版 `{ name, icon, canBeHq? }` 双向兼容）。
 */

export const CRAFT_JOB_NAMES: readonly string[] = [
  '刻木匠',
  '锻铁匠',
  '铸甲匠',
  '雕金匠',
  '制革匠',
  '裁衣匠',
  '炼金术士',
  '烹调师',
]

/** FFXIV ClassJob.csv 能工巧匠职业图标 ID（62108..62115），与 CraftType 0..7 一一对应 */
export const CRAFT_JOB_ICON_IDS: readonly number[] = [
  62108,
  62109,
  62110,
  62111,
  62112,
  62113,
  62114,
  62115,
]

export function getCraftJobIconId(job: number): number {
  return CRAFT_JOB_ICON_IDS[job] ?? 0
}

export const GATHER_JOB_LABELS: Record<GatheringJob, string> = {
  min: '采矿',
  btn: '园艺',
  fsh: '捕鱼',
}

export const RETAINER_KIND_LABELS: Record<RetainerKind, string> = {
  combat: '战斗雇员',
  min: '采矿雇员',
  btn: '园艺雇员',
  fsh: '捕鱼雇员',
}

export type GatheringJob = 'min' | 'btn' | 'fsh'
export type RetainerKind = 'combat' | 'min' | 'btn' | 'fsh'

export type RecipeIngredient = readonly [itemId: number, quantity: number]

export interface CompactRecipe {
  id: number
  /** 0..7 对应 CRAFT_JOB_NAMES */
  job: number
  level: number
  stars?: number
  /** 单次产出数量（Amount{Result}） */
  yield: number
  ingredients: readonly RecipeIngredient[]
}

export interface ItemGilShopSource {
  price: number
  /** true 表示所有商店均存在前置条件（任务/声望/军衔/房屋等）；亦兼容具体分类标记 */
  restricted?: boolean | 'housing' | 'tribe' | 'quest'
}

export interface ItemExchangeSource {
  /** 归一化货币键，如 'gc-seal'、'fc-credits'、'item:26807'，供未来 /exchange 页路由定位 */
  currencyKey: string
  /** 货币物品 ID（用于展示货币名称与图标；非物品货币如部队战绩时省略） */
  currencyItemId?: number
  /** 备用货币短名（当 items.json 未加载、截图静态注入或归一化货币如「军票」「部队战绩」时展示） */
  currencyLabel?: string
  /** 可选货币图标 ID（截图等不加载完整 items.json 的场景下直接提供） */
  currencyIcon?: number
  cost: number
  receive?: number
}

export interface ItemGatheringSource {
  job: GatheringJob
  level: number
  limited?: boolean
}

export interface ItemRetainerSource {
  kind: RetainerKind
  level: number
}

export interface ItemExtraEntry {
  key: string
  count?: number
}

export interface ItemSources {
  gilShop?: ItemGilShopSource
  exchanges?: readonly ItemExchangeSource[]
  /** 可作为奖励获取该物品的任务数量（对应 DB #source-quest） */
  questCount?: number
  /** 采集点明细（截图/详细注入） */
  gathering?: readonly ItemGatheringSource[]
  /** 是否可通过采矿/园艺采集获取（对应 market.json `ga` / DB #source-gathering） */
  hasGathering?: boolean
  /** 是否可通过捕鱼获取（对应 market.json `fi` / DB #source-fishing） */
  hasFishing?: boolean
  /** 雇员探险明细（截图/详细注入） */
  retainer?: ItemRetainerSource
  /** 是否可通过雇员探险获取（对应 market.json `rt` / DB #source-retainer） */
  hasRetainer?: boolean
  /** 可通过理符获取（布尔标记 1 或理符数，对应 market.json `lv` / DB #source-leve） */
  leveCount?: number
  /** 是否可通过部队合建获取（对应 market.json `cc` / DB #source-company_craft） */
  hasCompanyCraft?: boolean
  /** 副本掉落（前向兼容预留，对应 DB #source-dungeon / #item-sources） */
  dungeonCount?: number
  /** 其他未来在 market.json `s` 中增量新增的来源类型 */
  extra?: readonly ItemExtraEntry[]
}

/** profiles/market.json 中单条配方的紧凑元组编码 */
export type RawMarketProfileRecipe =
  | readonly [id: number, job: number, level: number, yieldCount: number, ingredients: readonly RecipeIngredient[]]
  | readonly [id: number, job: number, level: number, yieldCount: number, ingredients: readonly RecipeIngredient[], stars: number]

/** profiles/market.json 中单条来源的紧凑编码（支持前向扩展未知来源键） */
export interface RawMarketProfileSource {
  /** 金币商店：纯数字为无限制最低价，[price, 1] 表示全部商店均有限制 */
  g?: number | readonly [price: number, restricted: number]
  /** 单货币兑换：[currencyIdOrKey, cost] 或 [currencyIdOrKey, cost, receive] */
  e?: readonly (readonly [currency: number | string, cost: number] | readonly [currency: number | string, cost: number, receive: number])[]
  /** 任务奖励数量 */
  q?: number
  /** 采集标记/数量 */
  ga?: number | boolean
  /** 捕鱼标记/数量 */
  fi?: number | boolean
  /** 雇员探险标记/数量 */
  rt?: number | boolean
  /** 理符标记/数量 */
  lv?: number | boolean
  /** 部队合建标记/数量 */
  cc?: number | boolean
  /** 副本掉落标记/数量（预留） */
  d?: number | boolean
  [key: string]: unknown
}

/** profiles/market.json 中可选的额外用途字典（如未来新增理符提交/任务提交等） */
export type RawMarketProfileUses = Record<string, unknown>

export interface MergedRecipeIngredient {
  itemId: number
  quantity: number
  isCrystal: boolean
  /** 多职业合并后仅部分职业需要的对应属性水晶 */
  optionalCrystal?: boolean
}

export interface MergedRecipeGroup {
  jobs: number[]
  level: number
  stars?: number
  yield: number
  ingredients: MergedRecipeIngredient[]
}

export interface RecipeProductUse {
  resultItemId: number
  quantity: number
  jobs: number[]
}

export interface RecipeIngredientSelection {
  enabled: boolean
  quality: MarketQuality
}

export interface RecipeCostSummary {
  total: number
  perUnit: number
  selectedCount: number
  missingCount: number
  ready: boolean
}

/**
 * 为单条配方生成默认勾选与品质状态：默认全选且按 NQ 计价。
 */
export function createDefaultRecipeSelections(
  recipe: Pick<CompactRecipe, 'ingredients'>,
): Map<number, RecipeIngredientSelection> {
  const map = new Map<number, RecipeIngredientSelection>()
  for (const [itemId] of recipe.ingredients) {
    map.set(itemId, { enabled: true, quality: 'nq' })
  }
  return map
}

/** 按当前已勾选素材与各自选择的 NQ/HQ 最低挂单价计算单层配方材料汇总价。 */
export function computeRecipeCost(
  recipe: Pick<CompactRecipe, 'yield' | 'ingredients'>,
  selections: ReadonlyMap<number, RecipeIngredientSelection>,
  prices: ReadonlyMap<number, AggregatedItemData> | undefined,
  canItemBeHqFn: (itemId: number) => boolean,
): RecipeCostSummary {
  if (prices === undefined) {
    return { total: 0, perUnit: 0, selectedCount: 0, missingCount: 0, ready: false }
  }
  let total = 0
  let selectedCount = 0
  let missingCount = 0
  for (const [itemId, quantity] of recipe.ingredients) {
    const sel = selections.get(itemId)
    if (sel && !sel.enabled) continue
    selectedCount++
    const quality: MarketQuality = sel?.quality === 'hq' && canItemBeHqFn(itemId) ? 'hq' : 'nq'
    const data = prices.get(itemId)
    const unitPrice = quality === 'hq' ? data?.hq.minListingPrice : data?.nq.minListingPrice
    if (unitPrice !== undefined && Number.isFinite(unitPrice) && unitPrice > 0) {
      total += unitPrice * quantity
    } else {
      missingCount++
    }
  }
  const yieldCount = Math.max(1, recipe.yield)
  return {
    total,
    perUnit: yieldCount > 1 ? Math.round(total / yieldCount) : total,
    selectedCount,
    missingCount,
    ready: true,
  }
}

/** FFXIV 碎晶(2-7)、水晶(8-13)、晶簇(14-19) */
export function isCrystalItem(itemId: number): boolean {
  return itemId >= 2 && itemId <= 19
}

export function getCraftJobName(job: number): string {
  return CRAFT_JOB_NAMES[job] ?? `职业 #${job}`
}

/**
 * 将「非水晶材料、数量与单次产出完全一致」的多条配方合并为一组展示。
 * 根据国服 Recipe.csv 全量统计，可交易多配方物品中 98%+ 仅水晶属性不同（如锻铁/铸甲），
 * 合并后可大幅减少重复行；真正材料不同的物品（如幻象棱晶）仍保持独立分组。
 */
export function mergeRecipesForDisplay(recipes: readonly CompactRecipe[]): MergedRecipeGroup[] {
  if (!recipes.length) return []

  const groups = new Map<string, {
    jobs: number[]
    level: number
    stars?: number
    yield: number
    nonCrystals: RecipeIngredient[]
    crystalSets: RecipeIngredient[][]
  }>()

  for (const recipe of recipes) {
    const nonCrystals: RecipeIngredient[] = []
    const crystals: RecipeIngredient[] = []
    for (const ing of recipe.ingredients) {
      if (isCrystalItem(ing[0])) crystals.push(ing)
      else nonCrystals.push(ing)
    }
    const sig = `${recipe.yield}|${[...nonCrystals].sort((a, b) => a[0] - b[0]).map(([id, qty]) => `${id}:${qty}`).join(',')}`
    const existing = groups.get(sig)
    if (!existing) {
      groups.set(sig, {
        jobs: [recipe.job],
        level: recipe.level,
        stars: recipe.stars,
        yield: recipe.yield,
        nonCrystals,
        crystalSets: [crystals],
      })
    } else {
      if (!existing.jobs.includes(recipe.job)) existing.jobs.push(recipe.job)
      existing.level = Math.min(existing.level, recipe.level)
      existing.crystalSets.push(crystals)
    }
  }

  return Array.from(groups.values()).map((group) => {
    const crystalMap = new Map<number, number>()
    for (const set of group.crystalSets) {
      for (const [id, qty] of set) {
        if (!crystalMap.has(id)) crystalMap.set(id, qty)
      }
    }
    const ingredients: MergedRecipeIngredient[] = [
      ...group.nonCrystals.map(([itemId, quantity]) => ({
        itemId,
        quantity,
        isCrystal: false,
      })),
      ...Array.from(crystalMap.entries()).map(([itemId, quantity]) => ({
        itemId,
        quantity,
        isCrystal: true,
        optionalCrystal:
          group.crystalSets.length > 1 &&
          group.crystalSets.some((set) => !set.some(([cid]) => cid === itemId)),
      })),
    ]
    return {
      jobs: group.jobs,
      level: group.level,
      stars: group.stars,
      yield: group.yield,
      ingredients,
    }
  })
}

export interface ItemRelationsIndex {
  recipesByResult: Map<number, readonly CompactRecipe[]>
  usesByIngredient: Map<number, readonly RecipeProductUse[]>
  sourcesByItem: Map<number, ItemSources>
}

function buildUsesIndex(
  recipesByResult: ReadonlyMap<number, readonly CompactRecipe[]>,
): Map<number, readonly RecipeProductUse[]> {
  const usesMap = new Map<number, Map<number, { quantity: number; jobs: number[] }>>()

  for (const [resultId, list] of recipesByResult) {
    for (const recipe of list) {
      for (const [ingId, qty] of recipe.ingredients) {
        if (ingId <= 0 || qty <= 0) continue
        let products = usesMap.get(ingId)
        if (!products) {
          products = new Map()
          usesMap.set(ingId, products)
        }
        const entry = products.get(resultId)
        if (!entry) {
          products.set(resultId, { quantity: qty, jobs: [recipe.job] })
        } else {
          if (!entry.jobs.includes(recipe.job)) entry.jobs.push(recipe.job)
          if (qty < entry.quantity) entry.quantity = qty
        }
      }
    }
  }

  const usesByIngredient = new Map<number, readonly RecipeProductUse[]>()
  for (const [ingId, products] of usesMap) {
    usesByIngredient.set(
      ingId,
      Array.from(products.entries())
        .map(([resultItemId, info]) => ({
          resultItemId,
          quantity: info.quantity,
          jobs: info.jobs,
        }))
        .sort((a, b) => b.resultItemId - a.resultItemId),
    )
  }
  return usesByIngredient
}

export function buildItemRelationsIndex(
  recipes: Record<string, readonly CompactRecipe[]>,
  sources: Record<string, ItemSources>,
): ItemRelationsIndex {
  const recipesByResult = new Map<number, readonly CompactRecipe[]>()
  for (const [key, list] of Object.entries(recipes)) {
    const resultId = Number(key)
    if (!Number.isSafeInteger(resultId) || resultId <= 0 || !list.length) continue
    recipesByResult.set(resultId, list)
  }

  const sourcesByItem = new Map<number, ItemSources>()
  for (const [key, value] of Object.entries(sources)) {
    const itemId = Number(key)
    if (Number.isSafeInteger(itemId) && itemId > 0 && value) {
      sourcesByItem.set(itemId, value)
    }
  }

  return {
    recipesByResult,
    usesByIngredient: buildUsesIndex(recipesByResult),
    sourcesByItem,
  }
}

function decodeExchangeTuple(
  raw: readonly [number | string, number] | readonly [number | string, number, number],
): ItemExchangeSource | null {
  if (!Array.isArray(raw) || raw.length < 2) return null
  const [currency, rawCost, rawReceive] = raw
  const cost = Number(rawCost)
  if (!Number.isFinite(cost) || cost <= 0) return null
  const receive = rawReceive !== undefined && Number(rawReceive) > 1 ? Number(rawReceive) : undefined

  if (currency === 'gc_seal') {
    return {
      currencyKey: 'gc-seal',
      currencyItemId: 20,
      currencyLabel: '军票',
      cost,
      ...(receive ? { receive } : {}),
    }
  }
  if (currency === 'fc_credits') {
    return {
      currencyKey: 'fc-credits',
      currencyLabel: '部队战绩',
      cost,
      ...(receive ? { receive } : {}),
    }
  }
  if (typeof currency === 'number' && Number.isSafeInteger(currency) && currency > 0) {
    return {
      currencyKey: `item:${currency}`,
      currencyItemId: currency,
      cost,
      ...(receive ? { receive } : {}),
    }
  }
  if (typeof currency === 'string' && currency.trim()) {
    return {
      currencyKey: currency,
      currencyLabel: currency,
      cost,
      ...(receive ? { receive } : {}),
    }
  }
  return null
}

function decodeFlagOrCount(raw: unknown): number | undefined {
  if (raw === true) return 1
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw
  if (Array.isArray(raw) && raw.length > 0) return raw.length
  return undefined
}

const KNOWN_RAW_SOURCE_KEYS = new Set(['g', 'e', 'q', 'ga', 'fi', 'rt', 'lv', 'cc', 'd'])

/**
 * 将单条 profiles/market.json `r` 元组（或已解码的 CompactRecipe 对象）解码为 CompactRecipe。
 * 无效条目返回 null。
 */
export function decodeRawMarketProfileRecipe(
  raw: RawMarketProfileRecipe | CompactRecipe | unknown,
): CompactRecipe | null {
  if (Array.isArray(raw)) {
    if (raw.length < 5) return null
    const [id, job, level, yieldCount, rawIngs, stars] = raw
    if (!Number.isSafeInteger(id) || id <= 0 || !Array.isArray(rawIngs)) return null
    const ingredients: RecipeIngredient[] = []
    for (const pair of rawIngs) {
      if (Array.isArray(pair) && pair.length >= 2 && Number(pair[0]) > 0 && Number(pair[1]) > 0) {
        ingredients.push([Number(pair[0]), Number(pair[1])])
      }
    }
    return {
      id: Number(id),
      job: Number(job),
      level: Number(level) || 0,
      ...(stars && Number(stars) > 0 ? { stars: Number(stars) } : {}),
      yield: Math.max(1, Number(yieldCount) || 1),
      ingredients,
    }
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Partial<CompactRecipe>
    if (!Number.isSafeInteger(obj.id) || (obj.id ?? 0) <= 0 || !Array.isArray(obj.ingredients)) return null
    const ingredients: RecipeIngredient[] = []
    for (const pair of obj.ingredients) {
      if (Array.isArray(pair) && pair.length >= 2 && Number(pair[0]) > 0 && Number(pair[1]) > 0) {
        ingredients.push([Number(pair[0]), Number(pair[1])])
      }
    }
    return {
      id: Number(obj.id),
      job: Number(obj.job ?? 0),
      level: Number(obj.level ?? 0) || 0,
      ...(obj.stars && Number(obj.stars) > 0 ? { stars: Number(obj.stars) } : {}),
      yield: Math.max(1, Number(obj.yield ?? 1) || 1),
      ingredients,
    }
  }
  return null
}

/** 批量解码 profiles/market.json `r` 配方列表（兼容元组与已解码对象）。 */
export function decodeRawMarketProfileRecipes(
  rawList: readonly (RawMarketProfileRecipe | CompactRecipe)[] | undefined,
): CompactRecipe[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return []
  const decoded: CompactRecipe[] = []
  for (const raw of rawList) {
    const recipe = decodeRawMarketProfileRecipe(raw)
    if (recipe) decoded.push(recipe)
  }
  return decoded
}

/**
 * 从扩展版 profiles/market.json 解码配方、来源与额外用途映射。
 * 兼容旧版 payload（无 `r`/`s`/`u` 字段时返回 `hasData: false`），并前向兼容未来增量来源/用途键。
 */
export function decodeMarketProfileRelations(
  payload: Record<string, { r?: readonly RawMarketProfileRecipe[]; s?: RawMarketProfileSource; u?: RawMarketProfileUses }>,
): {
  recipesByResult: Map<number, readonly CompactRecipe[]>
  sourcesByItem: Map<number, ItemSources>
  extraUsesByItem: Map<number, readonly ItemExtraEntry[]>
  hasData: boolean
} {
  const recipesByResult = new Map<number, readonly CompactRecipe[]>()
  const sourcesByItem = new Map<number, ItemSources>()
  const extraUsesByItem = new Map<number, readonly ItemExtraEntry[]>()
  let hasData = false

  for (const [idStr, entry] of Object.entries(payload)) {
    const itemId = Number(idStr)
    if (!Number.isSafeInteger(itemId) || itemId <= 0 || !entry) continue

    if (Array.isArray(entry.r) && entry.r.length > 0) {
      hasData = true
      const decoded = decodeRawMarketProfileRecipes(entry.r)
      if (decoded.length > 0) recipesByResult.set(itemId, decoded)
    }

    if (entry.s && typeof entry.s === 'object') {
      hasData = true
      const rawSrc = entry.s
      const decodedSrc: ItemSources = {}

      if (typeof rawSrc.g === 'number' && Number.isFinite(rawSrc.g) && rawSrc.g > 0) {
        decodedSrc.gilShop = { price: rawSrc.g }
      } else if (Array.isArray(rawSrc.g) && Number(rawSrc.g[0]) > 0) {
        decodedSrc.gilShop = { price: Number(rawSrc.g[0]), restricted: Boolean(rawSrc.g[1]) || undefined }
      }

      if (Array.isArray(rawSrc.e) && rawSrc.e.length > 0) {
        const exchanges: ItemExchangeSource[] = []
        for (const rawEx of rawSrc.e) {
          const ex = decodeExchangeTuple(rawEx)
          if (ex) exchanges.push(ex)
        }
        if (exchanges.length > 0) decodedSrc.exchanges = exchanges
      }

      const questCount = decodeFlagOrCount(rawSrc.q)
      if (questCount !== undefined) decodedSrc.questCount = questCount
      if (decodeFlagOrCount(rawSrc.ga) !== undefined) decodedSrc.hasGathering = true
      if (decodeFlagOrCount(rawSrc.fi) !== undefined) decodedSrc.hasFishing = true
      if (decodeFlagOrCount(rawSrc.rt) !== undefined) decodedSrc.hasRetainer = true
      const leveCount = decodeFlagOrCount(rawSrc.lv)
      if (leveCount !== undefined) decodedSrc.leveCount = leveCount
      if (decodeFlagOrCount(rawSrc.cc) !== undefined) decodedSrc.hasCompanyCraft = true
      const dungeonCount = decodeFlagOrCount(rawSrc.d)
      if (dungeonCount !== undefined) decodedSrc.dungeonCount = dungeonCount

      const extraSources: ItemExtraEntry[] = []
      for (const [k, rawVal] of Object.entries(rawSrc)) {
        if (KNOWN_RAW_SOURCE_KEYS.has(k)) continue
        const cnt = decodeFlagOrCount(rawVal)
        if (cnt !== undefined) {
          extraSources.push(cnt > 1 ? { key: k, count: cnt } : { key: k })
        }
      }
      if (extraSources.length > 0) decodedSrc.extra = extraSources

      if (
        decodedSrc.gilShop ||
        decodedSrc.exchanges ||
        decodedSrc.questCount ||
        decodedSrc.hasGathering ||
        decodedSrc.hasFishing ||
        decodedSrc.hasRetainer ||
        decodedSrc.leveCount ||
        decodedSrc.hasCompanyCraft ||
        decodedSrc.dungeonCount ||
        decodedSrc.extra
      ) {
        sourcesByItem.set(itemId, decodedSrc)
      }
    }

    if (entry.u && typeof entry.u === 'object') {
      hasData = true
      const extras: ItemExtraEntry[] = []
      for (const [k, rawVal] of Object.entries(entry.u)) {
        const cnt = decodeFlagOrCount(rawVal)
        if (cnt !== undefined) {
          extras.push(cnt > 1 ? { key: k, count: cnt } : { key: k })
        }
      }
      if (extras.length > 0) extraUsesByItem.set(itemId, extras)
    }
  }

  return { recipesByResult, sourcesByItem, extraUsesByItem, hasData }
}

let activeRecipesByResult: Map<number, readonly CompactRecipe[]> = new Map()
let activeSourcesByItem: Map<number, ItemSources> = new Map()
let activeExtraUsesByItem: Map<number, readonly ItemExtraEntry[]> = new Map()
let activeUsesByIngredient: Map<number, readonly RecipeProductUse[]> | null = null
const [relationsRevision, setRelationsRevision] = createSignal(0)

function getActiveUsesIndex(): Map<number, readonly RecipeProductUse[]> {
  if (!activeUsesByIngredient) {
    activeUsesByIngredient = buildUsesIndex(activeRecipesByResult)
  }
  return activeUsesByIngredient
}

/** 替换底层关联数据源（支持对象字典传入，便于测试） */
export function setItemRelationsData(
  recipes: Record<string, readonly CompactRecipe[]>,
  sources: Record<string, ItemSources>,
  extraUses: Record<string, readonly ItemExtraEntry[]> = {},
): void {
  const index = buildItemRelationsIndex(recipes, sources)
  activeRecipesByResult = index.recipesByResult
  activeSourcesByItem = index.sourcesByItem
  activeExtraUsesByItem = new Map(
    Object.entries(extraUses)
      .map(([k, v]) => [Number(k), v] as const)
      .filter(([id, v]) => Number.isSafeInteger(id) && id > 0 && v.length > 0),
  )
  activeUsesByIngredient = index.usesByIngredient
  setRelationsRevision((v) => v + 1)
}

/** 直接从已解码的 Map 注入关联数据（反向索引按需懒构建，避免阻塞首屏启动） */
export function setItemRelationsMaps(
  recipesByResult: Map<number, readonly CompactRecipe[]>,
  sourcesByItem: Map<number, ItemSources>,
  extraUsesByItem: Map<number, readonly ItemExtraEntry[]> = new Map(),
): void {
  activeRecipesByResult = recipesByResult
  activeSourcesByItem = sourcesByItem
  activeExtraUsesByItem = extraUsesByItem
  activeUsesByIngredient = null
  setRelationsRevision((v) => v + 1)
}

export function getItemRecipes(itemId: number): readonly CompactRecipe[] {
  relationsRevision()
  return activeRecipesByResult.get(itemId) ?? []
}

export function getItemProductUses(itemId: number): readonly RecipeProductUse[] {
  relationsRevision()
  return getActiveUsesIndex().get(itemId) ?? []
}

export function getItemExtraUses(itemId: number): readonly ItemExtraEntry[] {
  relationsRevision()
  return activeExtraUsesByItem.get(itemId) ?? []
}

export function getItemSources(itemId: number): ItemSources | null {
  relationsRevision()
  return activeSourcesByItem.get(itemId) ?? null
}

export function getItemNpcShopPrice(itemId: number): number | null {
  relationsRevision()
  const price = activeSourcesByItem.get(itemId)?.gilShop?.price
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
}
