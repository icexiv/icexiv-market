import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js'
import { useLocation, useNavigate } from '@solidjs/router'
import { Dialog } from '@kobalte/core/dialog'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import {
  cn,
  errMessage,
  fetchMarketableItems,
  getItemIconUrl,
  getItemInfo,
  getItemName,
  getMarketSubCategory,
  itemsStatus,
  loadItems,
  searchQuickItems,
} from '@xiv-market/shared'
import { ItemIcon } from '../item-icon'
import { favoriteGroupIds, favoriteGroups, personalMarket } from '../personal-market/store'

type PaletteOption =
  | { kind: 'item'; key: string; itemId: number; section: 'results' | 'recent' | 'favorite'; meta?: string }
  | { kind: 'search-all'; key: string; query: string; total: number }
  | { kind: 'route'; key: string; href: string; label: string; description: string }

const RESULT_LIMIT = 10
const SHORTCUT_LIMIT = 5

let cachedMarketableIds: number[] | null = null
let inflightMarketable: Promise<number[]> | null = null

export function preloadMarketableIndex(): Promise<number[]> {
  if (cachedMarketableIds) return Promise.resolve(cachedMarketableIds)
  if (inflightMarketable) return inflightMarketable
  inflightMarketable = fetchMarketableItems()
    .then((ids) => {
      cachedMarketableIds = ids
      return ids
    })
    .finally(() => {
      inflightMarketable = null
    })
  return inflightMarketable
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
}

function HighlightedName(props: { name: string; query: string }) {
  const parts = createMemo(() => {
    const q = props.query.trim()
    if (!q) return [{ text: props.name, match: false }]
    const lowerName = props.name.toLowerCase()
    const lowerQ = q.toLowerCase()
    const idx = lowerName.indexOf(lowerQ)
    if (idx < 0) return [{ text: props.name, match: false }]
    const out: { text: string; match: boolean }[] = []
    if (idx > 0) out.push({ text: props.name.slice(0, idx), match: false })
    out.push({ text: props.name.slice(idx, idx + q.length), match: true })
    if (idx + q.length < props.name.length) out.push({ text: props.name.slice(idx + q.length), match: false })
    return out
  })

  return (
    <For each={parts()}>
      {(part) => (
        <Show when={part.match} fallback={<span>{part.text}</span>}>
          <mark class="rounded-[2px] bg-amber-100/90 font-semibold text-foreground">{part.text}</mark>
        </Show>
      )}
    </For>
  )
}

