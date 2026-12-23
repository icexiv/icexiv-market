import { describe, expect, test } from 'bun:test'
import { getDcColorHex } from '../packages/shared/src/region'
import {
  createWorldDirectory,
  isUnifiedScopeRegion,
  LEGACY_CHINA_DC_GROUPS,
  type DataCenter,
  type World,
} from '../packages/shared/src/world-directory'
import {
  buildScopeEntries,
  extractScopeOptions,
  filterScopeEntries,
} from '../packages/ui/src/scope-select-model'
import {
  buildScatterDatasets,
  getChartGroupColor,
  getChartGroupOrder,
  getDefaultListingSortMode,
  getNextListingSortMode,
  resolveChartScope,
  sortServerListingRows,
  UNIFIED_CHART_COLOR,
} from '../packages/ui/src/item-report/chart-logic'

const CN_WORLDS: World[] = LEGACY_CHINA_DC_GROUPS.flatMap((group, gIdx) =>
  group.worldNames.map((name, wIdx) => ({ id: 1100 + gIdx * 20 + wIdx, name })),
)

const JP_WORLDS: World[] = [
  { id: 90, name: 'Aegis' },
  { id: 68, name: 'Atomos' },
  { id: 43, name: 'Alexander' },
  { id: 69, name: 'Bahamut' },
]

const OCE_WORLDS: World[] = [
  { id: 22, name: 'Bismarck' },
  { id: 21, name: 'Ravana' },
]

const ALL_WORLDS: World[] = [...CN_WORLDS, ...JP_WORLDS, ...OCE_WORLDS]

const MERGED_CN_DCS: DataCenter[] = [
  { name: '陆行鸟', region: '中国', worlds: CN_WORLDS.map((w) => w.id) },
  { name: 'Elemental', region: 'Japan', worlds: [90, 68] },
  { name: 'Gaia', region: 'Japan', worlds: [43, 69] },
  { name: 'Materia', region: 'Oceania', worlds: [22, 21] },
]

const UNMERGED_CN_DCS: DataCenter[] = [
  ...LEGACY_CHINA_DC_GROUPS.map((group) => ({
    name: group.dcName,
    region: '中国',
    worlds: group.worldNames.map((name) => CN_WORLDS.find((w) => w.name === name)!.id),
  })),
  { name: 'Elemental', region: 'Japan', worlds: [90, 68] },
  { name: 'Gaia', region: 'Japan', worlds: [43, 69] },
  { name: 'Materia', region: 'Oceania', worlds: [22, 21] },
]

describe('isUnifiedScopeRegion & legacy scope fallback', () => {
  test('treats China (merged or unmerged) and single-DC regions as unified, keeping multi-DC international regions separate', () => {
    expect(isUnifiedScopeRegion('中国')).toBe(true)
    expect(isUnifiedScopeRegion('中国', MERGED_CN_DCS)).toBe(true)
    expect(isUnifiedScopeRegion('中国', UNMERGED_CN_DCS)).toBe(true)
    expect(isUnifiedScopeRegion('Oceania', MERGED_CN_DCS)).toBe(true)
    expect(isUnifiedScopeRegion('Japan', MERGED_CN_DCS)).toBe(false)
    expect(isUnifiedScopeRegion('Japan', UNMERGED_CN_DCS)).toBe(false)
    expect(isUnifiedScopeRegion('Japan', [])).toBe(false)
    expect(isUnifiedScopeRegion('')).toBe(false)
  })

  test('maps legacy China DC bookmarks back to full China region in both merged and unmerged directories', () => {
    for (const dcs of [MERGED_CN_DCS, UNMERGED_CN_DCS]) {
      const dir = createWorldDirectory(dcs, ALL_WORLDS)
      for (const legacyDc of ['陆行鸟', '莫古力', '猫小胖', '豆豆柴']) {
        expect(dir.normalizeScope(legacyDc, '中国')).toBe('中国')
        const names = dir.scopedWorldNames(legacyDc)
        expect(names.size).toBe(28)
        expect(names.has('红玉海')).toBe(true)
        expect(names.has('紫水栈桥')).toBe(true)
        expect(names.has('白银乡')).toBe(true)
        expect(names.has('水晶塔')).toBe(true)
      }

      // Single CN world scope still filters to just that world
      expect(Array.from(dir.scopedWorldNames('紫水栈桥'))).toEqual(['紫水栈桥'])

      // Single-DC Oceania maps its redundant DC back to region
      expect(dir.normalizeScope('Materia', 'Oceania')).toBe('Oceania')
      expect(Array.from(dir.scopedWorldNames('Materia')).sort()).toEqual(['Bismarck', 'Ravana'])

      // Multi-DC Japan keeps DC filtering intact
      expect(dir.normalizeScope('Elemental', 'Japan')).toBe('Elemental')
      expect(Array.from(dir.scopedWorldNames('Elemental')).sort()).toEqual(['Aegis', 'Atomos'])
      expect(Array.from(dir.scopedWorldNames('Aegis'))).toEqual(['Aegis'])
    }
  })

  test('normalizes legacy China DC bookmarks even before world metadata finishes loading', () => {
    const emptyDir = createWorldDirectory([], [])
    expect(emptyDir.normalizeScope('猫小胖', '中国')).toBe('中国')
    expect(emptyDir.normalizeScope('莫古力', '中国')).toBe('中国')
    expect(emptyDir.normalizeScope('豆豆柴', '中国')).toBe('中国')
    expect(emptyDir.normalizeScope('陆行鸟', '中国')).toBe('中国')
    expect(emptyDir.normalizeScope('Elemental', 'Japan')).toBe('Elemental')
  })
})

