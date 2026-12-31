import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  normalizeItemReport,
  computeItemStats,
  parseReportViewMode,
  evaluateReportCrafting,
  type ItemReportData,
} from '../packages/shared/src/item-report'
import { collectCraftingItemIds, computeCraftingRootComparison } from '../packages/shared/src/crafting-tree'
import { CRAFTING_SNAPSHOT_FIELDS } from '../packages/shared/src/api'
import { createWorldDirectory } from '../packages/shared/src/world-directory'
import { makeReport, fixtureNow } from './fixtures/item-report'

test('Injected report data uses the web normalizers, preserving units and total/world fallbacks', () => {
  const wire = makeReport('宇宙和音')
  wire.market.worldName = '宇宙和音'
  wire.market.listings = [{ pricePerUnit: 50, quantity: 3, hq: false, lastReviewTime: 123 }]
  wire.history.worldName = '宇宙和音'
  wire.history.entries = [{ pricePerUnit: 40, quantity: 2, hq: false, timestamp: 456 }]
  const result = normalizeItemReport(wire)
  assert.equal(result.market.listings[0].total, 150)
  assert.equal(result.market.listings[0].worldName, '宇宙和音')
  assert.equal(result.history.entries[0].worldName, '宇宙和音')
  assert.equal(result.market.lastUploadTime, fixtureNow - 600000)
  assert.equal(result.market.listings[0].lastReviewTime, 123)
  assert.equal(result.history.entries[0].timestamp, 456)
})

test('report statistics keep qualities separate, the existing percentile rule and API velocities', () => {
  const report = normalizeItemReport(makeReport())
  const rows = report.market.listings.filter(row => row.worldName === '红玉海')
  const stats = computeItemStats(report.market, rows, true)!
  assert.equal(stats.nqMinListing?.pricePerUnit, 100)
  assert.equal(stats.hqMinListing?.pricePerUnit, 1000)
  assert.deepEqual(stats.nqDist, { min: 100, p25: 110, p50: 130, p75: 150 })
  assert.equal(stats.listingCount, 16)
  assert.equal(stats.nqVelocity, 120)
  assert.equal(stats.hqVelocity, 180)
  assert.equal(stats.velocity, 300)
  assert.equal(computeItemStats(null, [], true), null)
})

test('each report filters region/DC/world with its own directory; unified CN maps legacy DCs to full region while multi-DC preserves DC filtering', () => {
  const report = normalizeItemReport(makeReport())
  const directory = createWorldDirectory(report.dataCenters, report.worlds)
  assert.equal(directory.filterRows(report.market.listings, '中国').length, 48)
  // 国服统一互通模式下，旧大区 scope（陆行鸟/猫小胖）平滑映射回中国全区
  assert.equal(directory.filterRows(report.market.listings, '陆行鸟').length, 48)
  assert.equal(directory.filterRows(report.market.listings, '猫小胖').length, 48)
  assert.equal(directory.filterRows(report.market.listings, '宇宙和音').length, 16)
  const other = createWorldDirectory([{ name: '另一个大区', region: '中国', worlds: [1177] }], report.worlds)
  assert.equal(other.dcNameByWorldName('宇宙和音'), '另一个大区')
  assert.equal(directory.dcNameByWorldName('宇宙和音'), '陆行鸟')
  assert.equal(createWorldDirectory([], []).filterRows(report.market.listings, '宇宙和音').length, 48)

  // 国际服多 DC 区域完整保留大区级过滤
  const jpWorlds = [
    { id: 90, name: 'Aegis' },
    { id: 43, name: 'Alexander' },
  ]
  const jpDcs = [
    { name: 'Elemental', region: 'Japan', worlds: [90] },
    { name: 'Gaia', region: 'Japan', worlds: [43] },
  ]
  const jpDir = createWorldDirectory(jpDcs, jpWorlds)
  const jpRows = [{ worldName: 'Aegis' }, { worldName: 'Alexander' }]
  assert.equal(jpDir.filterRows(jpRows, 'Japan').length, 2)
  assert.equal(jpDir.filterRows(jpRows, 'Elemental').length, 1)
  assert.equal(jpDir.filterRows(jpRows, 'Elemental')[0].worldName, 'Aegis')
  assert.equal(jpDir.filterRows(jpRows, 'Alexander').length, 1)
})

