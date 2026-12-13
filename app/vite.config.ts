import { fileURLToPath } from 'url'
import { execSync } from 'child_process'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import solid from 'vite-plugin-solid'
import tailwindcss from '@tailwindcss/vite'
import { resolveSiteTarget, type SiteTarget } from './site-target'
import { medamaAnalytics } from './analytics'
import { createEnvProxyAgent } from './proxy-agent'

function getGitInfo() {
  try {
    const commit = execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim()
    const subject = execSync('git log -1 --format=%s', { encoding: 'utf-8' }).trim()
    const date = execSync('git log -1 --format=%cI', { encoding: 'utf-8' }).trim()
    return { commit, subject, date }
  } catch {
    return { commit: 'unknown', subject: '', date: '' }
  }
}

const gitCommit = getGitInfo()
const base = (process.env.BASE_URL || '/').replace(/\/?$/, '/')

/** 国内站的行情走同源 /api/universalis，不需要预连上游；国际站仍然直连，保留预连。 */
function stripUniversalisPreconnect(siteTarget: SiteTarget): Plugin {
  return {
    name: 'strip-universalis-preconnect',
    transformIndexHtml(html) {
      if (siteTarget !== 'cn') return html
      return html.replace(/\s*<link rel="preconnect" href="https:\/\/universalis\.app" \/>/, '')
    },
  }
}

export default defineConfig(({ mode }) => {
  const envDir = fileURLToPath(new URL('.', import.meta.url))
  const env = loadEnv(mode, envDir, 'VITE_')
  const siteTarget = resolveSiteTarget(env.VITE_SITE_TARGET)
  const cdnSource = (process.env.CDN_SOURCE || '').trim().toLowerCase()
  const cdnOrigin = (
    process.env.VITE_CDN_ORIGIN ||
    env.VITE_CDN_ORIGIN ||
    (cdnSource === 'local' ? 'http://127.0.0.1:8015' : '')
  ).trim().replace(/\/+$/, '')
  const dataOrigin = (process.env.VITE_DATA_ORIGIN || env.VITE_DATA_ORIGIN || '').trim().replace(/\/+$/, '')
  const dbOrigin = (process.env.VITE_DB_ORIGIN || env.VITE_DB_ORIGIN || '').trim().replace(/\/+$/, '')

  return {
    base,
    plugins: [solid(), tailwindcss(), medamaAnalytics(siteTarget, mode), stripUniversalisPreconnect(siteTarget)],
    build: {
      rolldownOptions: {
        input: {
          app: fileURLToPath(new URL('./index.html', import.meta.url)),
          render: fileURLToPath(new URL('./render.html', import.meta.url)),
        },
      },
    },
    define: {
      'import.meta.env.VITE_SITE_TARGET': JSON.stringify(siteTarget),
      ...(cdnOrigin ? { 'import.meta.env.VITE_CDN_ORIGIN': JSON.stringify(cdnOrigin) } : {}),
      ...(dataOrigin ? { 'import.meta.env.VITE_DATA_ORIGIN': JSON.stringify(dataOrigin) } : {}),
      ...(dbOrigin ? { 'import.meta.env.VITE_DB_ORIGIN': JSON.stringify(dbOrigin) } : {}),
      __BUILD_DATE__: JSON.stringify(gitCommit.date ? gitCommit.date.slice(0, 10) : ''),
      __GIT_COMMIT__: JSON.stringify(gitCommit.commit),
      __GIT_COMMIT_SUBJECT__: JSON.stringify(gitCommit.subject),
      __GIT_COMMIT_DATE__: JSON.stringify(gitCommit.date),
    },
    server: {
      proxy: {
        '/api/universalis': {
          target: 'https://universalis.app',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/universalis/, ''),
          // 系统代理只对浏览器/curl 生效，dev server 的 Node 客户端会直连并在
          // 只放行代理的网络里卡死在半途；有 HTTPS_PROXY 时改走隧道
          agent: createEnvProxyAgent(),
        },
      },
    },
  }
})
