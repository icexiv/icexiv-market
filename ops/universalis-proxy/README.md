# Universalis 缓存反代

跑在国内源站上的极小反代：只放行行情相关路径，进程内缓存 + 上游连接复用，用来替代"每个访客各自直连 universalis.app"。

## 为什么需要

国内到 Cloudflare 的直连质量不稳定：本机直连出现过 96 KB / 6.7 s、1.3 KB / 15 s 的情况；服务器直连 Universal­is 会落到 AMS/FRA 边缘（`cf-ray ...-AMS`），RTT 200 ms+，新连接 TLS 0.4–1.6 s、TTFB 0.7–1.9 s。代理的价值不在省流量（一次物品页只有 ~4 KB），而在**把慢而抖的直连换成 0 ms 的命中**，并让"打进一个 IP"的请求量靠缓存压下来。

## 行为

- 只允许 `GET` / `HEAD`；白名单：
  - `/api/v2/marketable`、`/api/v2/data-centers`、`/api/v2/worlds`
  - `/api/v2/aggregated/<scope>/<id,id,...>`、`/api/v2/history/<scope>/<id,id,...>`
  - `/api/v2/<world|dc|region>/<id,id,...>`
  - `/healthz`、`/stats`
- **压缩存储与内容协商**：向上游显式发送 `Accept-Encoding: gzip` 并关闭 `reqwest` 自动解压，缓存直接存储精确容量的 gzip 压缩体（上游未压缩的大响应 `>=512B` 在本地快速 gzip 后入缓存）；下游按客户端 `Accept-Encoding` 直接透传 `Content-Encoding: gzip` 或按需解压，始终下发 `Vary: Origin, Accept-Encoding` 与精确 `Content-Length`，与 Caddy `encode zstd gzip` 无双重压缩或长度冲突。
- **分层 TTL**：只缓存 2xx（尊重 `Cache-Control: no-store/private`）；普通行情用 `MARKET_TTL`（默认 60 s）、成交历史 `/api/v2/history/*` 用 `HISTORY_TTL`（默认 300 s），上游 `Cache-Control: max-age` 更短则取更短值；`marketable` 用 `MARKETABLE_TTL`（默认 3600 s），`data-centers` / `worlds` 用 `STATIC_TTL`（默认 86400 s）。过期条目在 `STALE_TTL`（默认 600 s）内保留作上游失败兜底，超时后由周期清扫任务回收。
- **缓存键归一化**：统一 `<scope>` 百分号编码十六进制大小写；多物品 `<ids>` 数值排序去重（`/api/v2/<scope>/<ids>` 与 `/api/v2/history/<scope>/<ids>` 保留逗号多物品结构语义）；按接口白名单保留合法 query 参数（含配方快照的 `fields`、挂单的 `listings`/`entries`/`hq`/`noGst`、历史的 `entriesWithin`/`minSalePrice` 等）并规范排序、`fields` 排序去重，剥离随机防缓存参数。
- 命中与未命中都返回 `x-proxy-cache: hit|miss|stale`，命中额外带 `Age`，`Cache-Control` 按剩余 TTL 下发，浏览器/CDN 与本机缓存口径一致。
- 上游请求走 reqwest 连接池（TLS 用 rustls，ALPN 协商 h2，开启 h2 PING 保活），复用同一连接，省掉每次 0.4–1.6 s 的握手；总超时由 `UPSTREAM_TIMEOUT`（默认 20 s）控制。
- 缓存为 O(1) LRU 淘汰（优先清理超过 `STALE_TTL` 的死条目 → 已过期条目 → 最久未使用活跃条目），容量由 `CACHE_MAX_MB`（计入 key 与元数据开销）/ `CACHE_MAX_ENTRIES` 控制，单条压缩正文超过 `CACHE_MAX_ENTRY_KB`（默认 512 KiB）跳过缓存；不落盘，进程重启即清空。

