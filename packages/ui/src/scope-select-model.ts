import {
  CHINA_REGION,
  LEGACY_CHINA_DC_GROUPS,
  LEGACY_CHINA_DC_NAMES,
  type WorldDirectory,
} from '@xiv-market/shared'

export type ScopeOptionItem = {
  type: 'region' | 'dc' | 'world'
  value: string
  label: string
  shortLabel: string
  /** 仅多 DC 区域（非统一互通区）填入，用于渲染 DcBadge */
  dcName?: string
  /** 关键词过滤匹配项（含服务器名、大区名、国服原大区名与俗称） */
  searchTokens: readonly string[]
}

export type ScopeDisplayEntry =
  | { kind: 'option'; option: ScopeOptionItem }
  | { kind: 'header'; id: string; label: string }

function collectRegionWorldNames(directory: WorldDirectory, region: string): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const dc of directory.dataCenters) {
    if (dc.region !== region) continue
    for (const worldId of dc.worlds) {
      const worldName = directory.worldName(worldId)
      if (worldName && !seen.has(worldName)) {
        seen.add(worldName)
        names.push(worldName)
      }
    }
  }
  return names
}

/**
 * 构建 ScopeSelect 的展示条目列表：
 * - 统一互通区（国服 / 单 DC 区域）：移除与「全区」重复的 DC 可选项；
 *   国服额外保留只读历史大区分隔头（原陆行鸟/原莫古力/原猫小胖/原豆豆柴），兼容上游合并前后的 dataCenters 结构。
 * - 多 DC 国际服区域（日本/北美/欧洲）：保持全区 → DC（带 DcBadge）→ 服务器的完整层级。
 */
export function buildScopeEntries(directory: WorldDirectory, region: string): ScopeDisplayEntry[] {
  const entries: ScopeDisplayEntry[] = [
    {
      kind: 'option',
      option: {
        type: 'region',
        value: region,
        label: `${region}（全区）`,
        shortLabel: '全区',
        searchTokens: [region, '全区'],
      },
    },
  ]

  const regionDcs = directory.dataCenters.filter((dc) => dc.region === region)
  const unified = directory.isUnifiedScopeRegion(region)

  if (unified && region === CHINA_REGION) {
    if (regionDcs.length > 1) {
      // 上游尚未合并：按旧四大区顺序生成只读历史分隔头（不生成可选 DC 项）
      const orderIndex = (name: string) => {
        const idx = (LEGACY_CHINA_DC_NAMES as readonly string[]).indexOf(name)
        return idx >= 0 ? idx : LEGACY_CHINA_DC_NAMES.length
      }
      const orderedDcs = [...regionDcs].sort((a, b) => orderIndex(a.name) - orderIndex(b.name))
      for (const dc of orderedDcs) {
        const groupMeta = LEGACY_CHINA_DC_GROUPS.find((g) => g.dcName === dc.name)
        const headerLabel = groupMeta?.label ?? `原${dc.name}`
        const worldNames = dc.worlds
          .map((id) => directory.worldName(id))
          .filter((name): name is string => Boolean(name))
        if (!worldNames.length) continue

        entries.push({ kind: 'header', id: `legacy:${dc.name}`, label: headerLabel })
        for (const worldName of worldNames) {
          entries.push({
            kind: 'option',
            option: {
              type: 'world',
              value: worldName,
              label: worldName,
              shortLabel: worldName,
              searchTokens: [
                worldName,
                dc.name,
                headerLabel,
                ...(groupMeta?.shortName ? [groupMeta.shortName] : []),
              ],
            },
          })
        }
      }
      return entries
    }

    // 上游已合并为单一「陆行鸟」DC（28 服）：按静态历史归属生成只读历史分隔头
    const allWorldNames = collectRegionWorldNames(directory, region)
    const available = new Set(allWorldNames)
    const placed = new Set<string>()

    for (const group of LEGACY_CHINA_DC_GROUPS) {
      const groupWorlds = group.worldNames.filter((name) => available.has(name))
      if (!groupWorlds.length) continue
      entries.push({ kind: 'header', id: `legacy:${group.dcName}`, label: group.label })
      for (const worldName of groupWorlds) {
        placed.add(worldName)
        entries.push({
          kind: 'option',
          option: {
            type: 'world',
            value: worldName,
            label: worldName,
            shortLabel: worldName,
            searchTokens: [worldName, group.dcName, group.label, group.shortName],
          },
        })
      }
    }

    // 兜底未来新增的国服服务器，避免被静态分组漏掉
    const remaining = allWorldNames.filter((name) => !placed.has(name))
    if (remaining.length) {
      entries.push({ kind: 'header', id: 'legacy:other', label: '其他服务器' })
      for (const worldName of remaining) {
        entries.push({
          kind: 'option',
          option: {
            type: 'world',
            value: worldName,
            label: worldName,
            shortLabel: worldName,
            searchTokens: [worldName],
          },
        })
      }
    }

    return entries
  }

  if (unified) {
    // 其他单 DC 互通区（如大洋洲 Materia）：去掉冗余 DC 级选项，直接列出服务器
    for (const worldName of collectRegionWorldNames(directory, region)) {
      entries.push({
        kind: 'option',
        option: {
          type: 'world',
          value: worldName,
          label: worldName,
          shortLabel: worldName,
          searchTokens: [worldName],
        },
      })
    }
    return entries
  }

  // 多 DC 国际服区域：保留完整的 DC 级选项与服务器列表
  for (const dc of regionDcs) {
    entries.push({
      kind: 'option',
      option: {
        type: 'dc',
        value: dc.name,
        label: `${dc.name}（大区全部）`,
        shortLabel: dc.name,
        dcName: dc.name,
        searchTokens: [dc.name, `${dc.name}（大区全部）`, '大区'],
      },
    })
    for (const worldId of dc.worlds) {
      const worldName = directory.worldName(worldId)
      if (!worldName) continue
      entries.push({
        kind: 'option',
        option: {
          type: 'world',
          value: worldName,
          label: worldName,
          shortLabel: worldName,
          dcName: dc.name,
          searchTokens: [worldName, dc.name],
        },
      })
    }
  }

  return entries
}

function matchesQuery(option: ScopeOptionItem, normalizedQuery: string): boolean {
  return option.searchTokens.some((token) => token.toLowerCase().includes(normalizedQuery))
}

/**
 * 按关键词过滤 ScopeSelect 条目：自动裁剪空分组头，仅保留命中项及其所属非空只读分组头。
 */
export function filterScopeEntries(
  entries: readonly ScopeDisplayEntry[],
  query: string,
): ScopeDisplayEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...entries]

  const result: ScopeDisplayEntry[] = []
  let pendingHeader: Extract<ScopeDisplayEntry, { kind: 'header' }> | null = null

  for (const entry of entries) {
    if (entry.kind === 'header') {
      pendingHeader = entry
      continue
    }
    if (!matchesQuery(entry.option, q)) continue
    if (pendingHeader) {
      result.push(pendingHeader)
      pendingHeader = null
    }
    result.push(entry)
  }

  return result
}

export function extractScopeOptions(entries: readonly ScopeDisplayEntry[]): ScopeOptionItem[] {
  const options: ScopeOptionItem[] = []
  for (const entry of entries) {
    if (entry.kind === 'option') options.push(entry.option)
  }
  return options
}
