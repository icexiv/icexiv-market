import { createEffect, createResource, createSignal, For, lazy, onMount, Show, Suspense } from 'solid-js'
import { A, useLocation, useNavigate } from '@solidjs/router'
import { Root as ButtonPrimitive } from '@kobalte/core/button'
import { DropdownMenu } from '@kobalte/core/dropdown-menu'
import {
  baseUrl,
  cn,
  DB_ORIGIN,
  errMessage,
  fetchDataCenters,
  fetchWorlds,
  selectedRegion,
  setDataCenters,
  setWorlds,
  setWorldsLoadFailed,
} from '@xiv-market/shared'
import { BuildCommitLink } from './build-badge'
import { GlobalItemSearch, isMacPlatform, preloadMarketableIndex } from './global-search'
import { isNavbarSubbarMerged } from './sticky-subbar'

const RegionSelect = lazy(() => import('./region-select'))

const navLinkClass =
  'rounded-md px-2.5 py-1.5 whitespace-nowrap transition-colors text-foreground/65 hover:bg-accent/70 hover:text-foreground'
const navLinkMobileHiddenClass = `${navLinkClass} hidden lg:inline-flex`

function IceXivCubeIcon(props: { class?: string }) {
  return (
    <svg viewBox="0 0 30 32" fill="none" aria-hidden="true" class={props.class ?? 'h-6 w-[22px] shrink-0'}>
      <path d="M15 1 27.5 8.2 15 15.4 2.5 8.2Z" fill="#9dc8ea" />
      <path d="m2.5 10.7 11 6.35v13L2.5 23.7Z" fill="#4a85bb" />
      <path d="m16.5 17.05 11-6.35v13l-11 6.35Z" fill="#76acd5" />
      <path d="m15 5.8 4.3 2.4-4.3 2.5-4.3-2.5Z" fill="#fff" fill-opacity=".8" />
    </svg>
  )
}

function ExternalArrowIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-3.5 shrink-0 text-muted-foreground/70"
      aria-hidden="true"
    >
      <path d="M7 17 17 7" />
      <path d="M7 7h10v10" />
    </svg>
  )
}

function isNavItemActive(pathname: string, href: string, end?: boolean): boolean {
  if (end || href === '/') return pathname === href
  return pathname === href || pathname.startsWith(`${href}/`)
}

