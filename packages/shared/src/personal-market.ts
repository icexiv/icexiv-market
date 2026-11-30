export const DEFAULT_FAVORITE_GROUP = 'default'
const DEFAULT_FAVORITE_DETAILS: FavoriteGroupDetails = { name: '未分组', color: null }
export const RECENT_ITEMS_PER_PAGE = 5
export const RECENT_ITEM_LIMITS = [5, 20, 50, 100] as const
export type RecentItemLimit = (typeof RECENT_ITEM_LIMITS)[number]
export const DEFAULT_RECENT_ITEM_LIMIT: RecentItemLimit = 20
export const FAVORITE_GROUP_NAME_LIMIT = 32
export const FAVORITE_COLORS = ['teal', 'blue', 'violet', 'rose', 'amber'] as const

export type FavoriteColor = (typeof FAVORITE_COLORS)[number]
export interface FavoriteGroup {
  name: string
  color: FavoriteColor | null
  itemIds: number[]
}
export type FavoriteGroupDetails = Pick<FavoriteGroup, 'name' | 'color'>
export interface RecentItem {
  itemId: number
  visitedAt: number
}
export interface PersonalMarketData {
  schemaVersion: 2
  favorites: { groups: Record<string, FavoriteGroup> }
  recentItems: RecentItem[]
  recentItemLimit: RecentItemLimit
}

export function emptyPersonalMarket(): PersonalMarketData {
  return {
    schemaVersion: 2,
    favorites: { groups: { [DEFAULT_FAVORITE_GROUP]: { ...DEFAULT_FAVORITE_DETAILS, itemIds: [] } } },
    recentItems: [],
    recentItemLimit: DEFAULT_RECENT_ITEM_LIMIT,
  }
}

export function isMarketItemId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

