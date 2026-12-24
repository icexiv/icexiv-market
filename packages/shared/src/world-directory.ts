import type { DataCenter, World } from './types'

export const CHINA_REGION = '中国'

export const LEGACY_CHINA_DC_NAMES = ['陆行鸟', '莫古力', '猫小胖', '豆豆柴'] as const
const LEGACY_CHINA_DC_SET = new Set<string>(LEGACY_CHINA_DC_NAMES)

export interface LegacyChinaDcGroup {
  readonly dcName: (typeof LEGACY_CHINA_DC_NAMES)[number]
  readonly label: string
  readonly shortName: string
  readonly worldNames: readonly string[]
}

/**
 * 国服全 28 服互通前的原四大区归属：
 * - 用于统一互通模式下 ScopeSelect 的只读历史视觉分组（兼容上游合并前后的 `/data-centers` 结构）
 * - 用于 WorldBadge / 关联行的 tooltip 弱辅助提示
 */
export const LEGACY_CHINA_DC_GROUPS: readonly LegacyChinaDcGroup[] = [
  {
    dcName: '陆行鸟',
    label: '原陆行鸟',
    shortName: '鸟',
    worldNames: ['红玉海', '神意之地', '拉诺西亚', '幻影群岛', '萌芽池', '宇宙和音', '沃仙曦染', '晨曦王座'],
  },
  {
    dcName: '莫古力',
    label: '原莫古力',
    shortName: '猪',
    worldNames: ['白银乡', '白金幻象', '神拳痕', '潮风亭', '旅人栈桥', '拂晓之间', '龙巢神殿', '梦羽宝境'],
  },
  {
    dcName: '猫小胖',
    label: '原猫小胖',
    shortName: '猫',
    worldNames: ['紫水栈桥', '延夏', '静语庄园', '摩杜纳', '海猫茶屋', '柔风海湾', '琥珀原'],
  },
  {
    dcName: '豆豆柴',
    label: '原豆豆柴',
    shortName: '狗',
    worldNames: ['水晶塔', '银泪湖', '太阳海岸', '伊修加德', '红茶川'],
  },
] as const

const LEGACY_CHINA_GROUP_BY_WORLD = new Map<string, LegacyChinaDcGroup>()
for (const group of LEGACY_CHINA_DC_GROUPS) {
  for (const worldName of group.worldNames) {
    LEGACY_CHINA_GROUP_BY_WORLD.set(worldName, group)
  }
}

export function isLegacyChinaDcName(name: string): boolean {
  return LEGACY_CHINA_DC_SET.has(name)
}

export function getLegacyChinaDcGroup(worldName: string): LegacyChinaDcGroup | null {
  return LEGACY_CHINA_GROUP_BY_WORLD.get(worldName) ?? null
}

export function getLegacyChinaDcLabel(worldName: string): string | null {
  return LEGACY_CHINA_GROUP_BY_WORLD.get(worldName)?.label ?? null
}

/**
 * 判断某个区域是否为「单一互通区」：
 * - 国服（中国）：已全 28 服互通，即便上游 `/api/v2/data-centers` 尚未将 4 个旧大区合并为 1 个，也按统一互通语义处理；
 * - 其他区域（国际服）：数据驱动，仅当该区域在 `dataCenters` 中的大区数量 <= 1（且该区域存在）时返回 true；
 *   日本 / 北美 / 欧洲等多 DC 区域保持 false，完整保留多 DC 能力。
 */
export function isUnifiedScopeRegion(region: string, dataCenters: readonly DataCenter[] = []): boolean {
  if (!region) return false
  if (region === CHINA_REGION) return true
  if (dataCenters.length === 0) return false
  const regionDcs = dataCenters.filter(dc => dc.region === region)
  return regionDcs.length === 1
}