export function Navbar(props: {
  logoUrl: string
  navItems?: { href: string; label: string; end?: boolean; hideOnMobile?: boolean }[]
  variant?: 'pro'
  githubUrl?: string
  homeUrl?: string
  dbUrl?: string
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const variant = () => props.variant
  const isPro = () => variant() === 'pro'
  const badgeClass = () => 'bg-[rgba(245,158,11,0.15)] text-[#d97706] border-[rgba(245,158,11,0.25)]'
  const homeUrl = () => props.homeUrl ?? 'https://icexiv.github.io/'
  const dbUrl = () => props.dbUrl ?? `${DB_ORIGIN}/`
  const shortcutLabel = isMacPlatform() ? '⌘ K' : 'Ctrl K'

  const [showRegionSelect, setShowRegionSelect] = createSignal(false)
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [menuOpen, setMenuOpen] = createSignal(false)
  let searchTriggerRef: HTMLButtonElement | undefined

  // 大区/服务器列表失败时静默降级：RegionSelect 用硬编码区域列表、
  // WorldBadge 退化为纯文本，功能仍可用，不打断用户（仅 console 留痕）。
  // 同时置 worldsLoadFailed，让 ItemDetail 从"骨架等待"转为"降级不过滤"。
  // fetcher 不抛出，避免 Solid 1.9 读取 errored resource 时 throw
  const [dataCentersRes] = createResource(() =>
    fetchDataCenters()
      .then((d) => {
        // 空列表等同失败（Universalis 不会合法返回空），走降级而非让页面永久等待
        if (!d.length) throw new Error('数据中心列表为空')
        return d
      })
      .catch((e) => {
        console.warn('[Navbar] %s', errMessage(e))
        setWorldsLoadFailed(true)
        return null
      })
  )
  const [worldsRes] = createResource(() =>
    fetchWorlds()
      .then((d) => {
        if (!d.length) throw new Error('服务器列表为空')
        return d
      })
      .catch((e) => {
        console.warn('[Navbar] %s', errMessage(e))
        setWorldsLoadFailed(true)
        return null
      })
  )

  onMount(() => {
    const win = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number
    }
    if (win.requestIdleCallback) {
      win.requestIdleCallback(() => setShowRegionSelect(true), { timeout: 1000 })
      return
    }
    window.setTimeout(() => setShowRegionSelect(true), 250)
  })

  createEffect(() => {
    if (dataCentersRes()) setDataCenters(dataCentersRes()!)
  })

  createEffect(() => {
    if (worldsRes()) setWorlds(worldsRes()!)
  })

  const activeNavLabel = () => {
    const current = (props.navItems ?? []).find((item) => isNavItemActive(location.pathname, item.href, item.end))
    return current?.label
  }

  return (
    <>
      <header
        data-subbar-merged={isNavbarSubbarMerged() ? 'true' : 'false'}
        class={cn(
          'sticky top-0 z-50 h-14 w-full border-b',
          isNavbarSubbarMerged()
            ? 'border-b-transparent bg-transparent'
            : 'border-b-border bg-background/95 backdrop-blur-md supports-[backdrop-filter]:bg-background/90',
        )}
      >
        <div class="mx-auto flex h-full max-w-7xl items-center gap-2 px-3 sm:gap-3 sm:px-6 lg:px-8">
          {/* 左侧统一菜单 / 跨站切换器：
              - 窄屏 (< md)：收拢站内导航（概览/物品/魔晶石）+ IceXIV 跨站切换 + 设置
              - 宽屏 (md+)：站内导航平铺展开到右侧，左侧保持同一个 IceXIV 跨站切换入口 */}
          <DropdownMenu open={menuOpen()} onOpenChange={setMenuOpen} placement="bottom-start" gutter={6}>
            <DropdownMenu.Trigger
              class="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-1.5 text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8 sm:px-2"
              aria-label={activeNavLabel() ? `站点与导航菜单（当前：${activeNavLabel()}）` : '站点与导航菜单'}
            >
              <img src={props.logoUrl} width="24" height="24" alt="" class="size-6 shrink-0 object-contain" />
              <span class="hidden text-sm font-semibold tracking-tight min-[350px]:inline sm:text-[15px]">Market</span>
              {isPro() && (
                <span class={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${badgeClass()}`}>
                  {variant()}
                </span>
              )}
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 [[data-expanded]_&]:rotate-180"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content class="z-50 w-64 origin-[var(--kb-menu-content-transform-origin)] rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-md outline-none">
                {/* 窄屏专属：站内导航分区 */}
                <Show when={(props.navItems?.length ?? 0) > 0}>
                  <DropdownMenu.Group class="md:hidden">
                    <DropdownMenu.GroupLabel class="px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                      站内导航
                    </DropdownMenu.GroupLabel>
                    <For each={props.navItems ?? []}>
                      {(item) => {
                        const active = () => isNavItemActive(location.pathname, item.href, item.end)
                        return (
                          <DropdownMenu.Item
                            onSelect={() => navigate(item.href)}
                            class={cn(
                              'flex min-h-10 cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground',
                              active() ? 'bg-accent/80 font-medium text-foreground' : 'text-foreground/80',
                            )}
                          >
                            <span>{item.label}</span>
                            <Show when={active()}>
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="size-4 text-foreground" aria-hidden="true">
                                <path d="m5 12 4 4L19 6" />
                              </svg>
                            </Show>
                          </DropdownMenu.Item>
                        )
                      }}
                    </For>
                  </DropdownMenu.Group>
                  <DropdownMenu.Separator class="my-1.5 h-px bg-border md:hidden" />
                </Show>

                {/* 全端共享：IceXIV 跨站切换 */}
                <DropdownMenu.Group>
                  <DropdownMenu.GroupLabel class="px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                    IceXIV 生态
                  </DropdownMenu.GroupLabel>

                  <DropdownMenu.Item
                    as="a"
                    href={homeUrl()}
                    class="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                  >
                    <IceXivCubeIcon class="h-5 w-[19px] shrink-0" />
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-sm font-medium leading-tight">IceXIV 主站</div>
                      <div class="truncate text-[11px] text-muted-foreground">首页与工具导航</div>
                    </div>
                    <ExternalArrowIcon />
                  </DropdownMenu.Item>

                  <DropdownMenu.Item
                    as="a"
                    href={dbUrl()}
                    class="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                  >
                    <img src={`${baseUrl()}icexivdb.png`} width="20" height="20" alt="" class="size-5 shrink-0 rounded-xs object-contain" />
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-sm font-medium leading-tight">IceXIV DB</div>
                      <div class="truncate text-[11px] text-muted-foreground">物品、任务与 3D 图鉴</div>
                    </div>
                    <ExternalArrowIcon />
                  </DropdownMenu.Item>

                  <DropdownMenu.Item
                    onSelect={() => navigate('/')}
                    class="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg bg-accent/50 px-2.5 py-1.5 text-sm text-foreground outline-none transition-colors data-[highlighted]:bg-accent"
                  >
                    <img src={props.logoUrl} width="20" height="20" alt="" class="size-5 shrink-0 object-contain" />
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-sm font-medium leading-tight">IceXIV Market</div>
                      <div class="truncate text-[11px] text-muted-foreground">市场行情与配方成本</div>
                    </div>
                    <span class="shrink-0 rounded bg-background px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border">
                      当前
                    </span>
                  </DropdownMenu.Item>
                </DropdownMenu.Group>

                {/* 窄屏收拢的设置与项目链接 */}
                <DropdownMenu.Separator class="my-1.5 h-px bg-border sm:hidden" />
                <DropdownMenu.Group class="sm:hidden">
                  <DropdownMenu.Item
                    onSelect={() => navigate('/settings')}
                    class={cn(
                      'flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground',
                      location.pathname === '/settings' ? 'bg-accent/80 font-medium text-foreground' : 'text-foreground/85',
                    )}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true">
                      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l-.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                    <span>设置</span>
                  </DropdownMenu.Item>
                  <Show when={props.githubUrl}>
                    {(url) => (
                      <DropdownMenu.Item
                        as="a"
                        href={url()}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="flex min-h-10 cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-sm text-foreground/85 outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
                      >
                        <span class="inline-flex items-center gap-2.5">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4 shrink-0 text-muted-foreground" aria-hidden="true">
                            <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
                            <path d="M9 18c-4.51 2-5-2-7-2" />
                          </svg>
                          <span>GitHub</span>
                        </span>
                        <ExternalArrowIcon />
                      </DropdownMenu.Item>
                    )}
                  </Show>
                </DropdownMenu.Group>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu>

          {/* 宽屏展开的站内导航 Tab */}
          <Show when={(props.navItems?.length ?? 0) > 0}>
            <span class="hidden h-5 w-px shrink-0 bg-border md:block" aria-hidden="true" />
            <nav class="hidden shrink-0 items-center gap-1 text-sm font-medium md:flex" aria-label="主导航">
              <For each={props.navItems ?? []}>
                {(item) => (
                  <A
                    href={item.href}
                    class={item.hideOnMobile ? navLinkMobileHiddenClass : navLinkClass}
                    activeClass="bg-accent/80 text-foreground"
                    end={item.end}
                  >
                    {item.label}
                  </A>
                )}
              </For>
            </nav>
          </Show>

          {/* 全局搜索触发条（移动端占满中间弹性空间，桌面端紧凑对齐右区） */}
          <div class="flex min-w-0 flex-1 items-center justify-end gap-2 sm:gap-2.5">
            <ButtonPrimitive
              ref={(el: HTMLButtonElement) => { searchTriggerRef = el }}
              type="button"
              onClick={() => setSearchOpen(true)}
              onPointerEnter={() => void preloadMarketableIndex()}
              onFocus={() => void preloadMarketableIndex()}
              aria-label="搜索物品"
              aria-keyshortcuts="Control+K Meta+K"
              class="inline-flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border border-input bg-muted/40 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8 md:max-w-64 lg:max-w-72"
            >
              <svg
                class="size-4 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
              <span class="min-w-0 flex-1 truncate text-left text-[13px] sm:text-sm">搜索物品...</span>
              <kbd
                aria-hidden="true"
                class="hidden shrink-0 items-center rounded border bg-background px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted-foreground md:inline-flex"
              >
                {shortcutLabel}
              </kbd>
            </ButtonPrimitive>

            <div class="flex shrink-0 items-center gap-1.5">
              <span class="hidden shrink-0 whitespace-nowrap text-xs text-muted-foreground xl:inline" aria-hidden="true">
                区域
              </span>
              <Show
                when={showRegionSelect()}
                fallback={
                  <span class="inline-flex h-9 min-w-15 items-center rounded-lg border border-input bg-background px-2.5 text-sm text-foreground shadow-xs sm:h-8 sm:min-w-16 sm:px-3">
                    {selectedRegion()}
                  </span>
                }
              >
                <Suspense
                  fallback={
                    <span class="inline-flex h-9 min-w-15 items-center rounded-lg border border-input bg-background px-2.5 text-sm text-foreground shadow-xs sm:h-8 sm:min-w-16 sm:px-3">
                      {selectedRegion()}
                    </span>
                  }
                >
                  <RegionSelect />
                </Suspense>
              </Show>
            </div>

            {props.githubUrl && (
              <a
                href={props.githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground lg:inline-flex"
                aria-label="GitHub"
                title="GitHub"
              >
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-4 w-4">
                  <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
                  <path d="M9 18c-4.51 2-5-2-7-2" />
                </svg>
              </a>
            )}

            <div class="hidden shrink-0 xl:flex">
              <BuildCommitLink />
            </div>

            <A
              href="/settings"
              class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground sm:inline-flex"
              activeClass="bg-accent text-accent-foreground"
              end
              aria-label="设置"
              title="设置"
            >
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-4 w-4">
                <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l-.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </A>
          </div>
        </div>
      </header>

      <GlobalItemSearch
        open={searchOpen()}
        onOpenChange={setSearchOpen}
        returnFocus={() => searchTriggerRef}
      />
    </>
  )
}
