import { createMemo, createSignal, For, Show, type Accessor, type JSX } from 'solid-js'
import { A, useNavigate } from '@solidjs/router'
import {
  cn, createQueryResource, dataCenters, fetchAggregatedData, filterRegionAggregates,
  getItemIconUrl, getItemInfo, getItemName, getMarketSubCategory, matchedData, selectedRegion, worldDirectory, type AggregatedItemData,
} from '@xiv-market/shared'
import { Card, CardContent } from './card'
import { formatGil } from './format'
import { ItemIcon } from './item-icon'
import { formatTime } from './item-report/format'
import { QualityBadge } from './quality-badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table'
import { WorldBadge } from './world-badge'
import { createMarketListCache, type MarketListCacheOptions } from './market-list-cache'

export function createHomeMarketListCache(options?: MarketListCacheOptions) {
  const [revision, setRevision] = createSignal(0)
  const cache = createMarketListCache(
    (region, ids, signal) => fetchAggregatedData(region, ids.join(','), 'region', signal),
    () => setRevision(value => value + 1),
    Date.now,
    options,
  )
  return {
    load: cache.load,
    read: (...args: Parameters<typeof cache.read>) => {
      revision()
      return cache.read(...args)
    },
  }
}

export type HomeMarketListCache = ReturnType<typeof createHomeMarketListCache>

export function createMarketListAggregates(
  cache: HomeMarketListCache,
  itemIds: Accessor<readonly number[] | undefined>,
  enabled: Accessor<boolean> = () => true,
) {
  const ids = createMemo(() => enabled() ? itemIds()?.join(',') : undefined)
  const [refresh, setRefresh] = createSignal(0)
  let lastRefresh = refresh()
  const aggregate = createQueryResource(
    // Use a no-op query to cancel the old subscription when a list is hidden.
    () => ({ region: selectedRegion(), ids: ids(), refresh: refresh() }),
    ({ region, ids, refresh }, signal) => {
      const force = refresh !== lastRefresh
      lastRefresh = refresh
      return cache.load(region, ids ? ids.split(',').map(Number) : [], signal, force)
    },
  )
  const data = createMemo(() => {
    const visibleIds = ids()
    if (visibleIds === undefined) return undefined
    const region = selectedRegion()
    const snapshot = matchedData(aggregate.res(), query => query.region === region && query.ids === visibleIds)
    const rows = cache.read(region, visibleIds ? visibleIds.split(',').map(Number) : [], snapshot)
    return rows && filterRegionAggregates(rows, region, dataCenters)
  })
  return { ...aggregate, data, refetch: () => { if (ids() !== undefined) setRefresh(value => value + 1) } }
}

function MarketMetric(props: {
  item?: AggregatedItemData
  canHq: boolean
  kind: 'listing' | 'average' | 'velocity'
  card?: boolean
}) {
  const qualities = [false, true] as const
  const value = (hq: boolean) => {
    if (hq && !props.canHq) return undefined
    const data = hq ? props.item?.hq : props.item?.nq
    const amount = props.kind === 'listing' ? data?.minListingPrice
      : props.kind === 'average' ? data?.averageSalePrice : data?.dailySaleVelocity
    return amount !== undefined && Number.isFinite(amount) && amount > 0 ? amount : undefined
  }
  const server = (hq: boolean) => (hq ? props.item?.hq : props.item?.nq)?.minListingWorldId
  const displayValue = (amount: number) => props.kind === 'velocity'
    ? `${amount < 0.01 ? '<0.01' : amount.toFixed(2)}/天`
    : formatGil(amount)
  return (
    <Show when={value(false) !== undefined || value(true) !== undefined}
      fallback={<span class="text-muted-foreground">—</span>}>
      <div class={cn('flex flex-col gap-0.5 leading-tight tabular-nums',
        props.card && props.kind === 'velocity' && 'flex-row flex-wrap gap-x-2')}>
        <For each={qualities}>{hq =>
          <Show when={value(hq)}>{amount =>
            <div class={cn(
              'flex items-center gap-x-1 gap-y-0.5',
              props.card && props.kind === 'listing' ? 'flex-wrap' : 'whitespace-nowrap',
              props.card && props.kind === 'average' && 'justify-end',
            )}>
              <Show when={props.canHq}><QualityBadge hq={hq} class="px-1 py-px leading-none" /></Show>
              <span class={hq || value(true) === undefined ? 'font-medium' : 'text-muted-foreground'}>{displayValue(amount())}</span>
              <Show when={props.kind === 'listing' && server(hq)}>
                <WorldBadge
                  directory={worldDirectory()}
                  worldId={server(hq)}
                  class={props.card ? 'text-[10px] text-muted-foreground' : 'text-[11px] text-muted-foreground'}
                />
              </Show>
            </div>
          }</Show>
        }</For>
      </div>
    </Show>
  )
}

