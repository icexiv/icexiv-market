import { describe, expect, test } from 'bun:test'
import {
  COPY_FEEDBACK_COPIED,
  COPY_FEEDBACK_FAILED,
  copyTextToClipboard,
  createClipboardCopyController,
  type CopyFeedback,
} from '../packages/shared/src/clipboard'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('clipboard copy controller', () => {
  test('emits copied feedback and resets after the configured delay', async () => {
    const copied: string[] = []
    const feedbacks: CopyFeedback[] = []
    let resets = 0

    const controller = createClipboardCopyController({
      writeText: async (text) => {
        copied.push(text)
      },
      resetDelayMs: 25,
      onFeedbackChange: (f) => feedbacks.push(f),
      onReset: () => {
        resets++
      },
    })

    const ok = await controller.copy('卡扎纳尔矿')
    expect(ok).toBe(true)
    expect(copied).toEqual(['卡扎纳尔矿'])
    expect(feedbacks).toEqual(['', COPY_FEEDBACK_COPIED])
    expect(resets).toBe(0)

    await new Promise((r) => setTimeout(r, 45))
    expect(feedbacks).toEqual(['', COPY_FEEDBACK_COPIED, ''])
    expect(resets).toBe(1)
  })

  test('emits failure feedback when clipboard write rejects and resets later', async () => {
    const feedbacks: CopyFeedback[] = []
    let resets = 0

    const controller = createClipboardCopyController({
      writeText: async () => {
        throw new Error('permission denied')
      },
      resetDelayMs: 25,
      onFeedbackChange: (f) => feedbacks.push(f),
      onReset: () => {
        resets++
      },
    })

    const ok = await controller.copy('椒麻鳗鱼')
    expect(ok).toBe(false)
    expect(feedbacks).toEqual(['', COPY_FEEDBACK_FAILED])

    await new Promise((r) => setTimeout(r, 45))
    expect(feedbacks).toEqual(['', COPY_FEEDBACK_FAILED, ''])
    expect(resets).toBe(1)
  })

  test('ignores stale in-flight clipboard writes when a newer copy starts', async () => {
    const first = deferred()
    const second = deferred()
    const calls = [first.promise, second.promise]
    let idx = 0
    const feedbacks: CopyFeedback[] = []

    const controller = createClipboardCopyController({
      writeText: () => calls[idx++],
      resetDelayMs: 100,
      onFeedbackChange: (f) => feedbacks.push(f),
    })

    const p1 = controller.copy('卡扎纳尔矿')
    const p2 = controller.copy('苍银矿')

    second.resolve()
    expect(await p2).toBe(true)
    expect(feedbacks).toEqual(['', '', COPY_FEEDBACK_COPIED])

    // Earlier write fails after the second succeeded: must not overwrite newer state
    first.reject(new Error('stale failure'))
    expect(await p1).toBe(false)
    expect(feedbacks).toEqual(['', '', COPY_FEEDBACK_COPIED])

    controller.dispose()
  })

  test('reset and dispose cancel pending timers and suppress late settlements', async () => {
    const pending = deferred()
    const feedbacks: CopyFeedback[] = []
    let resets = 0

    const controller = createClipboardCopyController({
      writeText: () => pending.promise,
      resetDelayMs: 20,
      onFeedbackChange: (f) => feedbacks.push(f),
      onReset: () => {
        resets++
      },
    })

    const copyPromise = controller.copy('火之水晶')
    controller.reset()
    pending.resolve()
    expect(await copyPromise).toBe(false)
    expect(feedbacks).toEqual(['', ''])
    expect(resets).toBe(1)

    // Subsequent copy disposed before timeout must not trigger onReset
    const fast = createClipboardCopyController({
      writeText: async () => {},
      resetDelayMs: 20,
      onFeedbackChange: (f) => feedbacks.push(f),
      onReset: () => {
        resets++
      },
    })
    expect(await fast.copy('卡扎纳尔锭')).toBe(true)
    fast.dispose()
    await new Promise((r) => setTimeout(r, 40))
    expect(resets).toBe(1)
  })

  test('copyTextToClipboard rejects cleanly when Clipboard API is absent', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: {},
        configurable: true,
        writable: true,
      })
      await expect(copyTextToClipboard('测试物品')).rejects.toThrow(/Clipboard API/)
    } finally {
      if (original) {
        Object.defineProperty(globalThis, 'navigator', original)
      } else {
        delete (globalThis as { navigator?: unknown }).navigator
      }
    }
  })
})
