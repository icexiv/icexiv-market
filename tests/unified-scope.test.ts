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
  test('unified China defaults to fixed canonical server order (independent of price/listingCount), uses Chocobo blue, and hides DC legend', () => {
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

      // 默认排序统一为 null（固定服务器顺序）
      const defaultSort = getDefaultListingSortMode(resolved.unified)
      expect(defaultSort).toBeNull()

      const rows = [
        { server: '水晶塔', min: 200, saleP50: 250, listingCount: 50 },
        { server: '紫水栈桥', min: 300, saleP50: 0, listingCount: 30 },
        { server: '白银乡', min: 400, saleP50: 420, listingCount: 10 },
        { server: '红玉海', min: 500, saleP50: 480, listingCount: 5 },
      ]
      // 默认顺序：原陆行鸟(红玉海) → 原莫古力(白银乡) → 原猫小胖(紫水栈桥) → 原豆豆柴(水晶塔)，不受价格/挂单量影响
      const defaultSorted = sortServerListingRows(rows, dir, '中国', defaultSort)
      expect(defaultSorted.map((r) => r.server)).toEqual(['红玉海', '白银乡', '紫水栈桥', '水晶塔'])

      // 显式按最低价升序/降序排序
      expect(sortServerListingRows(rows, dir, '中国', { key: 'min', dir: 'asc' }).map((r) => r.server)).toEqual([
        '水晶塔',
        '紫水栈桥',
        '白银乡',
        '红玉海',
      ])
      expect(sortServerListingRows(rows, dir, '中国', { key: 'min', dir: 'desc' }).map((r) => r.server)).toEqual([
        '红玉海',
        '白银乡',
        '紫水栈桥',
        '水晶塔',
      ])
      // 按中位成交价排序时，无成交记录(saleP50=0)的行始终排在最后
      expect(sortServerListingRows(rows, dir, '中国', { key: 'sale', dir: 'asc' }).map((r) => r.server)).toEqual([
        '水晶塔',
        '白银乡',
        '红玉海',
        '紫水栈桥',
      ])
      expect(sortServerListingRows(rows, dir, '中国', { key: 'sale', dir: 'desc' }).map((r) => r.server)).toEqual([
        '红玉海',
        '白银乡',
        '水晶塔',
        '紫水栈桥',
      ])

      // 统一三态循环：default(null) -> asc -> desc -> default(null)，跨列切换直接进新列 asc
      for (const unified of [true, false]) {
        const s1 = getNextListingSortMode(null, 'min', unified)
        expect(s1).toEqual({ key: 'min', dir: 'asc' })
        const s2 = getNextListingSortMode(s1, 'min', unified)
        expect(s2).toEqual({ key: 'min', dir: 'desc' })
        const s3 = getNextListingSortMode(s2, 'min', unified)
        expect(s3).toBeNull()

        const c1 = getNextListingSortMode(null, 'sale', unified)
        expect(c1).toEqual({ key: 'sale', dir: 'asc' })
        const c2 = getNextListingSortMode(c1, 'sale', unified)
        expect(c2).toEqual({ key: 'sale', dir: 'desc' })
        const c3 = getNextListingSortMode(c2, 'sale', unified)
        expect(c3).toBeNull()

        // 跨列点击：无论当前升序还是降序，点击另一列直接进入新列升序
        expect(getNextListingSortMode({ key: 'min', dir: 'asc' }, 'sale', unified)).toEqual({ key: 'sale', dir: 'asc' })
        expect(getNextListingSortMode({ key: 'min', dir: 'desc' }, 'sale', unified)).toEqual({ key: 'sale', dir: 'asc' })
        expect(getNextListingSortMode({ key: 'sale', dir: 'asc' }, 'min', unified)).toEqual({ key: 'min', dir: 'asc' })
        expect(getNextListingSortMode({ key: 'sale', dir: 'desc' }, 'min', unified)).toEqual({ key: 'min', dir: 'asc' })
      }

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

  test('multi-DC Japan preserves canonical DC+world order, toggleable legend, and multi-series scatter datasets', () => {
    const dir = createWorldDirectory(MERGED_CN_DCS, ALL_WORLDS)
    const resolved = resolveChartScope(dir, 'Japan')
    expect(resolved.unified).toBe(false)
    expect(getDefaultListingSortMode(resolved.unified)).toBeNull()

    const rows = [
      { server: 'Bahamut', min: 80, saleP50: 90, listingCount: 50 },
      { server: 'Atomos', min: 150, saleP50: 160, listingCount: 40 },
      { server: 'Alexander', min: 100, saleP50: 120, listingCount: 30 },
      { server: 'Aegis', min: 500, saleP50: 480, listingCount: 10 },
    ]
    const sorted = sortServerListingRows(rows, dir, 'Japan', null)
    // Default multi-DC order keeps Elemental(Aegis, Atomos) before Gaia(Alexander, Bahamut) in fixed directory order
    expect(sorted.map((r) => r.server)).toEqual(['Aegis', 'Atomos', 'Alexander', 'Bahamut'])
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
