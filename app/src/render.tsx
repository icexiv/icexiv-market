import { render } from 'solid-js/web'
import { ItemReportSnapshot } from '@xiv-market/ui/item-report/snapshot'
import { ErrorBoundary } from '@xiv-market/ui/error-boundary'
import { parseMarketQuality, parseReportViewMode } from '@xiv-market/shared'
import './index.css'

declare global {
  interface Window { __XIV_MARKET_REPORT__?: unknown }
}

const params = new URLSearchParams(window.location.search)
const quality = parseMarketQuality(params.get('quality')) ?? 'hq'
const view = parseReportViewMode(params.get('view'))

render(() => (
  <ErrorBoundary>
    <ItemReportSnapshot report={window.__XIV_MARKET_REPORT__} quality={quality} view={view} />
  </ErrorBoundary>
), document.getElementById('root')!)
