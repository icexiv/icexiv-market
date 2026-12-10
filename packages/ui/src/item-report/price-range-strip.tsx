import { createMemo, createSignal, For, Show, onMount, onCleanup } from 'solid-js'
import { formatGil, formatAxisGil } from './format'
import { PROFILE_HEIGHT, rangeBins, profilePath, type PricePoint } from './profile'

const NPC_FEATHER_NORMAL = 'linear-gradient(to right, rgba(225, 29, 72, 0.14), transparent)'
const NPC_FEATHER_NQ_REF = 'linear-gradient(to right, rgba(225, 29, 72, 0.08), transparent)'

/**
 * 计算区间条价格域；当 NPC 商店价在当前区间合理邻近范围（半跨度内）时一并纳入，
 * 既让商店价略低于最低挂单时能清晰错开位置，又防止极端价差把分布波形压扁。
 */
export function computeStripDomain(lo: number, hi: number, npcPrice?: number | null): { lo: number; hi: number } {
  const baseSpan = hi > lo ? hi - lo : Math.max(hi * 0.1, 1)
  let adjLo = lo
  let adjHi = hi
  if (npcPrice != null && Number.isFinite(npcPrice) && npcPrice > 0) {
    if (npcPrice >= lo - baseSpan * 0.5 && npcPrice <= hi + baseSpan * 0.5) {
      adjLo = Math.min(adjLo, npcPrice)
      adjHi = Math.max(adjHi, npcPrice)
    }
  }
  const span = adjHi > adjLo ? adjHi - adjLo : Math.max(adjHi * 0.1, 1)
  // 左端只留出圆点/游标余量：最低点紧贴条的最左边
  return { lo: Math.max(0, adjLo - span * 0.02), hi: adjHi + span * 0.18 }
}