/** Immutable, per-report metadata. No global stores or browser APIs. */
export function createWorldDirectory(dataCenters: readonly DataCenter[], worlds: readonly World[]) {
  const nameById = new Map(worlds.map(world => [world.id, world.name]))
  const idByName = new Map(worlds.map(world => [world.name, world.id]))
  const dcById = new Map<number, string>()
  const dcByName = new Map<string, string>()
  const regionById = new Map<number, string>()
  const regionByName = new Map<string, string>()
  const regionByDcName = new Map<string, string>()
  const regionSet = new Set<string>()

  for (const dc of dataCenters) {
    regionSet.add(dc.region)
    regionByDcName.set(dc.name, dc.region)
    for (const id of dc.worlds) {
      dcById.set(id, dc.name)
      regionById.set(id, dc.region)
      const name = nameById.get(id)
      if (name) {
        dcByName.set(name, dc.name)
        regionByName.set(name, dc.region)
      }
    }
  }

  const hasChinaRegion = regionSet.has(CHINA_REGION)

  function isUnifiedRegion(region: string): boolean {
    return isUnifiedScopeRegion(region, dataCenters)
  }

  /**
   * 将统一互通区下的冗余/旧大区 scope（如旧国服「陆行鸟 / 莫古力 / 猫小胖 / 豆豆柴」，
   * 或单 DC 区域的唯一 DC 名）平滑映射回所属全区，避免旧书签退化为未知服名导致过滤为空或上游 404。
   */
  function normalizeScope(scope: string, regionHint?: string): string {
    const trimmed = scope.trim()
    if (!trimmed) return regionHint?.trim() || ''

    if (isLegacyChinaDcName(trimmed)) {
      if (hasChinaRegion || regionHint === CHINA_REGION || dataCenters.length === 0) {
        return CHINA_REGION
      }
    }

    const dcRegion = regionByDcName.get(trimmed)
    if (dcRegion && isUnifiedRegion(dcRegion)) {
      return dcRegion
    }

    return trimmed
  }

  function regionByScope(scope: string): string | null {
    const effective = normalizeScope(scope)
    if (!effective) return null
    if (regionSet.has(effective)) return effective
    const fromDc = regionByDcName.get(effective)
    if (fromDc) return fromDc
    const fromWorld = regionByName.get(effective)
    if (fromWorld) return fromWorld
    if (effective === CHINA_REGION) return CHINA_REGION
    return null
  }

  function scopedWorldNames(scope: string): Set<string> {
    const effective = normalizeScope(scope)
    const regionDcs = dataCenters.filter(dc => dc.region === effective)
    const dcs = regionDcs.length ? regionDcs : dataCenters.filter(dc => dc.name === effective)
    if (!dcs.length) return new Set([effective])
    return new Set(dcs.flatMap(dc => dc.worlds.flatMap(id => {
      const name = nameById.get(id)
      return name ? [name] : []
    })))
  }

  function scopedWorldIds(scope: string): number[] {
    const effective = normalizeScope(scope)
    if (!effective) return []
    const regionDcs = dataCenters.filter(dc => dc.region === effective)
    const dcs = regionDcs.length ? regionDcs : dataCenters.filter(dc => dc.name === effective)
    if (dcs.length) {
      const seen = new Set<number>()
      const result: number[] = []
      for (const dc of dcs) {
        for (const id of dc.worlds) {
          if (!seen.has(id) && nameById.has(id)) {
            seen.add(id)
            result.push(id)
          }
        }
      }
      return result
    }
    const singleId = idByName.get(effective)
    return singleId != null ? [singleId] : []
  }

  return {
    dataCenters,
    ready: dataCenters.length > 0 && worlds.length > 0,
    worldName: (id: number) => nameById.get(id) ?? null,
    worldIdByName: (name: string) => idByName.get(name) ?? null,
    dcNameById: (id: number) => dcById.get(id) ?? null,
    dcNameByWorldName: (name: string) => dcByName.get(name) ?? null,
    regionById: (id: number) => regionById.get(id) ?? null,
    regionByWorldName: (name: string) => regionByName.get(name) ?? null,
    regionByDcName: (dcName: string) => regionByDcName.get(dcName) ?? null,
    regionByScope,
    isUnifiedScopeRegion: isUnifiedRegion,
    isUnifiedWorldId: (id: number) => {
      const region = regionById.get(id)
      return region ? isUnifiedRegion(region) : false
    },
    isUnifiedWorldName: (name: string) => {
      const region = regionByName.get(name)
      return region ? isUnifiedRegion(region) : false
    },
    normalizeScope,
    scopedWorldNames,
    scopedWorldIds,
    filterRows<T extends { worldName?: string }>(rows: T[], scope: string): T[] {
      // Preserve the web page's fallback when metadata could not be loaded.
      if (!dataCenters.length || !worlds.length) return rows
      const effective = normalizeScope(scope)
      const names = scopedWorldNames(effective)
      return rows.filter(row => row.worldName
        ? names.has(row.worldName)
        : names.size === 1 && names.has(effective))
    },
  }
}

export type WorldDirectory = ReturnType<typeof createWorldDirectory>
