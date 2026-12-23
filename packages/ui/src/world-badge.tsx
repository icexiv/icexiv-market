import { createMemo, Show, splitProps } from 'solid-js'

import {
  cn,
  getDcShortName,
  getLegacyChinaDcLabel,
  type WorldDirectory,
} from '@xiv-market/shared'

// 中国四大区各一个区分色，其他大区用中性色。
// 色相与 shared 包 region.ts 的 DC_COLOR_HEX 保持一致（鸟=蓝、猫=橙黄、猪=紫、狗=绿），改色时两边同步。
const DC_BADGE_STYLES: Record<string, string> = {
  '陆行鸟': 'bg-blue-100 text-blue-800 border-blue-200',
  '猫小胖': 'bg-amber-100 text-amber-800 border-amber-200',
  '莫古力': 'bg-violet-100 text-violet-800 border-violet-200',
  '豆豆柴': 'bg-emerald-100 text-emerald-800 border-emerald-200',
}

export function DcBadge(props: { dcName: string; class?: string }) {
  const [, rest] = splitProps(props, ['class'])

  return (
    <span
      class={cn(
        'inline-flex size-4 shrink-0 items-center justify-center rounded border text-[10px] font-medium leading-none',
        DC_BADGE_STYLES[props.dcName] ?? 'bg-muted text-muted-foreground border-border',
        props.class,
      )}
      {...rest}
    >
      {getDcShortName(props.dcName)}
    </span>
  )
}

export function WorldBadge(props: {
  directory: WorldDirectory
  worldName?: string
  worldId?: number
  class?: string
}) {
  const [, rest] = splitProps(props, ['class', 'directory', 'worldName', 'worldId'])

  const name = createMemo(() =>
    props.worldName || (props.worldId != null ? props.directory.worldName(props.worldId) : null)
  )
  const dcName = createMemo(() => {
    if (props.worldName) return props.directory.dcNameByWorldName(props.worldName)
    if (props.worldId != null) return props.directory.dcNameById(props.worldId)
    return null
  })
  const isUnified = createMemo(() => {
    if (props.worldName) return props.directory.isUnifiedWorldName(props.worldName)
    if (props.worldId != null) return props.directory.isUnifiedWorldId(props.worldId)
    return false
  })
  const tooltip = createMemo(() => {
    const world = name()
    if (!world) return undefined
    if (isUnified()) {
      const legacy = getLegacyChinaDcLabel(world)
      return legacy ? `${world}（${legacy}）` : world
    }
    const dc = dcName()
    return dc ? `${dc} · ${world}` : world
  })
  const fallbackText = () => name() ?? (props.worldId != null ? `服务器 #${props.worldId}` : '-')

  // 大区/服务器映射未加载时降级为纯文本；
  // 统一互通区（如国服全 28 服、大洋洲单 DC）隐藏冗余的 DcBadge，仅显示清爽服务器名，旧大区退居 tooltip。
  return (
    <Show
      when={name() && dcName()}
      fallback={<span class={props.class}>{fallbackText()}</span>}
    >
      <span
        class={cn('inline-flex min-w-0 items-center gap-1', props.class)}
        title={tooltip()}
        {...rest}
      >
        <Show when={!isUnified()}>
          <DcBadge dcName={dcName()!} />
        </Show>
        <span class="truncate">{name()}</span>
      </span>
    </Show>
  )
}
