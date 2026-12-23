import { createEffect, createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import { Popover } from "@kobalte/core/popover"
import { CHINA_REGION, cn, worldDirectory, type WorldDirectory } from "@xiv-market/shared"
import { DcBadge } from "./world-badge"
import {
  buildScopeEntries,
  extractScopeOptions,
  filterScopeEntries,
  type ScopeOptionItem,
} from "./scope-select-model"

export { buildScopeEntries, extractScopeOptions, filterScopeEntries }
export type { ScopeDisplayEntry, ScopeOptionItem } from "./scope-select-model"

function ScopeOptionContent(props: { option: ScopeOptionItem; showWorldDcBadge?: boolean }) {
  if (props.option.type === "region") {
    return <span class="truncate">{props.option.label}</span>
  }
  if (props.option.type === "dc") {
    return (
      <span class="inline-flex min-w-0 items-center gap-1.5">
        <DcBadge dcName={props.option.dcName!} />
        <span class="truncate">{props.option.value}</span>
        <span class="shrink-0 text-xs text-muted-foreground">（大区全部）</span>
      </span>
    )
  }
  return (
    <span class="inline-flex min-w-0 items-center gap-1.5">
      <Show when={props.showWorldDcBadge && props.option.dcName}>
        {(dc) => <DcBadge dcName={dc()} class="size-3.5 shrink-0 text-[9px]" />}
      </Show>
      <span class="truncate">{props.option.value}</span>
    </span>
  )
}

function ScopeTriggerValue(props: { option?: ScopeOptionItem; fallback: string }) {
  return (
    <Show when={props.option} fallback={<span class="truncate">{props.fallback}</span>}>
      {(opt) => (
        <span class="inline-flex min-w-0 items-center gap-1.5">
          <Show when={opt().dcName}>
            {(dc) => <DcBadge dcName={dc()} class="size-4 shrink-0 text-[10px]" />}
          </Show>
          <span class="truncate">{opt().shortLabel}</span>
        </span>
      )}
    </Show>
  )
}

// 多 DC 国际服未过滤时，world 选项的缩进竖线画在整个选项全高上（before 伪元素），
// 相邻 world 选项的线首尾相接形成一条贯通线，仅在大区边界处断开
const worldItemClass =
  "relative pl-8 before:absolute before:left-[1.125rem] before:inset-y-0 before:border-l before:border-border before:content-['']"

export function ScopeSelect(props: {
  value: string
  onChange: (value: string) => void
  region: string
  directory?: WorldDirectory
  class?: string
}) {
  let leftSelect = false
  let searchInputRef: HTMLInputElement | undefined
  let listRef: HTMLDivElement | undefined
  const uid = createUniqueId()
  const listboxId = `${uid}-listbox`
  const optionId = (idx: number) => `${uid}-opt-${idx}`

  const [open, setOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [activeIndex, setActiveIndex] = createSignal(-1)

  const dir = () => props.directory ?? worldDirectory()
  const isUnified = createMemo(() => dir().isUnifiedScopeRegion(props.region))
  const effectiveValue = createMemo(() => dir().normalizeScope(props.value, props.region))

  const allEntries = createMemo(() => buildScopeEntries(dir(), props.region))
  const allOptions = createMemo(() => extractScopeOptions(allEntries()))
  const filteredEntries = createMemo(() => filterScopeEntries(allEntries(), query()))
  const filteredOptions = createMemo(() => extractScopeOptions(filteredEntries()))
  const isFiltering = () => query().trim().length > 0

  const optionIndexMap = createMemo(() => {
    const map = new Map<string, number>()
    filteredOptions().forEach((opt, index) => map.set(opt.value, index))
    return map
  })

  const selectedOption = createMemo(() => allOptions().find((o) => o.value === effectiveValue()))
  const getLabel = (value: string) =>
    allOptions().find((o) => o.value === value)?.label ?? value

  createEffect(() => {
    const opts = filteredOptions()
    if (!open()) return
    if (isFiltering()) {
      setActiveIndex(opts.length > 0 ? 0 : -1)
    } else {
      const idx = opts.findIndex((o) => o.value === effectiveValue())
      setActiveIndex(idx >= 0 ? idx : opts.length > 0 ? 0 : -1)
    }
  })

  const scrollActiveIntoView = (index: number) => {
    const el = listRef?.querySelector<HTMLElement>(`[data-scope-option-index="${index}"]`)
    el?.scrollIntoView({ block: "nearest" })
  }

  const selectOption = (option: ScopeOptionItem) => {
    props.onChange(option.value)
    setOpen(false)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      leftSelect = false
      setQuery("")
    }
    setOpen(nextOpen)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    const opts = filteredOptions()
    if (event.key === "ArrowDown") {
      event.preventDefault()
      if (!opts.length) return
      const next = (activeIndex() + 1) % opts.length
      setActiveIndex(next)
      scrollActiveIntoView(next)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      if (!opts.length) return
      const current = activeIndex()
      const next = current <= 0 ? opts.length - 1 : current - 1
      setActiveIndex(next)
      scrollActiveIntoView(next)
      return
    }
    if (event.key === "Enter") {
      if (!opts.length) return
      event.preventDefault()
      const idx = activeIndex() >= 0 && activeIndex() < opts.length ? activeIndex() : 0
      selectOption(opts[idx])
      return
    }
    if (event.key === "Escape" && query()) {
      event.preventDefault()
      event.stopPropagation()
      setQuery("")
    }
  }

  const activeOptionId = () => {
    const idx = activeIndex()
    return idx >= 0 ? optionId(idx) : undefined
  }
  const searchPlaceholder = () => {
    if (!isUnified()) return "搜索大区或服务器..."
    return props.region === CHINA_REGION ? "搜索服务器或原大区..." : "搜索服务器..."
  }

  return (
    <Popover
      open={open()}
      onOpenChange={handleOpenChange}
      modal={false}
      placement="bottom-end"
      gutter={4}
    >
      <Popover.Trigger
        data-slot="select-trigger"
        data-size="sm"
        aria-label="行情范围"
        aria-haspopup="listbox"
        title={getLabel(effectiveValue())}
        class={cn(
          "border-input data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground flex h-8 w-fit items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none",
          "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
          "disabled:cursor-not-allowed disabled:opacity-50",
          "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
          props.class,
        )}
      >
        <span data-slot="select-value" class="min-w-0 truncate">
          <ScopeTriggerValue
            option={selectedOption()}
            fallback={effectiveValue() === props.region ? "全区" : effectiveValue()}
          />
        </span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          class="size-4 opacity-50"
          aria-hidden="true"
        >
          <path
            fill="none"
            stroke="currentColor"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="m6 9l6 6l6-6"
          />
        </svg>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          data-slot="select-content"
          class="bg-popover text-popover-foreground z-50 w-56 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border shadow-md outline-none"
          onOpenAutoFocus={(event) => {
            if (typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches) {
              event.preventDefault()
              searchInputRef?.focus()
            }
          }}
          onInteractOutside={() => {
            leftSelect = true
          }}
          onCloseAutoFocus={(event) => {
            if (leftSelect) event.preventDefault()
          }}
          onKeyDown={handleKeyDown}
        >
          <div class="flex items-center gap-1.5 border-b border-border px-2.5 py-1.5">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              ref={searchInputRef}
              type="text"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              placeholder={searchPlaceholder()}
              aria-label="筛选行情范围"
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId()}
              autocomplete="off"
              spellcheck={false}
              class="h-6 min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
            />
            <Show when={query().length > 0}>
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => {
                  setQuery("")
                  searchInputRef?.focus()
                }}
                class="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="size-3"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </Show>
          </div>

          <div
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label="行情范围选项"
            class="max-h-[min(20rem,calc(100vh-10rem))] overflow-x-hidden overflow-y-auto overscroll-contain p-1"
          >
            <Show
              when={filteredOptions().length > 0}
              fallback={
                <div class="px-2 py-4 text-center text-xs text-muted-foreground">
                  未找到匹配的服务器
                </div>
              }
            >
              <For each={filteredEntries()}>
                {(entry) => (
                  <Show
                    when={entry.kind === "option"}
                    fallback={
                      <div
                        role="presentation"
                        data-scope-group-header={entry.kind === "header" ? entry.id : undefined}
                        class="mt-1 border-t border-border/60 px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground select-none first:mt-0 first:border-t-0 first:pt-1"
                      >
                        {entry.kind === "header" ? entry.label : ""}
                      </div>
                    }
                  >
                    {(() => {
                      const opt = (entry as Extract<typeof entry, { kind: "option" }>).option
                      const index = () => optionIndexMap().get(opt.value) ?? -1
                      const isSelected = () => opt.value === effectiveValue()
                      const isActive = () => index() === activeIndex()
                      const indentWorld = () => !isUnified() && !isFiltering() && opt.type === "world"
                      const showWorldDcBadge = () => !isUnified() && isFiltering() && opt.type === "world"
                      return (
                        <button
                          type="button"
                          id={optionId(index())}
                          role="option"
                          tabIndex={-1}
                          aria-selected={isSelected()}
                          data-scope-option-index={index()}
                          data-scope-value={opt.value}
                          onMouseEnter={() => setActiveIndex(index())}
                          onClick={() => selectOption(opt)}
                          class={cn(
                            "relative flex w-full cursor-default items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden select-none transition-colors",
                            isActive() && "bg-accent text-accent-foreground",
                            indentWorld() && worldItemClass,
                          )}
                        >
                          <ScopeOptionContent option={opt} showWorldDcBadge={showWorldDcBadge()} />
                          <Show when={isSelected()}>
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 24 24"
                              class="size-3.5 shrink-0"
                              aria-hidden="true"
                            >
                              <path
                                fill="none"
                                stroke="currentColor"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M20 6L9 17l-5-5"
                              />
                            </svg>
                          </Show>
                        </button>
                      )
                    })()}
                  </Show>
                )}
              </For>
            </Show>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )
}