## 异步与任务模型

- `#[tokio::main]` 多线程运行时；每个连接一个 hyper 任务，处理函数全 async，不阻塞 worker。
- 上游用 reqwest 的 async 客户端，连接池 + h2 多路复用 + h2 keepalive PING：16 并发时实测只保持 3–4 条到 443 的连接（文档上限是每 IP 8 条）。
- 同一 key 的并发未命中用 per-key `tokio::sync::Mutex` + RAII 守卫归并，只有 leader 打上游，其余等结果；即便客户端中途断开取消 future，最后一个持有者 drop 时也会自动移除 `inflight` 表项，不会泄漏。
- 缓存与统计临界区只有微秒级且不跨 `await` 持有（解压在锁外执行）。
- 轻量级后台清扫任务（默认每 `SWEEP_INTERVAL=60s` 一次）：仅清理超过 `STALE_TTL` 的死条目与过期 IP 限流桶并按需收缩容量，优雅退出时同步停止；不做预热或后台回源。

## 上游限速（按 Universalis 文档）

文档给的口径：**25 req/s（突发 50）**、**每 IP 最多 8 条并发连接**、建议带上唯一 `User-Agent`。

实现：

| 项 | 做法 |
| --- | --- |
| 出站速率 | 预约式令牌桶 `UPSTREAM_RPS`（默认 8）/ `UPSTREAM_BURST`（默认 8），消除惊群与饥饿；命中不经过限速器 |
| 排队上限 | 预计排队超过 `UPSTREAM_QUEUE_WAIT`（默认 4 s）时快速失败并回落 stale / 503，等待被取消时自动退还槽位 |
| 429 | 读 `Retry-After`，否则指数退避（0.5 s 起，上限 8 s）；冷却期内不再打上游 |
| 连接数 | `pool_max_idle_per_host(2)` + h2 复用与 PING 保活（实测 3–4 条 < 8） |
| User-Agent | `xiv-market-proxy/0.2 (+https://github.com/AzurIce/xiv-market)` |
| 客户端归因 | 用 `X-Forwarded-For` 首跳做入站按 IP 限流（`IP_RPS`/`IP_BURST`）；不向上游伪造 `CF-Connecting-IP` |
| 观测 | `GET /stats` 输出 hits / shared / misses / stale / cooldown / errors / upstream_429 / 缓存条目与占用 / 压缩与淘汰统计 / `inflight_entries` |

改之前实测**16 并发就吃到 25 次 429**；加限速后：

| 压测 | 结果 |
| --- | --- |
| 24 个不同 key，8 并发 | 24/24 成功，p50 651 ms，p99 1.19 s，`upstream_429` 0 |
| 64 个不同 key，16 并发 | 60 成功、4 个排队 3 s 后 503（自我保护），`upstream_429` 0 |
| 1500 次命中 | p50 0.2 ms，p90 0.3 ms |

说明：命中不消耗令牌，所以线上日常（250 IP/天、峰值 163 请求/分钟）几乎不会触发出站限速；限速只在爬虫或缓存穿透时起作用。



## 构建与部署

需要 Rust ≥ 1.85（`Cargo.lock` 已锁到兼容 1.85 的依赖，含把 `idna_adapter` 固定到 1.1.0，避免 ICU 组件要求 1.88）。

