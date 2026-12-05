import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { checkItemsAccess, DEFAULT_DATA_BASE_URL, DEFAULT_ITEMS_ORIGIN } from '../scripts/check-items-access'

const baseUrl = 'https://cdn.example/data'
const body = JSON.stringify({ '2': { name: '火之碎晶', icon: 20001 } })
const digest = createHash('sha256').update(body).digest('hex')
const manifest = JSON.stringify({
  source: { commit: 'abc123' },
  files: {
    market: {
      path: 'profiles/market.json',
      sha256: digest,
      bytes: Buffer.byteLength(body),
      count: 1,
    },
  },
})

function download(allowedOrigin?: string, payload = body): typeof fetch {
  return (async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Origin'), DEFAULT_ITEMS_ORIGIN)
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (allowedOrigin) headers.set('Access-Control-Allow-Origin', allowedOrigin)
    if (url === `${baseUrl}/manifest.json`) return new Response(manifest, { headers })
    if (url === `${baseUrl}/profiles/market.json`) return new Response(payload, { headers })
    throw new Error(`unexpected url: ${url}`)
  }) as typeof fetch
}

test('public item access checks the custom production domain', async () => {
  assert.equal(DEFAULT_ITEMS_ORIGIN, 'https://market.icexiv.top')
  assert.equal(DEFAULT_DATA_BASE_URL, 'https://cdn.icexiv.top/data')
  assert.equal(await checkItemsAccess(baseUrl, undefined, download(DEFAULT_ITEMS_ORIGIN)), 1)
  assert.equal(await checkItemsAccess(baseUrl, undefined, download('*')), 1)
})

test('a missing or stale CORS rule fails deployment for the new domain', async () => {
  for (const allowedOrigin of [undefined, 'https://azurice.github.io']) {
    await assert.rejects(
      checkItemsAccess(baseUrl, undefined, download(allowedOrigin)),
      /CORS does not allow https:\/\/market\.icexiv\.top/,
    )
  }
})

test('the public access probe can check another deployment origin', async () => {
  const origin = 'https://icexiv.github.io'
  const fetcher = (async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Origin'), origin)
    const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': origin }
    if (url === `${baseUrl}/manifest.json`) return new Response(manifest, { headers })
    return new Response(body, { headers })
  }) as typeof fetch
  assert.equal(await checkItemsAccess(baseUrl, origin, fetcher), 1)
})

test('allowed origins do not bypass content hash verification', async () => {
  await assert.rejects(
    checkItemsAccess(baseUrl, undefined, download(DEFAULT_ITEMS_ORIGIN, body.replace('火', '冰'))),
    /does not match manifest SHA-256/,
  )
})