describe('ScopeSelect model', () => {
  test('omits redundant DC selectable items and preserves read-only historical headers for China (both merged and unmerged)', () => {
    for (const dcs of [MERGED_CN_DCS, UNMERGED_CN_DCS]) {
      const dir = createWorldDirectory(dcs, ALL_WORLDS)
      const entries = buildScopeEntries(dir, '中国')
      const headers = entries.filter((e) => e.kind === 'header').map((e) => e.label)
      const options = extractScopeOptions(entries)

      expect(headers).toEqual(['原陆行鸟', '原莫古力', '原猫小胖', '原豆豆柴'])
      expect(options.some((o) => o.type === 'dc')).toBe(false)
      expect(options[0]).toMatchObject({ type: 'region', value: '中国', label: '中国（全区）', shortLabel: '全区' })
      expect(options.filter((o) => o.type === 'world')).toHaveLength(28)
      expect(options.every((o) => o.dcName === undefined)).toBe(true)
    }
  })

  test('places unknown future CN worlds into a fallback read-only section instead of dropping them', () => {
    const extraWorlds: World[] = [...CN_WORLDS, { id: 1299, name: '新测试服' }]
    const dcs: DataCenter[] = [{ name: '陆行鸟', region: '中国', worlds: extraWorlds.map((w) => w.id) }]
    const dir = createWorldDirectory(dcs, extraWorlds)
    const entries = buildScopeEntries(dir, '中国')
    const headers = entries.filter((e) => e.kind === 'header').map((e) => e.label)
    expect(headers).toEqual(['原陆行鸟', '原莫古力', '原猫小胖', '原豆豆柴', '其他服务器'])
    expect(extractScopeOptions(entries).some((o) => o.value === '新测试服')).toBe(true)
  })

  test('removes redundant DC item for non-China single-DC regions and preserves full DC hierarchy for multi-DC regions', () => {
    const dir = createWorldDirectory(MERGED_CN_DCS, ALL_WORLDS)

    const oceEntries = buildScopeEntries(dir, 'Oceania')
    const oceOptions = extractScopeOptions(oceEntries)
    expect(oceEntries.some((e) => e.kind === 'header')).toBe(false)
    expect(oceOptions.some((o) => o.type === 'dc')).toBe(false)
    expect(oceOptions.map((o) => o.value)).toEqual(['Oceania', 'Bismarck', 'Ravana'])

    const jpEntries = buildScopeEntries(dir, 'Japan')
    const jpOptions = extractScopeOptions(jpEntries)
    expect(jpOptions.filter((o) => o.type === 'dc').map((o) => o.value)).toEqual(['Elemental', 'Gaia'])
    expect(jpOptions.find((o) => o.value === 'Elemental')?.dcName).toBe('Elemental')
    expect(jpOptions.find((o) => o.value === 'Aegis')?.dcName).toBe('Elemental')
  })

  test('filters by world name, historical DC name, and prunes empty headers', () => {
    const dir = createWorldDirectory(MERGED_CN_DCS, ALL_WORLDS)
    const entries = buildScopeEntries(dir, '中国')

    const byWorld = filterScopeEntries(entries, '红玉')
    expect(byWorld.filter((e) => e.kind === 'header').map((e) => e.label)).toEqual(['原陆行鸟'])
    expect(extractScopeOptions(byWorld).map((o) => o.value)).toEqual(['红玉海'])

    const byLegacyDc = filterScopeEntries(entries, '猫小胖')
    expect(byLegacyDc.filter((e) => e.kind === 'header').map((e) => e.label)).toEqual(['原猫小胖'])
    expect(extractScopeOptions(byLegacyDc)).toHaveLength(7)

    const byShortName = filterScopeEntries(entries, '狗')
    expect(byShortName.filter((e) => e.kind === 'header').map((e) => e.label)).toEqual(['原豆豆柴'])
    expect(extractScopeOptions(byShortName)).toHaveLength(5)

    const noMatch = filterScopeEntries(entries, '不存在的服务器')
    expect(noMatch).toEqual([])
  })
})