```bash
# 本机验证
cd ops/universalis-proxy
cargo build --release
LISTEN=127.0.0.1:18090 ./target/release/universalis-proxy

# 或用仓库 flake（crane + rust-overlay 的 stable 工具链），产物 ./result/bin/universalis-proxy
nix build .#universalis-proxy -L

# 服务器上（Debian 13）
apt-get install -y --no-install-recommends rustc cargo
rsync -a --delete --exclude target/ Cargo.toml Cargo.lock src root@<server>:/opt/universalis-proxy/
ssh root@<server> 'cd /opt/universalis-proxy && cargo build --release'
install -m 755 /opt/universalis-proxy/target/release/universalis-proxy /usr/local/bin/universalis-proxy

install -m 644 deploy/universalis-proxy.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now universalis-proxy

# Caddy：deploy/market-api.caddy → /etc/caddy/，顶层先 import 它，再在站点块内 import market_api
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

前端侧通过构建变量把 API 指到同源 `/api/universalis`（`VITE_UNIVERSALIS_BASE`，见上节）；同源失败会自动回源到直连。

## 配置

| 环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `LISTEN` | `127.0.0.1:18090` | 监听地址；不要绑公网，交给 Caddy |
| `UPSTREAM` | `https://universalis.app` | 上游基地址（测试时可指到镜像） |
| `CACHE_MAX_MB` | `64` | 缓存内存上限（MiB，含 key 与元数据估算开销） |
| `CACHE_MAX_ENTRIES` | `20000` | 缓存条目上限 |
| `CACHE_MAX_ENTRY_KB` | `512` | 单条压缩后正文上限（KiB），超出跳过缓存以保护热数据 |
| `MARKET_TTL` | `60` | 普通行情（`/api/v2/aggregated/*`、`/api/v2/<scope>/<ids>`）默认 TTL 与上限（秒） |
| `HISTORY_TTL` | `300` | 成交历史（`/api/v2/history/*`）默认 TTL 与上限（秒） |
| `MARKETABLE_TTL` | `3600` | 可交易物品 ID 表 `/api/v2/marketable` 的 TTL（秒） |
| `STATIC_TTL` | `86400` | `/api/v2/data-centers`、`/api/v2/worlds` 的 TTL（秒） |
| `STALE_TTL` | `600` | 过期后保留作上游异常兜底（stale-if-error）的最大窗口（秒） |
| `UPSTREAM_TIMEOUT` | `20` | 单次上游请求总超时（秒，含建连、TTFB 与响应体传输） |
| `UPSTREAM_CONNECT_TIMEOUT` | `5` | 上游 TCP+TLS 建连超时（秒） |
| `UPSTREAM_QUEUE_WAIT` | `4` | 出站限速队列最大等待时间（秒），超出立即快速失败回落 stale / 503 |
| `UPSTREAM_RPS` | `8` | 出站令牌桶速率（文档上限 25/s，留余量） |
| `UPSTREAM_BURST` | `8` | 出站令牌桶容量 |
| `IP_RPS` | `5` | 入站单 IP 限速速率 |
| `IP_BURST` | `20` | 入站单 IP 突发容量 |
| `SWEEP_INTERVAL` | `60` | 后台过期清理周期（秒） |
| `MALLOC_ARENA_MAX` | systemd 设为 `2` | 限制 glibc malloc arena 数量，降低高并发下 RSS 碎片 |

## 压测

二进制自带 `bench`，与线上请求共用同一个 HTTP 栈，避免用 curl 循环带来的偏差：

```bash
# 直连上游（基线，连接复用）
./target/release/universalis-proxy bench 'https://universalis.app/api/v2/aggregated/中国/2,3,4,5,6,7' 100 8

# 代理未命中：每个请求带不同参数，绕过缓存
./target/release/universalis-proxy bench 'http://127.0.0.1:18090/api/v2/aggregated/中国/2,3,4,5,6,7' 100 8 --bust

# 代理命中：同一 URL 重复
./target/release/universalis-proxy bench 'http://127.0.0.1:18090/api/v2/aggregated/中国/2,3,4,5,6,7' 2000 8
```

## 线上接入（国内站）

`.github/workflows/deploy.yml` 里国内站构建（`VITE_SITE_TARGET=cn`）加了：

```yaml
VITE_UNIVERSALIS_BASE: /api/universalis
```

国际站（GitHub Pages）保持不变，仍然直连上游。`deploy-server` 在 rsync 前会先探一次同源接口，反代不可用时拒绝发布。

