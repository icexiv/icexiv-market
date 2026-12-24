import {
  DB_ORIGIN,
  GATHER_JOB_LABELS,
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  getItemIconUrl,
  getItemName,
  RETAINER_KIND_LABELS,
  type CompactRecipe,
  type ItemExtraEntry,
  type ItemSources,
  type RecipeProductUse,
} from '@xiv-market/shared'
import { formatGil } from './format'

export interface MetaTagEntry {
  key: string
  category: string
  prefix?: string
  label: string
  sub?: string
  tooltip: string
  searchText: string
  href: string
  dotClass: string
  iconUrls: string[]
  gilAlert?: boolean
}

/** 测量前 N 项候选标签即可撑满任意超宽屏，避免 700+ 用途时挂载大量隐藏节点 */
export const MAX_MEASURED_META_CHIPS = 24
export const CHIP_ROW_GAP_PX = 6

const RESTRICTED_LABELS: Record<'housing' | 'tribe' | 'quest', string> = {
  housing: '房屋素材商',
  tribe: '友好部族商店',
  quest: '需任务解锁',
}

function formatRestrictedLabel(restricted: boolean | 'housing' | 'tribe' | 'quest' | undefined): string | undefined {
  if (!restricted) return undefined
  if (restricted === true) return '需前置条件'
  return RESTRICTED_LABELS[restricted]
}

const EXTRA_SOURCE_META: Record<string, { label: string; anchor: string; dotClass: string; category: string }> = {
  d: { label: '副本掉落', anchor: 'source-dungeon', dotClass: 'bg-rose-500', category: '其他来源' },
  du: { label: '副本掉落', anchor: 'source-dungeon', dotClass: 'bg-rose-500', category: '其他来源' },
  tr: { label: '寻宝/探险', anchor: 'item-sources', dotClass: 'bg-amber-600', category: '其他来源' },
  v: { label: '探索/深层迷宫', anchor: 'item-sources', dotClass: 'bg-indigo-500', category: '其他来源' },
  mo: { label: '怪物掉落', anchor: 'item-sources', dotClass: 'bg-rose-500', category: '其他来源' },
  ac: { label: '成就奖励', anchor: 'item-sources', dotClass: 'bg-violet-500', category: '任务与理符' },
  ds: { label: '分解获取', anchor: 'item-sources', dotClass: 'bg-slate-500', category: '其他来源' },
}

const EXTRA_USE_META: Record<string, { label: string; anchor: string; dotClass: string; category: string }> = {
  lv: { label: '理符提交', anchor: 'use-leve', dotClass: 'bg-amber-600', category: '其他用途' },
  q: { label: '任务提交', anchor: 'use-quest', dotClass: 'bg-violet-500', category: '其他用途' },
  e: { label: '兑换素材', anchor: 'use-exchange', dotClass: 'bg-amber-500', category: '其他用途' },
  cc: { label: '部队合建', anchor: 'use-company_craft', dotClass: 'bg-sky-600', category: '其他用途' },
  mo: { label: '收藏/筹备', anchor: 'item-uses', dotClass: 'bg-indigo-500', category: '其他用途' },
  r: { label: '合成配方', anchor: 'use-recipe', dotClass: 'bg-emerald-600', category: '用于合成' },
}

export function buildDbAnchorHref(itemId: number, anchor: string): string {
  return `${DB_ORIGIN}/items/${itemId}.html#${anchor}`
}

export function buildDbItemHref(itemId: number): string {
  return `${DB_ORIGIN}/items/${itemId}.html`
}

/**
 * 纯函数：根据容器可用宽度与各标签真实宽度，动态计算单行最多能完整放下的标签数量。
 * - 全部标签能完整放进单行时，返回 `totalCount`（`overflowCount === 0`，不渲染折叠按钮）；
 * - 真正超出时，预留右侧 `+N 项 ▾` 按钮与间距后尽可能多地铺满，且保证至少保留 1 项（窄屏由 CSS 截断防溢出）。
 */
