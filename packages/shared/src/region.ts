import { createEffect, createMemo, createSignal } from 'solid-js'
import { createStore } from 'solid-js/store'
import type { DataCenter, World } from './types'
import { createWorldDirectory } from './world-directory'

const REGION_STORAGE_KEY = 'xiv_region'

function loadPersistedRegion(): string {
  try {
    return localStorage.getItem(REGION_STORAGE_KEY) || '中国'
  } catch {
    return '中国'
  }
}

export const [selectedRegion, setSelectedRegion] = createSignal(loadPersistedRegion())

createEffect(() => {
  try {
    localStorage.setItem(REGION_STORAGE_KEY, selectedRegion())
  } catch { /* ignore */ }
})

export const [dataCenters, setDataCenters] = createStore<DataCenter[]>([])
export const [worlds, setWorlds] = createStore<World[]>([])

export const worldDirectory = createMemo(() => createWorldDirectory(dataCenters, worlds))

// 大区/服务器映射是否就绪。未就绪时 scope 判定（region/dc/world）不可靠，
// 依赖 scope 过滤的页面应按"数据未就绪"（骨架）处理，而非过滤为空
export function worldsReady(): boolean {
  return dataCenters.length > 0 && worlds.length > 0
}

// 大区/服务器映射加载失败标记（由 Navbar 的请求 catch 置位）。
// 用于区分"加载中"（页面骨架等待）与"失败"（降级：请求照常、客户端不做 scope 过滤），
// 避免失败时页面永久骨架
export const [worldsLoadFailed, setWorldsLoadFailed] = createSignal(false)

// 中国大区的玩家俗称
const DC_SHORT_NAMES: Record<string, string> = {
  '陆行鸟': '鸟',
  '莫古力': '猪',
  '猫小胖': '猫',
  '豆豆柴': '狗',
}

export function getDcShortName(dcName: string): string {
  if (!dcName) return ''
  return DC_SHORT_NAMES[dcName] ?? dcName[0]
}

// 中国四大区的全局统一图例色（hex）：鸟=蓝、猫=橙黄、猪=紫、狗=绿。
// 图表等需要 hex 的场景用 getDcColorHex；world-badge.tsx 的 Tailwind 类按相同色相镜像，
// 改色时两边要同步。
const DC_COLOR_HEX: Record<string, string> = {
  '陆行鸟': '#60a5fa', // blue-400
  '猫小胖': '#fbbf24', // amber-400
  '莫古力': '#a78bfa', // violet-400
  '豆豆柴': '#34d399', // emerald-400
}

export function getDcColorHex(dcName: string): string | null {
  return DC_COLOR_HEX[dcName] ?? null
}

export function getChinaDataCenters(): DataCenter[] {
  return dataCenters.filter(dc => dc.region === '中国' || dc.name.includes('中国'))
}

export function availableRegions(): string[] {
  const regions = new Set(dataCenters.map(dc => dc.region))
  return Array.from(regions)
}

export function getWorldName(worldId: number): string | null {
  return worldDirectory().worldName(worldId)
}

export function getWorldDcName(worldId: number): string | null {
  return worldDirectory().dcNameById(worldId)
}

export function getWorldDisplayName(worldId: number): string {
  const dir = worldDirectory()
  const world = dir.worldName(worldId)
  if (!world) return `服务器 #${worldId}`
  if (dir.isUnifiedWorldId(worldId)) return world
  const dc = dir.dcNameById(worldId)
  if (dc) return `${dc}·${world}`
  return world
}

export function getWorldDisplayNameByName(worldName: string): string {
  if (!worldName) return ''
  const dir = worldDirectory()
  if (dir.isUnifiedWorldName(worldName)) return worldName
  const dc = dir.dcNameByWorldName(worldName)
  if (dc) return `${dc}·${worldName}`
  return worldName
}

export function getDcNameByWorldName(worldName: string): string | null {
  return worldDirectory().dcNameByWorldName(worldName) ?? null
}

export type DataScope = 'region' | 'dc' | 'world'

export interface ScopeOption {
  type: DataScope
  value: string
  label: string
}

export function getAvailableScopes(): ScopeOption[] {
  const options: ScopeOption[] = []
  const regions = new Set<string>()
  const dir = worldDirectory()

  // Region level
  for (const dc of dataCenters) {
    if (!regions.has(dc.region)) {
      regions.add(dc.region)
      options.push({ type: 'region', value: dc.region, label: dc.region })
    }
  }

  // DC level (only for multi-DC regions)
  for (const dc of dataCenters) {
    if (!dir.isUnifiedScopeRegion(dc.region)) {
      options.push({ type: 'dc', value: dc.name, label: dc.name })
    }
  }

  // World level
  for (const world of worlds) {
    const unified = dir.isUnifiedWorldId(world.id)
    const dcName = unified ? null : dir.dcNameById(world.id)
    options.push({ type: 'world', value: world.name, label: dcName ? `${dcName}·${world.name}` : world.name })
  }

  return options
}

export function getDefaultScope(): string {
  return selectedRegion()
}
