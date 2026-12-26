import { afterEach, describe, expect, test } from 'bun:test'
import {
  acquireNavbarSubbarMerge,
  isNavbarSubbarMerged,
  releaseNavbarSubbarMerge,
  resetNavbarSubbarMergeForTest,
  syncNavbarSubbarMerge,
} from '../packages/ui/src/layout/sticky-subbar'

afterEach(() => {
  resetNavbarSubbarMergeForTest()
})

describe('navbar subbar merge state', () => {
  test('toggles with active sync and resets cleanly when released on unmount', () => {
    expect(isNavbarSubbarMerged()).toBe(false)

    const owner = Symbol('item-detail')
    syncNavbarSubbarMerge(owner, false)
    expect(isNavbarSubbarMerged()).toBe(false)

    syncNavbarSubbarMerge(owner, true)
    expect(isNavbarSubbarMerged()).toBe(true)

    // Navigating away while still scrolled releases the owner and restores Navbar border
    releaseNavbarSubbarMerge(owner)
    expect(isNavbarSubbarMerged()).toBe(false)
  })

  test('ref-counts overlapping owners so old route cleanup does not clobber a new active route', () => {
    const first = Symbol('route-a')
    const second = Symbol('route-b')

    acquireNavbarSubbarMerge(first)
    expect(isNavbarSubbarMerged()).toBe(true)

    // Idempotent re-acquire does not double-count
    acquireNavbarSubbarMerge(first)
    acquireNavbarSubbarMerge(second)
    releaseNavbarSubbarMerge(first)
    expect(isNavbarSubbarMerged()).toBe(true)

    // Releasing an already-released owner is a safe no-op
    releaseNavbarSubbarMerge(first)
    expect(isNavbarSubbarMerged()).toBe(true)

    releaseNavbarSubbarMerge(second)
    expect(isNavbarSubbarMerged()).toBe(false)
  })

  test('non-sticky snapshot mode stays inactive and never alters global merge state', () => {
    const snapshot = Symbol('snapshot')
    syncNavbarSubbarMerge(snapshot, false)
    expect(isNavbarSubbarMerged()).toBe(false)
    releaseNavbarSubbarMerge(snapshot)
    expect(isNavbarSubbarMerged()).toBe(false)
  })
})