function RarityDot(props: { rarity?: number }) {
  return (
    <Show when={props.rarity === 2 || props.rarity === 3}>
      <span
        class={cn(
          'size-1.5 shrink-0 rounded-full',
          props.rarity === 2 ? 'bg-[#267a36]' : 'bg-[#255ec2]',
        )}
        title={props.rarity === 2 ? '精良' : '稀有'}
        aria-label={props.rarity === 2 ? '精良品质' : '稀有品质'}
      />
    </Show>
  )
}

function MarketItemLink(props: { itemId: number; href: string; card?: boolean; inPanel?: boolean; removed?: boolean }) {
  const info = () => getItemInfo(props.itemId)
  const subCategory = () => getMarketSubCategory(info()?.searchCategory)
  const itemLevel = () => info()?.itemLevel
  return (
    <A href={props.href} class="flex min-w-0 flex-1 items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
      <ItemIcon urls={getItemIconUrl(props.itemId)} class={cn('shrink-0 rounded', props.card ? 'size-7' : 'size-6')} />
      <span class="flex min-w-0 flex-col">
        <span class="flex min-w-0 items-center gap-1.5">
          <RarityDot rarity={info()?.rarity} />
          <span class="truncate text-sm leading-tight font-medium" title={getItemName(props.itemId)}>{getItemName(props.itemId)}</span>
        </span>
        <span class="truncate text-[11px] text-muted-foreground tabular-nums">
          <Show when={!props.inPanel && subCategory()}>{cat => <>{cat().name} · </>}</Show>
          <Show when={!props.inPanel && itemLevel()}>{ilvl => <>品级 {ilvl()} · </>}</Show>
          #{props.itemId}<Show when={props.removed}> · 已移出</Show>
        </span>
      </span>
    </A>
  )
}

function DesktopRow(props: {
  itemId: number
  href: string
  data?: AggregatedItemData
  onOpen: (event: MouseEvent) => void
  action: () => JSX.Element
  inPanel?: boolean
  removed?: boolean
}) {
  const canHq = () => getItemInfo(props.itemId)?.canBeHq ?? true
  const cell = () => props.inPanel ? 'p-1.5 text-xs' : undefined
  return (
    <TableRow class="cursor-pointer" onClick={props.onOpen} onAuxClick={props.onOpen}>
      <TableCell class={props.inPanel ? 'w-[35%]' : 'w-[30%] lg:w-[34%]'}>
        <div class={cn('flex min-w-0 items-center gap-2', !props.inPanel && 'lg:max-w-[340px] xl:max-w-[260px] 2xl:max-w-[360px]')}>
          {props.action()}
          <MarketItemLink itemId={props.itemId} href={props.href} inPanel={props.inPanel} removed={props.removed} />
        </div>
      </TableCell>
      <TableCell class={cell()}><MarketMetric item={props.data} canHq={canHq()} kind="listing" /></TableCell>
      <TableCell class={cell()}><MarketMetric item={props.data} canHq={canHq()} kind="average" /></TableCell>
      <TableCell class={cell()}><MarketMetric item={props.data} canHq={canHq()} kind="velocity" /></TableCell>
      <TableCell class={props.inPanel ? 'p-1.5 text-xs' : 'hidden lg:table-cell'}>
        <span class="text-xs tabular-nums text-muted-foreground">{formatTime(props.data?.lastUploadTime ?? 0)}</span>
      </TableCell>
    </TableRow>
  )
}

