import { createEffect, createSignal, onCleanup, Show, splitProps } from 'solid-js'
import {
  cn,
  COPY_FEEDBACK_COPIED,
  copyTextToClipboard,
  createClipboardCopyController,
  cva,
  type CopyFeedback,
  type VariantProps,
} from '@xiv-market/shared'
import { Tooltip, TooltipContent, TooltipPortal, TooltipTrigger } from './tooltip'

export const copyButtonVariants = cva(
  'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  {
    variants: {
      size: {
        md: 'size-7',
        sm: 'size-6',
        xs: 'size-6 sm:size-5.5',
      },
      tone: {
        default: 'text-muted-foreground hover:bg-accent/80 hover:text-accent-foreground',
        subtle: 'text-muted-foreground/75 group-hover:text-muted-foreground hover:bg-accent hover:text-accent-foreground',
      },
    },
    defaultVariants: {
      size: 'md',
      tone: 'default',
    },
  },
)

const copyIconSizeClass = (size: CopyButtonProps['size']) => {
  if (size === 'md' || size === undefined) return 'size-4'
  return 'size-3.5'
}

export interface CopyButtonProps extends VariantProps<typeof copyButtonVariants> {
  /** 要写入剪贴板的文本 */
  text: string
  /** 可选重置键（例如物品 ID 变更时清除残留提示） */
  resetKey?: string | number
  /** Tooltip 默认提示文案，默认「复制名称」 */
  label?: string
  /** 屏幕阅读器默认无障碍名称，默认回退到 label */
  ariaLabel?: string
  /** 自定义剪贴板写入实现（主要用于测试） */
  writeText?: (text: string) => Promise<void>
  class?: string
}

export function CopyButton(props: CopyButtonProps) {
  const [local] = splitProps(props, ['text', 'resetKey', 'label', 'ariaLabel', 'writeText', 'size', 'tone', 'class'])
  const [feedback, setFeedback] = createSignal<CopyFeedback>('')
  const [tooltipOpen, setTooltipOpen] = createSignal(false)
  const copied = () => feedback() === COPY_FEEDBACK_COPIED
  const defaultLabel = () => local.label ?? '复制名称'
  const accessibleLabel = () => feedback() || local.ariaLabel || defaultLabel()
  const tooltipText = () => feedback() || defaultLabel()

  const controller = createClipboardCopyController({
    writeText: (value) => (local.writeText ?? copyTextToClipboard)(value),
    onFeedbackChange: setFeedback,
    onReset: () => setTooltipOpen(false),
  })

  createEffect(() => {
    local.resetKey
    local.text
    controller.reset()
    onCleanup(() => controller.dispose())
  })

  const handleClick = (e: MouseEvent) => {
    e.stopPropagation()
    void controller.copy(local.text)
  }

  return (
    <>
      <Tooltip open={Boolean(feedback()) || tooltipOpen()} onOpenChange={setTooltipOpen}>
        <TooltipTrigger
          type="button"
          data-slot="copy-button"
          data-copied={copied() ? 'true' : 'false'}
          onClick={handleClick}
          aria-label={accessibleLabel()}
          class={cn(
            copyButtonVariants({ size: local.size, tone: local.tone }),
            copied() && 'text-foreground',
            local.class,
          )}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class={copyIconSizeClass(local.size)}
            aria-hidden="true"
          >
            <Show
              when={copied()}
              fallback={
                <>
                  <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                </>
              }
            >
              <path d="m5 12 4 4L19 6" />
            </Show>
          </svg>
        </TooltipTrigger>
        <TooltipPortal>
          <TooltipContent>{tooltipText()}</TooltipContent>
        </TooltipPortal>
      </Tooltip>
      <span role="status" class="sr-only">{feedback()}</span>
    </>
  )
}