export function GlobalItemSearch(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  returnFocus?: () => HTMLElement | undefined
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const [query, setQuery] = createSignal('')
  const [isComposing, setIsComposing] = createSignal(false)
  const [activeIndex, setActiveIndex] = createSignal(0)
  const [marketableIds, setMarketableIds] = createSignal<number[] | null>(cachedMarketableIds)
  const [marketableLoading, setMarketableLoading] = createSignal(false)
  const [marketableError, setMarketableError] = createSignal<string | null>(null)
  let inputRef: HTMLInputElement | undefined
  let listRef: HTMLDivElement | undefined

  const ensureMarketable = () => {
    if (marketableIds() !== null) return
    setMarketableLoading(true)
    setMarketableError(null)
    void preloadMarketableIndex()
      .then((ids) => {
        setMarketableIds(ids)
      })
      .catch((err) => {
        setMarketableError(errMessage(err))
      })
      .finally(() => {
        setMarketableLoading(false)
      })
  }

  createEffect(() => {
    if (props.open) {
      ensureMarketable()
      setActiveIndex(0)
    } else {
      setQuery('')
      setIsComposing(false)
      setActiveIndex(0)
    }
  })

  onMount(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'k'
      ) return

      // 已打开全局搜索时，再次按 Ctrl+K 聚焦并全选输入框
      if (props.open) {
        event.preventDefault()
        if (!event.repeat) {
          inputRef?.focus({ preventScroll: true })
          inputRef?.select()
        }
        return
      }

      // 避免在其他模态框打开或用户正在输入框中编辑时误触发
      if (document.querySelector('[role="dialog"]:not([hidden]), dialog[open]')) return
      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) return

      event.preventDefault()
      if (event.repeat) return
      props.onOpenChange(true)
    }
    window.addEventListener('keydown', onGlobalKeyDown)
    onCleanup(() => window.removeEventListener('keydown', onGlobalKeyDown))
  })

  const trimmed = () => query().trim()
  const requiresNames = () => /[^0-9]/.test(trimmed())
  const searchReady = () => marketableIds() !== null && (!requiresNames() || itemsStatus() === 'ready')

  const searchResults = createMemo(() => {
    const q = trimmed()
    const ids = marketableIds()
    if (!q || !ids || !searchReady()) return { matches: [] as number[], total: 0 }
    return searchQuickItems(ids, q, RESULT_LIMIT)
  })

  const recentShortcuts = createMemo<PaletteOption[]>(() => {
    if (trimmed()) return []
    const entries = personalMarket().recentItems.slice(0, SHORTCUT_LIMIT)
    return entries.map((entry) => ({
      kind: 'item',
      key: `recent-${entry.itemId}`,
      itemId: entry.itemId,
      section: 'recent',
    }))
  })

  const favoriteShortcuts = createMemo<PaletteOption[]>(() => {
    if (trimmed()) return []
    const seen = new Set(recentShortcuts().map((opt) => (opt.kind === 'item' ? opt.itemId : -1)))
    const groups = favoriteGroups()
    const result: PaletteOption[] = []
    for (const groupId of favoriteGroupIds()) {
      const group = groups[groupId]
      if (!group) continue
      for (const itemId of group.itemIds) {
        if (seen.has(itemId)) continue
        seen.add(itemId)
        result.push({
          kind: 'item',
          key: `fav-${itemId}`,
          itemId,
          section: 'favorite',
          meta: group.name,
        })
        if (result.length >= SHORTCUT_LIMIT) return result
      }
    }
    return result
  })

  const quickRoutes = createMemo<PaletteOption[]>(() => {
    if (trimmed() || recentShortcuts().length > 0 || favoriteShortcuts().length > 0) return []
    return [
      { kind: 'route', key: 'route-home', href: '/', label: '市场概览', description: '分类入口、收藏与最近浏览' },
      { kind: 'route', key: 'route-items', href: '/items', label: '全部物品', description: '按分类、装等、稀有度筛选可交易物品' },
      { kind: 'route', key: 'route-materia', href: '/materia', label: '魔晶石行情', description: '各等级战斗/生产/采集魔晶石比价' },
    ]
  })

  const flatOptions = createMemo<PaletteOption[]>(() => {
    const q = trimmed()
    if (q) {
      const res = searchResults()
      const opts: PaletteOption[] = res.matches.map((itemId) => ({
        kind: 'item',
        key: `result-${itemId}`,
        itemId,
        section: 'results',
      }))
      if (res.total > 0) {
        opts.push({
          kind: 'search-all',
          key: `search-all-${q}`,
          query: q,
          total: res.total,
        })
      }
      return opts
    }
    return [...recentShortcuts(), ...favoriteShortcuts(), ...quickRoutes()]
  })

  createEffect(() => {
    const len = flatOptions().length
    setActiveIndex((prev) => {
      if (len === 0) return -1
      if (prev < 0 || prev >= len) return 0
      return prev
    })
  })

  createEffect(() => {
    trimmed()
    setActiveIndex(0)
  })

  const scrollActiveIntoView = (index: number) => {
    requestAnimationFrame(() => {
      const opt = flatOptions()[index]
      if (!opt || !listRef) return
      const el = listRef.querySelector<HTMLElement>(`[data-option-key="${CSS.escape(opt.key)}"]`)
      el?.scrollIntoView({ block: 'nearest' })
    })
  }

  const navigateToItem = (itemId: number) => {
    const params = new URLSearchParams(location.search)
    const scope = location.pathname.startsWith('/item/') ? params.get('scope')?.trim() : ''
    const href = scope ? `/item/${itemId}?scope=${encodeURIComponent(scope)}` : `/item/${itemId}`
    props.onOpenChange(false)
    navigate(href)
  }

  const activateOption = (option: PaletteOption) => {
    if (option.kind === 'item') {
      navigateToItem(option.itemId)
      return
    }
    if (option.kind === 'search-all') {
      props.onOpenChange(false)
      navigate(`/items?q=${encodeURIComponent(option.query)}`)
      return
    }
    props.onOpenChange(false)
    navigate(option.href)
  }

  const handleInputKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || isComposing()) return
    const opts = flatOptions()
    if (event.key === 'ArrowDown') {
      if (!opts.length) return
      event.preventDefault()
      const next = activeIndex() + 1 >= opts.length ? 0 : activeIndex() + 1
      setActiveIndex(next)
      scrollActiveIntoView(next)
      return
    }
    if (event.key === 'ArrowUp') {
      if (!opts.length) return
      event.preventDefault()
      const next = activeIndex() <= 0 ? opts.length - 1 : activeIndex() - 1
      setActiveIndex(next)
      scrollActiveIntoView(next)
      return
    }
    if (event.key === 'Enter') {
      const idx = activeIndex()
      if (idx >= 0 && idx < opts.length) {
        event.preventDefault()
        activateOption(opts[idx])
        return
      }
      if (trimmed()) {
        event.preventDefault()
        props.onOpenChange(false)
        navigate(`/items?q=${encodeURIComponent(trimmed())}`)
      }
    }
  }

  const optionIndexOf = (key: string) => flatOptions().findIndex((o) => o.key === key)

  const renderItemRow = (opt: Extract<PaletteOption, { kind: 'item' }>) => {
    const info = () => getItemInfo(opt.itemId)
    const subCat = () => getMarketSubCategory(info()?.searchCategory)
    const idx = () => optionIndexOf(opt.key)
    const active = () => activeIndex() === idx()
    const name = () => getItemName(opt.itemId)

    return (
      <ButtonPrimitive
        type="button"
        role="option"
        aria-selected={active()}
        data-option-key={opt.key}
        onMouseEnter={() => {
          const i = idx()
          if (i >= 0) setActiveIndex(i)
        }}
        onClick={() => activateOption(opt)}
        class={cn(
          'flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors sm:min-h-10 sm:py-1.5',
          active() ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-accent/60',
        )}
      >
        <ItemIcon urls={getItemIconUrl(opt.itemId)} class="size-7 shrink-0 rounded-sm" />
        <div class="min-w-0 flex-1">
          <div class="truncate font-medium">
            <Show when={opt.section === 'results'} fallback={name()}>
              <HighlightedName name={name()} query={trimmed()} />
            </Show>
          </div>
          <div class="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span class="tabular-nums">#{opt.itemId}</span>
            <Show when={subCat()}>
              {(cat) => (
                <>
                  <span aria-hidden="true">·</span>
                  <span class="truncate">{cat().name}</span>
                </>
              )}
            </Show>
            <Show when={info()?.itemLevel}>
              {(ilvl) => (
                <>
                  <span aria-hidden="true">·</span>
                  <span class="tabular-nums">Lv.{ilvl()}</span>
                </>
              )}
            </Show>
          </div>
        </div>
        <Show when={opt.section === 'favorite' && opt.meta}>
          <span class="hidden shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground sm:inline-flex">
            <svg viewBox="0 0 24 24" fill="currentColor" class="size-3 text-amber-500" aria-hidden="true">
              <path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9Z" />
            </svg>
            <span class="max-w-20 truncate">{opt.meta}</span>
          </span>
        </Show>
        <Show when={opt.section === 'recent'}>
          <span class="shrink-0 text-[11px] text-muted-foreground">最近</span>
        </Show>
      </ButtonPrimitive>
    )
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay class="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <div class="pointer-events-none fixed inset-0 z-50 flex items-start justify-center px-3 pt-[7vh] sm:px-4 sm:pt-[12vh]">
          <Dialog.Content
            data-global-search-dialog=""
            class="pointer-events-auto flex max-h-[78dvh] w-full max-w-xl flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg"
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              inputRef?.focus({ preventScroll: true })
            }}
            onCloseAutoFocus={(event) => {
              const target = props.returnFocus?.()
              if (target?.isConnected) {
                event.preventDefault()
                target.focus()
              }
            }}
          >
            <Dialog.Title class="sr-only">全局搜索物品</Dialog.Title>
            <Dialog.Description class="sr-only">输入可交易物品名称或编号，快速跳转到对应物品行情页</Dialog.Description>

            {/* 搜索输入栏 */}
            <div class="flex items-center gap-2 border-b px-3 py-2.5 sm:px-3.5">
              <svg
                class="size-4 shrink-0 text-muted-foreground"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <input
                ref={(el) => { inputRef = el }}
                type="search"
                role="combobox"
                aria-label="搜索可交易物品名称或 ID"
                aria-autocomplete="list"
                aria-expanded="true"
                aria-controls="global-item-search-listbox"
                autocomplete="off"
                autocorrect="off"
                spellcheck={false}
                placeholder="搜索物品名称或 ID..."
                value={query()}
                onInput={(e) => {
                  setQuery(e.currentTarget.value)
                }}
                onCompositionStart={() => setIsComposing(true)}
                onCompositionEnd={(e) => {
                  setIsComposing(false)
                  setQuery(e.currentTarget.value)
                }}
                onKeyDown={handleInputKeyDown}
                class="h-8 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm [&::-webkit-search-cancel-button]:hidden"
              />
              <Show when={query()}>
                <ButtonPrimitive
                  type="button"
                  onClick={() => {
                    setQuery('')
                    inputRef?.focus()
                  }}
                  aria-label="清空输入"
                  class="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                  </svg>
                </ButtonPrimitive>
              </Show>
              <Dialog.CloseButton
                class="inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-input bg-background px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                aria-label="关闭搜索"
              >
                <span class="sm:hidden">取消</span>
                <span class="hidden font-mono sm:inline">Esc</span>
              </Dialog.CloseButton>
            </div>

            {/* 结果 / 快捷入口列表 */}
            <div
              ref={(el) => { listRef = el }}
              id="global-item-search-listbox"
              role="listbox"
              aria-label="物品搜索结果"
              class="min-h-0 flex-1 overflow-y-auto p-2"
            >
              <Show
                when={trimmed().length > 0}
                fallback={
                  <div class="space-y-2">
                    <Show when={recentShortcuts().length > 0}>
                      <div>
                        <div class="px-2.5 py-1 text-xs font-medium text-muted-foreground">最近浏览</div>
                        <div class="space-y-0.5">
                          <For each={recentShortcuts()}>
                            {(opt) => (opt.kind === 'item' ? renderItemRow(opt) : null)}
                          </For>
                        </div>
                      </div>
                    </Show>

                    <Show when={favoriteShortcuts().length > 0}>
                      <div class={recentShortcuts().length > 0 ? 'border-t pt-2' : ''}>
                        <div class="px-2.5 py-1 text-xs font-medium text-muted-foreground">我的收藏</div>
                        <div class="space-y-0.5">
                          <For each={favoriteShortcuts()}>
                            {(opt) => (opt.kind === 'item' ? renderItemRow(opt) : null)}
                          </For>
                        </div>
                      </div>
                    </Show>

                    <Show when={quickRoutes().length > 0}>
                      <div>
                        <div class="px-2.5 py-1 text-xs font-medium text-muted-foreground">快捷导航</div>
                        <div class="space-y-0.5">
                          <For each={quickRoutes()}>
                            {(opt) => {
                              if (opt.kind !== 'route') return null
                              const idx = () => optionIndexOf(opt.key)
                              const active = () => activeIndex() === idx()
                              return (
                                <ButtonPrimitive
                                  type="button"
                                  role="option"
                                  aria-selected={active()}
                                  data-option-key={opt.key}
                                  onMouseEnter={() => {
                                    const i = idx()
                                    if (i >= 0) setActiveIndex(i)
                                  }}
                                  onClick={() => activateOption(opt)}
                                  class={cn(
                                    'flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors sm:min-h-10',
                                    active() ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-accent/60',
                                  )}
                                >
                                  <div class="min-w-0">
                                    <div class="font-medium">{opt.label}</div>
                                    <div class="truncate text-xs text-muted-foreground">{opt.description}</div>
                                  </div>
                                  <span class="shrink-0 text-xs text-muted-foreground">→</span>
                                </ButtonPrimitive>
                              )
                            }}
                          </For>
                        </div>
                      </div>
                    </Show>
                  </div>
                }
              >
                <Show
                  when={searchReady()}
                  fallback={
                    <div class="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center text-sm text-muted-foreground">
                      <Show
                        when={marketableError() || itemsStatus() === 'error'}
                        fallback={
                          <span>{marketableLoading() ? '正在加载可交易物品索引...' : '正在加载物品名称...'}</span>
                        }
                      >
                        <span>{marketableError() ? `物品索引加载失败：${marketableError()}` : '物品名称数据加载失败'}</span>
                        <ButtonPrimitive
                          type="button"
                          onClick={() => {
                            if (marketableError()) ensureMarketable()
                            if (itemsStatus() === 'error') void loadItems()
                          }}
                          class="cursor-pointer rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          重试
                        </ButtonPrimitive>
                      </Show>
                    </div>
                  }
                >
                  <Show
                    when={searchResults().matches.length > 0}
                    fallback={
                      <div class="px-4 py-8 text-center text-sm text-muted-foreground">
                        未找到与「{trimmed()}」匹配的可交易物品
                      </div>
                    }
                  >
                    <div class="px-2.5 py-1 text-xs font-medium text-muted-foreground">
                      可交易物品 · {searchResults().total}
                    </div>
                    <div class="space-y-0.5">
                      <For each={flatOptions()}>
                        {(opt) => {
                          if (opt.kind === 'item') return renderItemRow(opt)
                          if (opt.kind === 'search-all') {
                            const idx = () => optionIndexOf(opt.key)
                            const active = () => activeIndex() === idx()
                            return (
                              <div class="mt-1.5 border-t pt-1.5">
                                <ButtonPrimitive
                                  type="button"
                                  role="option"
                                  aria-selected={active()}
                                  data-option-key={opt.key}
                                  onMouseEnter={() => {
                                    const i = idx()
                                    if (i >= 0) setActiveIndex(i)
                                  }}
                                  onClick={() => activateOption(opt)}
                                  class={cn(
                                    'flex min-h-10 w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors',
                                    active() ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                                  )}
                                >
                                  <span>在物品目录中查看全部 {opt.total} 个结果</span>
                                  <span>→</span>
                                </ButtonPrimitive>
                              </div>
                            )
                          }
                          return null
                        }}
                      </For>
                    </div>
                  </Show>
                </Show>
              </Show>
            </div>

            {/* 桌面端快捷键提示栏 */}
            <div class="hidden items-center justify-between border-t bg-muted/30 px-3.5 py-2 text-[11px] text-muted-foreground sm:flex">
              <div class="flex items-center gap-3">
                <span class="inline-flex items-center gap-1">
                  <kbd class="rounded border bg-background px-1 py-0.5 font-mono text-[10px]">↑</kbd>
                  <kbd class="rounded border bg-background px-1 py-0.5 font-mono text-[10px]">↓</kbd>
                  <span>选择</span>
                </span>
                <span class="inline-flex items-center gap-1">
                  <kbd class="rounded border bg-background px-1 py-0.5 font-mono text-[10px]">↵</kbd>
                  <span>打开</span>
                </span>
                <span class="inline-flex items-center gap-1">
                  <kbd class="rounded border bg-background px-1 py-0.5 font-mono text-[10px]">Esc</kbd>
                  <span>关闭</span>
                </span>
              </div>
              <span>支持物品名称与 ID</span>
            </div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  )
}
