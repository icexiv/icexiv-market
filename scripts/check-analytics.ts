import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function checkAnalytics(dir: string, target: string) {
  assert.ok(['cn', 'global', 'staging'].includes(target), 'Expected cn, global or staging')
  assert.ok(!existsSync(join(dir, '_analytics')), 'Only the origin may serve /_analytics/')
  for (const page of ['index.html', 'render.html']) {
    const html = readFileSync(join(dir, page), 'utf8')
    const expected = target === 'cn' && page === 'index.html' ? 1 : 0
    assert.equal(html.match(/_analytics\//g)?.length ?? 0, expected, page)
    assert.doesNotMatch(html, /medama/i)
    if (expected) {
      const tag = html.match(/<script\b[^>]*\bsrc="\/_analytics\/tracker\.js"[^>]*>/)?.[0]
      assert.ok(tag, 'Missing same-origin tracker')
      assert.match(tag, /\sdefer[\s>]/)
      assert.match(tag, /\sreferrerpolicy="no-referrer"/)
      assert.doesNotMatch(tag, /integrity|data-/i)
    }
  }
}

if (import.meta.main) checkAnalytics('app/dist', process.argv[2])