function isVisitTime(value: unknown): value is number {
  return isMarketItemId(value) && value <= 8.64e15
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isGroupId(id: string) {
  return id === DEFAULT_FAVORITE_GROUP || /^grp_[a-z0-9-]{1,64}$/.test(id)
}

function isColor(value: unknown): value is FavoriteGroup['color'] {
  return value === null || FAVORITE_COLORS.some(color => color === value)
}

function cleanGroupDetails(value: Record<string, unknown>): FavoriteGroupDetails | null {
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  return name && name.length <= FAVORITE_GROUP_NAME_LIMIT && isColor(value.color) ? { name, color: value.color } : null
}

function isRecentItemLimit(value: unknown): value is RecentItemLimit {
  return RECENT_ITEM_LIMITS.some(limit => limit === value)
}

function migrateRecentPageLimit(value: unknown): RecentItemLimit | undefined {
  if (value === 1) return 5
  // The old five-page option held 25 items. Round up so migration does not remove visits.
  if (value === 5) return 50
  if (value === 20 || value === undefined) return 100
}

function trimRecent(items: RecentItem[], itemLimit: RecentItemLimit) {
  const seen = new Set<number>()
  return items.filter(({ itemId }) => {
    if (seen.has(itemId)) return false
    seen.add(itemId)
    return true
  }).slice(0, itemLimit)
}

/** Reject malformed or unknown formats rather than silently replacing a user's backup. */
export function parsePersonalMarket(json: string): PersonalMarketData {
  const value: unknown = JSON.parse(json)
  const invalid = () => new Error('无法识别个人市场数据格式')
  if (!isRecord(value) || (value.schemaVersion !== 1 && value.schemaVersion !== 2) || !isRecord(value.favorites) ||
    !isRecord(value.favorites.groups) || !Array.isArray(value.recentItems)) throw invalid()
  const recentItemLimit = value.schemaVersion === 1 ? migrateRecentPageLimit(value.recentPageLimit) : value.recentItemLimit
  if (!isRecentItemLimit(recentItemLimit)) throw invalid()

  const groups: PersonalMarketData['favorites']['groups'] = {}
  for (const [id, group] of Object.entries(value.favorites.groups)) {
    if (!isGroupId(id) || !isRecord(group) || !Array.isArray(group.itemIds) || !group.itemIds.every(isMarketItemId)) {
      throw invalid()
    }
    const details = cleanGroupDetails(group)
    if (!details) throw invalid()
    groups[id] = { ...details, itemIds: [...new Set<number>(group.itemIds)] }
  }
  const defaultGroup = groups[DEFAULT_FAVORITE_GROUP]
  if (!defaultGroup) throw invalid()
  const groupedItems = new Set(Object.entries(groups).flatMap(([id, group]) => id === DEFAULT_FAVORITE_GROUP ? [] : group.itemIds))
  groups[DEFAULT_FAVORITE_GROUP] = {
    ...DEFAULT_FAVORITE_DETAILS,
    itemIds: defaultGroup.itemIds.filter(id => !groupedItems.has(id)),
  }

  const recentItems = value.recentItems.map((entry: unknown): RecentItem => {
    if (!isRecord(entry) || !isMarketItemId(entry.itemId) || !isVisitTime(entry.visitedAt)) throw invalid()
    return { itemId: entry.itemId, visitedAt: entry.visitedAt }
  }).sort((a, b) => b.visitedAt - a.visitedAt)
  return { schemaVersion: 2, favorites: { groups }, recentItems: trimRecent(recentItems, recentItemLimit), recentItemLimit }
}

export type PersonalMarketChange =
  | { type: 'create-group'; groupId: string; details: FavoriteGroupDetails; itemId?: number }
  | { type: 'edit-group'; groupId: string; details: FavoriteGroupDetails }
  | { type: 'delete-group'; groupId: string }
  | { type: 'set-favorite'; groupId: string; itemId: number; saved: boolean }
  | { type: 'toggle-quick-favorite'; itemId: number }
  | { type: 'clear-item-favorites'; itemId: number }
  | { type: 'record-visit'; itemId: number; visitedAt: number }
  | { type: 'set-history-item-limit'; itemLimit: RecentItemLimit }
  | { type: 'clear-history' }

function removeFromGroups(groups: PersonalMarketData['favorites']['groups'], itemId: number) {
  for (const [id, group] of Object.entries(groups)) {
    if (group.itemIds.includes(itemId)) {
      groups[id] = { ...group, itemIds: group.itemIds.filter(id => id !== itemId) }
    }
  }
}

function assignFavorite(groups: PersonalMarketData['favorites']['groups'], groupId: string, itemId: number) {
  if (groupId !== DEFAULT_FAVORITE_GROUP) {
    const group = groups[DEFAULT_FAVORITE_GROUP]!
    if (group.itemIds.includes(itemId)) {
      groups[DEFAULT_FAVORITE_GROUP] = { ...group, itemIds: group.itemIds.filter(id => id !== itemId) }
    }
  }
  const group = groups[groupId]!
  groups[groupId] = { ...group, itemIds: [itemId, ...group.itemIds] }
}

export function updatePersonalMarket(data: PersonalMarketData, change: PersonalMarketChange): PersonalMarketData {
  if (change.type === 'record-visit') {
    if (!isMarketItemId(change.itemId) || !isVisitTime(change.visitedAt)) return data
    const { itemId, visitedAt } = change
    return { ...data, recentItems: trimRecent([{ itemId, visitedAt }, ...data.recentItems], data.recentItemLimit) }
  }
  if (change.type === 'clear-history') return data.recentItems.length ? { ...data, recentItems: [] } : data
  if (change.type === 'set-history-item-limit') {
    const { itemLimit } = change
    if (!isRecentItemLimit(itemLimit) || itemLimit === data.recentItemLimit) return data
    return {
      ...data,
      recentItemLimit: itemLimit,
      recentItems: data.recentItems.slice(0, itemLimit),
    }
  }

  if (change.type === 'toggle-quick-favorite' || change.type === 'clear-item-favorites') {
    const { itemId } = change
    if (!isMarketItemId(itemId)) return data
    const currentGroups = data.favorites.groups
    const savedGroups = Object.keys(currentGroups).filter(id => currentGroups[id]!.itemIds.includes(itemId))
    if (change.type === 'toggle-quick-favorite') {
      if (savedGroups.length > 1) return data
      const groupId = savedGroups[0] ?? DEFAULT_FAVORITE_GROUP
      return updatePersonalMarket(data, { type: 'set-favorite', groupId, itemId, saved: savedGroups.length === 0 })
    }
    if (!savedGroups.length) return data
    const groups = { ...currentGroups }
    removeFromGroups(groups, itemId)
    return { ...data, favorites: { groups } }
  }

  const { groupId } = change
  if (!isGroupId(groupId)) throw new Error('无效的分组')
  const groups = { ...data.favorites.groups }
  const group = groups[groupId]
  if (change.type === 'create-group') {
    const details = cleanGroupDetails(change.details)
    if (groupId === DEFAULT_FAVORITE_GROUP || group || !details) throw new Error('无法新建分组，请检查分组名称')
    groups[groupId] = { ...details, itemIds: [] }
    if (isMarketItemId(change.itemId)) assignFavorite(groups, groupId, change.itemId)
  } else {
    if (!group) throw new Error('该分组已不存在，请刷新后重试')
    if (change.type === 'edit-group') {
      if (groupId === DEFAULT_FAVORITE_GROUP) throw new Error('不能修改「未分组」')
      const details = cleanGroupDetails(change.details)
      if (!details) throw new Error('请检查分组名称')
      groups[groupId] = { ...group, ...details }
    } else if (change.type === 'set-favorite') {
      const { itemId, saved } = change
      if (!isMarketItemId(itemId) || group.itemIds.includes(itemId) === saved) return data
      // An ungrouped favorite must never displace existing group memberships.
      if (saved && groupId === DEFAULT_FAVORITE_GROUP && Object.values(groups).some(group => group.itemIds.includes(itemId))) return data
      if (saved) assignFavorite(groups, groupId, itemId)
      else groups[groupId] = { ...group, itemIds: group.itemIds.filter(id => id !== itemId) }
    } else {
      if (groupId === DEFAULT_FAVORITE_GROUP) throw new Error('不能删除「未分组」')
      delete groups[groupId]
      const remainingItems = new Set(Object.values(groups).flatMap(entry => entry.itemIds))
      const orphans = group.itemIds.filter(id => !remainingItems.has(id))
      const fallback = groups[DEFAULT_FAVORITE_GROUP]!
      if (orphans.length) groups[DEFAULT_FAVORITE_GROUP] = { ...fallback, itemIds: [...orphans, ...fallback.itemIds] }
    }
  }
  return { ...data, favorites: { groups } }
}
