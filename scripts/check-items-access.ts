import { createHash } from 'node:crypto'

export const DEFAULT_ITEMS_ORIGIN = 'https://market.icexiv.top'
export const DEFAULT_DATA_BASE_URL = 'https://cdn.icexiv.top/data'

interface DataManifest {
  source?: { commit?: string }
  files?: {
    market?: {
      path?: string
      sha256?: string
      bytes?: number
      count?: number
    }
  }
}

export async function checkItemsAccess(
  baseUrl = DEFAULT_DATA_BASE_URL,
  origin = DEFAULT_ITEMS_ORIGIN,
  download: typeof fetch = fetch,
) {
  const base = baseUrl.replace(/\/+$/, '')
  const manifestResponse = await download(`${base}/manifest.json`, {
    headers: { Origin: origin },
    signal: AbortSignal.timeout(20_000),
  })
  if (!manifestResponse.ok) throw new Error(`Public data manifest request failed: HTTP ${manifestResponse.status}`)
  const manifestOrigin = manifestResponse.headers.get('access-control-allow-origin')
  if (manifestOrigin !== '*' && manifestOrigin !== origin) {
    throw new Error(`CDN CORS does not allow ${origin} to fetch data manifest`)
  }
  const manifest = await manifestResponse.json() as DataManifest
  const market = manifest.files?.market
  if (!market?.path || !market.sha256) {
    throw new Error('Public data manifest is missing files.market metadata')
  }

  const profileUrl = `${base}/${market.path.replace(/^\/+/, '')}`
  const response = await download(profileUrl, {
    headers: { Origin: origin },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Public item data request failed: HTTP ${response.status}`)
  const allowedOrigin = response.headers.get('access-control-allow-origin')
  if (allowedOrigin !== '*' && allowedOrigin !== origin) {
    throw new Error(`CDN CORS does not allow ${origin} to fetch item data`)
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('CDN item data must be served as application/json')
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  if (
    (typeof market.bytes === 'number' && bytes.length !== market.bytes) ||
    createHash('sha256').update(bytes).digest('hex') !== market.sha256
  ) {
    throw new Error('Public item data does not match manifest SHA-256')
  }
  const items = JSON.parse(bytes.toString())
  if (!items || typeof items !== 'object' || !Object.values(items).some((item: any) => typeof item?.name === 'string')) {
    throw new Error('Public item data has no item names')
  }
  return Object.keys(items).length
}

if (import.meta.main) {
  const count = await checkItemsAccess(
    process.env.CDN_DATA_URL || DEFAULT_DATA_BASE_URL,
    process.env.ITEMS_ORIGIN || DEFAULT_ITEMS_ORIGIN,
  )
  console.log('[Items] Public CDN manifest, CORS and SHA-256 verified (%d items)', count)
}