// 价格分布的迷你区间条：P25~P75 色带 + P50 中线 + 最低挂单圆点 + 可选 NPC 商店参考线。
// 双条对比时由父级传入共享 domain，保证两条坐标对齐；单条时各自自适应。
export function PriceRangeStrip(props: {
  min?: number
  p25: number
  p50: number
  p75: number
  domain?: { lo: number; hi: number }
  /** 挂单点（价格 + 件数），用于画 P25~P75 的厚度 */
  listingPoints?: PricePoint[]
  /** 成交点（价格 + 件数），画自己的 P25~P75，半幅 */
  salePoints?: PricePoint[]
  saleP25?: number
  saleP50?: number
  saleP75?: number
  /** NPC 金币商店参考价 */
  npcPrice?: number | null
  /** HQ 行上的商店价仅作 NQ 参考时淡化显示 */
  npcPriceIsNqRef?: boolean
  /** 图例开关：hidden 里的系列不画（min / listing / sale / median / npc） */
  hidden?: ReadonlySet<string>
}) {
  const domain = createMemo(() => {
    if (props.domain) return props.domain
    // 成交区间可能落在挂单区间之外，一并纳入
    const lows = [props.min ?? props.p25, props.p25, props.saleP25 ?? 0].filter((v) => v > 0)
    const highs = [props.p75, props.saleP75 ?? 0].filter((v) => v > 0)
    const lo = Math.min(...lows)
    const hi = Math.max(...highs)
    return computeStripDomain(lo, hi, props.npcPrice)
  })
  const pct = (v: number) =>
    Math.min(100, Math.max(0, ((v - domain().lo) / (domain().hi - domain().lo)) * 100))

  const npcMarker = createMemo(() => {
    const price = props.npcPrice
    if (price == null || !Number.isFinite(price) || price <= 0 || props.hidden?.has('npc')) return null
    const d = domain()
    if (d.hi <= d.lo) return null
    const overRight = price > d.hi
    const rawPct = ((price - d.lo) / (d.hi - d.lo)) * 100
    const leftPct = Math.min(99.5, Math.max(0.5, rawPct))
    const isNqRef = Boolean(props.npcPriceIsNqRef)
    return {
      leftPct,
      overRight,
      title: `NPC 金币商店售价 ${formatGil(price)} Gil${isNqRef ? '（仅 NQ）' : ''}`,
      borderClass: isNqRef ? 'border-rose-500/30' : 'border-rose-500/55',
      featherBg: overRight ? 'none' : isNqRef ? NPC_FEATHER_NQ_REF : NPC_FEATHER_NORMAL,
      topTriClass: isNqRef ? 'border-t-rose-500/45' : 'border-t-rose-500/75',
      botTriClass: isNqRef ? 'border-b-rose-500/45' : 'border-b-rose-500/75',
    }
  })

  // 标签避让在像素空间进行：百分比阈值在窄条（移动端）下不足以容纳文字会相撞，
  // 在宽条下又会把标签无谓地钉到边缘。量出容器实际宽度后做最小位移去重叠
  let rootRef!: HTMLDivElement
  const [stripWidth, setStripWidth] = createSignal(0)
  onMount(() => {
    const observer = new ResizeObserver((entries) => setStripWidth(entries[0].contentRect.width))
    observer.observe(rootRef)
    onCleanup(() => observer.disconnect())
  })

  // 估算标签像素宽度：标签/数值两行取宽者；CJK ≈ 1em，其余 ≈ 0.6em，外加 4px 余量
  const estimateWidth = (label: string, value: string) => {
    const line = (s: string, fontSize: number) => {
      let w = 0
      for (const ch of s) w += (ch.codePointAt(0) ?? 0) > 0x2e7f ? fontSize : fontSize * 0.6
      return w
    }
    return Math.ceil(Math.max(line(label, 9), line(value, 10))) + 4
  }

  const px = (v: number) => (pct(v) / 100) * stripWidth()
  const clampCenter = (center: number, w: number) => {
    if (stripWidth() <= w) return stripWidth() / 2
    return Math.min(Math.max(center, w / 2), stripWidth() - w / 2)
  }
  type StripLabel = {
    label: string
    value: string
    center: number
    idealPct: number
    labelClass: string
    valueClass: string
  }

  // 标签必须待在自己刻度对应的位置：只允许被收进条的左右边界，不允许为了避让而左右平移。
  // 两个标签在真实位置会重叠时返回 null，由调用方降级（去掉 P50 或合并成区间）。
  const trueCenters = (items: { x: number; w: number }[], gap = 6): number[] | null => {
    const width = stripWidth()
    if (width <= 0) return items.map((item) => item.x)
    const centers = items.map((item) => clampCenter(item.x, item.w))
    for (let i = 1; i < centers.length; i++) {
      if (centers[i] - centers[i - 1] < (items[i - 1].w + items[i].w) / 2 + gap) return null
    }
    return centers
  }

  // 一组分位标签：先试三个（P25/P50/P75），重叠就去掉 P50，再重叠就合并成区间
  const buildLabels = (
    entries: { label: string; value: number }[],
    prefix: string,
    labelClass: string,
    valueClass: string,
    droppableFirst = false,
  ): StripLabel[] => {
    if (!entries.length) return []
    const specs = entries.map((entry) => ({
      label: prefix + entry.label,
      value: formatAxisGil(entry.value),
      at: px(entry.value),
      idealPct: pct(entry.value),
      labelClass,
      valueClass,
    }))
    const place = (subset: typeof specs) =>
      trueCenters(subset.map((spec) => ({ x: spec.at, w: estimateWidth(spec.label, spec.value) })))
    // 降级顺序：全部 → 去掉 P50（保留最低价与两端）→ 只留两端 → 合并
    const attempts: (typeof specs)[] = [specs]
    if (specs.length === 4) attempts.push([specs[0], specs[1], specs[3]])
    if (specs.length >= 3) attempts.push([specs[0], specs[specs.length - 1]])
    for (const subset of attempts) {
      const centers = place(subset)
      if (centers) return subset.map((spec, i) => ({ ...spec, center: centers[i] }))
    }
    // 合并成一段区间，位置取两端真实位置的中点
    const first = entries[droppableFirst && entries.length > 2 ? 1 : 0]
    const last = entries[entries.length - 1]
    const equal = first.value === last.value
    const label = `${prefix}${equal ? 'P25=P75' : 'P25~P75'}`
    const value = equal ? formatAxisGil(first.value) : `${formatAxisGil(first.value)}~${formatAxisGil(last.value)}`
    const idealPct = (pct(first.value) + pct(last.value)) / 2
    return [
      {
        label,
        value,
        // 合并标签保持真实位置：贴边时允许略微伸出条外，也不为了塞进条内而右移
        center: px((first.value + last.value) / 2),
        idealPct,
        labelClass,
        valueClass,
      },
    ]
  }

  // 顶部：成交的 P25 / P50 / P75（琥珀），没有成交样本时不显示
  const topLabels = createMemo((): StripLabel[] => {
    const saleP25 = props.saleP25 ?? 0
    const saleP75 = props.saleP75 ?? 0
    if (!(saleP25 > 0) || !(saleP75 > 0)) return []
    const entries = [
      { label: 'P25', value: saleP25 },
      ...(props.saleP50 != null && props.saleP50 > 0 ? [{ label: 'P50', value: props.saleP50 }] : []),
      { label: 'P75', value: saleP75 },
    ]
    return buildLabels(entries, '成交 ', 'text-[9px] text-amber-600', 'text-[10px] font-semibold text-amber-500')
  })

  // 底部：挂单口径统一在下方（最低价 + P25 / P50 / P75），成交在另一侧
  const bottomLabels = createMemo((): StripLabel[] =>
    buildLabels(
      [
        { label: 'P25', value: props.p25 },
        { label: 'P50', value: props.p50 },
        { label: 'P75', value: props.p75 },
      ],
      '',
      'text-[9px] text-muted-foreground',
      'text-[10px] text-muted-foreground',
    ),
  )

  // 最低挂单：位置单独算；与 P25 的标签挤在一起时不显示（左侧大数字仍然给出）
  const minLabel = createMemo(() => {
    if (props.min == null || props.min <= 0) return null
    const width = stripWidth()
    const value = formatAxisGil(props.min)
    const labelWidth = estimateWidth('最低', value)
    const at = px(props.min)
    const p25x = px(props.p25)
    const p25Width = estimateWidth('P25', formatAxisGil(props.p25))
    if (width > 0 && Math.abs(p25x - at) < (labelWidth + p25Width) / 2 + 6) return null
    return { center: clampCenter(at, labelWidth), value }
  })

  // 未测量到宽度时的首帧兜底：按理想百分比 + 边缘锚定落位
  const labelStyle = (l: StripLabel) =>
    stripWidth() > 0
      ? { left: `${l.center}px`, transform: 'translateX(-50%)' }
      : {
          left: `${l.idealPct}%`,
          transform:
            l.idealPct <= 4 ? 'translateX(0)' : l.idealPct >= 96 ? 'translateX(-100%)' : 'translateX(-50%)',
        }

  return (
    <div ref={rootRef} data-layout-ready={stripWidth() > 0 ? "true" : "false"}>
      {/* 成交标签在上，挂单标签（含最低价）在下 */}
      <Show when={!props.hidden?.has('sale')}>
      <div class="relative mb-1.5 h-6">
        <For each={topLabels()}>
          {(l) => (
            <span
              class="absolute top-0 flex flex-col items-center gap-0.5 whitespace-nowrap leading-none tabular-nums"
              style={labelStyle(l)}
            >
              <span class={l.labelClass}>{l.label}</span>
              <span class={l.valueClass}>{l.value}</span>
            </span>
          )}
        </For>
      </div>
      </Show>
      <div class="relative h-4 rounded-sm bg-muted/30">
        {/* NPC 商店参考线（柔和右侧羽化在波形底层，1px 竖线与上下小游标与分布图保持一致） */}
        <Show when={npcMarker()}>
          {(marker) => (
            <div
              class="pointer-events-none absolute inset-y-0 z-0"
              style={{ left: `${marker().leftPct}%` }}
              title={marker().title}
            >
              <Show when={marker().featherBg !== 'none'}>
                <div class="absolute inset-y-0 left-0 w-2.5" style={{ background: marker().featherBg }} />
              </Show>
              <div class={`absolute -top-0.5 -bottom-0.5 left-0 border-l ${marker().borderClass}`} />
              <div
                class={`absolute -top-[4px] left-0 h-0 w-0 -translate-x-1/2 border-x-[3px] border-t-[3.5px] border-x-transparent ${marker().topTriClass}`}
              />
              <div
                class={`absolute -bottom-[4px] left-0 h-0 w-0 -translate-x-1/2 border-x-[3px] border-b-[3.5px] border-x-transparent ${marker().botTriClass}`}
              />
            </div>
          )}
        </Show>
        <svg
          viewBox={`0 0 100 ${PROFILE_HEIGHT}`}
          preserveAspectRatio="none"
          class="relative z-10 h-full w-full"
          aria-hidden="true"
        >
          {/* 挂单 P25~P75 整块 */}
          <Show when={props.listingPoints && props.listingPoints.length > 0 && !props.hidden?.has('listing')}>
            <path
              d={profilePath(rangeBins(props.listingPoints!, pct(props.p25), pct(props.p75), pct), pct(props.p25), pct(props.p75), 2 / 3, 'down')}
              class="fill-primary stroke-primary"
              fill-opacity="0.28"
              stroke-opacity="0.28"
              stroke-width="1"
              vector-effect="non-scaling-stroke"
            />
          </Show>
          {/* 成交 P25~P75：实心琥珀，半幅 */}
          <Show when={props.salePoints && props.salePoints.length > 0 && props.saleP25 != null && props.saleP75 != null && props.saleP75! > 0 && !props.hidden?.has('sale')}>
            <path
              d={profilePath(
                rangeBins(props.salePoints!, pct(props.saleP25!), pct(props.saleP75!), pct),
                pct(props.saleP25!),
                pct(props.saleP75!),
                2 / 3,
                'up',
              )}
              class="fill-amber-500 stroke-amber-500"
              stroke-width="1"
              stroke-linejoin="round"
              vector-effect="non-scaling-stroke"
            />
          </Show>
          {/* P50 刻度 */}
          <Show when={!props.hidden?.has('listing')}>
            <line
              x1={pct(props.p50)}
              y1={PROFILE_HEIGHT / 2 - 5}
              x2={pct(props.p50)}
              y2={PROFILE_HEIGHT / 2 + 5}
              class="stroke-primary"
              stroke-width="1.5"
              stroke-dasharray="2 2"
              vector-effect="non-scaling-stroke"
            />
          </Show>
          <Show when={props.saleP50 != null && props.saleP50 > 0 && !props.hidden?.has('median')}>
            <line
              x1={pct(props.saleP50!)}
              y1={PROFILE_HEIGHT / 2 - 5}
              x2={pct(props.saleP50!)}
              y2={PROFILE_HEIGHT / 2 + 5}
              class="stroke-amber-700"
              stroke-width="3"
              stroke-opacity="0.5"
              vector-effect="non-scaling-stroke"
            />
          </Show>
        </svg>
        {/* 最低挂单用点：统计卡里只比位置，不比长度 */}
        <Show when={props.min != null && props.min > 0 && !props.hidden?.has('min')}>
          <div
            class="absolute top-1/2 z-20 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card"
            style={{ left: `${pct(props.min!)}%` }}
            title={`最低挂单 ${formatGil(props.min!)} Gil`}
          />
        </Show>
      </div>
      <Show when={!props.hidden?.has('listing')}>
      <div class="relative mt-1.5 h-6">
        <Show when={props.hidden?.has('min') ? null : minLabel()}>
          {(label) => (
            <span
              class="absolute top-0 flex flex-col items-center gap-0.5 whitespace-nowrap leading-none tabular-nums"
              style={{ left: `${label().center}px`, transform: 'translateX(-50%)' }}
              title={`最低挂单 ${formatGil(props.min!)} Gil`}
            >
              <span class="text-[9px] text-muted-foreground">最低</span>
              <span class="text-[10px] font-semibold text-foreground">{label().value}</span>
            </span>
          )}
        </Show>
        <For each={bottomLabels()}>
          {(l) => (
            <span
              class="absolute top-0 flex flex-col items-center gap-0.5 whitespace-nowrap leading-none tabular-nums"
              style={labelStyle(l)}
            >
              <span class={l.labelClass}>{l.label}</span>
              <span class={l.valueClass}>{l.value}</span>
            </span>
          )}
        </For>
      </div>
      </Show>
    </div>
  )
}