浏览器侧有回源兜底（`packages/shared/src/api.ts`）：

- 请求顺序：同源 `/api/universalis` → 直连 `https://universalis.app`；
- 只有网络失败、超时、5xx、429，以及主地址的 404（通常是路由没配）才回源；4xx 不重试；
- 回源后进入 60 s 冷却，期间直接走直连，避免每个请求都先撞一次坏路径；
- 开发环境不启用回源，代理坏了要能看见；
- `app/index.html` 的 `universalis.app` preconnect 在国内站构建时由 `vite.config.ts` 的插件移除（国际站保留）。

Caddy 侧：正式站与灰度站共用 `(market_api)` 片段（`deploy/market-api.caddy`）。Caddyfile 里**必须先 import `market-api.caddy` 再 import `market-stage.caddy`**，片段嵌套展开要求被引用的片段已经定义。片段必须用 `(name) { ... }` 语法，写成 `name:` 会让后续文件的片段解析失败（实测 `File to import not found`）。

## 灰度站部署

`market-stage.icexiv.top` 用同一份前端产物，只是构建时把 API 指到同源反代：

```bash
# DNS：market-stage 已指向 82.156.196.54（DNSPod）
# Caddy：deploy/market-stage.caddy → /etc/caddy/，在 Caddyfile 顶层 import
ops/universalis-proxy/deploy/stage-deploy.sh root@82.156.196.54
```

脚本使用 `VITE_UNIVERSALIS_BASE=/api/universalis VITE_SITE_TARGET=cn BASE_URL=/ bun run build --mode staging` 构建，检查产物不含统计脚本后，创建 `/srv/market-stage.icexiv.top/www` 并用 rsync 同步静态文件。Caddy 首次访问时自动申请证书。

> 注意：不要给上游塞 `CF-Connecting-IP`。它是 Cloudflare 的保留头，服务端自己伪造会被 CF 直接 403（已实测）。

## 实测（阿里云 2C2G，2026-11-28）

服务器直连 Universalis 会落到 AMS/FRA 边缘，即使连接复用，聚合接口 p90 仍有 1.6 s、p99 近 10 s。代理 + 缓存把"重复请求"变成内存读取，同时用 10 s 上限和过期兜底消掉长尾。

| 场景 | 请求数 / 并发 | p50 | p90 | p99 | 备注 |
| --- | --- | --- | --- | --- | --- |
| 直连聚合（连接复用） | 120 / 8 | 812 ms | 1.59 s | 9.76 s | 5 req/s，长尾明显 |
| 代理未命中（不同 key） | 120 / 8 | 724 ms | 1.17 s | 1.41 s | 10 req/s，长尾被 10 s 上限截断 |
| 代理命中 | 2000 / 8 | 0.2 ms | 0.3 ms | 3.3 ms | 回环压测，非真实上限 |
| 直连 `marketable` | 40 / 4 | 923 ms | 1.35 s | 2.36 s | 97 KB |
| 代理 `marketable` 命中 | 504 / 8 | 0.5 ms | 0.7 ms | 2.3 ms | 97 KB |
| `marketable` 冷启动 | 1 | 0.79 s | — | — | 每小时一次 |
| 同一 key 40 并发冷启动 | 40 / 8 | 0.4 ms | 3.46 s | 3.46 s | 只有 1 次上游，其余 39 个共享结果 |

结论：

- **命中路径等于免费**，p90 在 1 ms 以内，2 vCPU 的吞吐远超本站需求（250 IP/天、峰值 163 请求/分钟）。
- **未命中路径和直连一个量级**（p50 0.72 s vs 0.81 s），但 p99 从 9.8 s 降到 1.4 s：代理保持一条热连接、统一 10 s 超时，用户不会卡 30 秒。
- `marketable`（首页唯一的大请求）每次冷拉 0.8 s，之后 1 小时内都是内存命中，是收益最大的一项。
- 上游确实会卡死：并发请求 40 个不同 key 的 `marketable` 时，40 个里 32 个在 10 s 超时。因此**必须**保留 `marketable` 长 TTL，并避免无意义的 cache bust。


