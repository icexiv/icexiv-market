import { cn } from '@xiv-market/shared'

export function Input(props: {
  ref?: (element: HTMLInputElement) => void
  class?: string
  type?: string
  placeholder?: string
  'aria-label'?: string
  'aria-keyshortcuts'?: string
  maxlength?: number
  required?: boolean
  value?: string
  onInput?: (e: InputEvent & { currentTarget: HTMLInputElement }) => void
  onChange?: (e: Event & { currentTarget: HTMLInputElement }) => void
  onCompositionStart?: (e: CompositionEvent & { currentTarget: HTMLInputElement }) => void
  onCompositionEnd?: (e: CompositionEvent & { currentTarget: HTMLInputElement }) => void
}) {
  return (
    <input
      ref={props.ref}
      type={props.type ?? 'text'}
      class={cn(
        'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
        props.class,
      )}
      placeholder={props.placeholder}
      aria-label={props['aria-label']}
      aria-keyshortcuts={props['aria-keyshortcuts']}
      maxlength={props.maxlength}
      required={props.required}
      value={props.value}
      onInput={props.onInput}
      onChange={props.onChange}
      onCompositionStart={props.onCompositionStart}
      onCompositionEnd={props.onCompositionEnd}
    />
  )
}
