import { expect, test } from 'bun:test'
import { createMarketListCache } from '../packages/ui/src/market-list-cache'

const signal = () => new AbortController().signal
const row = (itemId: number, price = 100) => ({ itemId, nq: { minListingPrice: price }, hq: {} })

test('combines visible lists and fetches only missing or expired items in the same region', async () => {
  let time = 0
  const calls: [string, number[]][] = []
  const cache = createMarketListCache(async (region, ids) => {
    calls.push([region, ids])
    return ids.filter(id => id !== 4).map(id => row(id))
  }, () => {}, () => time)
  const [favorites, search] = await Promise.all([
    cache.load('CN', [2, 3], signal()),
    cache.load('CN', [1, 2, 4], signal()),
  ])
  expect([...favorites.keys()]).toEqual([2, 3])
  expect([...search.keys()]).toEqual([1, 2])
  expect(calls).toEqual([['CN', [2, 3, 1, 4]]])
  await cache.load('CN', [2, 4], signal())
  await cache.load('CN', [3, 5], signal())
  await cache.load('JP', [2], signal())
  time = 30_000
  expect(cache.read('CN', [2])?.get(2)).toEqual(row(2))
  await cache.load('CN', [2], signal())
  expect(calls.slice(1)).toEqual([['CN', [5]], ['JP', [2]], ['CN', [2]]])
})

test('forced refresh updates shared results, while failures preserve the previous data', async () => {
  let fail = false
  let price = 100
  let updates = 0
  const cache = createMarketListCache(async (_, ids) => {
    if (fail) throw new Error('offline')
    return ids.map(id => row(id, price))
  }, () => { updates++ })
  await cache.load('CN', [1, 2], signal())
  fail = true
  await expect(cache.load('CN', [2], signal(), true)).rejects.toThrow('offline')
  expect(cache.read('CN', [1, 2])?.get(2)).toEqual(row(2))
  expect(updates).toBe(1)
  fail = false
  price = 200
  await cache.load('CN', [2], signal(), true)
  expect([...cache.read('CN', [1, 2])!.values()]).toEqual([row(1), row(2, 200)])
  expect(updates).toBe(2)
})

test('reuses in-flight items and only aborts a batch after its last consumer leaves', async () => {
  const requests: { ids: number[]; signal: AbortSignal; finish: () => void }[] = []
  const cache = createMarketListCache((_, ids, upstream) => new Promise((resolve, reject) => {
    upstream.addEventListener('abort', () => reject(upstream.reason), { once: true })
    requests.push({ ids, signal: upstream, finish: () => resolve(ids.map(id => row(id))) })
  }), () => {})
  const favorite = new AbortController()
  const first = cache.load('CN', [1, 2], favorite.signal)
  await Promise.resolve()
  const search = new AbortController()
  const second = cache.load('CN', [2, 3], search.signal)
  favorite.abort()
  await expect(first).rejects.toHaveProperty('name', 'AbortError')
  expect(requests.map(request => request.ids)).toEqual([[1, 2], [3]])
  expect(requests[0]!.signal.aborted).toBe(false)
  requests[1]!.finish()
  search.abort()
  await expect(second).rejects.toHaveProperty('name', 'AbortError')
  expect(requests[0]!.signal.aborted).toBe(true)
  expect(cache.read('CN', [1, 2])).toBeUndefined()
  const retry = cache.load('CN', [2], signal())
  await Promise.resolve()
  requests[2]!.finish()
  expect((await retry).get(2)).toEqual(row(2))
})

test('supports configurable batchSize up to 100 for recursive crafting tree prefetch', async () => {
  const batches: number[][] = []
  const cache = createMarketListCache(async (_, ids) => {
    batches.push(ids)
    return ids.map(id => row(id))
  }, () => {}, Date.now, { batchSize: 100 })

  const ids = Array.from({ length: 65 }, (_, i) => i + 1)
  const loaded = await cache.load('CN', ids, signal())
  expect(loaded.size).toBe(65)
  expect(batches).toHaveLength(1)
  expect(batches[0]).toHaveLength(65)

  // Values above 100 clamp to 100 (Universalis /aggregated limit)
  const clampedBatches: number[][] = []
  const clampedCache = createMarketListCache(async (_, reqIds) => {
    clampedBatches.push(reqIds)
    return reqIds.map(id => row(id))
  }, () => {}, Date.now, { batchSize: 250 })
  const bigIds = Array.from({ length: 120 }, (_, i) => i + 1)
  await clampedCache.load('CN', bigIds, signal())
  expect(clampedBatches.map(b => b.length)).toEqual([100, 20])
})
