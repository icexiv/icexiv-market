import { basename } from 'node:path'
import type { Plugin } from 'vite'
import type { SiteTarget } from './site-target'

export function marketAnalytics(siteTarget: SiteTarget, mode: string): Plugin {
  return {
    name: 'market-analytics',
    apply: 'build',
    transformIndexHtml(_html, context) {
      if (siteTarget !== 'cn' || mode !== 'production' || basename(context.filename) !== 'index.html') return
      return [{
        tag: 'script',
        attrs: { defer: true, src: '/_analytics/tracker.js', referrerpolicy: 'no-referrer' },
        injectTo: 'head',
      }]
    },
  }
}
