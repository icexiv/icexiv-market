import { createEffect, createSignal, onCleanup } from 'solid-js'

const activeOwners = new Set<symbol>()
const [merged, setMerged] = createSignal(false)

/** 是否有紧贴全局 Navbar 下方的全宽吸顶二级栏处于激活态（用于隐藏 Navbar 底边框实现双层融合）。 */
export function isNavbarSubbarMerged(): boolean {
  return merged()
}

export function acquireNavbarSubbarMerge(owner: symbol): void {
  if (activeOwners.has(owner)) return
  activeOwners.add(owner)
  setMerged(true)
}

export function releaseNavbarSubbarMerge(owner: symbol): void {
  if (!activeOwners.delete(owner)) return
  setMerged(activeOwners.size > 0)
}

/** 仅供测试清理，确保用例间互不干扰。 */
export function resetNavbarSubbarMergeForTest(): void {
  activeOwners.clear()
  setMerged(false)
}

export function syncNavbarSubbarMerge(owner: symbol, active: boolean): void {
  if (active) acquireNavbarSubbarMerge(owner)
  else releaseNavbarSubbarMerge(owner)
}

/**
 * 声明当前组件在 `active()` 为 true 时与全局 Navbar 双层融合；
 * `active()` 变为 false 或组件卸载时自动释放，多实例/路由切换互不覆盖。
 */
export function useNavbarSubbarMerge(active: () => boolean): void {
  const owner = Symbol('navbar-subbar')
  createEffect(() => {
    syncNavbarSubbarMerge(owner, active())
  })
  onCleanup(() => {
    releaseNavbarSubbarMerge(owner)
  })
}
