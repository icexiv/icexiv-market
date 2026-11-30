import { For, Show, createMemo } from "solid-js"
import { cn, cva } from "@xiv-market/shared"
import { Button } from "./button"

const paginationCell = cva("shrink-0 tabular-nums", {
  variants: {
    density: {
      default: "h-9 min-w-9",
      compact: "h-7 min-w-7",
    },
  },
  defaultVariants: { density: "default" },
})

export function Pagination(props: {
  page: number
  totalPages: number
  onChange: (page: number) => void
  class?: string
  density?: "default" | "compact"
  label?: string
}) {
  const canPrev = () => props.page > 1
  const canNext = () => props.page < props.totalPages
  const compact = () => props.density === "compact"
  const size = () => compact() ? "xs" : "sm"
  const cell = () => paginationCell({ density: props.density })
  const arrow = () => cn(cell(), "cursor-pointer px-0!", compact() ? "w-7" : "w-9")

  const pages = createMemo(() => {
    const total = props.totalPages
    const current = props.page
    const delta = compact() ? 1 : 2
    const range: (number | "ellipsis")[] = []
    const left = Math.max(2, current - delta)
    const right = Math.min(total - 1, current + delta)

    range.push(1)
    if (left > 2) range.push("ellipsis" as const)
    for (let i = left; i <= right; i++) range.push(i)
    if (right < total - 1) range.push("ellipsis" as const)
    if (total > 1) range.push(total)

    return range
  })

  return (
    <nav class={cn("flex max-w-full items-center justify-center-safe gap-1 overflow-x-auto", compact() ? "py-0.5" : "py-1", props.class)}
      aria-label={props.label ?? "分页"}>
      <Button
        variant="outline"
        size={size()}
        class={arrow()}
        disabled={!canPrev()}
        onClick={() => props.onChange(props.page - 1)}
        aria-label="上一页"
      >
        <svg class="size-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
      </Button>
      <For each={pages()}>
        {(p) => (
          <Show
            when={p !== "ellipsis"}
            fallback={
              <span class={cn(cell(), "flex items-center justify-center text-muted-foreground")} aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" class="size-4" viewBox="0 0 24 24" aria-hidden="true">
                  <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                    <circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" />
                  </g>
                </svg>
              </span>
            }
          >
            <Button
              variant={p === props.page ? "default" : "outline"}
              size={size()}
              class={cn(cell(), "cursor-pointer")}
              onClick={() => props.onChange(p as number)}
              aria-current={p === props.page ? "page" : undefined}
            >
              {p}
            </Button>
          </Show>
        )}
      </For>
      <Button
        variant="outline"
        size={size()}
        class={arrow()}
        disabled={!canNext()}
        onClick={() => props.onChange(props.page + 1)}
        aria-label="下一页"
      >
        <svg class="size-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
      </Button>
    </nav>
  )
}
