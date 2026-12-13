import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  buildMarketCatalogUrlSearch,
  CLASS_JOB_CATEGORY_JOBS,
  countActiveAdvancedFilters,
  DEFAULT_MARKET_CATALOG_FILTER,
  filterMarketCatalogItems,
  getGroupFilterCapabilities,
  getMarketGroupForCategory,
  getMarketJobLabel,
  getMarketSubCategoryIconUrls,
  getSubCategoriesForGroup,
  groupSupportsItemLevel,
  groupSupportsRarity,
  jobMatchesClassJobCategory,
  MARKET_JOB_ROLE_GROUPS,
  MARKET_SUBCATEGORIES,
  parseMarketCatalogParams,
  sanitizeMarketCatalogFilter,
  searchQuickItems,
  type ItemInfo,
  type MarketCatalogLookup,
} from '../packages/shared/src/index'

const ITEMS: Record<number, ItemInfo> = {
  2: { name: '火之碎晶', icon: 20001, canBeHq: false, searchCategory: 58 },
  1666: { name: '巨胆长剑', icon: 30448, canBeHq: true, searchCategory: 10, itemLevel: 70, equipLevel: 50, jobCategory: 38, rarity: 2 },
  8355: { name: '狱火神刀', icon: 30437, canBeHq: true, searchCategory: 10, itemLevel: 95, equipLevel: 50, jobCategory: 38, rarity: 3 },
  42870: { name: '旧日王国宽刃剑', icon: 30683, canBeHq: true, searchCategory: 10, itemLevel: 710, equipLevel: 100, jobCategory: 38, rarity: 2 },
  42903: { name: '旧日王国强袭上衣', icon: 40001, canBeHq: true, searchCategory: 33, itemLevel: 710, equipLevel: 100, jobCategory: 59, rarity: 2 },
  42910: { name: '旧日王国治愈长袍', icon: 40002, canBeHq: true, searchCategory: 33, itemLevel: 710, equipLevel: 100, jobCategory: 64, rarity: 2 },
  42911: { name: '休闲卫衣', icon: 40003, canBeHq: false, searchCategory: 33, itemLevel: 1, equipLevel: 1, jobCategory: 1, rarity: 1 },
  49249: { name: '宫廷爱人之剑', icon: 30703, canBeHq: true, searchCategory: 10, itemLevel: 770, equipLevel: 100, jobCategory: 38, rarity: 2 },
  51999: { name: '奥雷奥雷奥雷', icon: 29001, canBeHq: false, searchCategory: 46, rarity: 2 },
  6526: { name: '碧海储物椅', icon: 52001, canBeHq: false, searchCategory: 68 },
  44178: { name: '图莱尤拉炖沼泽鬼鱼', icon: 24001, canBeHq: true, searchCategory: 45 },
}

const MARKETABLE_IDS = [2, 1666, 6526, 8355, 42870, 42903, 42910, 42911, 44178, 49249, 51999]
const CRAFTABLE = new Set([1666, 8355, 42870, 42903, 42910, 42911, 44178, 49249])
const NPC_SHOPS = new Set([6526])

const LOOKUP: MarketCatalogLookup = {
  getInfo: (id) => ITEMS[id] ?? null,
  hasRecipe: (id) => CRAFTABLE.has(id),
  hasNpcShop: (id) => NPC_SHOPS.has(id),
  hasCatalogMeta: true,
  hasEquipMeta: true,
}

