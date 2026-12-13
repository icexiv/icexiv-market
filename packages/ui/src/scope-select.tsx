import { createMemo, Show } from "solid-js"
import { dataCenters, getWorldName } from "@xiv-market/shared"
import { Select, SelectValue, SelectTrigger, SelectPortal, SelectContent, SelectItem } from "./select"
import { DcBadge } from "./world-badge"

type ScopeOptionItem = {
  type: "region" | "dc" | "world"
  value: string
  label: string
  shortLabel: string
  dcName?: string
}

function ScopeOptionContent(props: { option: ScopeOptionItem }) {
  if (props.option.type === "region") {
    return <span>{props.option.label}</span>
  }
  if (props.option.type === "dc") {
    return (
      <span class="inline-flex items-center gap-1.5">
        <DcBadge dcName={props.option.dcName!} />
        <span>{props.option.value}</span>
        <span class="text-muted-foreground">（大区全部）</span>
      </span>
    )
  }
  return <span>{props.option.value}</span>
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

// world 选项的缩进竖线画在整个选项全高上（before 伪元素），
// 相邻 world 选项的线首尾相接形成一条贯通线，仅在大区边界处断开
const worldItemClass =
  "relative pl-8 before:absolute before:left-[1.125rem] before:inset-y-0 before:border-l before:border-border before:content-['']"

export function ScopeSelect(props: {
  value: string
  onChange: (value: string) => void
  region: string
  class?: string
}) {
  let leftSelect = false
  const regionDataCenters = createMemo(() => dataCenters.filter((dc) => dc.region === props.region))

  const options = createMemo<ScopeOptionItem[]>(() => {
    const opts: ScopeOptionItem[] = [
      { type: "region", value: props.region, label: `${props.region}（全区）`, shortLabel: "全区" },
    ]
    for (const dc of regionDataCenters()) {
      opts.push({
        type: "dc",
        value: dc.name,
        label: `${dc.name}（大区全部）`,
        shortLabel: dc.name,
        dcName: dc.name,
      })
      for (const worldId of dc.worlds) {
        const worldName = getWorldName(worldId)
        if (worldName) {
          opts.push({
            type: "world",
            value: worldName,
            label: worldName,
            shortLabel: worldName,
            dcName: dc.name,
          })
        }
      }
    }
    return opts
  })

  const selectedOption = createMemo(() => options().find((o) => o.value === props.value))
  const getLabel = (value: string) =>
    options().find((o) => o.value === value)?.label ?? value

  return (
    <Select<ScopeOptionItem>
      class="min-w-0"
      modal={false}
      onOpenChange={open => { if (open) leftSelect = false }}
      options={options()}
      optionValue="value"
      optionTextValue="label"
      value={selectedOption()}
      onChange={(option) => props.onChange(option?.value ?? props.region)}
      itemComponent={(itemProps) => (
        <SelectItem
          item={itemProps.item}
          class={itemProps.item.rawValue.type === "world" ? worldItemClass : undefined}
        >
          <ScopeOptionContent option={itemProps.item.rawValue} />
        </SelectItem>
      )}
    >
      <SelectTrigger size="sm" aria-label="行情范围" title={getLabel(props.value)} class={props.class}>
        <SelectValue<ScopeOptionItem>>
          {(state) => (
            <ScopeTriggerValue
              option={state.selectedOption() ?? selectedOption()}
              fallback={props.value === props.region ? "全区" : props.value}
            />
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectPortal>
        <SelectContent
          onInteractOutside={() => { leftSelect = true }}
          onCloseAutoFocus={event => { if (leftSelect) event.preventDefault() }}
        />
      </SelectPortal>
    </Select>
  )
}