function MobileCard(props: {
  itemId: number
  href: string
  data?: AggregatedItemData
  onOpen: (event: MouseEvent) => void
  action: () => JSX.Element
  inPanel?: boolean
  removed?: boolean
}) {
  const canHq = () => getItemInfo(props.itemId)?.canBeHq ?? true
  return (
    <Card class={cn('cursor-pointer py-2 transition-shadow hover:shadow-md', props.inPanel && 'rounded-lg shadow-none')}
      onClick={props.onOpen} onAuxClick={props.onOpen}>
      <CardContent class="space-y-1.5 px-2 py-0">
        <div class="flex min-w-0 items-center gap-2">
          <MarketItemLink itemId={props.itemId} href={props.href} card inPanel={props.inPanel} removed={props.removed} />
          {props.action()}
        </div>
        <div class="grid grid-cols-2 gap-2 text-xs">
          <div class="min-w-0">
            <div class="text-[10px] text-muted-foreground">最低挂单</div>
            <MarketMetric item={props.data} canHq={canHq()} kind="listing" card />
          </div>
          <div class="min-w-0 text-right">
            <div class="text-[10px] text-muted-foreground">均价</div>
            <MarketMetric item={props.data} canHq={canHq()} kind="average" card />
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-1 border-t border-border/40 pt-1 text-[10px] text-muted-foreground">
          <div class="flex flex-wrap items-center gap-x-1.5">
            <span>日销量</span>
            <MarketMetric item={props.data} canHq={canHq()} kind="velocity" card />
          </div>
          <span>更新 {formatTime(props.data?.lastUploadTime ?? 0)}</span>
        </div>
      </CardContent>
    </Card>
  )
}

export function MarketItemList(props: {
  itemIds: readonly number[]
  data?: ReadonlyMap<number, AggregatedItemData>
  itemHref: (itemId: number) => string
  itemAction: (itemId: number) => JSX.Element
  isRemoved?: (itemId: number) => boolean
  label: string
  inPanel?: boolean
  class?: string
}) {
  const navigate = useNavigate()
  function openItem(itemId: number, event: MouseEvent) {
    if (event.target instanceof Element && (event.button > 1 || event.target.closest('a, [data-favorite-control]') ||
      (event.currentTarget instanceof Element && !event.currentTarget.contains(event.target)))) return
    const href = props.itemHref(itemId)
    if (event.button === 1 || event.ctrlKey || event.metaKey) {
      event.preventDefault()
      const url = new URL(window.location.href)
      url.hash = href
      window.open(url.toString(), '_blank', 'noopener')
      return
    }
    navigate(href)
  }

  return (
    <div class={cn(props.inPanel && '@container', props.class)}>
      <div class={props.inPanel ? 'hidden @min-[34rem]:block' : 'hidden sm:block'}>
        <Table aria-label={props.label} class={props.inPanel ? 'table-fixed' : 'table-fixed lg:table-auto'}>
          <TableHeader>
            <TableRow class="hover:bg-transparent">
              <TableHead class={props.inPanel ? 'w-[35%]' : 'w-[30%] lg:w-[34%]'}>物品</TableHead>
              <TableHead class={props.inPanel ? 'w-[24%]' : 'w-[32%] lg:w-auto'}>最低挂单 (Gil)</TableHead>
              <TableHead class={props.inPanel ? undefined : 'w-[19%] lg:w-auto'}>均价</TableHead>
              <TableHead class={props.inPanel ? undefined : 'w-[19%] lg:w-auto'}>日销量</TableHead>
              <TableHead class={props.inPanel ? undefined : 'hidden w-[92px] lg:table-cell'}>数据更新</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <For each={props.itemIds}>{itemId =>
              <DesktopRow itemId={itemId} href={props.itemHref(itemId)} data={props.data?.get(itemId)}
                action={() => props.itemAction(itemId)} onOpen={event => openItem(itemId, event)}
                inPanel={props.inPanel} removed={props.isRemoved?.(itemId)} />
            }</For>
          </TableBody>
        </Table>
      </div>
      <div aria-label={props.label} class={cn('space-y-2', props.inPanel ? '@min-[34rem]:hidden' : 'sm:hidden')}>
        <For each={props.itemIds}>{itemId =>
          <MobileCard itemId={itemId} href={props.itemHref(itemId)} data={props.data?.get(itemId)}
            action={() => props.itemAction(itemId)} onOpen={event => openItem(itemId, event)}
            inPanel={props.inPanel} removed={props.isRemoved?.(itemId)} />
        }</For>
      </div>
    </div>
  )
}