test('incompatible injected data fails instead of requesting replacement data', () => {
  const report = makeReport()
  for (const value of [undefined, { ...report, schemaVersion: 2 },
    { ...report, history: { ...report.history, itemID: 6 } }]) {
    assert.throws(() => normalizeItemReport(value))
  }
})

test('quality parsing and filtering keep NQ/HQ distinct regardless of availability', async () => {
  const { parseMarketQuality, filterMarketQuality } = await import('../packages/shared/src/item-report')
  assert.equal(parseMarketQuality('NQ'), 'nq')
  assert.equal(parseMarketQuality('hq'), 'hq')
  assert.equal(parseMarketQuality('other'), undefined)
  const report = normalizeItemReport(makeReport())
  const nq = filterMarketQuality(report.market.listings, 'nq')
  assert.equal(nq.length, 24)
  assert.ok(nq.every(row => !row.hq && row.pricePerUnit < 1000))
  assert.deepEqual(filterMarketQuality(nq, 'hq'), [])
  assert.ok(filterMarketQuality(report.history.entries, 'hq').every(row => row.hq))
})

test('non-HQ item statistics ignore impossible HQ listings and velocity', () => {
  const report = normalizeItemReport(makeReport())
  const stats = computeItemStats(report.market, report.market.listings, false)!
  assert.equal(stats.hqDist, null)
  assert.equal(stats.hqMinListing, null)
  assert.equal(stats.hqVelocity, 0)
  assert.equal(stats.listingCount, 24)
})

test('parseReportViewMode defaults to overview and recognizes craft case-insensitively', () => {
  assert.equal(parseReportViewMode(null), 'overview')
  assert.equal(parseReportViewMode(undefined), 'overview')
  assert.equal(parseReportViewMode(''), 'overview')
  assert.equal(parseReportViewMode('overview'), 'overview')
  assert.equal(parseReportViewMode('unknown'), 'overview')
  assert.equal(parseReportViewMode('craft'), 'craft')
  assert.equal(parseReportViewMode('CRAFT'), 'craft')
})