describe('market-catalog metadata & filtering', () => {
  test('contains all 76 marketable subcategories grouped cleanly into 4 groups', () => {
    expect(MARKET_SUBCATEGORIES.length).toBe(76)
    expect(getSubCategoriesForGroup('weapon').length).toBe(33)
    expect(getSubCategoriesForGroup('armor').length).toBe(10)
    expect(getSubCategoriesForGroup('item').length).toBe(22)
    expect(getSubCategoriesForGroup('housing').length).toBe(11)
    expect(getMarketGroupForCategory(10)).toBe('weapon')
    expect(getMarketGroupForCategory(33)).toBe('armor')
    expect(getMarketGroupForCategory(46)).toBe('item')
    expect(getMarketGroupForCategory(68)).toBe('housing')
  })

  test('every subcategory maps to a unique official icon bundled in app/public/category-icons', () => {
    const iconIds = new Set(MARKET_SUBCATEGORIES.map((s) => s.icon))
    expect(iconIds.size).toBe(MARKET_SUBCATEGORIES.length)
    for (const sub of MARKET_SUBCATEGORIES) {
      expect(sub.icon).toBeGreaterThanOrEqual(60100)
      const iconPath = resolve(import.meta.dir, '../app/public/category-icons', `${sub.icon}.webp`)
      expect(existsSync(iconPath)).toBe(true)
      const urls = getMarketSubCategoryIconUrls(sub.icon)
      expect(urls[0]).toEndWith(`category-icons/${sub.icon}.webp`)
      expect(urls[1]).toContain(`0${sub.icon}_hr1.png`)
    }
  })

  test('group capability guards match 5-group capability matrix', () => {
    expect(getGroupFilterCapabilities('all')).toEqual({
      equipLevel: true, ilvl: true, job: false, hq: true, rarity: true, craftable: true, npc: true,
    })
    expect(getGroupFilterCapabilities('weapon')).toEqual({
      equipLevel: true, ilvl: true, job: false, hq: true, rarity: true, craftable: true, npc: true,
    })
    expect(getGroupFilterCapabilities('armor')).toEqual({
      equipLevel: true, ilvl: true, job: true, hq: true, rarity: true, craftable: true, npc: true,
    })
    expect(getGroupFilterCapabilities('item')).toEqual({
      equipLevel: false, ilvl: true, job: false, hq: true, rarity: true, craftable: true, npc: true,
    })
    expect(getGroupFilterCapabilities('housing')).toEqual({
      equipLevel: false, ilvl: false, job: false, hq: false, rarity: true, craftable: true, npc: true,
    })

    expect(groupSupportsRarity('housing')).toBe(true)
    expect(groupSupportsItemLevel('item')).toBe(true)
    expect(groupSupportsItemLevel('housing')).toBe(false)
  })

  test('job lookup covers 53 ClassJobCategory entries and 34 role-grouped jobs', () => {
    expect(CLASS_JOB_CATEGORY_JOBS.size).toBe(53)
    const allJobs = MARKET_JOB_ROLE_GROUPS.flatMap((g) => g.jobs)
    expect(allJobs.length).toBe(34)
    expect(getMarketJobLabel(24)).toBe('白魔法师')
    expect(getMarketJobLabel(null)).toBe('全部职业')
    expect(jobMatchesClassJobCategory(64, 24)).toBe(true) // Healers -> WHM
    expect(jobMatchesClassJobCategory(1, 24)).toBe(true)  // All classes -> WHM
    expect(jobMatchesClassJobCategory(59, 24)).toBe(false) // Tanks -> not WHM
    expect(jobMatchesClassJobCategory(63, 28)).toBe(false) // Casters -> not SCH
  })

  test('default order without query shows newest items first (ID desc)', () => {
    const out = filterMarketCatalogItems(MARKETABLE_IDS, DEFAULT_MARKET_CATALOG_FILTER, LOOKUP)
    expect(out[0]).toBe(51999)
    expect(out[out.length - 1]).toBe(2)
  })

  test('filters by group, subcategory, rarity, item level, and market attributes', () => {
    // Weapons + rare (blue) => 狱火神刀
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'weapon', rarity: '3' },
        LOOKUP,
      ),
    ).toEqual([8355])

    // Uncommon (green) + ilvl >= 710 sorted by ilvl desc => 770 sword, then 710 armor & sword
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, rarity: '2', ilvlMin: 710, sort: 'ilvl-desc' },
        LOOKUP,
      ),
    ).toEqual([49249, 42910, 42903, 42870])

    // Fish king (category 46 + rarity 2)
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'item', category: 46, rarity: '2' },
        LOOKUP,
      ),
    ).toEqual([51999])

    // Common rarity (1) includes items where `ra` was omitted
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'item', rarity: '1' },
        LOOKUP,
      ),
    ).toEqual([44178, 2])

    // HQ + craftable + NPC shop toggles
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, npcShopOnly: true },
        LOOKUP,
      ),
    ).toEqual([6526])

    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'item', hqOnly: true, craftableOnly: true },
        LOOKUP,
      ),
    ).toEqual([44178])
  })

  test('relevance sorting ranks exact & prefix matches above substring matches and newer ilvl/ID higher', () => {
    const out = filterMarketCatalogItems(
      MARKETABLE_IDS,
      { ...DEFAULT_MARKET_CATALOG_FILTER, query: '剑' },
      LOOKUP,
    )
    // All 3 swords match by substring; ranked by ilvl desc: 770 > 710 > 70
    expect(out).toEqual([49249, 42870, 1666])

    const exact = searchQuickItems(MARKETABLE_IDS, '1666', 5, LOOKUP.getInfo)
    expect(exact.matches).toEqual([1666])
    expect(exact.total).toBe(1)

    const prefix = searchQuickItems(MARKETABLE_IDS, '旧日王国', 5, LOOKUP.getInfo)
    expect(prefix.matches).toEqual([42910, 42903, 42870])
    expect(prefix.total).toBe(3)
  })

  test('filters by equip level (including level-1 glamour) and armor job category', () => {
    // Level-1 glamour gear only
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'armor', equipLevelMin: 1, equipLevelMax: 1 },
        LOOKUP,
      ),
    ).toEqual([42911])

    // Armor for White Mage (24): includes Healer chest (42910) + All-classes glamour (42911), excludes Tank chest (42903)
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'armor', job: 24 },
        LOOKUP,
      ),
    ).toEqual([42911, 42910])

    // Armor for White Mage (24) at equip level 90–100: only 42910
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'armor', job: 24, equipLevelMin: 90, equipLevelMax: 100 },
        LOOKUP,
      ),
    ).toEqual([42910])

    // Cross-group ghost filter guard: passing armor-only job/el filters on housing/item must not zero out results
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'housing', job: 24, equipLevelMin: 90, ilvlMin: 700, hqOnly: true },
        LOOKUP,
      ),
    ).toEqual([6526])
  })

  test('URL parameter parse, sanitize, and serialization round-trip cleanly and clear unsupported dims', () => {
    const parsed = parseMarketCatalogParams({
      group: 'armor',
      cat: '33',
      rarity: '2',
      elMin: '90',
      elMax: '100',
      ilvlMin: '710',
      job: '24',
      hq: '1',
      craft: '1',
      sort: 'ilvl-desc',
      page: '2',
    })
    expect(parsed.filter.group).toBe('armor')
    expect(parsed.filter.category).toBe(33)
    expect(parsed.filter.equipLevelMin).toBe(90)
    expect(parsed.filter.equipLevelMax).toBe(100)
    expect(parsed.filter.ilvlMin).toBe(710)
    expect(parsed.filter.job).toBe(24)
    expect(parsed.filter.hqOnly).toBe(true)
    expect(parsed.filter.craftableOnly).toBe(true)
    expect(parsed.page).toBe(2)
    expect(countActiveAdvancedFilters(parsed.filter)).toBe(6)

    const encoded = buildMarketCatalogUrlSearch(parsed.filter, parsed.page)
    expect(parseMarketCatalogParams(new URLSearchParams(encoded))).toEqual(parsed)

    // Cross-group switch: armor -> item clears job & equipLevel while keeping ilvl/hq/rarity
    const toItem = sanitizeMarketCatalogFilter({ ...parsed.filter, group: 'item', category: null })
    expect(toItem.job).toBeNull()
    expect(toItem.equipLevelMin).toBeNull()
    expect(toItem.equipLevelMax).toBeNull()
    expect(toItem.ilvlMin).toBe(710)
    expect(toItem.hqOnly).toBe(true)
    expect(toItem.rarity).toBe('2')

    // Cross-group switch: armor -> housing clears job, equipLevel, ilvl, hqOnly, ilvl sort; preserves rarity/craft
    const toHousing = sanitizeMarketCatalogFilter({ ...parsed.filter, group: 'housing', category: null })
    expect(toHousing.job).toBeNull()
    expect(toHousing.equipLevelMin).toBeNull()
    expect(toHousing.ilvlMin).toBeNull()
    expect(toHousing.hqOnly).toBe(false)
    expect(toHousing.sort).toBe('default')
    expect(toHousing.rarity).toBe('2')
    expect(toHousing.craftableOnly).toBe(true)
  })

  test('degrades gracefully when legacy market.json lacks catalog or equip metadata', () => {
    const legacyLookup: MarketCatalogLookup = {
      getInfo: (id) => ({ name: ITEMS[id].name, icon: ITEMS[id].icon, canBeHq: ITEMS[id].canBeHq }),
      hasRecipe: (id) => CRAFTABLE.has(id),
      hasNpcShop: (id) => NPC_SHOPS.has(id),
      hasCatalogMeta: false,
      hasEquipMeta: false,
    }
    const out = filterMarketCatalogItems(
      MARKETABLE_IDS,
      { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'weapon', rarity: '2', hqOnly: true },
      legacyLookup,
    )
    // Category/rarity gracefully ignored, HQ still respected
    expect(out.length).toBe(7)
    expect(out).not.toContain(2)

    // Has catalog meta (c/il/ra) but legacy payload without el/jc -> equipLevel/job ignored rather than empty
    const noEquipMetaLookup: MarketCatalogLookup = {
      getInfo: (id) => {
        const { equipLevel: _el, jobCategory: _jc, ...rest } = ITEMS[id]
        return rest
      },
      hasRecipe: (id) => CRAFTABLE.has(id),
      hasNpcShop: (id) => NPC_SHOPS.has(id),
      hasCatalogMeta: true,
      hasEquipMeta: false,
    }
    expect(
      filterMarketCatalogItems(
        MARKETABLE_IDS,
        { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'armor', job: 24, equipLevelMin: 100 },
        noEquipMetaLookup,
      ),
    ).toEqual([42911, 42910, 42903])
  })
})
