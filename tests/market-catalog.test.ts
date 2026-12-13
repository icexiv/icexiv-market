import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  buildMarketCatalogUrlSearch,
  countActiveAdvancedFilters,
  DEFAULT_MARKET_CATALOG_FILTER,
  filterMarketCatalogItems,
  getMarketGroupForCategory,
  getMarketSubCategoryIconUrls,
  getSubCategoriesForGroup,
  groupSupportsItemLevel,
  groupSupportsRarity,
  MARKET_SUBCATEGORIES,
  parseMarketCatalogParams,
  searchQuickItems,
  type ItemInfo,
  type MarketCatalogLookup,
} from '../packages/shared/src/index'

const ITEMS: Record<number, ItemInfo> = {
  2: { name: '火之碎晶', icon: 20001, canBeHq: false, searchCategory: 58 },
  1666: { name: '巨胆长剑', icon: 30448, canBeHq: true, searchCategory: 10, itemLevel: 70, rarity: 2 },
  8355: { name: '狱火神刀', icon: 30437, canBeHq: true, searchCategory: 10, itemLevel: 95, rarity: 3 },
  42870: { name: '旧日王国宽刃剑', icon: 30683, canBeHq: true, searchCategory: 10, itemLevel: 710, rarity: 2 },
  42903: { name: '旧日王国强袭上衣', icon: 40001, canBeHq: true, searchCategory: 33, itemLevel: 710, rarity: 2 },
  49249: { name: '宫廷爱人之剑', icon: 30703, canBeHq: true, searchCategory: 10, itemLevel: 770, rarity: 2 },
  51999: { name: '奥雷奥雷奥雷', icon: 29001, canBeHq: false, searchCategory: 46, rarity: 2 },
  6526: { name: '碧海储物椅', icon: 52001, canBeHq: false, searchCategory: 68 },
  44178: { name: '图莱尤拉炖沼泽鬼鱼', icon: 24001, canBeHq: true, searchCategory: 45 },
}

const MARKETABLE_IDS = [2, 1666, 6526, 8355, 42870, 42903, 44178, 49249, 51999]
const CRAFTABLE = new Set([1666, 8355, 42870, 42903, 44178, 49249])
const NPC_SHOPS = new Set([6526])

const LOOKUP: MarketCatalogLookup = {
  getInfo: (id) => ITEMS[id] ?? null,
  hasRecipe: (id) => CRAFTABLE.has(id),
  hasNpcShop: (id) => NPC_SHOPS.has(id),
  hasCatalogMeta: true,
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

  test('group capability guards match game data rules', () => {
    expect(groupSupportsRarity('all')).toBe(true)
    expect(groupSupportsRarity('weapon')).toBe(true)
    expect(groupSupportsRarity('armor')).toBe(true)
    expect(groupSupportsRarity('item')).toBe(true)
    expect(groupSupportsRarity('housing')).toBe(false)

    expect(groupSupportsItemLevel('all')).toBe(true)
    expect(groupSupportsItemLevel('weapon')).toBe(true)
    expect(groupSupportsItemLevel('armor')).toBe(true)
    expect(groupSupportsItemLevel('item')).toBe(false)
    expect(groupSupportsItemLevel('housing')).toBe(false)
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
    ).toEqual([49249, 42903, 42870])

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
    expect(prefix.matches).toEqual([42903, 42870])
    expect(prefix.total).toBe(2)
  })

  test('URL parameter parse and serialization round-trip cleanly and sanitize invalid combos', () => {
    const parsed = parseMarketCatalogParams({
      q: '剑',
      cat: '10',
      rarity: '2',
      ilvlMin: '710',
      hq: '1',
      craft: '1',
      sort: 'ilvl-desc',
      page: '2',
    })
    expect(parsed.filter.group).toBe('weapon')
    expect(parsed.filter.category).toBe(10)
    expect(parsed.filter.rarity).toBe('2')
    expect(parsed.filter.ilvlMin).toBe(710)
    expect(parsed.filter.hqOnly).toBe(true)
    expect(parsed.filter.craftableOnly).toBe(true)
    expect(parsed.page).toBe(2)
    expect(countActiveAdvancedFilters(parsed.filter)).toBe(4)

    const encoded = buildMarketCatalogUrlSearch(parsed.filter, parsed.page)
    expect(parseMarketCatalogParams(new URLSearchParams(encoded))).toEqual(parsed)

    // Housing ignores rarity & ilvl params
    const housing = parseMarketCatalogParams({ group: 'housing', rarity: '2', ilvlMin: '700' })
    expect(housing.filter.rarity).toBe('all')
    expect(housing.filter.ilvlMin).toBeNull()
  })

  test('degrades gracefully when legacy market.json lacks catalog metadata', () => {
    const legacyLookup: MarketCatalogLookup = {
      getInfo: (id) => ({ name: ITEMS[id].name, icon: ITEMS[id].icon, canBeHq: ITEMS[id].canBeHq }),
      hasRecipe: (id) => CRAFTABLE.has(id),
      hasNpcShop: (id) => NPC_SHOPS.has(id),
      hasCatalogMeta: false,
    }
    const out = filterMarketCatalogItems(
      MARKETABLE_IDS,
      { ...DEFAULT_MARKET_CATALOG_FILTER, group: 'weapon', rarity: '2', hqOnly: true },
      legacyLookup,
    )
    // Category/rarity gracefully ignored, HQ still respected
    expect(out.length).toBe(6)
    expect(out).not.toContain(2)
  })
})
