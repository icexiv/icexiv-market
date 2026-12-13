import { createEffect, For, Show } from 'solid-js'
import { A, useNavigate, useSearchParams } from '@solidjs/router'
import { createQueryResource, fetchMarketableItems } from '@xiv-market/shared'
import { PageHeader } from '../page-header'
import { createHomeMarketListCache } from '../market-list'
import { MarketShortcuts } from '../personal-market/market-shortcuts'

interface PrimaryEntrySpec {
  id: 'items' | 'materia'
  title: string
  description: string
  href: string
}

const PRIMARY_ENTRIES: readonly PrimaryEntrySpec[] = [
  {
    id: 'items',
    title: '交易物品',
    description: '按市场分类、稀有度与装等筛选全量可交易物品行情',
    href: '/items',
  },
  {
    id: 'materia',
    title: '魔晶石行情',
    description: '战斗、生产与采集各阶魔晶石实时比价',
    href: '/materia',
  },
]

function PrimaryEntryIcon(props: { id: PrimaryEntrySpec['id'] }) {
  return (
    <svg
      class="size-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <Show when={props.id === 'items'}>
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
        <path d="m3.3 7 8.7 5 8.7-5" />
        <path d="M12 22V12" />
      </Show>
      <Show when={props.id === 'materia'}>
        <path d="M6 3h12l4 6-10 13L2 9Z" />
        <path d="M11 3 8 9l4 13 4-13-3-6" />
        <path d="M2 9h20" />
      </Show>
    </svg>
  )
}

export default function Home() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const marketCache = createHomeMarketListCache()

  // Preserve legacy `/?q=...&page=...` bookmarks by redirecting to `/items`.
  createEffect(() => {
    const q = typeof searchParams.q === 'string' ? searchParams.q.trim() : ''
    const page = typeof searchParams.page === 'string' ? searchParams.page.trim() : ''
    if (!q && !page) return
    const next = new URLSearchParams()
    if (q) next.set('q', q)
    if (page && page !== '1') next.set('page', page)
    const suffix = next.size ? `?${next.toString()}` : ''
    navigate(`/items${suffix}`, { replace: true })
  })

  const marketable = createQueryResource(() => true, (_, signal) => fetchMarketableItems(signal))
  const marketableCount = () => marketable.res()?.data?.length

  return (
    <div class="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <PageHeader
        title="市场总览"
        description="回到收藏与常查的行情，或进入各行情板块。"
        class="mb-5 sm:mb-6"
      />

      <MarketShortcuts active={true} cache={marketCache} />

      <section aria-labelledby="market-entries-heading" class="mt-2">
        <h2 id="market-entries-heading" class="mb-3 text-base font-semibold">
          市场行情
        </h2>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <For each={PRIMARY_ENTRIES}>
            {(entry) => (
              <A
                href={entry.href}
                class="group flex items-start gap-3.5 rounded-xl border bg-card p-4 text-card-foreground shadow-xs transition-colors hover:border-foreground/25 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div class="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-muted-foreground transition-colors group-hover:bg-background group-hover:text-foreground">
                  <PrimaryEntryIcon id={entry.id} />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-sm font-semibold sm:text-base">{entry.title}</span>
                    <div class="flex shrink-0 items-center gap-2">
                      <Show when={entry.id === 'items' && marketableCount() !== undefined}>
                        <span class="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                          {marketableCount()!.toLocaleString()} 件
                        </span>
                      </Show>
                      <svg
                        class="size-4 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-foreground"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M5 12h14" />
                        <path d="m12 5 7 7-7 7" />
                      </svg>
                    </div>
                  </div>
                  <p class="mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                    {entry.description}
                  </p>
                </div>
              </A>
            )}
          </For>
        </div>
      </section>
    </div>
  )
}
