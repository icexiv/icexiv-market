import type { JSX } from 'solid-js'
import { Dialog } from '@kobalte/core/dialog'
import { buttonVariants } from '../button'

export function PersonalMarketDialog(props: {
  open: boolean
  onClose: () => void
  returnFocus?: () => HTMLElement | undefined
  title: string
  description: string
  children: JSX.Element
}) {
  return (
    <Dialog open={props.open} onOpenChange={open => { if (!open) props.onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay class="fixed inset-0 z-50 bg-black/45" />
        <div class="pointer-events-none fixed inset-0 z-50 grid place-items-center p-4">
          <Dialog.Content
            class="pointer-events-auto relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border bg-card p-5 text-card-foreground shadow-lg"
            onCloseAutoFocus={event => {
              const target = props.returnFocus?.()
              if (target?.isConnected) {
                event.preventDefault()
                target.focus()
              }
            }}
          >
            <Dialog.CloseButton class={buttonVariants({ variant: 'ghost', size: 'icon', class: 'absolute right-3 top-3' })} aria-label="关闭">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </Dialog.CloseButton>
            <Dialog.Title class="pr-8 text-base font-semibold">{props.title}</Dialog.Title>
            <Dialog.Description class="mt-1.5 text-sm text-muted-foreground">{props.description}</Dialog.Description>
            <div class="mt-4">{props.children}</div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  )
}
