import { createSignal } from 'solid-js'
import {
  DEFAULT_FAVORITE_GROUP, emptyPersonalMarket, parsePersonalMarket, updatePersonalMarket,
  type PersonalMarketChange, type PersonalMarketData,
} from '@xiv-market/shared'

const STORAGE_KEY = 'xiv-market:personal-data'
const [state, setState] = createSignal({
  data: emptyPersonalMarket(),
  readable: false,
})

function readLatest() {
  const json = window.localStorage.getItem(STORAGE_KEY)
  return json === null ? emptyPersonalMarket() : parsePersonalMarket(json)
}

function refresh() {
  try {
    setState({ data: readLatest(), readable: true })
  } catch {
    setState(previous => ({ ...previous, readable: false }))
  }
}

if (typeof window !== 'undefined') {
  refresh()
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY || event.key === null) refresh()
  })
}

export const personalMarket = () => state().data
export const personalMarketReadable = () => state().readable
export const favoriteGroups = () => personalMarket().favorites.groups
export const favoriteGroupIds = () => {
  const ids = Object.keys(favoriteGroups())
  if (ids[0] === DEFAULT_FAVORITE_GROUP) return ids
  return [DEFAULT_FAVORITE_GROUP, ...ids.filter(id => id !== DEFAULT_FAVORITE_GROUP)]
}

function persist(next: PersonalMarketData) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    throw new Error('未能保存到此浏览器，请检查站点存储权限或可用空间。')
  }
  setState({ data: next, readable: true })
}

export function changePersonalMarket(change: PersonalMarketChange) {
  // Read the latest snapshot so a stale tab doesn't overwrite unrelated changes.
  let latest: PersonalMarketData
  try {
    latest = readLatest()
  } catch {
    refresh()
    throw new Error('无法读取此浏览器中的个人数据，未保存本次修改。')
  }
  const next = updatePersonalMarket(latest, change)
  if (next === latest) setState({ data: latest, readable: true })
  else persist(next)
}

export function restorePersonalMarket(backup: PersonalMarketData, favoritesOnly: boolean) {
  // A full, explicitly confirmed restore can recover from an unreadable snapshot.
  if (!favoritesOnly) {
    persist(backup)
    return
  }
  let current: PersonalMarketData
  try {
    current = readLatest()
  } catch {
    throw new Error('无法读取当前的浏览记录，只能恢复完整备份。')
  }
  persist({ ...current, favorites: backup.favorites })
}

export function exportPersonalMarket() {
  return JSON.stringify(readLatest(), null, 2)
}
