export const COPY_FEEDBACK_COPIED = '已复制'
export const COPY_FEEDBACK_FAILED = '复制失败，请重试'
export const COPY_FEEDBACK_DURATION_MS = 2000

export type CopyFeedback = '' | typeof COPY_FEEDBACK_COPIED | typeof COPY_FEEDBACK_FAILED

export interface ClipboardCopyControllerOptions {
  writeText?: (text: string) => Promise<void>
  resetDelayMs?: number
  onFeedbackChange?: (feedback: CopyFeedback) => void
  onReset?: () => void
}

export interface ClipboardCopyController {
  copy: (text: string) => Promise<boolean>
  reset: () => void
  dispose: () => void
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    throw new Error('Clipboard API is unavailable')
  }
  await navigator.clipboard.writeText(text)
}

/**
 * Coordinates clipboard writes with a timed feedback message and stale-request
 * cancellation so rapid clicks, item switches, or unmounts never leak timers
 * or overwrite newer feedback.
 */
export function createClipboardCopyController(
  options: ClipboardCopyControllerOptions = {},
): ClipboardCopyController {
  const writeText = options.writeText ?? copyTextToClipboard
  const resetDelayMs = options.resetDelayMs ?? COPY_FEEDBACK_DURATION_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  let requestId = 0

  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const reset = () => {
    requestId++
    clearTimer()
    options.onFeedbackChange?.('')
    options.onReset?.()
  }

  const dispose = () => {
    requestId++
    clearTimer()
  }

  const copy = async (text: string): Promise<boolean> => {
    const currentRequest = ++requestId
    clearTimer()
    options.onFeedbackChange?.('')

    let ok = false
    try {
      await writeText(text)
      if (currentRequest !== requestId) return false
      ok = true
      options.onFeedbackChange?.(COPY_FEEDBACK_COPIED)
    } catch {
      if (currentRequest !== requestId) return false
      options.onFeedbackChange?.(COPY_FEEDBACK_FAILED)
    }

    timer = setTimeout(() => {
      if (currentRequest !== requestId) return
      timer = undefined
      options.onFeedbackChange?.('')
      options.onReset?.()
    }, resetDelayMs)

    return ok
  }

  return { copy, reset, dispose }
}
