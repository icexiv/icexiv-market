import { getDcColorHex, LEGACY_CHINA_DC_NAMES, type WorldDirectory } from '@xiv-market/shared'

export type ScopeKind = 'region' | 'dc' | 'world'
export type ListingSortMode = null | { key: 'min' | 'sale'; dir: 'asc' | 'desc' }

export interface ChartSeriesColor {
  solid: string
  bg: string
  point: string
  minOpacity: number
  listingFillOpacity: number
  listingStrokeOpacity: number
}

/**
 * 统一互通区（国服全 28 服 / 单 DC 区域）使用的克制单色语义色：
 * 取自 DESIGN.md `chart-3` (#104e64)，与琥珀色成交区 (#f59e0b) 及玫瑰红商店参考线 (#e11d48) 清晰区分。
 */
export const UNIFIED_CHART_COLOR: ChartSeriesColor = {
  solid: '#104e64',
  bg: '#104e6480',
  point: '#104e6480',
  minOpacity: 0.28,
  listingFillOpacity: 0.16,
  listingStrokeOpacity: 0.42,
}

const FALLBACK_DC_COLOR: ChartSeriesColor = {
  solid: '#9ca3af',
  bg: '#9ca3af80',
  point: '#9ca3af80',
  minOpacity: 0.5,
  listingFillOpacity: 0.15,
  listingStrokeOpacity: 0.3,
}

const PALETTE_COLORS: readonly ChartSeriesColor[] = [
  '#38bdf8',
  '#fb7185',
  '#4ade80',
  '#fbbf24',
  '#a78bfa',
  '#f472b6',
  '#2dd4bf',
  '#94a3b8',
].map((hex) => ({
  solid: hex,
  bg: `${hex}80`,
  point: `${hex}80`,
  minOpacity: 0.5,
  listingFillOpacity: 0.15,
  listingStrokeOpacity: 0.3,
}))

export interface ChartScopeResolution {
  effectiveScope: string
  scopeKind: ScopeKind
  region: string | null
  unified: boolean
}

export function resolveChartScope(directory: WorldDirectory, scope: string): ChartScopeResolution {
  const effectiveScope = directory.normalizeScope(scope)
  let scopeKind: ScopeKind = 'world'
  if (directory.dataCenters.some((dc) => dc.region === effectiveScope)) {
    scopeKind = 'region'
  } else if (directory.dataCenters.some((dc) => dc.name === effectiveScope)) {
    scopeKind = 'dc'
  }
  const region = directory.regionByScope(effectiveScope)
  const unified = Boolean(region && directory.isUnifiedScopeRegion(region))
  return { effectiveScope, scopeKind, region, unified }
}

export function getDefaultListingSortMode(unified: boolean): ListingSortMode {
  return unified ? { key: 'min', dir: 'asc' } : null
}

export function getNextListingSortMode(
  current: ListingSortMode,
  clickedKey: 'min' | 'sale',
  unified: boolean,
): ListingSortMode {
  if (!current || current.key !== clickedKey) {
    return { key: clickedKey, dir: 'asc' }
  }
  if (current.dir === 'asc') {
    return { key: clickedKey, dir: 'desc' }
  }
  return getDefaultListingSortMode(unified)
}

export function getWorldNamesInDc(directory: WorldDirectory, dcName: string): string[] {
  const dc = directory.dataCenters.find((d) => d.name === dcName)
  if (!dc) return []
  return dc.worlds
    .map((worldId) => directory.worldName(worldId))
    .filter((name): name is string => Boolean(name))
}

export function getChartGroupName(
  directory: WorldDirectory,
  scope: string,
  worldName: string | undefined,
): string {
  const { effectiveScope, scopeKind, unified } = resolveChartScope(directory, scope)
  if (unified) return effectiveScope || worldName || '全区'
  if (scopeKind === 'region') return directory.dcNameByWorldName(worldName || '') || '未知'
  if (scopeKind === 'dc') return worldName || '未知服务器'
  return worldName || effectiveScope
}

export function getChartGroupOrder(
  directory: WorldDirectory,
  scope: string,
  presentGroups: string[],
): string[] {
  const { effectiveScope, scopeKind, unified } = resolveChartScope(directory, scope)
  if (unified) return []

  const present = new Set(presentGroups)
  if (scopeKind === 'region') {
    const regionDcs = directory.dataCenters
      .filter((dc) => dc.region === effectiveScope)
      .map((dc) => dc.name)
    const ordered: string[] = LEGACY_CHINA_DC_NAMES.filter(
      (name) => regionDcs.includes(name) && present.has(name),
    )
    for (const dc of regionDcs) {
      if (!ordered.includes(dc) && present.has(dc)) ordered.push(dc)
    }
    return ordered
  }

  if (scopeKind === 'dc') {
    const ordered = getWorldNamesInDc(directory, effectiveScope).filter((name) => present.has(name))
    for (const group of presentGroups) {
      if (!ordered.includes(group)) ordered.push(group)
    }
    return ordered
  }

  return presentGroups.slice(0, 1)
}

