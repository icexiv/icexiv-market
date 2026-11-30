# 前端开发指南

前端设计规范见 [`DESIGN.md`](./DESIGN.md)。本文档专注开发环境、命令和数据说明。

> **注意**: 本文档路径已更新，原 `frontend/` 目录已拆分为 `packages/` 和 `app/`。

## 技术栈

- **框架**: Solid.js 1.9 + @solidjs/router
- **构建**: Vite + vite-plugin-solid
- **样式**: Tailwind CSS v4（shadcn 主题变量）
- **组件**: Kobalte Core（无障碍原语）+ cva（变体管理）
- **包管理**: bun
- **Monorepo**: 共享包在 `packages/shared/` 和 `packages/ui/`，应用入口在 `app/`

## 常用命令

```bash
# 启动开发服务器
bun run dev

# 构建生产版本（默认 base 为 /）
bun run build

# 构建生产版本（指定 base 路径，如 GitHub Pages 子目录）
BASE_URL=/icexiv-market/ bun run build

# 更新物品数据（CI/CD 使用）
bun run update-items
shadow publish
```

## 项目结构

```
packages/
├── shared/              # @xiv-market/shared — 类型、API、工具
│   ├── src/types.ts     # TypeScript 接口
│   ├── src/api.ts       # Universalis API 客户端
│   ├── src/market-normalize.ts # 纯行情归一化，网页与外部报表共用
│   ├── src/item-report.ts # 外部 JSON 契约、归一化和 NQ/HQ 统计
│   ├── src/personal-market.ts # 收藏与最近浏览共用的本地备份格式、校验和更新操作
│   ├── src/world-directory.ts # 每份报表独立的服务器索引与范围过滤
│   ├── src/items.ts     # 物品数据加载/查询
│   ├── src/region.ts    # 区域/服务器全局状态
│   ├── src/utils.ts     # cn() = clsx + tailwind-merge
│   ├── src/cva.ts       # class-variance-authority 配置
│   └── src/index.ts     # 统一导出
│
└── ui/                  # @xiv-market/ui — UI 组件 + 页面
    ├── src/*.tsx        # 扁平组件目录（Kobalte 包装、纯 CSS 组件、模式组件）
    │                    # 如 button、select、empty-state、refresh-button、world-badge、scope-select
    ├── src/layout/      # 布局组件（Navbar）
    ├── src/item-report/ # 网页与截图唯一的报表 View、图表及截图适配
    ├── src/personal-market/ # 网页本地快照、收藏、最近浏览及备份
    ├── src/debug/       # 浏览器性能计时适配
    ├── src/pages/       # 共享页面（Home、Materia、ItemDetail、Settings、Debug）
    └── src/index.ts     # 统一导出

app/                     # xiv-market 应用（GitHub Pages 部署）
├── src/App.tsx          # 路由外壳
├── src/render.tsx       # 注入报表 JSON 的轻量截图入口，无数据请求
├── render.html          # 与 index.html 一起构建的截图页面
├── vite.config.ts       # Vite 配置（base 通过环境变量控制）
└── public/              # 静态图片及自动生成的 items/<sha256>.json 备用数据

scripts/                 # 构建脚本
└── update-items.ts

data/                    # 数据源
├── items.json           # Shadow 管理的物品数据，Git 忽略
└── items-version.json   # 上游版本信息，提交到 Git

.shadow/refs/data/items.json.ref # 内容哈希与大小，提交到 Git
shadow.toml              # TOS bucket、区域、项目命名空间
```

## Monorepo 说明

本项目使用 bun workspaces 管理 monorepo：

```json
// package.json
"workspaces": ["packages/*", "app"]
```

### 包依赖关系

```
app/
├── @xiv-market/shared (workspace)
└── @xiv-market/ui (workspace)
    └── @xiv-market/shared (workspace)
```

