import { createMemo, createSignal, onMount, onCleanup } from 'solid-js'
import { computeItemStats, createWorldDirectory, normalizeItemReport, type MarketQuality } from '@xiv-market/shared'
import { ItemReportView } from './view'
import { observeReportReadiness } from './render-ready'
import { ItemSourceChips } from './source-chips'

/** Supplied JSON only: no router, data requests, or writes to global stores. */
export function ItemReportSnapshot(props: { report: unknown; quality?: MarketQuality }) {
  const report = normalizeItemReport(props.report)
  const directory = createWorldDirectory(report.dataCenters, report.worlds)
  let root!: HTMLDivElement
  const [state, setState] = createSignal({ ready: false, error: '' })
  onMount(() => onCleanup(observeReportReadiness(root, setState)))
  const [quality, setQuality] = createSignal<MarketQuality>(props.quality ?? 'hq')

  const nqMinPrice = createMemo(() => {
    const listings = directory.filterRows(report.market.listings, report.scope)
    const stats = computeItemStats(report.market, listings, report.item.canBeHq)
    const price = stats?.nqMinListing?.pricePerUnit
    return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
  })

  const npcPrice = () => report.npcPrice ?? report.sources?.gilShop?.price ?? null

  return (
    <div class="min-h-screen bg-background text-foreground">
      <div ref={root} class="w-[1120px] bg-background" data-render-root="item-report"
        data-render-ready={state().ready ? "true" : "false"} data-render-error={state().error || undefined}>
        <ItemReportView itemId={report.itemId} item={report.item} scope={report.scope} directory={directory}
          quality={quality()} onQualityChange={setQuality}
          npcPrice={npcPrice()}
          beforeStats={report.sources ? () => (
            <ItemSourceChips
              itemId={report.itemId}
              sources={report.sources!}
              marketMinPrice={nqMinPrice()}
              interactive={false}
            />
          ) : undefined}
          market={{ data: report.market, loading: false, error: null }}
          history={{ data: report.history, loading: false, error: null }}
          showDetails={false} animateCharts={false} />
      </div>
    </div>
  )
}