export function computeSingleRowVisibleCount(params: {
  containerWidth: number
  chipWidths: readonly number[]
  totalCount: number
  gap: number
  moreButtonWidth: number
}): number {
  const { containerWidth, chipWidths, totalCount, gap, moreButtonWidth } = params
  if (totalCount <= 0 || chipWidths.length === 0) return 0
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return Math.min(totalCount, 1)
  }

  // 1. 若已测完所有条目且总宽不超容器，全部直接显示，零折叠按钮
  if (chipWidths.length >= totalCount) {
    let totalWidth = 0
    for (let i = 0; i < totalCount; i++) {
      if (i > 0) totalWidth += gap
      totalWidth += chipWidths[i]!
    }
    if (totalWidth <= containerWidth + 0.5) {
      return totalCount
    }
  }

  // 2. 确实超出：为右侧「+N 项 ▾」与间距预留宽度，尽可能铺满前 k 项（至少保留 1 项，至多 totalCount - 1）
  const available = containerWidth - moreButtonWidth - gap
  const maxCheck = Math.min(chipWidths.length, totalCount - 1)
  let used = 0
  let count = 0
  for (let i = 0; i < maxCheck; i++) {
    const w = chipWidths[i]!
    const nextUsed = count === 0 ? w : used + gap + w
    if (nextUsed <= available + 0.5) {
      used = nextUsed
      count++
    } else {
      break
    }
  }

  return Math.max(1, Math.min(count, totalCount - 1))
}

/**
 * 构建平铺的「来源」条目列表：
 * - 每条制作配方均为独立标签（不再人为捏成「制作 ×N」伪折叠），各自直跳 DB `#recipe-{id}`；
 * - 完整覆盖 market.json 全部 8 个来源键（g/e/q/ga/fi/rt/cc/lv）及未来增量键。
 */