describe('chart-logic adaptive behavior', () => {
  test('unified China defaults to ascending min price, uses Chocobo blue unified color, and hides DC legend', () => {
    const chocoboBlue = getDcColorHex('陆行鸟')
    expect(chocoboBlue).toBe('#60a5fa')
    expect(UNIFIED_CHART_COLOR).toEqual({
      solid: '#60a5fa',
      bg: '#60a5fa80',
      point: '#60a5fa80',
      minOpacity: 0.5,
      listingFillOpacity: 0.15,
      listingStrokeOpacity: 0.3,
    })

    for (const dcs of [MERGED_CN_DCS, UNMERGED_CN_DCS]) {
      const dir = createWorldDirectory(dcs, ALL_WORLDS)
      const resolved = resolveChartScope(dir, '猫小胖')
      expect(resolved).toEqual({
        effectiveScope: '中国',
        scopeKind: 'region',
        region: '中国',
        unified: true,
      })

      const defaultSort = getDefaultListingSortMode(resolved.unified)
      expect(defaultSort).toEqual({ key: 'min', dir: 'asc' })

      const rows = [
        { server: '红玉海', min: 500, saleP50: 480, listingCount: 20 },
        { server: '水晶塔', min: 200, saleP50: 250, listingCount: 5 },
        { server: '紫水栈桥', min: 300, saleP50: 0, listingCount: 12 },
      ]
      const sorted = sortServerListingRows(rows, dir, '中国', defaultSort)
      expect(sorted.map((r) => r.server)).toEqual(['水晶塔', '紫水栈桥', '红玉海'])

      expect(getNextListingSortMode(defaultSort, 'min', true)).toEqual({ key: 'min', dir: 'desc' })
      expect(getNextListingSortMode({ key: 'min', dir: 'desc' }, 'min', true)).toEqual({ key: 'min', dir: 'asc' })
      expect(getNextListingSortMode({ key: 'sale', dir: 'desc' }, 'sale', true)).toEqual({ key: 'min', dir: 'asc' })

      expect(getChartGroupOrder(dir, '中国', ['陆行鸟', '猫小胖'])).toEqual([])
      expect(getChartGroupColor(dir, '中国', '中国')).toEqual(UNIFIED_CHART_COLOR)

      const scatter = buildScatterDatasets(dir, '中国', [
        { x: 1, y: 100, qty: 1, world: '红玉海' },
        { x: 2, y: 120, qty: 2, world: '紫水栈桥' },
        { x: 3, y: 110, qty: 1, world: '水晶塔' },
      ])
      expect(scatter.showLegend).toBe(false)
      expect(scatter.datasets).toHaveLength(1)
      expect(scatter.datasets[0].color).toEqual(UNIFIED_CHART_COLOR)
      expect(scatter.datasets[0].data).toHaveLength(3)
    }
  })

  test('multi-DC Japan preserves DC grouping, toggleable legend, and multi-series scatter datasets', () => {
    const dir = createWorldDirectory(MERGED_CN_DCS, ALL_WORLDS)
    const resolved = resolveChartScope(dir, 'Japan')
    expect(resolved.unified).toBe(false)
    expect(getDefaultListingSortMode(resolved.unified)).toBeNull()

    const rows = [
      { server: 'Alexander', min: 100, saleP50: 120, listingCount: 30 },
      { server: 'Aegis', min: 500, saleP50: 480, listingCount: 10 },
    ]
    const sorted = sortServerListingRows(rows, dir, 'Japan', null)
    // Default multi-DC order puts Elemental before Gaia regardless of lower price in Gaia
    expect(sorted.map((r) => r.server)).toEqual(['Aegis', 'Alexander'])
    expect(getChartGroupOrder(dir, 'Japan', ['Gaia', 'Elemental'])).toEqual(['Elemental', 'Gaia'])

    const scatter = buildScatterDatasets(dir, 'Japan', [
      { x: 1, y: 100, qty: 1, world: 'Aegis' },
      { x: 2, y: 120, qty: 2, world: 'Alexander' },
    ])
    expect(scatter.showLegend).toBe(true)
    expect(scatter.datasets.map((d) => d.label)).toEqual(['Elemental', 'Gaia'])
    expect(scatter.datasets[0].color.solid).not.toBe(scatter.datasets[1].color.solid)
  })
})