- `packages/shared/` — **纯逻辑包**，不含框架依赖（除 Solid.js signal 外），可被任何项目复用
  - Universalis API 客户端
  - 物品数据加载与查询
  - 区域/服务器状态管理
  - 工具函数（cn、class-variance-authority）

- `packages/ui/` — **UI 组件包**，依赖 `shared`，包含
  - Kobalte 基础组件封装
  - 页面组件（Home、ItemDetail、Settings）
  - 布局组件（Navbar）

- `app/` — **应用入口**，仅包含路由配置和构建配置，不存放业务逻辑

物品报表统一由 `ItemReportView` 展示。网页 controller 取数，截图入口接收 `window.__XIV_MARKET_REPORT__` JSON；不要重新添加截图专用统计卡或图表。View 及子组件使用 props 传入物品、行情和 `WorldDirectory`，不得通过修改模块全局 store 为截图供数。`showDetails` 只控制明细显示，不改变统计和品质筛选。

通过 `quality` / `onQualityChange` 传入显式品质。截图默认 HQ，不可 HQ 的物品固定 NQ；显式品质不能因缺货而回退到另一品质。挂单、历史和图表必须按同一品质过滤，不能依据是否同时存在 NQ/HQ 挂单决定是否过滤。网页 URL 同时保留 scope 和 quality。

收藏分组按稳定 ID 存为字典，组内直接存 `itemIds`，同组去重。「未分组」不可编辑，不出现在分组选择菜单，只收纳不属于任何自定义分组的收藏；同一物品可收藏到多个自定义分组，首页 Tab 每次查看一个分组。收藏与最近浏览共用一个带 `schemaVersion` 的浏览器快照和 JSON 备份，网页通过独立操作更新字段，不直接写 `localStorage`。收藏 Tab 中的移除立即保存，但暂留当前行供恢复，切换分组或刷新清除暂留行。只有网页详情 controller 记录访问；截图及共享报表不访问个人数据。首页收藏与行情表共享 `market-list.tsx` 的展示和区域归一化，并按区域和物品 ID 共享 30 秒内存行情缓存。只查询各自当前页，手动刷新跳过该页缓存，成功后同步两处。最近浏览不请求行情。

### 复用方式

其他项目可通过以下方式复用本仓库的包：

1. **Git Submodule**（推荐）
   ```bash
   git submodule add https://github.com/icexiv/icexiv-market.git external/icexiv-market
   ```
   然后在 `package.json` 中使用 `file:` 或 `workspace:*` 引用。

2. **直接复制**（适用于不追踪更新的场景）

> ⚠️ 本项目不发布到 npm registry，如需版本锁定请通过 submodule commit hash 控制。

## 物品数据