export function buildSourceTagEntries(params: {
  itemId: number
  sources: ItemSources | null
  recipes?: readonly CompactRecipe[]
  marketMinPrice?: number | null
}): MetaTagEntry[] {
  const { itemId, sources: s, recipes = [], marketMinPrice } = params
  const list: MetaTagEntry[] = []

  // 1. 制作配方平铺作为独立来源标签（职业图标 + 职业名 + 等级星级，直跳 DB #recipe-{id}）
  for (const r of recipes) {
    const jobName = getCraftJobName(r.job)
    const levelText = r.level > 0 ? `Lv.${r.level}${r.stars ? '★'.repeat(r.stars) : ''}` : ''
    const label = levelText ? `${jobName} ${levelText}` : jobName
    list.push({
      key: `recipe-${r.id}`,
      category: '制作配方',
      label,
      sub: r.yield > 1 ? `产×${r.yield}` : undefined,
      tooltip: `在 IceXIV DB 查看${jobName}制作配方`,
      searchText: `制作 配方 ${jobName} ${levelText} ${r.id}`.toLowerCase(),
      href: buildDbAnchorHref(itemId, `recipe-${r.id}`),
      dotClass: 'bg-emerald-600',
      iconUrls: getIconUrl(getCraftJobIconId(r.job)),
    })
  }

  if (s) {
    if (s.gilShop && s.gilShop.price > 0) {
      const cheaper = marketMinPrice != null && marketMinPrice > 0 && s.gilShop.price < marketMinPrice
      const restrictText = formatRestrictedLabel(s.gilShop.restricted)
      list.push({
        key: 'gil',
        category: 'NPC 商店',
        label: `商店 ${formatGil(s.gilShop.price)} Gil`,
        sub: cheaper ? '低于板子' : restrictText,
        tooltip: '在 IceXIV DB 查看金币商店来源',
        searchText: `商店 金币 npc ${s.gilShop.price} ${restrictText ?? ''}`.toLowerCase(),
        href: buildDbAnchorHref(itemId, 'source-shop_gil'),
        dotClass: 'bg-destructive',
        iconUrls: [],
        gilAlert: cheaper,
      })
    }

    if (s.gathering && s.gathering.length > 0) {
      for (const g of s.gathering) {
        const jobLabel = GATHER_JOB_LABELS[g.job]
        list.push({
          key: `gather-${g.job}-${g.level}-${g.limited ? 1 : 0}`,
          category: '采集与探险',
          label: `${jobLabel} Lv.${g.level}`,
          sub: g.limited ? '限时' : undefined,
          tooltip: '在 IceXIV DB 查看采集点',
          searchText: `采集 ${jobLabel} lv.${g.level} ${g.limited ? '限时' : ''}`.toLowerCase(),
          href: buildDbAnchorHref(itemId, 'source-gathering'),
          dotClass: 'bg-emerald-600',
          iconUrls: [],
        })
      }
    } else if (s.hasGathering) {
      list.push({
        key: 'ga',
        category: '采集与探险',
        label: '采集',
        tooltip: '在 IceXIV DB 查看采集点',
        searchText: '采集 采矿 园艺 gathering',
        href: buildDbAnchorHref(itemId, 'source-gathering'),
        dotClass: 'bg-emerald-600',
        iconUrls: [],
      })
    }

    if (s.hasFishing) {
      list.push({
        key: 'fi',
        category: '采集与探险',
        label: '捕鱼',
        tooltip: '在 IceXIV DB 查看钓场与刺鱼来源',
        searchText: '捕鱼 钓鱼 钓场 刺鱼 fishing',
        href: buildDbAnchorHref(itemId, 'source-fishing'),
        dotClass: 'bg-cyan-600',
        iconUrls: [],
      })
    }

    if (s.retainer) {
      const label = RETAINER_KIND_LABELS[s.retainer.kind]
      list.push({
        key: `retainer-${s.retainer.kind}-${s.retainer.level}`,
        category: '采集与探险',
        label: `${label} Lv.${s.retainer.level}`,
        tooltip: '在 IceXIV DB 查看雇员探险',
        searchText: `雇员 探险 ${label} lv.${s.retainer.level}`.toLowerCase(),
        href: buildDbAnchorHref(itemId, 'source-retainer'),
        dotClass: 'bg-sky-600',
        iconUrls: [],
      })
    } else if (s.hasRetainer) {
      list.push({
        key: 'rt',
        category: '采集与探险',
        label: '雇员筹集',
        tooltip: '在 IceXIV DB 查看雇员筹集',
        searchText: '雇员 筹集 探险 retainer',
        href: buildDbAnchorHref(itemId, 'source-retainer'),
        dotClass: 'bg-sky-600',
        iconUrls: [],
      })
    }

    if (s.hasCompanyCraft) {
      list.push({
        key: 'cc',
        category: '制作配方',
        label: '部队合建',
        tooltip: '在 IceXIV DB 查看部队合建配方',
        searchText: '部队 合建 飞空艇 潜水艇 company craft',
        href: buildDbAnchorHref(itemId, 'source-company_craft'),
        dotClass: 'bg-indigo-600',
        iconUrls: [],
      })
    }

    if (s.leveCount && s.leveCount > 0) {
      list.push({
        key: 'lv',
        category: '任务与理符',
        label: s.leveCount > 1 ? `理符 ×${s.leveCount}` : '理符奖励',
        tooltip: '在 IceXIV DB 查看理符任务奖励',
        searchText: '理符 任务 奖励 leve',
        href: buildDbAnchorHref(itemId, 'source-leve'),
        dotClass: 'bg-amber-600',
        iconUrls: [],
      })
    }

    if (s.questCount && s.questCount > 0) {
      list.push({
        key: 'quest',
        category: '任务与理符',
        label: s.questCount > 1 ? `任务 ×${s.questCount}` : '任务奖励',
        tooltip: '在 IceXIV DB 查看任务奖励',
        searchText: '任务 奖励 quest',
        href: buildDbAnchorHref(itemId, 'source-quest'),
        dotClass: 'bg-violet-500',
        iconUrls: [],
      })
    }

    for (const ex of s.exchanges ?? []) {
      const currencyName = ex.currencyLabel || (ex.currencyItemId ? getItemName(ex.currencyItemId) : ex.currencyKey)
      const iconUrls = ex.currencyIcon
        ? getIconUrl(ex.currencyIcon)
        : ex.currencyItemId
          ? getItemIconUrl(ex.currencyItemId)
          : []
      list.push({
        key: `ex-${ex.currencyKey}-${ex.cost}-${ex.receive ?? 1}`,
        category: '货币兑换',
        prefix: '兑换',
        label: `${currencyName} ×${formatGil(ex.cost)}`,
        sub: ex.receive && ex.receive > 1 ? `得 ×${ex.receive}` : undefined,
        tooltip: `在 IceXIV DB 查看「${currencyName}」兑换详情`,
        searchText: `兑换 ${currencyName} ${ex.currencyKey} ${ex.currencyItemId ?? ''}`.toLowerCase(),
        href: buildDbAnchorHref(itemId, 'source-shop_exchange'),
        dotClass: 'bg-amber-500',
        iconUrls,
      })
    }

    if (s.dungeonCount && s.dungeonCount > 0) {
      list.push({
        key: 'dungeon',
        category: '其他来源',
        label: s.dungeonCount > 1 ? `副本 ×${s.dungeonCount}` : '副本掉落',
        tooltip: '在 IceXIV DB 查看副本来源',
        searchText: '副本 掉落 dungeon',
        href: buildDbAnchorHref(itemId, 'source-dungeon'),
        dotClass: 'bg-rose-500',
        iconUrls: [],
      })
    }

    for (const extra of s.extra ?? []) {
      const meta = EXTRA_SOURCE_META[extra.key]
      const baseLabel = meta?.label ?? extra.key
      list.push({
        key: `extra-src-${extra.key}`,
        category: meta?.category ?? '其他来源',
        label: extra.count && extra.count > 1 ? `${baseLabel} ×${extra.count}` : baseLabel,
        tooltip: '在 IceXIV DB 查看来源详情',
        searchText: `${baseLabel} ${extra.key}`.toLowerCase(),
        href: buildDbAnchorHref(itemId, meta?.anchor ?? 'item-sources'),
        dotClass: meta?.dotClass ?? 'bg-muted-foreground',
        iconUrls: [],
      })
    }
  }

  return list
}