test('ItemReportData.crafting normalizes RawMarketProfileRecipe tuples, JSON worldPrices, and evaluates DAG offline without global store', () => {
  const wire: ItemReportData = {
    ...makeReport(),
    itemId: 50001,
    item: { name: '测试成品', icon: 10001, canBeHq: true },
    market: { ...makeReport().market, itemID: 50001 },
    history: { ...makeReport().history, itemID: 50001 },
    crafting: {
      items: {
        50001: {
          name: '测试成品',
          icon: 10001,
          canBeHq: true,
          // [id, job, level, yield, ingredients, stars?]
          recipes: [[90001, 1, 100, 1, [[50002, 2], [50003, 1], [8, 4]], 2]],
        },
        50002: {
          name: '测试半成品',
          icon: 10002,
          canBeHq: true,
          recipes: [[90002, 1, 98, 2, [[50004, 3]]]],
        },
        50003: {
          name: 'NPC 商店材料',
          icon: 10003,
          canBeHq: false,
          sources: { gilShop: { price: 120 } },
        },
        50004: {
          name: '基础矿石',
          icon: 10004,
          canBeHq: false,
        },
        8: {
          name: '火之水晶',
          icon: 20001,
          canBeHq: false,
        },
      },
      snapshots: [
        {
          itemId: 50002,
          nq: { minListingPrice: 900, minListingWorldId: 1167, dailySaleVelocity: 25 },
          hq: { minListingPrice: 1200, minListingWorldId: 1177 },
          worldPrices: { '1167': { nq: 900 }, '1177': { hq: 1200 } },
        },
        {
          itemId: 50003,
          // 板子比 NPC 贵，且带脏 HQ 数据，应自动丢弃 HQ 并优先选用 NPC 120 Gil
          nq: { minListingPrice: 500, minListingWorldId: 1167 },
          hq: { minListingPrice: 999, minListingWorldId: 1167 },
        },
        {
          itemId: 50004,
          nq: { minListingPrice: 100, minListingWorldId: 1177, dailySaleVelocity: 300 },
          hq: {},
          worldPrices: { '1177': { nq: 100 } },
        },
        {
          itemId: 8,
          nq: { minListingPrice: 50, minListingWorldId: 1167 },
          hq: {},
        },
      ],
    },
  }

  const normalized = normalizeItemReport(wire)
  assert.ok(normalized.crafting)
  assert.equal(normalized.crafting.includeCrystals, false)
  assert.equal(normalized.crafting.includeNpcShop, true)
  assert.equal(normalized.crafting.includeTax, true)
  // JSON plain object worldPrices normalized to Map<number, WorldQualityMinPrices>
  assert.equal(normalized.crafting.snapshots.get(50002)?.worldPrices?.get(1167)?.nq, 900)
  // Non-HQ item's impossible HQ price is stripped
  assert.deepEqual(normalized.crafting.snapshots.get(50003)?.hq, {})

  // Evaluate completely offline without populating global item-relations store (default includeTax=true)
  const result = evaluateReportCrafting(normalized, 'hq', { nq: 4000, hq: 5000 })
  assert.ok(result)
  assert.equal(result.ready, true)
  assert.equal(result.includeTax, true)
  // 50002: buy 2×900+5% tax=1890 vs craft 1×(3×100+5% tax=315 for yield 2) => DP expands 50002 (craft)!
  assert.equal(result.nodes.get(50002)?.decision, 'craft')
  // 50003: NPC 120 < market 500 (+5% tax = 525) => buy from NPC (tax-free)
  assert.equal(result.nodes.get(50003)?.buySource, 'npc')
  assert.equal(result.nodes.get(50003)?.buyUnitPrice, 120)
  // Total batch cost = (3×100 + floor(300*0.05)=15) + 1×120 (50003 NPC) = 435 (crystals excluded by default)
  assert.equal(result.batchTotalCost, 435)
  assert.equal(result.batchTaxTotal, 15)
  assert.equal(result.batchMissingCount, 0)
  assert.equal(result.craftingSteps.length, 2)
  assert.equal(result.shoppingList.length, 2)

  // Explicit includeTax=false preserves exact tax-free total (420)
  const normalizedNoTax = normalizeItemReport({ ...wire, crafting: { ...wire.crafting!, includeTax: false } })
  assert.equal(normalizedNoTax.crafting?.includeTax, false)
  const resultNoTax = evaluateReportCrafting(normalizedNoTax, 'hq', { nq: 4000, hq: 5000 })
  assert.ok(resultNoTax)
  assert.equal(resultNoTax.batchTotalCost, 420)
  assert.equal(resultNoTax.batchTaxTotal, 0)

  // Missing crafting or no recipes returns null
  const withoutCrafting = normalizeItemReport(makeReport())
  assert.equal(evaluateReportCrafting(withoutCrafting, 'hq'), null)

  // Malformed crafting throws clear error
  assert.throws(() => normalizeItemReport({ ...makeReport(), crafting: { items: null, snapshots: [] } }))
})

test('collectCraftingItemIds collects full DAG item IDs and exports CRAFTING_SNAPSHOT_FIELDS', () => {
  const recipes = new Map<number, { id: number; job: number; level: number; yield: number; ingredients: [number, number][] }[]>([
    [100, [{ id: 1, job: 0, level: 90, yield: 1, ingredients: [[101, 2], [102, 1]] }]],
    [101, [{ id: 2, job: 1, level: 88, yield: 1, ingredients: [[103, 3]] }]],
  ])
  const ids = collectCraftingItemIds(100, (id) => recipes.get(id) ?? [])
  assert.deepEqual(ids, [100, 101, 102, 103])
  assert.ok(CRAFTING_SNAPSHOT_FIELDS.includes('listings.pricePerUnit'))
  assert.ok(CRAFTING_SNAPSHOT_FIELDS.includes('items.listings.worldID'))
})

