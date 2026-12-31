import { createMemo, createSignal, onMount, onCleanup, Show } from 'solid-js'
import {
  computeCraftingRootComparison,
  computeItemStats,
  createWorldDirectory,
  evaluateReportCrafting,
  getCraftJobIconId,
  getCraftJobName,
  getIconUrl,
  normalizeItemReport,
  type CraftingTreeResult,
  type MarketQuality,
  type NormalizedItemReport,
  type ReportViewMode,
  type WorldDirectory,
} from '@xiv-market/shared'
import { Card } from '../card'
import { ItemIcon } from '../item-icon'
import { QualityBadge } from '../quality-badge'
import { CraftingTreePanel } from './crafting-tree-panel'
import { formatGil } from './format'
import { observeReportReadiness } from './render-ready'
import { ItemSourceChips } from './source-chips'
import { ItemReportView } from './view'

function formatCompactCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value >= 10_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 10_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  return formatGil(value)
}

function buildOverviewCraftPill(res: CraftingTreeResult | null) {
  if (!res || !res.ready || !res.root.selectedRecipe || res.batchTotalCost <= 0) return null
  const jobIconId = getCraftJobIconId(res.root.selectedRecipe.recipe.job)
  const isMulti = res.rootProduced > 1
  const displayCost = isMulti ? res.batchPerUnitCost : res.batchTotalCost
  const costText = `约 ${formatCompactCost(displayCost)}${res.batchMissingCount > 0 ? '+' : ''}${isMulti ? '/件' : ''}`
  const cmp = computeCraftingRootComparison(res)
  if (cmp && cmp.kind === 'craft-cheaper' && cmp.pct >= 1) {
    const pctLabel = cmp.pct >= 10 ? `${Math.round(cmp.pct)}%` : `${cmp.pct.toFixed(1)}%`
    return {
      jobIconId,
      label: `最优自搓${costText}`,
      detail: `省 ${pctLabel}`,
      isCheaper: true,
    }
  }
  if (cmp && cmp.kind === 'buy-cheaper') {
    return {
      jobIconId,
      label: `自搓${costText}`,
      detail: '建议直购',
      isCheaper: false,
    }
  }
  return {
    jobIconId,
    label: `最优自搓${costText}`,
    detail: null as string | null,
    isCheaper: false,
  }
}

