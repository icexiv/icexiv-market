import { batch, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from 'solid-js'
import { A } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { DropdownMenu } from '@kobalte/core/dropdown-menu'
import { Tabs as TabsPrimitive } from '@kobalte/core/tabs'
import { DEFAULT_FAVORITE_GROUP, getItemIconUrl, getItemName, RECENT_ITEMS_PER_PAGE, RECENT_ITEM_LIMITS, type RecentItemLimit } from '@xiv-market/shared'
import { Button, buttonVariants } from '../button'
import { Card } from '../card'
import { ItemIcon } from '../item-icon'
import { createMarketListAggregates, MarketItemList, type HomeMarketListCache } from '../market-list'
import { Pagination } from '../pagination'
import { RefreshButton } from '../refresh-button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../tabs'
import { toastError } from '../toast'
import { useErrorToast } from '../use-error-toast'
import { PersonalMarketDialog } from './dialog'
import { FavoriteColorDot, FavoriteGroupForm, FavoriteStar, ItemFavoriteSplitButton, newFavoriteGroupId, saveFavoriteChange } from './favorite-controls'
import { changePersonalMarket, favoriteGroupIds, favoriteGroups, personalMarket, personalMarketReadable } from './store'

function ShortcutLink(props: { itemId: number; trailing?: JSX.Element }) {
  return (
    <A href={`/item/${props.itemId}`} class="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <ItemIcon urls={getItemIconUrl(props.itemId)} class="size-6 shrink-0 rounded" />
      <span class="min-w-0 flex-1 truncate font-medium">{getItemName(props.itemId)}</span>
      {props.trailing}
    </A>
  )
}

function RecentIcon() {
  return <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
}

function ShortcutHeading(props: { title: string; icon: JSX.Element; hideTitle?: boolean; children?: JSX.Element }) {
  return (
    <div class={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 ${props.hideTitle ? 'mb-1 justify-end' : 'mb-3 justify-between'}`}>
      <h2 class={props.hideTitle ? 'sr-only' : 'flex min-h-8 items-center gap-2 text-base font-semibold'}>
        <span class="text-muted-foreground">{props.icon}</span>{props.title}
      </h2>
      {props.children}
    </div>
  )
}

type FavoriteRefresh = {
  groupId: string
  hasRows: () => boolean
  loading: () => boolean
  refresh: () => void
}

function FavoriteGroupMarket(props: {
  cache: HomeMarketListCache
  groupId: string
  itemIds: readonly number[]
  active: boolean
  registerRefresh: (control: FavoriteRefresh) => () => void
}) {
  const PAGE_SIZE = 5
  const [requestedPage, setPage] = createSignal(1)
  // Keep rows acted on in this view at their original position until the tab is reopened.
  const [retained, setRetained] = createSignal<ReadonlyMap<number, number>>(new Map())
  const displayed = createMemo(() => {
    const positions = retained()
    if (!positions.size) return props.itemIds
    const ids = props.itemIds.filter(id => !positions.has(id))
    for (const [id, position] of [...positions].sort((a, b) => a[1] - b[1])) {
      ids.splice(position, 0, id)
    }
    return ids
  })
  const totalPages = () => Math.max(1, Math.ceil(displayed().length / PAGE_SIZE))
  const page = () => Math.min(requestedPage(), totalPages())
  const visible = createMemo(() => displayed().length ? displayed().slice((page() - 1) * PAGE_SIZE, page() * PAGE_SIZE) : undefined)
  const market = createMarketListAggregates(props.cache, visible, () => props.active)
  useErrorToast(market.error, () => props.active && market.data() !== undefined, market.refetch)
  let scrollArea: HTMLDivElement | undefined

  function refresh() {
    if (!props.active || market.loading()) return
    const before = visible()?.join(',')
    if (retained().size) setRetained(new Map())
    // Changed IDs already start a new request; only refetch an unchanged page.
    if (before !== undefined && before === visible()?.join(',')) market.refetch()
  }

  onMount(() => {
    onCleanup(props.registerRefresh({
      groupId: props.groupId,
      hasRows: () => Boolean(visible()?.length),
      loading: market.loading,
      refresh,
    }))
  })

  function retainRemoval(itemId: number, remove: () => boolean) {
    const position = displayed().indexOf(itemId)
    batch(() => {
      if (remove() && position >= 0 && !retained().has(itemId)) {
        setRetained(previous => new Map(previous).set(itemId, position))
      }
    })
  }

  createEffect(() => {
    const total = totalPages()
    setPage(current => Math.min(current, total))
  })

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <Show when={displayed().length} fallback={
        <div class="rounded-lg border border-dashed px-4 py-5">
          <p class="text-sm font-medium">这个分组还没有物品</p>
          <p class="mt-1 text-xs text-muted-foreground">点击行情列表中的星标即可收藏。</p>
        </div>
      }>
        <Show when={market.error() && market.data() === undefined}>
          <div class="mb-1 flex shrink-0 flex-wrap items-center justify-between gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground" role="status">
            <span>收藏行情暂时无法加载</span>
            <Button size="xs" variant="ghost" class="cursor-pointer" onClick={() => market.refetch()}>重试</Button>
          </div>
        </Show>
        <div ref={scrollArea} class="min-h-0 flex-1 overflow-y-auto" aria-busy={market.loading()}>
          <MarketItemList inPanel label="收藏行情" itemIds={visible() ?? []} data={market.data()}
            itemHref={itemId => `/item/${itemId}`} isRemoved={itemId => !props.itemIds.includes(itemId)}
            itemAction={itemId => <ItemFavoriteSplitButton itemId={itemId} name={getItemName(itemId)}
              groupId={props.groupId} onRemoveFromGroup={retainRemoval} />}
          />
        </div>
        <Show when={totalPages() > 1}>
          <Pagination page={page()} totalPages={totalPages()} density="compact" label="收藏分页"
            class="shrink-0 pt-1" onChange={next => {
              setPage(next)
              if (scrollArea) scrollArea.scrollTop = 0
            }} />
        </Show>
      </Show>
    </div>
  )
}

function FavoritesPanel(props: { cache: HomeMarketListCache; compact?: boolean; active: boolean }) {
  const [selection, setSelection] = createSignal(DEFAULT_FAVORITE_GROUP)
  const [editor, setEditor] = createSignal<'new' | 'edit' | 'delete'>()
  const [editingId, setEditingId] = createSignal(DEFAULT_FAVORITE_GROUP)
  const [refreshControl, setRefreshControl] = createSignal<FavoriteRefresh>()
  const selected = () => Object.hasOwn(favoriteGroups(), selection()) ? selection() : DEFAULT_FAVORITE_GROUP
  const currentRefresh = createMemo(() => {
    const control = refreshControl()
    return control?.groupId === selected() ? control : undefined
  })
  const editing = () => favoriteGroups()[editingId()]
  let createButton: HTMLButtonElement | undefined
  let returnTarget: HTMLButtonElement | undefined
  function registerRefresh(control: FavoriteRefresh) {
    setRefreshControl(control)
    return () => setRefreshControl(current => current === control ? undefined : current)
  }
  const openEditor = (trigger: HTMLButtonElement, groupId?: string) => {
    returnTarget = trigger
    if (groupId !== undefined) setEditingId(groupId)
    setEditor(groupId === undefined ? 'new' : 'edit')
  }

  return (
    <>
      <Tabs value={selected()} onChange={setSelection} class="min-h-0 flex-1">
        <div class="flex min-w-0 shrink-0 items-center gap-2">
          <h2 class={props.compact ? 'sr-only' : 'flex min-h-8 shrink-0 items-center gap-2 text-base font-semibold'}>
            <FavoriteStar class="size-4 text-muted-foreground" />收藏
          </h2>
          <div class={`flex min-w-0 max-w-full items-center gap-0.5 rounded-md bg-muted p-0.5 ${props.compact ? '' : 'ml-auto'}`}>
            <TabsPrimitive.List aria-label="收藏分组" class="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
              <For each={favoriteGroupIds()}>{id => {
                const group = () => favoriteGroups()[id]!
                return (
                  <div role="presentation" class="group/favorite-tab flex h-6 max-w-44 shrink-0 items-center rounded motion-safe:transition-colors"
                    classList={{
                      'bg-background text-foreground ring-1 ring-border ring-inset hover:ring-muted-foreground/30': selected() === id,
                      'text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground focus-within:bg-foreground/[0.07] focus-within:text-foreground': selected() !== id,
                    }}>
                    <TabsPrimitive.Trigger value={id}
                      class={`inline-flex h-full min-w-0 cursor-pointer items-center gap-1.5 rounded px-2 text-xs font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${id === DEFAULT_FAVORITE_GROUP ? '' : 'pr-1'}`}
                      on:keydown={event => { if (event.key === 'Tab') event.stopPropagation() }}
                    >
                      <FavoriteColorDot color={group().color} />
                      <span class="truncate" title={group().name}>{group().name}</span>
                      <span class="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {group().itemIds.length}<span class="sr-only"> 件物品</span>
                      </span>
                    </TabsPrimitive.Trigger>
                    <Show when={id !== DEFAULT_FAVORITE_GROUP}>
                      <ButtonPrimitive
                        class="grid h-full w-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        aria-haspopup="dialog" aria-label={`编辑分组：${group().name}`} title={`编辑 ${group().name}`}
                        on:focusin={(event: FocusEvent) => event.stopPropagation()}
                        on:keydown={(event: KeyboardEvent) => event.stopPropagation()}
                        onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) => openEditor(event.currentTarget, id)}
                      >
                        <svg class="size-3 motion-safe:transition-opacity group-hover/favorite-tab:opacity-100 group-focus-within/favorite-tab:opacity-100 [@media(hover:hover)]:opacity-0"
                          viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <path d="m14.5 5.5 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11L4 20Z" />
                        </svg>
                      </ButtonPrimitive>
                    </Show>
                  </div>
                )
              }}</For>
            </TabsPrimitive.List>
            <ButtonPrimitive ref={createButton}
              class="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              aria-haspopup="dialog" aria-label="新建分组" title="新建分组"
              onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) => openEditor(event.currentTarget)}>
              <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </ButtonPrimitive>
          </div>
          <RefreshButton variant="ghost" label="刷新收藏行情"
            loading={currentRefresh()?.loading()}
            disabled={!props.active || !currentRefresh()?.hasRows()}
            onClick={() => currentRefresh()?.refresh()}
            class={`size-7! cursor-pointer text-muted-foreground hover:text-foreground focus-visible:ring-inset ${props.compact ? 'ml-auto' : ''}`}
          />
        </div>
        <For each={favoriteGroupIds()}>{id => {
          const items = () => favoriteGroups()[id]?.itemIds ?? []
          return (
            <TabsContent value={id} class="flex min-h-0 flex-col pt-1 focus-visible:ring-2 focus-visible:ring-ring">
              <FavoriteGroupMarket cache={props.cache} groupId={id} itemIds={items()}
                active={props.active && selected() === id} registerRefresh={registerRefresh} />
            </TabsContent>
          )
        }}</For>
      </Tabs>
      <PersonalMarketDialog
        open={editor() !== undefined} onClose={() => setEditor(undefined)} returnFocus={() => returnTarget?.isConnected ? returnTarget : createButton}
        title={editor() === 'new' ? '新建收藏分组' : editor() === 'delete' ? '删除收藏分组' : '编辑收藏分组'}
        description={editor() === 'delete'
          ? `删除「${editing()?.name ?? ''}」？仅在此分组的物品会移到「${favoriteGroups()[DEFAULT_FAVORITE_GROUP]!.name}」。`
          : '分组名称和色标会显示在首页收藏标签上。'}
      >
        <Show when={editor() !== 'delete'} fallback={
          <div class="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditor('edit')}>返回</Button>
            <Button variant="destructive" disabled={!editing()} onClick={() => {
              if (saveFavoriteChange({ type: 'delete-group', groupId: editingId() })) setEditor(undefined)
            }}>删除分组</Button>
          </div>
        }>
          <Show when={editor() === 'new' || editing()} fallback={<p class="text-sm text-muted-foreground">该分组已不存在。</p>}>
            <FavoriteGroupForm initial={editor() === 'edit' ? editing() : undefined}
              submitLabel={editor() === 'new' ? '新建分组' : '保存修改'}
              onCancel={() => setEditor(undefined)}
              onSubmit={details => {
                const creating = editor() === 'new'
                const groupId = creating ? newFavoriteGroupId() : editingId()
                if (saveFavoriteChange({ type: creating ? 'create-group' : 'edit-group', groupId, details })) {
                  if (creating) setSelection(groupId)
                  setEditor(undefined)
                }
              }}
            />
          </Show>
          <Show when={editor() === 'edit' && editing()}>
            <div class="mt-4 border-t pt-3">
              <Button variant="ghost" size="sm" class="text-destructive hover:text-destructive" onClick={() => setEditor('delete')}>删除分组…</Button>
            </div>
          </Show>
        </Show>
      </PersonalMarketDialog>
    </>
  )
}

const visitDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
const visitTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })

function RecentItemsPanel(props: { compact?: boolean }) {
  const [requestedPage, setPage] = createSignal(1)
  const [confirm, setConfirm] = createSignal<'clear' | RecentItemLimit>()
  let clearButton: HTMLButtonElement | undefined
  let retentionButton: HTMLButtonElement | undefined
  let heading: HTMLElement | undefined
  let returnTarget: 'clear' | 'limit' = 'clear'
  const items = () => personalMarket().recentItems
  const itemLimit = () => personalMarket().recentItemLimit
  const totalPages = () => Math.max(1, Math.ceil(items().length / RECENT_ITEMS_PER_PAGE))
  const page = () => Math.min(requestedPage(), totalPages())
  const pageItems = () => items().slice((page() - 1) * RECENT_ITEMS_PER_PAGE, page() * RECENT_ITEMS_PER_PAGE)
  const close = () => setConfirm(undefined)
  const removedCount = (limit: RecentItemLimit) => Math.max(0, items().length - limit)

  createEffect(() => {
    const total = totalPages()
    setPage(current => Math.min(current, total))
  })

  function save(limit: 'clear' | RecentItemLimit) {
    try {
      changePersonalMarket(limit === 'clear' ? { type: 'clear-history' } : { type: 'set-history-item-limit', itemLimit: limit })
      close()
    } catch (error) {
      toastError(error instanceof Error ? error.message : '请稍后重试。', { title: limit === 'clear' ? '未能清空历史' : '未能保存保留条数' })
    }
  }

  function changeLimit(value: string) {
    const limit = RECENT_ITEM_LIMITS.find(option => String(option) === value)
    if (limit === undefined || limit === itemLimit()) return
    if (removedCount(limit) > 0) {
      returnTarget = 'limit'
      setConfirm(limit)
    } else {
      save(limit)
    }
  }

  return (
    <>
      <section ref={heading} tabindex="-1" aria-label="最近浏览" class="flex min-h-0 flex-1 flex-col">
        <ShortcutHeading title="最近浏览" icon={<RecentIcon />} hideTitle={props.compact}>
          <div class="flex items-center gap-1">
            <DropdownMenu modal={false} gutter={4} placement="bottom-end">
              <DropdownMenu.Trigger ref={retentionButton}
                class={buttonVariants({ variant: 'ghost', size: 'sm', class: 'cursor-pointer gap-1 px-2 text-muted-foreground tabular-nums' })}
                aria-label={`保留最近浏览：${itemLimit()} 条`}
              >
                 保留 {itemLimit()} 条
                <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="z-50 min-w-32 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md outline-none"
                  onCloseAutoFocus={event => { if (typeof confirm() === 'number') event.preventDefault() }}
                >
                   <div class="px-2 py-1.5 text-xs text-muted-foreground">保留条数</div>
                   <DropdownMenu.RadioGroup value={String(itemLimit())} onChange={changeLimit}>
                     <For each={RECENT_ITEM_LIMITS}>{limit =>
                      <DropdownMenu.RadioItem value={String(limit)} closeOnSelect class="flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent">
                        <span class="grid size-4 shrink-0 place-items-center">
                          <DropdownMenu.ItemIndicator>
                            <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>
                          </DropdownMenu.ItemIndicator>
                        </span>
                         <DropdownMenu.ItemLabel>{limit} 条</DropdownMenu.ItemLabel>
                      </DropdownMenu.RadioItem>
                    }</For>
                  </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu>
            <Show when={items().length}>
              <Button ref={clearButton} variant="ghost" size="sm" class="px-2 text-muted-foreground" aria-haspopup="dialog"
                onClick={() => { returnTarget = 'clear'; setConfirm('clear') }}>清空</Button>
            </Show>
          </div>
        </ShortcutHeading>
        <Show when={items().length} fallback={<p class="rounded-lg border border-dashed px-4 py-5 text-sm text-muted-foreground">打开物品详情后，会在这里留下记录。</p>}>
           <ul class="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
            <For each={pageItems()}>{entry => {
              const date = new Date(entry.visitedAt)
              return (
                <li>
                  <ShortcutLink itemId={entry.itemId} trailing={
                    <time class="shrink-0 text-xs tabular-nums text-muted-foreground" dateTime={date.toISOString()}>
                      {date.toDateString() === new Date().toDateString() ? visitTime.format(date) : visitDate.format(date)}
                    </time>
                  } />
                </li>
              )
            }}</For>
          </ul>
          <Show when={totalPages() > 1}>
            <Pagination page={page()} totalPages={totalPages()} onChange={setPage}
               density="compact" label="最近浏览分页" class="shrink-0 pt-1" />
          </Show>
        </Show>
      </section>
      <PersonalMarketDialog open={confirm() !== undefined} onClose={close}
        returnFocus={() => returnTarget === 'limit' ? retentionButton : items().length ? clearButton : heading}
         title={confirm() === 'clear' ? '清空最近浏览？' : `只保留 ${confirm()} 条？`}
        description={(() => {
          const limit = confirm()
          if (limit === 'clear') return '这会删除此浏览器内的全部物品访问记录，不影响收藏。'
          if (limit === undefined) return ''
           return `保留最近 ${limit} 条，移除更早的 ${removedCount(limit)} 条。不影响收藏。`
        })()}
      >
        <div class="flex justify-end gap-2">
          <Button variant="outline" onClick={close}>取消</Button>
          <Button variant="destructive" onClick={() => {
            const limit = confirm()
            if (limit !== undefined) save(limit)
          }}>{confirm() === 'clear' ? '清空历史' : '确认调整'}</Button>
        </div>
      </PersonalMarketDialog>
    </>
  )
}

export function MarketShortcuts(props: { active: boolean; cache: HomeMarketListCache }) {
  // Keep the compact breakpoint in sync with the site's lg breakpoint.
  const wide = typeof window !== 'undefined' ? window.matchMedia('(min-width: 64rem)') : undefined
  const [isWide, setIsWide] = createSignal(wide?.matches ?? true)
  const [panel, setPanel] = createSignal('favorites')
  onMount(() => {
    if (!wide) return
    const update = () => setIsWide(wide.matches)
    update()
    wide.addEventListener('change', update)
    onCleanup(() => wide.removeEventListener('change', update))
  })
  const cardClass = 'min-w-0 gap-0 px-4 pb-4 pt-3 h-[21rem] lg:h-[25rem]'
  return (
    <div class="mb-7 space-y-3">
      <Show when={!personalMarketReadable()}>
        <p class="rounded-lg border px-3 py-2 text-sm text-muted-foreground" role="status">
          无法读取本地个人数据。请检查浏览器存储权限，或前往<A class="mx-1 underline" href="/settings">设置</A>恢复备份。
        </p>
      </Show>
      <Show when={isWide()} fallback={
         <Card class={cardClass}>
          <Tabs value={panel()} onChange={setPanel} class="min-h-0 flex-1">
            <TabsList aria-label="首页快捷入口" class="w-full shrink-0">
              <TabsTrigger value="favorites" class="flex-1 gap-2"><FavoriteStar class="size-4" />收藏</TabsTrigger>
              <TabsTrigger value="recent" class="flex-1 gap-2"><RecentIcon />最近浏览</TabsTrigger>
            </TabsList>
            <TabsContent value="favorites" class="flex min-h-0 flex-col">
              <FavoritesPanel cache={props.cache} compact active={props.active && panel() === 'favorites'} />
            </TabsContent>
            <TabsContent value="recent" class="flex min-h-0 flex-col">
              <RecentItemsPanel compact />
            </TabsContent>
          </Tabs>
        </Card>
      }>
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4">
          <Card class={cardClass}><FavoritesPanel cache={props.cache} active={props.active} /></Card>
          <Card class={cardClass}><RecentItemsPanel /></Card>
        </div>
      </Show>
    </div>
  )
}