function getMultiDcColor(directory: WorldDirectory, region: string | null, dcName: string | null | undefined): ChartSeriesColor {
  if (!dcName) return FALLBACK_DC_COLOR
  const hex = getDcColorHex(dcName)
  if (hex) {
    return {
      solid: hex,
      bg: `${hex}80`,
      point: `${hex}80`,
      minOpacity: 0.5,
      listingFillOpacity: 0.15,
      listingStrokeOpacity: 0.3,
    }
  }
  if (region) {
    const regionDcs = directory.dataCenters.filter((dc) => dc.region === region).map((dc) => dc.name)
    const idx = regionDcs.indexOf(dcName)
    if (idx >= 0) return PALETTE_COLORS[idx % PALETTE_COLORS.length]
  }
  return FALLBACK_DC_COLOR
}

export function getChartGroupColor(
  directory: WorldDirectory,
  scope: string,
  groupName: string,
): ChartSeriesColor {
  const { effectiveScope, scopeKind, region, unified } = resolveChartScope(directory, scope)
  if (unified) return UNIFIED_CHART_COLOR
  if (scopeKind === 'region') return getMultiDcColor(directory, region, groupName)
  if (scopeKind === 'dc') {
    const index = getWorldNamesInDc(directory, effectiveScope).indexOf(groupName)
    return PALETTE_COLORS[index >= 0 ? index % PALETTE_COLORS.length : 0]
  }
  return getMultiDcColor(directory, region, directory.dcNameByWorldName(groupName))
}

export interface SortableServerRow {
  server: string
  min: number
  saleP50: number
  listingCount: number
}

export function sortServerListingRows<T extends SortableServerRow>(
  rows: readonly T[],
  directory: WorldDirectory,
  scope: string,
  sortMode: ListingSortMode,
): T[] {
  const copy = [...rows]
  if (sortMode) {
    const direction = sortMode.dir === 'asc' ? 1 : -1
    copy.sort((a, b) => {
      const aValue = sortMode.key === 'min' ? a.min : a.saleP50
      const bValue = sortMode.key === 'min' ? b.min : b.saleP50
      const aMissing = !(aValue > 0)
      const bMissing = !(bValue > 0)
      if (aMissing !== bMissing) return aMissing ? 1 : -1
      if (aMissing) return a.server.localeCompare(b.server, 'zh-CN')
      const diff = (aValue - bValue) * direction
      if (diff !== 0) return diff
      if (b.listingCount !== a.listingCount) return b.listingCount - a.listingCount
      return a.server.localeCompare(b.server, 'zh-CN')
    })
    return copy
  }

  copy.sort((a, b) => {
    const groupA = getChartGroupName(directory, scope, a.server)
    const groupB = getChartGroupName(directory, scope, b.server)
    const groupOrder = getChartGroupOrder(directory, scope, [groupA, groupB])
    const orderA = groupOrder.indexOf(groupA)
    const orderB = groupOrder.indexOf(groupB)
    if (orderA !== orderB) return orderA - orderB
    const dcA = directory.dcNameByWorldName(a.server) || '未知'
    const dcB = directory.dcNameByWorldName(b.server) || '未知'
    if (dcA !== dcB) return dcA.localeCompare(dcB)
    return b.listingCount - a.listingCount
  })
  return copy
}

export interface ScatterPoint {
  x: number
  y: number
  qty: number
  world?: string
}

export interface ScatterDatasetSpec {
  label: string
  color: ChartSeriesColor
  data: ScatterPoint[]
}

export function buildScatterDatasets(
  directory: WorldDirectory,
  scope: string,
  points: readonly ScatterPoint[],
): { showLegend: boolean; datasets: ScatterDatasetSpec[] } {
  const { effectiveScope, scopeKind, unified } = resolveChartScope(directory, scope)

  if (unified) {
    return {
      showLegend: false,
      datasets: [
        {
          label: effectiveScope || '全区',
          color: UNIFIED_CHART_COLOR,
          data: [...points],
        },
      ],
    }
  }

  const byGroup: Record<string, ScatterPoint[]> = {}
  for (const point of points) {
    const group = getChartGroupName(directory, effectiveScope, point.world)
    if (!byGroup[group]) byGroup[group] = []
    byGroup[group].push(point)
  }

  const groupNames = getChartGroupOrder(directory, effectiveScope, Object.keys(byGroup))
  const datasets: ScatterDatasetSpec[] = groupNames.map((name) => ({
    label: name,
    color: getChartGroupColor(directory, effectiveScope, name),
    data: byGroup[name],
  }))

  if (scopeKind === 'world' && datasets.length === 0) {
    datasets.push({
      label: effectiveScope,
      color: getChartGroupColor(directory, effectiveScope, effectiveScope),
      data: [...points],
    })
  }

  return {
    showLegend: scopeKind !== 'world' && datasets.length > 0,
    datasets,
  }
}