## 容量与资源（2C2G 实测，2026-11-28）

方法：`deploy/bench-suite.py`；代理 `CPUAffinity=1`、压测进程 `taskset -c 0`，两者不抢核。资源直接读 systemd cgroup（`cpu.stat` / `memory.current` / `memory.peak`），不含压测程序。

### 资源占用

| 场景 | CPU | 内存（cgroup） |
| --- | --- | --- |
| 空闲 30 s | 0.0 s | 0.7 MiB |
| 命中 4,000 请求（并发 1–128） | 0.17–0.25 s ≈ **43–62 µs/请求** | 5–8 MiB，峰值 25 MiB（并发 128） |
| 未命中（受上游支配） | ≈0.001–0.002 核 | 不变 |
| 缓存 | — | 64 MiB 上限 ≈ 6,900 条（实测均值 9.3 KB/条） |

### 命中吞吐（aggregated 1.8 KB，单核）

| 并发 | req/s | p50 | p99 |
| --- | --- | --- | --- |
| 1 | 7,207 | 0.1 ms | 0.2 ms |
| 8 | 12,694 | 0.4 ms | 4.4 ms |
| 16 | 15,219 | 0.7 ms | 5.5 ms |
| 64 | 11,682 | 3.3 ms | 48.9 ms |
| 128 | 10,769 | 8.4 ms | 64.3 ms |

CPU 始终只有 0.5–0.66 核，说明上限是回环压测端，真实值更高。

`marketable`（97 KB）：5.2k–8.6k req/s，CPU 0.5–0.68 核，p50 0.2–1.9 ms。

### 未命中

| 并发 | req/s | p50 | p99 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | 1.4 | 590 ms | 1.81 s | 完全受上游支配 |
| 4 | 5.4 | 560 ms | 1.17 s | |
| 8 | 9.5 | 472 ms | 1.46 s | 限速器把出站压在 8/s 附近，0 × 429 |

### 经过 Caddy 的端到端（同机回环，含 TLS）

`https://market-stage.icexiv.top/api/universalis/...` 命中：**2,513 req/s，p50 2.9 ms，p99 7.3 ms**。

### 客户端对比（从开发者机器发起，一次页面数据加载）

| 序列 | 直连（线路正常） | 直连（`--noproxy`，线路差） | 反代冷 | 反代热 |
| --- | --- | --- | --- | --- |
| 首页 4 个请求 | 1.72 s | 25–77 s，1/3 失败 | 1.85 s | **0.045 s** |
| 物品 2 个请求 | 0.81 s | 9–17 s，1/3 失败 | 0.95 s | **0.030 s** |

同一序列的传输量：首页直连 42.6 KB，反代 20.4 KB（Caddy zstd）。

### 换算

- CPU：45 µs/请求 → 1 万日活（按 13 个 API 请求/天）约 130k 请求/天，≈ 6 CPU·秒/天。
- 带宽：物品会话 6.6 KB、首页会话 20 KB；19 Mbps 出站 ≈ 2.4 MB/s，够 120–360 个会话/秒。
- 出站限速 8/s：1 万日活、20% 未命中约 0.35 miss/s，留足余量。
- 结论：**瓶颈不是这台机器**，是套餐月流量与上游冷路径；机器侧三个数量级余量。

## 复现

```bash
# 服务器侧：资源与吞吐（代理绑 CPU1、压测绑 CPU0 时最准）
taskset -c 0 python3 deploy/bench-suite.py idle|hits|misses|cache

# 客户端：代理 vs 直连（good = 系统代理，bad = --noproxy，proxy = 灰度站）
python3 deploy/compare.py
```