test('evaluateReportCrafting defaults to 1 batch for multi-yield root items and computes per-unit savings accurately', () => {
  const wire: ItemReportData = {
    ...makeReport(),
    itemId: 27958,
    item: { name: '巨匠药水', icon: 20601, canBeHq: true },
    market: { ...makeReport().market, itemID: 27958 },
    history: { ...makeReport().history, itemID: 27958 },
    crafting: {
      items: {
        27958: {
          name: '巨匠药水',
          icon: 20601,
          canBeHq: true,
          recipes: [[3874, 6, 77, 3, [[27782, 1], [27800, 2], [27783, 2], [19853, 2], [13, 7], [12, 7]]]],
        },
        27782: { name: '地下天然水', icon: 22601, canBeHq: true },
        27800: { name: '水螅虫的伞盖', icon: 22602, canBeHq: true },
        27783: { name: '青柠罗勒草', icon: 22603, canBeHq: true },
        19853: { name: '葛根', icon: 22604, canBeHq: true },
        13: { name: '水之水晶', icon: 20007, canBeHq: false },
        12: { name: '雷之水晶', icon: 20006, canBeHq: false },
      },
      snapshots: [
        { itemId: 27782, nq: { minListingPrice: 100, minListingWorldId: 1167 }, hq: {} },
        { itemId: 27800, nq: { minListingPrice: 133, minListingWorldId: 1167 }, hq: {} },
        { itemId: 27783, nq: { minListingPrice: 150, minListingWorldId: 1177 }, hq: {} },
        { itemId: 19853, nq: { minListingPrice: 100, minListingWorldId: 1177 }, hq: {} },
      ],
    },
  }
  const normalized = normalizeItemReport(wire)
  const result = evaluateReportCrafting(normalized, 'hq', { nq: 420, hq: 505 })
  assert.ok(result)
  assert.equal(result.rootYield, 3)
  assert.equal(result.rootCrafts, 1)
  assert.equal(result.rootProduced, 3)
  assert.equal(result.includeTax, true)
  // 100(+5) + 266(+13) + 300(+15) + 200(+10) = 909 (tax = 43)
  assert.equal(result.batchTotalCost, 909)
  assert.equal(result.batchTaxTotal, 43)
  assert.ok(Math.abs(result.batchPerUnitCost - 909 / 3) < 1e-6)
  assert.equal(result.surplusItems.length, 0)
  const cmp = computeCraftingRootComparison(result)
  assert.ok(cmp && cmp.kind === 'craft-cheaper')
  // Direct buy 3× HQ 505 = 1515 + floor(1515*0.05)=75 => 1590 (530/unit)
  assert.equal(cmp.buyBatch, 1590)
  assert.equal(cmp.diffBatch, 681)
  assert.ok(Math.abs(cmp.diffPerUnit - (530 - 909 / 3)) < 1e-6)

  // With includeTax=false: exact tax-free 866 vs 1515 (diff 649)
  const normalizedNoTax = normalizeItemReport({ ...wire, crafting: { ...wire.crafting!, includeTax: false } })
  const resultNoTax = evaluateReportCrafting(normalizedNoTax, 'hq', { nq: 420, hq: 505 })
  assert.ok(resultNoTax)
  assert.equal(resultNoTax.batchTotalCost, 866)
  const cmpNoTax = computeCraftingRootComparison(resultNoTax)
  assert.ok(cmpNoTax && cmpNoTax.kind === 'craft-cheaper')
  assert.equal(cmpNoTax.buyBatch, 1515)
  assert.equal(cmpNoTax.diffBatch, 649)
  assert.ok(Math.abs(cmpNoTax.diffPerUnit - (505 - 866 / 3)) < 1e-6)
})