export function buildUseTagEntries(params: {
  itemId: number
  uses?: readonly RecipeProductUse[]
  extraUses?: readonly ItemExtraEntry[]
}): MetaTagEntry[] {
  const { itemId, uses = [], extraUses = [] } = params
  const list: MetaTagEntry[] = []

  for (const extra of extraUses) {
    if (extra.key === 'r' && uses.length > 0) continue
    const meta = EXTRA_USE_META[extra.key]
    const baseLabel = meta?.label ?? extra.key
    list.push({
      key: `extra-use-${extra.key}`,
      category: meta?.category ?? '其他用途',
      label: extra.count && extra.count > 1 ? `${baseLabel} ×${extra.count}` : baseLabel,
      tooltip: '在 IceXIV DB 查看该用途详情',
      searchText: `${baseLabel} ${extra.key}`.toLowerCase(),
      href: buildDbAnchorHref(itemId, meta?.anchor ?? 'item-uses'),
      dotClass: meta?.dotClass ?? 'bg-muted-foreground',
      iconUrls: [],
    })
  }

  for (const u of uses) {
    const name = getItemName(u.resultItemId)
    const jobText = u.jobs.map(getCraftJobName).join('/')
    list.push({
      key: `use-recipe-${u.resultItemId}`,
      category: '用于合成',
      label: name,
      sub: u.quantity > 1 ? `×${u.quantity}` : undefined,
      tooltip: `在 IceXIV DB 查看「${name}」（${jobText}，每次消耗 ×${u.quantity}）`,
      searchText: `${name} ${u.resultItemId} ${jobText}`.toLowerCase(),
      href: buildDbItemHref(u.resultItemId),
      dotClass: 'bg-emerald-600',
      iconUrls: getItemIconUrl(u.resultItemId),
    })
  }

  return list
}