- 物品中文名/图标/是否可 HQ（`canBeHq`，仅 true 时输出）映射来自 [thewakingsands/ffxiv-datamining-cn](https://github.com/thewakingsands/ffxiv-datamining-cn) 的 `Item.csv`
- 图标 URL 格式：首选 `https://cdn.icexiv.top/icons/{icon_id}.webp`（IceXIV DB 发布到 TOS CDN），失败回退 xivapi / garlandtools
- `bun run update-items` 生成 `data/items.json` 和 `data/items-version.json`，再用 `shadow publish` 发布到 TOS；提交版本文件和 `.shadow/refs/data/items.json.ref`，不提交 JSON 文件本体
- `scripts/prepare-items.ts` 在开发和构建前读取 Shadow 配置与 ref，校验本地 JSON（缺失时从公开 TOS URL 下载），生成被忽略的 `app/.generated/items-source.json` 和 `app/public/items/<sha256>.json`
- Vite 注入 `__ITEMS_SOURCES__`、`__ITEMS_SHA256__` 和 `__ITEMS_SIZE__`；TOS 优先，2 秒后启用 GitHub Pages 备用源，取首个校验及解析成功的结果并取消其他请求。失败立即启动备用源，两个源均失败才设置 error；不得绕过 SHA-256 校验接受混杂版本
- 普通构建不需要凭证；若本地存在尚未发布的 JSON 改动，构建会失败，需先 `shadow publish`
- 部署先通过 Shadow 恢复、发布和校验，再用 `scripts/check-items-access.ts` 验证公开读取、CORS 和哈希；`.env` 只存本地凭证，CI 使用同名 secrets，不得把密钥注入前端
- commit hash 在构建时注入 JS bundle（`vite.config.ts` → `define`）
- 物品名/图标查询：`@xiv-market/shared` — `getItemName(id)` / `getItemIconUrl(id)` / `getIconUrl(iconId)`
- 不可 HQ 判断：`canItemBeHq(id)`；Universalis 存在把不可 HQ 物品（如水晶）上报出 HQ 统计的脏数据，`fetchAggregatedData` 会据此丢弃 hq 块

`/#/debug` 是共享 UI 包的懒加载诊断页，设置页提供入口。测速必须手动触发，可取消，且不能改写行情或物品缓存。`fetchJsonWithTimeout` 统一记录最近 200 次请求的等待、读取、校验和解析时间；只存元数据，不存响应内容。浏览器 Resource Timing 的跨域限制必须显示为未知，不能把被屏蔽的 0 当作零延迟或缓存命中。诊断页卸载时停止测速、计时器与 PerformanceObserver。

## 组件开发规范

### 优先使用 Kobalte 原语

需要交互的组件（按钮、下拉菜单、标签页、对话框等）必须使用 `@kobalte/core` 的原语包装，而非手写 DOM 事件。

❌ **错误**：手写 `<button onClick>` + 手动管理 `aria-expanded`

✅ **正确**：使用 Kobalte 原语
```tsx
import { DropdownMenu } from "@kobalte/core/dropdown-menu"

function MyDropdown() {
  return (
    <DropdownMenu>
      <DropdownMenu.Trigger>打开</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content>...</DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu>
  )
}
```

### Variants 使用 cva

所有有变体的组件必须使用 `class-variance-authority` 管理：

```tsx
import { cva } from "@xiv-market/shared"

export const buttonVariants = cva(
  "inline-flex items-center ...",
  {
    variants: {
      variant: { default: "...", destructive: "..." },
      size: { default: "...", sm: "...", lg: "..." },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)
```

### Props 使用 splitProps 分离

```tsx
export function Card(props: CardProps) {
  const [, rest] = splitProps(props, ["class"])
  return <div class={cn("...", props.class)} {...rest} />
}
```

### 使用 class 而非 className

Solid.js JSX 使用 `class` 而非 `className`。组件只接受 `class` prop。

### 数据加载：createQueryResource

异步数据面统一使用 `@xiv-market/shared` 的 `createQueryResource` + `matchedData`，不要在页面里使用裸 `createResource`（Solid 1.9 读取 errored resource 会 throw，需要 ErrorBoundary 兜底）：

```tsx
const agg = createQueryResource(
  () => (ready() ? { region: selectedRegion(), ids: ids() } : null), // null = 前置未就绪，不请求
  ({ region, ids }, signal) => fetchAndBuild(region, ids, signal),
)
// 只接受与当前查询参数匹配的数据；不匹配（旧查询残留）= 无数据
const aggMap = () => matchedData(agg.res(), (q) => q.region === selectedRegion() && q.ids === ids())
// 错误落点：有数据时失败 → toast；无数据时失败 → 下方错误屏
useErrorToast(agg.error, () => aggMap() !== undefined, agg.refetch)
```

渲染矩阵（每个数据面独立套用）：

| 数据 | 错误 | 用户看到 |
|---|---|---|
| 无（`aggMap() === undefined`） | 无 | 骨架（行数贴近最终内容，容器 `role="status"` + sr-only 文本） |
| 无 | 有 | `EmptyState variant="error"` + 重试 |
| 有·空内容 | 任意 | `EmptyState` 默认变体（空态是 ready 内容为空的形态） |
| 有·非空 | 任意 | 内容；`loading()` 时 RefreshButton 旋转（不闪骨架、不清空） |

要点：失败不清空数据（resource value 永远是最新可用值）；刷新失败不替换内容，只弹 toast。
fetcher 的第二个参数是当前查询的 `AbortSignal`，必须继续传给底层请求；切换查询、重复刷新或组件卸载时，旧请求会据此取消。

⚠️ 不要在资源读取的上层包 `<Suspense>`（包括 App 根部）：Solid 的 `createResource` 被读取时会注册到**最近的** Suspense 边界，上层边界会把整页（含标题/搜索/刷新按钮）回退成 fallback 直到数据就绪。页面的加载/错误/空态一律用 Show 矩阵显式渲染。

## 代码组织

### 页面文件结构

```tsx
// 1. 导入（按顺序：框架 → 库 → 共享包 → UI 组件）
import { createSignal } from 'solid-js'
import { useNavigate } from '@solidjs/router'
import { fetchData } from '@xiv-market/shared'
import { Card, Button } from '@xiv-market/ui'

// 2. 工具函数
function formatPrice(v: number): string { ... }

// 3. 子组件（页面内使用的小型组件）
function ItemRow(props: { item: Item }) { ... }

// 4. 主页面组件
export default function MyPage() {
  // ...
}
```

### 应用层（app/）

应用层应该是**纯路由外壳**，只包含：
- `App.tsx` — 路由配置 + Layout（引用共享 Navbar + pages）
- `index.tsx` — 入口（loadItems → render）
- `index.css` — 主题变量
- 独有页面（如 enhanced-app 的 `EnhancedDashboard.tsx`）

不要在应用层写业务逻辑或 UI 组件。

应用层引用 ui 包时使用 subpath（如 `@xiv-market/ui/toast`、`@xiv-market/ui/error-boundary`），**不要从总入口 `@xiv-market/ui` 导入**——总入口静态导出全部页面，一旦被应用层引用，所有页面都会进入首屏依赖图，lazy 路由分包失效（Vite 会报 INEFFECTIVE_DYNAMIC_IMPORT）。

## 图标规范

项目不使用图标库（如 lucide-react）。内联 SVG 足够满足需求。

- 使用 24×24 viewBox 的 SVG
- stroke-width="2"，stroke-linecap="round"，stroke-linejoin="round"
- 尺寸通过外层容器的 `size-4` / `size-3.5` 控制
- 颜色通过 `currentColor` + text-color class 控制

## 检查清单

新增组件/页面时，确保：

- [ ] 交互组件基于 Kobalte 原语（而非手写 DOM）
- [ ] 有 variants 的组件使用 cva 管理
- [ ] 使用 shadcn 语义化颜色变量（`bg-primary`、`text-muted-foreground` 等）
- [ ] 移动端有响应式适配（或明确标注为 desktop-only）
- [ ] 有加载状态（Skeleton）
- [ ] 有空状态（EmptyState）
- [ ] 有错误边界（ErrorBoundary）
- [ ] `bun run build` 通过无 TypeScript 错误

## 外部资源

- [Universalis API 文档](https://docs.universalis.app/)
- [shadcn-solid](https://github.com/hngngn/shadcn-solid) — Solid.js 版 shadcn/ui
- [Kobalte Docs](https://kobalte.dev/docs/core/overview/introduction) — 无障碍组件原语

截图的 `data-render-ready` 必须代表绘制完成：图表 `afterRender`、PriceRangeStrip 测量、字体与图片解码完成，且连续两帧布局稳定。新增异步绘图应接入就绪标记。截图图表通过 `animateCharts={false}` 绘制最终帧，不改变正常网页的动画；不得用固定毫秒等待代替渲染就绪。
