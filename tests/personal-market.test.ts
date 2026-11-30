import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_FAVORITE_GROUP as DEFAULT, emptyPersonalMarket, parsePersonalMarket,
  DEFAULT_RECENT_ITEM_LIMIT, RECENT_ITEM_LIMITS, updatePersonalMarket, type PersonalMarketChange,
} from '../packages/shared/src/personal-market'

function apply(...changes: PersonalMarketChange[]) {
  return changes.reduce((data, change) => updatePersonalMarket(data, change), emptyPersonalMarket())
}

describe('personal market data', () => {
  test('creating a group with a favorite moves it out of default and allows other custom memberships', () => {
    const state = apply(
      { type: 'set-favorite', groupId: DEFAULT, itemId: 8, saved: true },
      { type: 'create-group', groupId: 'grp_materials', details: { name: '材料', color: 'teal' }, itemId: 8 },
      { type: 'set-favorite', groupId: 'grp_materials', itemId: 8, saved: true },
      { type: 'create-group', groupId: 'grp_other', details: { name: '其他', color: null }, itemId: 8 },
      { type: 'edit-group', groupId: 'grp_materials', details: { name: ' 生产材料 ', color: 'blue' } },
    )
    expect(state.favorites.groups.grp_materials).toEqual({ name: '生产材料', color: 'blue', itemIds: [8] })
    expect(state.favorites.groups[DEFAULT]!.itemIds).toEqual([])
    const next = updatePersonalMarket(state, { type: 'set-favorite', groupId: 'grp_materials', itemId: 8, saved: false })
    expect(next.favorites.groups.grp_other!.itemIds).toEqual([8])
    expect(next.favorites.groups.grp_materials!.itemIds).toEqual([])
    expect(updatePersonalMarket(state, { type: 'set-favorite', groupId: DEFAULT, itemId: 8, saved: true })).toBe(state)
  })

  test('deleting a group rescues only items that are not in another group', () => {
    const state = apply(
      { type: 'create-group', groupId: 'grp_source', details: { name: '来源', color: null }, itemId: 8 },
      { type: 'set-favorite', groupId: 'grp_source', itemId: 9, saved: true },
      { type: 'create-group', groupId: 'grp_other', details: { name: '其他', color: 'rose' }, itemId: 8 },
      { type: 'delete-group', groupId: 'grp_source' },
    )
    expect(Object.keys(state.favorites.groups)).toEqual([DEFAULT, 'grp_other'])
    expect(state.favorites.groups[DEFAULT]!.itemIds).toEqual([9])
    expect(state.favorites.groups.grp_other!.itemIds).toEqual([8])
    expect(() => updatePersonalMarket(state, { type: 'delete-group', groupId: DEFAULT })).toThrow()
    expect(() => updatePersonalMarket(state, { type: 'edit-group', groupId: DEFAULT, details: { name: '染剂', color: 'rose' } })).toThrow()
    expect(() => updatePersonalMarket(state, { type: 'set-favorite', groupId: 'grp_source', itemId: 42, saved: true })).toThrow()
  })

  test('quick favorite only toggles a single membership; clearing every group requires an explicit operation', () => {
    const defaultOnly = apply({ type: 'toggle-quick-favorite', itemId: 8 })
    expect(defaultOnly.favorites.groups[DEFAULT]!.itemIds).toEqual([8])
    expect(updatePersonalMarket(defaultOnly, { type: 'toggle-quick-favorite', itemId: 8 })).toEqual(emptyPersonalMarket())
    const state = apply(
      { type: 'toggle-quick-favorite', itemId: 8 },
      { type: 'create-group', groupId: 'grp_custom', details: { name: '染剂', color: null }, itemId: 8 },
      { type: 'set-favorite', groupId: 'grp_custom', itemId: 9, saved: true },
      { type: 'create-group', groupId: 'grp_other', details: { name: '其他', color: null } },
      { type: 'set-favorite', groupId: 'grp_other', itemId: 8, saved: true },
      { type: 'record-visit', itemId: 8, visitedAt: 100 },
    )
    expect(state.favorites.groups[DEFAULT]!.itemIds).toEqual([])
    expect(updatePersonalMarket(state, { type: 'toggle-quick-favorite', itemId: 8 })).toBe(state)
    const removed = updatePersonalMarket(state, { type: 'clear-item-favorites', itemId: 8 })
    expect(removed.favorites.groups[DEFAULT]!.itemIds).toEqual([])
    expect(removed.favorites.groups.grp_other!.itemIds).toEqual([])
    expect(removed.favorites.groups.grp_custom!.itemIds).toEqual([9])
    expect(removed.recentItems).toBe(state.recentItems)
    const oneCustom = updatePersonalMarket(state, { type: 'set-favorite', groupId: 'grp_other', itemId: 8, saved: false })
    expect(updatePersonalMarket(oneCustom, { type: 'toggle-quick-favorite', itemId: 8 })).toEqual(removed)
  })

  test('normalizes old snapshots with an edited default and duplicate custom memberships', () => {
    const data = emptyPersonalMarket()
    data.favorites.groups[DEFAULT] = { name: '旧名称', color: 'teal', itemIds: [1, 2] }
    data.favorites.groups.grp_dye = { name: '染剂', color: 'rose', itemIds: [2, 3] }
    const parsed = parsePersonalMarket(JSON.stringify(data))
    expect(parsed.favorites.groups[DEFAULT]).toEqual({ name: '未分组', color: null, itemIds: [1] })
    expect(parsed.favorites.groups.grp_dye).toEqual(data.favorites.groups.grp_dye)
  })

  test('records a bounded, deduplicated recency list and clears it without changing favorites', () => {
    const state = apply(
      { type: 'set-favorite', groupId: DEFAULT, itemId: 1, saved: true },
      ...Array.from({ length: 150 }, (_, i) => ({ type: 'record-visit' as const, itemId: i + 1, visitedAt: i + 1 })),
      { type: 'record-visit', itemId: 20, visitedAt: 200 },
    )
    expect(state.recentItems).toHaveLength(DEFAULT_RECENT_ITEM_LIMIT)
    expect(state.recentItems[0]).toEqual({ itemId: 20, visitedAt: 200 })
    expect(state.recentItems.filter(entry => entry.itemId === 20)).toHaveLength(1)
    const cleared = updatePersonalMarket(state, { type: 'clear-history' })
    expect(cleared.recentItems).toEqual([])
    expect(cleared.favorites).toBe(state.favorites)
  })

  test('retains the newest entries for each item limit and leaves favorites unchanged', () => {
    const state = apply(
      { type: 'set-favorite', groupId: DEFAULT, itemId: 1, saved: true },
      { type: 'set-history-item-limit', itemLimit: 100 },
      ...Array.from({ length: 100 }, (_, i) => ({ type: 'record-visit' as const, itemId: i + 1, visitedAt: i + 1 })),
    )
    for (const itemLimit of RECENT_ITEM_LIMITS) {
      const limited = updatePersonalMarket(state, { type: 'set-history-item-limit', itemLimit })
      expect(limited.recentItems).toEqual(state.recentItems.slice(0, itemLimit))
      expect(limited.favorites).toBe(state.favorites)
      expect(parsePersonalMarket(JSON.stringify(limited))).toEqual(limited)
      const visited = updatePersonalMarket(limited, { type: 'record-visit', itemId: 101, visitedAt: 101 })
      expect(visited.recentItems).toHaveLength(itemLimit)
      expect(visited.recentItems[0]!.itemId).toBe(101)
    }
    const smallest = updatePersonalMarket(state, { type: 'set-history-item-limit', itemLimit: 5 })
    const raised = updatePersonalMarket(smallest, { type: 'set-history-item-limit', itemLimit: 100 })
    expect(raised.recentItems).toEqual(smallest.recentItems)
    expect(updatePersonalMarket(smallest, { type: 'clear-history' }).recentItemLimit).toBe(5)
  })

  test('migrates older page limits without losing saved visits', () => {
    const { favorites } = emptyPersonalMarket()
    for (const [recentPageLimit, count, recentItemLimit] of [
      [1, 5, 5], [5, 25, 50], [20, 100, 100], [undefined, 100, 100],
    ] as const) {
      const recentItems = Array.from({ length: count }, (_, i) => ({ itemId: count - i, visitedAt: count - i }))
      const migrated = parsePersonalMarket(JSON.stringify({ schemaVersion: 1, favorites, recentItems, recentPageLimit }))
      expect(migrated).toEqual({ schemaVersion: 2, favorites, recentItems, recentItemLimit })
    }
    expect(() => parsePersonalMarket(JSON.stringify({ schemaVersion: 1, favorites, recentItems: [], recentPageLimit: 2 }))).toThrow()
  })

  test('backs up both sections together and rejects invalid or future snapshots', () => {
    const state = apply(
      { type: 'set-favorite', groupId: DEFAULT, itemId: 8, saved: true },
      { type: 'record-visit', itemId: 8, visitedAt: 100 },
    )
    expect(parsePersonalMarket(JSON.stringify(state))).toEqual(state)
    expect(() => parsePersonalMarket('{broken')).toThrow()
    expect(() => parsePersonalMarket(JSON.stringify({ ...state, schemaVersion: 3 }))).toThrow()
    expect(() => parsePersonalMarket(JSON.stringify({ ...state, recentItemLimit: 25 }))).toThrow()
    expect(() => parsePersonalMarket(JSON.stringify({ ...state, favorites: { groups: {} } }))).toThrow()
    expect(() => parsePersonalMarket(JSON.stringify({ ...state, recentItems: [{ itemId: 8, visitedAt: 9e15 }] }))).toThrow()
    expect(() => parsePersonalMarket(JSON.stringify({ ...state, favorites: { groups: { ...state.favorites.groups, constructor: state.favorites.groups[DEFAULT] } } }))).toThrow()
  })
})
