import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { marketAnalytics } from '../app/analytics'
import { checkAnalytics } from '../scripts/check-analytics'

test('only domestic production injects a tracker reference into the app entry', () => {
  for (const [target, mode, enabled] of [
    ['cn', 'production', true],
    ['global', 'production', false],
    ['cn', 'development', false],
    ['cn', 'staging', false],
  ] as const) {
    const plugin = marketAnalytics(target, mode)
    assert.equal(plugin.apply, 'build')
    const transform = plugin.transformIndexHtml as Function
    assert.equal(transform('', { filename: '/app/render.html' }), undefined)
    assert.deepEqual(transform('', { filename: '/app/index.html' }), enabled ? [{
      tag: 'script',
      attrs: { defer: true, src: '/_analytics/tracker.js', referrerpolicy: 'no-referrer' },
      injectTo: 'head',
    }] : undefined)
  }
})

test('release checks reject duplicate, pinned, misplaced and bundled trackers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'market-dist-'))
  const script = '<script defer src="/_analytics/tracker.js" referrerpolicy="no-referrer"></script>'
  const check = (index: string, render = '', target = 'cn') => {
    writeFileSync(join(dir, 'index.html'), index)
    writeFileSync(join(dir, 'render.html'), render)
    checkAnalytics(dir, target)
  }
  try {
    check(script)
    assert.throws(() => check(''))
    assert.throws(() => check(script.repeat(2)))
    assert.throws(() => check(script.replace('defer', 'defer integrity="sha384-old"')))
    assert.throws(() => check(script, script))
    for (const target of ['global', 'staging']) {
      check('', '', target)
      assert.throws(() => check(script, '', target))
    }
    mkdirSync(join(dir, '_analytics'))
    writeFileSync(join(dir, '_analytics/tracker.js'), '')
    assert.throws(() => check(script))
  } finally {
    rmSync(dir, { recursive: true })
  }
})
