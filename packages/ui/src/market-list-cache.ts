import type { AggregatedItemData } from '@xiv-market/shared'

type Row = AggregatedItemData
type Entry = { row: Row | undefined; expiresAt: number }
type Task = {
  users: number
  done: Promise<void>
  resolve: () => void
  reject: (error: unknown) => void
  batch?: Batch
}
type Batch = { tasks: Map<number, Task>; controller: AbortController }
type Region = { entries: Map<number, Entry>; pending: Map<number, Task>; queued: Map<number, Task> }

const TTL = 30_000
const MAX_ENTRIES_PER_REGION = 1_000
const DEFAULT_BATCH_SIZE = 20
const MAX_BATCH_SIZE = 100
const abortError = () => new DOMException('Request cancelled', 'AbortError')

export interface MarketListCacheOptions {
  /** 单次聚合请求最多合并的物品 ID 数量（Universalis /aggregated 上限 100，默认 20） */
  batchSize?: number
}

function createTask(): Task {
  let resolve!: Task['resolve']
  let reject!: Task['reject']
  const done = new Promise<void>((ok, fail) => { resolve = ok; reject = fail })
  return { users: 0, done, resolve, reject }
}

/** One cache per home page. A cancelled list only releases its own interest in a shared batch. */
export function createMarketListCache(
  fetchRows: (region: string, ids: number[], signal: AbortSignal) => Promise<Row[]>,
  onUpdate: () => void,
  now = Date.now,
  options?: MarketListCacheOptions,
) {
  const rawBatchSize = options?.batchSize
  const batchSize =
    typeof rawBatchSize === 'number' && Number.isFinite(rawBatchSize)
      ? Math.max(1, Math.min(MAX_BATCH_SIZE, Math.floor(rawBatchSize)))
      : DEFAULT_BATCH_SIZE
  const regions = new Map<string, Region>()

  function forget(region: Region, id: number, task: Task) {
    if (region.pending.get(id) === task) region.pending.delete(id)
  }

  async function fetchBatch(name: string, region: Region, tasks: Map<number, Task>) {
    const controller = new AbortController()
    const batch = { tasks, controller }
    for (const task of tasks.values()) task.batch = batch
    try {
      const rows = await fetchRows(name, [...tasks.keys()], controller.signal)
      if (controller.signal.aborted) throw abortError()
      const byId = new Map(rows.map(row => [row.itemId, row]))
      const expiresAt = now() + TTL
      for (const [id, task] of tasks) {
        region.entries.delete(id)
        region.entries.set(id, { row: byId.get(id), expiresAt })
        task.resolve()
      }
      while (region.entries.size > MAX_ENTRIES_PER_REGION) {
        region.entries.delete(region.entries.keys().next().value!)
      }
      onUpdate()
    } catch (error) {
      for (const task of tasks.values()) task.reject(error)
    } finally {
      for (const [id, task] of tasks) forget(region, id, task)
    }
  }

  function enqueue(name: string, region: Region, id: number) {
    const task = createTask()
    if (!region.queued.size) {
      queueMicrotask(() => {
        const queued = region.queued
        region.queued = new Map()
        let tasks = new Map<number, Task>()
        for (const [id, task] of queued) {
          if (!task.users) {
            forget(region, id, task)
            task.reject(abortError())
            continue
          }
          tasks.set(id, task)
          if (tasks.size === batchSize) {
            void fetchBatch(name, region, tasks)
            tasks = new Map()
          }
        }
        if (tasks.size) void fetchBatch(name, region, tasks)
      })
    }
    region.queued.set(id, task)
    region.pending.set(id, task)
    return task
  }

  function read(name: string, ids: readonly number[], fallback?: ReadonlyMap<number, Row>) {
    const entries = regions.get(name)?.entries
    if (!fallback && ids.some(id => !entries?.has(id))) return undefined
    const rows = new Map<number, Row>()
    for (const id of ids) {
      const entry = entries?.get(id)
      const row = entry ? entry.row : fallback?.get(id)
      if (row) rows.set(id, row)
    }
    return rows
  }

  async function load(name: string, ids: readonly number[], signal: AbortSignal, force = false) {
    signal.throwIfAborted()
    if (!ids.length) return new Map<number, Row>()
    let region = regions.get(name)
    if (!region) {
      region = { entries: new Map(), pending: new Map(), queued: new Map() }
      regions.set(name, region)
    }
    const requestedAt = now()
    const tasks: Task[] = []
    for (const id of new Set(ids)) {
      if (!force && (region.entries.get(id)?.expiresAt ?? -Infinity) > requestedAt) continue
      const task = region.pending.get(id) ?? enqueue(name, region, id)
      task.users++
      tasks.push(task)
    }
    if (tasks.length) {
      let abort!: () => void
      try {
        const cancelled = new Promise<never>((_, reject) => { abort = () => reject(abortError()) })
        signal.addEventListener('abort', abort, { once: true })
        await Promise.race([Promise.all(tasks.map(task => task.done)), cancelled])
      } finally {
        signal.removeEventListener('abort', abort)
        const released = new Set<Batch>()
        for (const task of tasks) {
          task.users--
          if (task.batch) released.add(task.batch)
        }
        for (const batch of released) {
          if (![...batch.tasks].some(([id, task]) => region.pending.get(id) === task) ||
            [...batch.tasks.values()].some(task => task.users)) continue
          for (const [id, task] of batch.tasks) forget(region, id, task)
          batch.controller.abort()
        }
      }
    }
    return read(name, ids, new Map())!
  }

  return { read, load }
}