function CraftingReportSnapshotBody(props: {
  report: NormalizedItemReport
  directory: WorldDirectory
  quality: MarketQuality
  result: CraftingTreeResult
}) {
  let root!: HTMLDivElement
  const [state, setState] = createSignal({ ready: false, error: '' })
  onMount(() => onCleanup(observeReportReadiness(root, setState)))

  const normalizedScope = () => props.directory.normalizeScope(props.report.scope)
  const effectiveQuality = (): MarketQuality => (props.report.item.canBeHq ? props.quality : 'nq')
  const crafting = () => props.report.crafting!
  const recipe = () => props.result.root.selectedRecipe!.recipe
  const comparison = createMemo(() => computeCraftingRootComparison(props.result))
  const isMulti = () => props.result.rootProduced > 1
  const displayCost = () => (isMulti() ? props.result.batchPerUnitCost : props.result.batchTotalCost)
  const qSuffix = () => (props.result.root.canBeHq ? ` ${props.result.root.quality.toUpperCase()} ` : '')

  const resolveItemName = (id: number) => {
    const entry = crafting().items.get(id)
    if (entry) return entry.name
    if (id === props.report.itemId) return props.report.item.name
    return `物品 #${id}`
  }

  const resolveItemIconUrl = (id: number) => {
    const entry = crafting().items.get(id)
    if (entry) return getIconUrl(entry.icon)
    if (id === props.report.itemId) return getIconUrl(props.report.item.icon)
    return []
  }

  return (
    <div class="min-h-screen bg-background text-foreground">
      <div
        ref={root}
        class="w-[1360px] bg-background"
        data-render-root="crafting-report"
        data-render-ready={state().ready ? 'true' : 'false'}
        data-render-error={state().error || undefined}
      >
        <div class="px-6 py-5">
          <Card class="gap-0! overflow-hidden py-0! shadow-xs" data-report-section="crafting-relations">
            <header
              data-crafting-snapshot-header
              class="flex items-center justify-between gap-4 border-b border-border/80 bg-muted/20 px-5 py-3.5"
            >
              <div class="flex min-w-0 items-center gap-3">
                <ItemIcon
                  urls={getIconUrl(props.report.item.icon)}
                  loading="eager"
                  class="size-10 shrink-0 rounded"
                />
                <div class="min-w-0">
                  <div class="flex min-w-0 items-center gap-2">
                    <h1 class="truncate text-lg font-semibold tracking-tight text-foreground">
                      {props.report.item.name}
                    </h1>
                    <Show
                      when={props.report.item.canBeHq}
                      fallback={
                        <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                          NQ
                        </span>
                      }
                    >
                      <QualityBadge hq={effectiveQuality() === 'hq'} class="shrink-0" />
                    </Show>
                    <span class="shrink-0 text-xs tabular-nums text-muted-foreground">
                      #{props.report.itemId}
                    </span>
                    <span class="shrink-0 rounded border border-border/80 bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {normalizedScope()}
                    </span>
                  </div>
                  <div class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
                    <span class="inline-flex items-center gap-1 font-medium text-foreground/90">
                      <ItemIcon
                        urls={getIconUrl(getCraftJobIconId(recipe().job))}
                        loading="eager"
                        class="size-4 shrink-0 rounded-[3px]"
                      />
                      <span>{getCraftJobName(recipe().job)}</span>
                    </span>
                    <Show when={recipe().level > 0}>
                      <span>
                        Lv.{recipe().level}{recipe().stars ? '★'.repeat(recipe().stars!) : ''}
                      </span>
                    </Show>
                    <span>· 产 ×{recipe().yield}</span>
                    <Show when={props.result.craftingSteps.length > 1}>
                      <span data-crafting-step-total>· 共 {props.result.craftingSteps.length} 步</span>
                    </Show>
                    <span class="text-muted-foreground/75">
                      · {crafting().includeCrystals ? '含水晶' : '不含水晶'} · {crafting().includeNpcShop ? '含 NPC 价' : '仅板子'}{crafting().includeTax ? ' · 含 5% 买家税' : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div
                data-crafting-cost-summary
                class="flex shrink-0 flex-col items-end gap-1 tabular-nums"
              >
                <div class="flex items-baseline gap-1.5">
                  <span class="text-xs text-muted-foreground">最优自搓约</span>
                  <span
                    class="text-xl font-bold tracking-tight text-foreground"
                    data-crafting-batch-total
                  >
                    {formatGil(displayCost())}
                    <Show when={props.result.batchMissingCount > 0}>+</Show>
                  </span>
                  <span class="text-xs text-muted-foreground">
                    {isMulti() ? 'Gil/件' : 'Gil'}
                  </span>
                  <Show when={isMulti()}>
                    <span
                      data-crafting-batch-subtotal
                      class="text-xs font-normal text-muted-foreground"
                    >
                      · 整批 {formatGil(props.result.batchTotalCost)}
                      <Show when={props.result.batchMissingCount > 0}>+</Show>
                    </span>
                  </Show>
                </div>

                <Show when={comparison()}>
                  {(cmp) => (
                    <>
                      <Show when={cmp().kind === 'craft-cheaper'}>
                        {(() => {
                          const c = () => cmp() as { diffPerUnit: number; diffBatch: number; pct: number }
                          const diffVal = () => (isMulti() ? c().diffPerUnit : c().diffBatch)
                          const unitSuffix = () => (isMulti() ? '/件' : '')
                          return (
                            <span class="inline-flex h-5 items-center whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-medium text-emerald-700">
                              <Show
                                when={!isMulti() || Math.round(diffVal()) >= 1}
                                fallback={`较直购${qSuffix()}整批省 ${formatGil(c().diffBatch)} (${c().pct.toFixed(1)}%)`}
                              >
                                较直购{qSuffix()}省 {formatGil(diffVal())}{unitSuffix()} ({c().pct.toFixed(1)}%)
                              </Show>
                            </span>
                          )
                        })()}
                      </Show>
                      <Show when={cmp().kind === 'buy-cheaper'}>
                        {(() => {
                          const c = () => cmp() as { diffPerUnit: number; diffBatch: number }
                          const diffVal = () => (isMulti() ? -c().diffPerUnit : -c().diffBatch)
                          const unitSuffix = () => (isMulti() ? '/件' : '')
                          return (
                            <span class="inline-flex h-5 items-center whitespace-nowrap rounded-md border border-border bg-background px-2 text-[11px] text-muted-foreground">
                              <Show
                                when={!isMulti() || Math.round(diffVal()) >= 1}
                                fallback={`较直购${qSuffix()}整批贵 ${formatGil(-c().diffBatch)} · 建议直购`}
                              >
                                较直购{qSuffix()}贵 {formatGil(diffVal())}{unitSuffix()} · 建议直购
                              </Show>
                            </span>
                          )
                        })()}
                      </Show>
                      <Show when={cmp().kind === 'equal'}>
                        <span class="inline-flex h-5 items-center whitespace-nowrap rounded-md border border-border bg-background px-2 text-[11px] text-muted-foreground">
                          与直购{qSuffix()}持平
                        </span>
                      </Show>
                      <Show when={cmp().kind === 'incomplete'}>
                        <span class="inline-flex h-5 items-center whitespace-nowrap rounded-md border border-amber-200/90 bg-amber-50/85 px-2 text-[11px] font-medium text-amber-800">
                          含 {(cmp() as { missing: number }).missing} 项缺货
                        </span>
                      </Show>
                      <Show when={cmp().kind === 'no-buy'}>
                        <span class="text-[11px] text-muted-foreground">板子暂无直购报价</span>
                      </Show>
                    </>
                  )}
                </Show>
              </div>
            </header>

            <CraftingTreePanel
              itemId={props.report.itemId}
              scope={normalizedScope()}
              result={props.result}
              interactive={false}
              forceWideLayout={true}
              worldDirectory={props.directory}
              resolveItemName={resolveItemName}
              resolveItemIconUrl={resolveItemIconUrl}
              includeCrystals={crafting().includeCrystals}
              includeNpcShop={crafting().includeNpcShop}
              includeTax={crafting().includeTax}
            />
          </Card>
        </div>
      </div>
    </div>
  )
}

/** Supplied JSON only: no router, data requests, or writes to global stores. */
export function ItemReportSnapshot(props: { report: unknown; quality?: MarketQuality; view?: ReportViewMode }) {
  const view = (): ReportViewMode => props.view ?? 'overview'

  if (view() === 'craft') {
    let report: NormalizedItemReport
    try {
      report = normalizeItemReport(props.report)
    } catch (err) {
      const msg = err instanceof Error ? err.message : '报表数据解析失败'
      return (
        <div class="min-h-screen bg-background text-foreground">
          <div
            class="w-[1360px] bg-background p-6"
            data-render-root="crafting-report"
            data-render-ready="false"
            data-render-error={msg}
          >
            <p class="text-sm text-destructive">{msg}</p>
          </div>
        </div>
      )
    }

    const directory = createWorldDirectory(report.dataCenters, report.worlds)
    const listings = directory.filterRows(report.market.listings, report.scope)
    const stats = computeItemStats(report.market, listings, report.item.canBeHq)
    const nqPrice = stats?.nqMinListing?.pricePerUnit
    const hqPrice = stats?.hqMinListing?.pricePerUnit
    const rootMarketPrice = {
      nq: typeof nqPrice === 'number' && Number.isFinite(nqPrice) && nqPrice > 0 ? nqPrice : null,
      hq: typeof hqPrice === 'number' && Number.isFinite(hqPrice) && hqPrice > 0 ? hqPrice : null,
    }
    const effectiveQuality: MarketQuality = report.item.canBeHq ? (props.quality ?? 'hq') : 'nq'

    if (!report.crafting) {
      const msg = '缺少合成分析数据（report.crafting）'
      return (
        <div class="min-h-screen bg-background text-foreground">
          <div
            class="w-[1360px] bg-background p-6"
            data-render-root="crafting-report"
            data-render-ready="false"
            data-render-error={msg}
          >
            <p class="text-sm text-destructive">{msg}</p>
          </div>
        </div>
      )
    }

    const craftingResult = evaluateReportCrafting(report, effectiveQuality, rootMarketPrice)
    if (!craftingResult || !craftingResult.root.selectedRecipe) {
      const msg = '该物品无可制作配方'
      return (
        <div class="min-h-screen bg-background text-foreground">
          <div
            class="w-[1360px] bg-background p-6"
            data-render-root="crafting-report"
            data-render-ready="false"
            data-render-error={msg}
          >
            <p class="text-sm text-destructive">{msg}</p>
          </div>
        </div>
      )
    }

    return (
      <CraftingReportSnapshotBody
        report={report}
        directory={directory}
        quality={effectiveQuality}
        result={craftingResult}
      />
    )
  }

  const report = normalizeItemReport(props.report)
  const directory = createWorldDirectory(report.dataCenters, report.worlds)
  let root!: HTMLDivElement
  const [state, setState] = createSignal({ ready: false, error: '' })
  onMount(() => onCleanup(observeReportReadiness(root, setState)))
  const [quality, setQuality] = createSignal<MarketQuality>(props.quality ?? 'hq')

  const scopedStats = createMemo(() => {
    const listings = directory.filterRows(report.market.listings, report.scope)
    return computeItemStats(report.market, listings, report.item.canBeHq)
  })

  const nqMinPrice = createMemo(() => {
    const price = scopedStats()?.nqMinListing?.pricePerUnit
    return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
  })

  const hqMinPrice = createMemo(() => {
    const price = scopedStats()?.hqMinListing?.pricePerUnit
    return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null
  })

  const overviewCraftPill = createMemo(() => {
    if (!report.crafting) return null
    const effectiveQ: MarketQuality = report.item.canBeHq ? quality() : 'nq'
    const res = evaluateReportCrafting(report, effectiveQ, {
      nq: nqMinPrice(),
      hq: hqMinPrice(),
    })
    return buildOverviewCraftPill(res)
  })

  const npcPrice = () => report.npcPrice ?? report.sources?.gilShop?.price ?? null

  const hasBeforeStats = () => Boolean(report.sources || overviewCraftPill())

  return (
    <div class="min-h-screen bg-background text-foreground">
      <div
        ref={root}
        class="w-[1120px] bg-background"
        data-render-root="item-report"
        data-render-ready={state().ready ? 'true' : 'false'}
        data-render-error={state().error || undefined}
      >
        <ItemReportView
          itemId={report.itemId}
          item={report.item}
          scope={report.scope}
          directory={directory}
          quality={quality()}
          onQualityChange={setQuality}
          npcPrice={npcPrice()}
          beforeStats={hasBeforeStats() ? () => (
            <Show
              when={overviewCraftPill()}
              fallback={
                <Show when={report.sources}>
                  <ItemSourceChips
                    itemId={report.itemId}
                    sources={report.sources!}
                    marketMinPrice={nqMinPrice()}
                    interactive={false}
                  />
                </Show>
              }
            >
              {(pill) => (
                <div class={'mb-3 flex flex-wrap items-center gap-2 ' + (report.sources ? 'justify-between' : 'justify-start')}>
                  <Show when={report.sources}>
                    <div class="[&>div]:mb-0">
                      <ItemSourceChips
                        itemId={report.itemId}
                        sources={report.sources!}
                        marketMinPrice={nqMinPrice()}
                        interactive={false}
                      />
                    </div>
                  </Show>
                  <span
                    data-overview-craft-pill
                    class={
                      'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap tabular-nums ' +
                      (pill().isCheaper
                        ? 'border-emerald-200/90 bg-emerald-50 text-emerald-700'
                        : 'border-border bg-muted/60 text-muted-foreground')
                    }
                  >
                    <Show when={pill().jobIconId > 0}>
                      <ItemIcon
                        urls={getIconUrl(pill().jobIconId)}
                        loading="eager"
                        class="size-3.5 shrink-0 rounded-[2px]"
                      />
                    </Show>
                    <span>{pill().label}</span>
                    <Show when={pill().detail}>
                      <span>· {pill().detail}</span>
                    </Show>
                  </span>
                </div>
              )}
            </Show>
          ) : undefined}
          market={{ data: report.market, loading: false, error: null }}
          history={{ data: report.history, loading: false, error: null }}
          showDetails={false}
          animateCharts={false}
        />
      </div>
    </div>
  )
}
