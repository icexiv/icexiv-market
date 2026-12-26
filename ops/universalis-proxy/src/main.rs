//! 极小的 Universalis 反向代理：只放行行情相关路径，其余 404。
//!
//! 关键行为：
//! - 上游连接复用（reqwest 连接池 + ALPN h2 + h2 PING 保活），显式请求 `Accept-Encoding: gzip` 且关闭自动解压；
//! - 缓存直接存储精确容量的 gzip 压缩字节（上游未压缩的大响应在本地快速 gzip 后入缓存），大幅压低 RSS 并提升同内存条数；
//! - 下游按客户端 `Accept-Encoding` 透传 `Content-Encoding: gzip` 或按需解压，始终下发 `Vary: Origin, Accept-Encoding`，与 Caddy `encode zstd gzip` 无双重压缩或 `Content-Length` 冲突；
//! - 进程内 O(1) LRU 缓存，支持按接口分层 TTL（普通行情 / history / marketable / 静态接口）、单条超大响应保护、有限窗口 stale-if-error 兜底及周期性过期回收；
//! - 规范化缓存键（多物品 ID 排序去重、白名单 query 参数保留与规范排序、`fields` 列表排序去重）；
//! - 只缓存 2xx；命中与未命中均通过 `x-proxy-cache` 标出，`/stats` 暴露详细运行指标。
//!
//! 子命令 `bench` 用同一套 HTTP 客户端压测任意 URL（本服务或上游直连），
//! 保证"代理 vs 直连"的对比是同一个栈。

mod cache;
mod config;
mod encoding;
#[cfg(test)]
mod integration_tests;
mod limiter;
mod normalize;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use bytes::Bytes;
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::cache::{Cache, Entry, InsertOutcome};
use crate::config::Config;
use crate::encoding::{
    accepts_gzip, compress_gzip, decompress_gzip, is_gzip_magic, StoredEncoding,
    COMPRESS_MIN_BYTES, MAX_DECOMPRESS_BYTES,
};
use crate::limiter::{Gate, IpLimiter, Limiter};
use crate::normalize::{is_allowed, is_no_store, normalize_key, ttl_for};

const HIT: &str = "hit";
const MISS: &str = "miss";
const STALE: &str = "stale";
const ALLOWED_ORIGINS: &[&str] = &[
    "https://market.icexiv.top",
    "https://market-stage.icexiv.top",
];

type InflightMap = Arc<Mutex<HashMap<Arc<str>, Arc<tokio::sync::Mutex<()>>>>>;

pub struct App {
    client: reqwest::Client,
    config: Config,
    cache: Mutex<Cache>,
    /// 同一个 key 并发未命中时只打一次上游，其余请求等第一个结果
    inflight: InflightMap,
    /// 上游出站限速：Universalis 文档给的是 25 req/s（突发 50）、每 IP 最多 8 条连接
    limiter: Limiter,
    /// 入站按 IP 限速，防止单 IP 刷爆上游额度
    ip_limiter: IpLimiter,
    stats: Stats,
}

#[derive(Default)]
struct Stats {
    hits: AtomicU64,
    shared: AtomicU64,
    misses: AtomicU64,
    stale: AtomicU64,
    cooldown: AtomicU64,
    errors: AtomicU64,
    too_many_requests: AtomicU64,
    upstream_gzip_passthrough: AtomicU64,
    upstream_recompressed: AtomicU64,
    downstream_decompressions: AtomicU64,
}

/// RAII 并发归并守卫：无论正常结束、返回错误还是客户端断开取消 future，
/// 最后一个持有者 drop 时必然清理 `inflight` 表项，彻底杜绝泄漏。
struct InflightGuard {
    inflight: InflightMap,
    key: Arc<str>,
    lock: Arc<tokio::sync::Mutex<()>>,
}

impl InflightGuard {
    fn enter(inflight: &InflightMap, key: Arc<str>) -> Self {
        let lock = {
            let mut map = inflight.lock().unwrap();
            map.entry(key.clone())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
                .clone()
        };
        Self {
            inflight: inflight.clone(),
            key,
            lock,
        }
    }

    async fn lock(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.lock.lock().await
    }
}

impl Drop for InflightGuard {
    fn drop(&mut self) {
        let mut map = self.inflight.lock().unwrap();
        if let Some(current) = map.get(&self.key) {
            // 仅剩 map 中一份 + 本 guard 中一份时，说明无其他等待者，安全移除
            if Arc::ptr_eq(current, &self.lock) && Arc::strong_count(current) == 2 {
                map.remove(&self.key);
            }
        }
        if map.is_empty() && map.capacity() > 256 {
            map.shrink_to_fit();
        }
    }
}

impl App {
    fn new(config: Config) -> Result<Arc<Self>, reqwest::Error> {
        let client = reqwest::Client::builder()
            // 显式关闭 reqwest 自动解压，直接拿上游压缩字节透传/缓存，避免大 JSON 解压内存膨胀
            .no_gzip()
            // 上游文档要求每 IP 最多 8 条连接；h2 会在一条连接上复用，留 2 条足够
            .pool_max_idle_per_host(2)
            .pool_idle_timeout(Duration::from_secs(60))
            .tcp_keepalive(Duration::from_secs(30))
            .connect_timeout(config.upstream_connect_timeout)
            .http2_keep_alive_interval(Some(Duration::from_secs(30)))
            .http2_keep_alive_timeout(Duration::from_secs(10))
            .http2_keep_alive_while_idle(true)
            .user_agent("xiv-market-proxy/0.2 (+https://github.com/AzurIce/xiv-market)")
            .build()?;

        let cache = Cache::new(
            config.cache_max_bytes,
            config.cache_max_entries,
            config.cache_max_entry_bytes,
        );
        let limiter = Limiter::new(config.upstream_rps, config.upstream_burst);
        let ip_limiter = IpLimiter::new(config.ip_rps, config.ip_burst);

        Ok(Arc::new(Self {
            client,
            config,
            cache: Mutex::new(cache),
            inflight: Arc::new(Mutex::new(HashMap::new())),
            limiter,
            ip_limiter,
            stats: Stats::default(),
        }))
    }
}

struct FetchSuccess {
    entry: Entry,
    cacheable: bool,
}

struct FetchError {
    status: Option<u16>,
    retry_after: Option<Duration>,
    message: String,
}

fn parse_retry_after(response: &reqwest::Response) -> Option<Duration> {
    response
        .headers()
        .get(header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok())
        .map(Duration::from_secs)
}

async fn fetch(app: &App, path_and_query: &str) -> Result<FetchSuccess, FetchError> {
    let url = format!("{}{}", app.config.upstream, path_and_query);
    // 不要自己塞 CF-Connecting-IP：那是 Cloudflare 的保留头，客户端伪造会被直接 403
    let request = app
        .client
        .get(&url)
        .header(header::ACCEPT_ENCODING, "gzip")
        .timeout(app.config.upstream_timeout);
    let response = request.send().await.map_err(|e| FetchError {
        status: None,
        retry_after: None,
        message: format!("upstream: {e}"),
    })?;

    let status = response.status();
    if !status.is_success() {
        return Err(FetchError {
            status: Some(status.as_u16()),
            retry_after: parse_retry_after(&response),
            message: format!("upstream status {}", status.as_u16()),
        });
    }

    let content_type = response.headers().get(header::CONTENT_TYPE).cloned();
    let cache_control = response
        .headers()
        .get(header::CACHE_CONTROL)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let content_encoding = response
        .headers()
        .get(header::CONTENT_ENCODING)
        .and_then(|value| value.to_str().ok())
        .map(|v| v.trim().to_ascii_lowercase());

    let raw = response.bytes().await.map_err(|e| FetchError {
        status: None,
        retry_after: None,
        message: format!("body: {e}"),
    })?;

    let (encoding, body) = match content_encoding.as_deref() {
        None | Some("") | Some("identity") => {
            if raw.len() >= COMPRESS_MIN_BYTES {
                match compress_gzip(&raw) {
                    Ok(compressed) if compressed.len() < raw.len() => {
                        app.stats
                            .upstream_recompressed
                            .fetch_add(1, Ordering::Relaxed);
                        (StoredEncoding::Gzip, compressed)
                    }
                    _ => (StoredEncoding::Identity, Bytes::copy_from_slice(&raw)),
                }
            } else {
                (StoredEncoding::Identity, Bytes::copy_from_slice(&raw))
            }
        }
        Some("gzip") | Some("x-gzip") => {
            if raw.is_empty() {
                (StoredEncoding::Identity, Bytes::new())
            } else if is_gzip_magic(&raw) {
                app.stats
                    .upstream_gzip_passthrough
                    .fetch_add(1, Ordering::Relaxed);
                // 复制为精确容量的独立 Bytes，立刻释放 hyper 底层读缓冲区，杜绝小响应钉死大缓冲
                (StoredEncoding::Gzip, Bytes::copy_from_slice(&raw))
            } else {
                return Err(FetchError {
                    status: None,
                    retry_after: None,
                    message: "upstream invalid gzip payload".to_owned(),
                });
            }
        }
        Some(other) => {
            return Err(FetchError {
                status: None,
                retry_after: None,
                message: format!("upstream unsupported content-encoding: {other}"),
            });
        }
    };

    let path = path_and_query.split('?').next().unwrap_or("");
    let ttl = ttl_for(path, cache_control.as_deref(), &app.config.ttl);
    let cacheable = !is_no_store(cache_control.as_deref());
    let now = Instant::now();
    Ok(FetchSuccess {
        entry: Entry {
            status: status.as_u16(),
            content_type,
            encoding,
            body,
            stored: now,
            expires: now + ttl,
            stale_until: now + ttl + app.config.ttl.stale,
            ttl,
        },
        cacheable,
    })
}

fn build_response(
    entry: &Entry,
    cache: &str,
    age: Option<Duration>,
    origin: Option<&str>,
    client_accepts_gzip: bool,
    stats: &Stats,
) -> (Response, usize, &'static str) {
    let stale = cache == STALE;
    let (body, emit_gzip, wire_mode) = match (entry.encoding, client_accepts_gzip) {
        (StoredEncoding::Gzip, true) => (entry.body.clone(), true, "gzip"),
        (StoredEncoding::Gzip, false) => match decompress_gzip(&entry.body, MAX_DECOMPRESS_BYTES) {
            Ok(plain) => {
                stats
                    .downstream_decompressions
                    .fetch_add(1, Ordering::Relaxed);
                (plain, false, "gzip->plain")
            }
            Err(err) => {
                eprintln!("gzip decode error for cached entry: {err}");
                let resp = (StatusCode::BAD_GATEWAY, "cached body decode error").into_response();
                return (resp, 0, "decode-err");
            }
        },
        (StoredEncoding::Identity, _) => (entry.body.clone(), false, "identity"),
    };

    let wire_len = body.len();
    let max_age = if stale {
        30
    } else {
        entry
            .expires
            .saturating_duration_since(Instant::now())
            .as_secs()
    };

    let mut builder = Response::builder()
        .status(StatusCode::from_u16(entry.status).unwrap_or(StatusCode::OK))
        .header(header::CACHE_CONTROL, format!("public, max-age={max_age}"))
        .header("x-proxy-cache", cache)
        // 始终声明 Vary: Origin, Accept-Encoding，保证浏览器/CDN 与 Caddy `encode` 不会混用压缩或 CORS 变体
        .header(header::VARY, "Origin, Accept-Encoding");

    if emit_gzip {
        builder = builder.header(header::CONTENT_ENCODING, "gzip");
    }
    if let Some(origin) = origin {
        builder = builder.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
    }
    if let Some(content_type) = &entry.content_type {
        builder = builder.header(header::CONTENT_TYPE, content_type.clone());
    }
    if let Some(age) = age {
        builder = builder.header(header::AGE, age.as_secs().to_string());
    }
    if stale {
        builder = builder.header(header::WARNING, "110 - \"Response is Stale\"");
    }

    let response = builder
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    (response, wire_len, wire_mode)
}

#[allow(clippy::too_many_arguments)]
fn stale_or_error(
    app: &App,
    key: &str,
    error: &FetchError,
    started: Instant,
    method: &Method,
    status: StatusCode,
    origin: Option<&str>,
    client_accepts_gzip: bool,
) -> Response {
    let stale_entry = app.cache.lock().unwrap().get_stale(key, Instant::now());
    match stale_entry {
        Some(entry) => {
            let age = entry.stored.elapsed();
            let (response, wire_len, wire_mode) = build_response(
                &entry,
                STALE,
                Some(age),
                origin,
                client_accepts_gzip,
                &app.stats,
            );
            app.stats.stale.fetch_add(1, Ordering::Relaxed);
            eprintln!(
                "{} {} cache=stale enc={} {:?} {}B (stored {}B) after {}",
                method,
                key,
                wire_mode,
                started.elapsed(),
                wire_len,
                entry.body.len(),
                error.message
            );
            response
        }
        None => {
            app.stats.errors.fetch_add(1, Ordering::Relaxed);
            eprintln!(
                "{} {} upstream-error {:?} {}",
                method,
                key,
                started.elapsed(),
                error.message
            );
            let mut response = (status, error.message.clone()).into_response();
            response
                .headers_mut()
                .insert(header::VARY, HeaderValue::from_static("Origin"));
            if let Some(origin) = origin {
                if let Ok(value) = HeaderValue::from_str(origin) {
                    response
                        .headers_mut()
                        .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
                }
            }
            if let Some(retry_after) = error.retry_after {
                if let Ok(value) = HeaderValue::from_str(&retry_after.as_secs().to_string()) {
                    response.headers_mut().insert(header::RETRY_AFTER, value);
                }
            }
            response
        }
    }
}

async fn handle(State(app): State<Arc<App>>, request: Request) -> Response {
    let method = request.method().clone();
    let uri = request.uri().clone();
    let path = uri.path().to_owned();
    let client_accepts_gzip = accepts_gzip(request.headers());
    let origin = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .filter(|o| ALLOWED_ORIGINS.contains(o))
        .map(str::to_owned);
    let client_ip = request
        .headers()
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("direct")
        .to_owned();

    if method != Method::GET && method != Method::HEAD {
        return (StatusCode::METHOD_NOT_ALLOWED, "only GET/HEAD").into_response();
    }
    if path == "/healthz" {
        return (StatusCode::OK, "ok").into_response();
    }
    if path == "/stats" {
        return stats_response(&app);
    }
    if !is_allowed(&path) {
        return (StatusCode::NOT_FOUND, "not proxied").into_response();
    }
    if !app.ip_limiter.check(&client_ip) {
        return (StatusCode::TOO_MANY_REQUESTS, "rate limit exceeded").into_response();
    }

    let key: Arc<str> = Arc::from(normalize_key(&path, uri.query()));
    let started = Instant::now();

    if let Some(entry) = app.cache.lock().unwrap().get(&key, Instant::now()) {
        let age = entry.stored.elapsed();
        app.stats.hits.fetch_add(1, Ordering::Relaxed);
        let (response, wire_len, wire_mode) = build_response(
            &entry,
            HIT,
            Some(age),
            origin.as_deref(),
            client_accepts_gzip,
            &app.stats,
        );
        eprintln!(
            "{} {} cache=hit enc={} {:?} {}B (stored {}B) ttl={}s",
            method,
            key,
            wire_mode,
            started.elapsed(),
            wire_len,
            entry.body.len(),
            entry.ttl.as_secs()
        );
        return response;
    }

    // 未命中：同一个 key 只允许一个请求打上游，其余等它写回缓存。
    // RAII 守卫先声明，tokio MutexGuard 后声明：drop 时先释放互斥锁再清理 inflight 表项。
    let inflight_guard = InflightGuard::enter(&app.inflight, key.clone());
    let _lock_guard = inflight_guard.lock().await;

    // 等到锁的请求先看缓存：leader 可能已经写好了
    if let Some(entry) = app.cache.lock().unwrap().get(&key, Instant::now()) {
        let age = entry.stored.elapsed();
        app.stats.shared.fetch_add(1, Ordering::Relaxed);
        let (response, wire_len, wire_mode) = build_response(
            &entry,
            HIT,
            Some(age),
            origin.as_deref(),
            client_accepts_gzip,
            &app.stats,
        );
        eprintln!(
            "{} {} cache=shared enc={} {:?} {}B (stored {}B)",
            method,
            key,
            wire_mode,
            started.elapsed(),
            wire_len,
            entry.body.len()
        );
        return response;
    }

    // 出站限速：命中不经过这里，只有真正要打上游的请求才排队
    let mut gate = app.limiter.acquire(app.config.upstream_queue_wait).await;
    // 冷却很短时宁可等过去，也不要把用户打成 503
    if let Gate::Cooling(wait) = gate {
        if wait <= Duration::from_secs(2) {
            tokio::time::sleep(wait).await;
            gate = app.limiter.acquire(Duration::from_secs(2)).await;
        }
    }
    let gate_error = match gate {
        Gate::Ready => None,
        Gate::Cooling(wait) => Some(FetchError {
            status: Some(429),
            retry_after: Some(wait),
            message: format!("upstream cooling after 429 ({} ms left)", wait.as_millis()),
        }),
        Gate::Timeout => Some(FetchError {
            status: None,
            retry_after: Some(Duration::from_secs(1)),
            message: "upstream queue timeout".to_owned(),
        }),
    };
    if let Some(error) = gate_error {
        app.stats.cooldown.fetch_add(1, Ordering::Relaxed);
        return stale_or_error(
            &app,
            &key,
            &error,
            started,
            &method,
            StatusCode::SERVICE_UNAVAILABLE,
            origin.as_deref(),
            client_accepts_gzip,
        );
    }

    let mut attempt = fetch(&app, &key).await;
    // 偶发 429 先按 Retry-After 等一次再重试；真正的持续限流交给下面的冷却
    if let Err(error) = &attempt {
        if error.status == Some(429) {
            let wait = error
                .retry_after
                .unwrap_or(Duration::from_millis(500))
                .min(Duration::from_secs(2));
            tokio::time::sleep(wait).await;
            attempt = fetch(&app, &key).await;
        }
    }

    match attempt {
        Ok(FetchSuccess { entry, cacheable }) => {
            app.limiter.reward();
            app.stats.misses.fetch_add(1, Ordering::Relaxed);
            let (response, wire_len, wire_mode) = build_response(
                &entry,
                MISS,
                None,
                origin.as_deref(),
                client_accepts_gzip,
                &app.stats,
            );
            let (ttl, stored_size, stored_enc) = (entry.ttl, entry.body.len(), entry.encoding.as_str());
            let cache_note = if !cacheable {
                "no-store"
            } else {
                match app.cache.lock().unwrap().insert(key.clone(), entry, Instant::now()) {
                    InsertOutcome::Stored => "stored",
                    InsertOutcome::SkippedOversized => "oversized-skip",
                }
            };
            eprintln!(
                "{} {} cache=miss({}) enc={}(stored:{}) {:?} {}B (stored {}B) ttl={}s",
                method,
                key,
                cache_note,
                wire_mode,
                stored_enc,
                started.elapsed(),
                wire_len,
                stored_size,
                ttl.as_secs()
            );
            response
        }
        Err(error) => {
            if error.status == Some(429) {
                app.stats.too_many_requests.fetch_add(1, Ordering::Relaxed);
                app.limiter.penalize(error.retry_after);
            }
            // 上游失败时回退到过期副本：宁可给旧行情，也不要整页 502
            let status = if error.status == Some(429) {
                StatusCode::SERVICE_UNAVAILABLE
            } else {
                StatusCode::BAD_GATEWAY
            };
            stale_or_error(
                &app,
                &key,
                &error,
                started,
                &method,
                status,
                origin.as_deref(),
                client_accepts_gzip,
            )
        }
    }
}

fn stats_response(app: &App) -> Response {
    let snap = app.cache.lock().unwrap().snapshot();
    let inflight_entries = app.inflight.lock().unwrap().len();
    let body = format!(
        "{{\"hits\":{},\"shared\":{},\"misses\":{},\"stale\":{},\"cooldown\":{},\"errors\":{},\"upstream_429\":{},\"cache_entries\":{},\"cache_bytes\":{},\"cache_body_bytes\":{},\"cache_max_bytes\":{},\"cache_compressed_entries\":{},\"cache_evictions\":{},\"cache_expired_purged\":{},\"cache_oversized_skips\":{},\"upstream_gzip_passthrough\":{},\"upstream_recompressed\":{},\"downstream_decompressions\":{},\"inflight_entries\":{}}}",
        app.stats.hits.load(Ordering::Relaxed),
        app.stats.shared.load(Ordering::Relaxed),
        app.stats.misses.load(Ordering::Relaxed),
        app.stats.stale.load(Ordering::Relaxed),
        app.stats.cooldown.load(Ordering::Relaxed),
        app.stats.errors.load(Ordering::Relaxed),
        app.stats.too_many_requests.load(Ordering::Relaxed),
        snap.entries,
        snap.accounted_bytes,
        snap.body_bytes,
        snap.max_bytes,
        snap.compressed_entries,
        snap.evictions,
        snap.expired_purged,
        snap.oversized_skips,
        app.stats.upstream_gzip_passthrough.load(Ordering::Relaxed),
        app.stats.upstream_recompressed.load(Ordering::Relaxed),
        app.stats.downstream_decompressions.load(Ordering::Relaxed),
        inflight_entries,
    );
    ([(header::CONTENT_TYPE, "application/json")], body).into_response()
}

pub fn build_router(app: Arc<App>) -> Router {
    Router::new().fallback(handle).with_state(app)
}

fn spawn_sweeper(app: Arc<App>, mut shutdown_rx: watch::Receiver<bool>) -> tokio::task::JoinHandle<()> {
    let interval = app.config.sweep_interval;
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(interval);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        // 跳过启动时的立即 tick
        ticker.tick().await;
        loop {
            tokio::select! {
                _ = ticker.tick() => {
                    let purged = app.cache.lock().unwrap().purge_expired(Instant::now());
                    app.ip_limiter.purge_stale();
                    let mut inflight = app.inflight.lock().unwrap();
                    if inflight.is_empty() && inflight.capacity() > 256 {
                        inflight.shrink_to_fit();
                    }
                    drop(inflight);
                    if purged > 0 {
                        eprintln!("cache sweep purged {purged} expired entries");
                    }
                }
                changed = shutdown_rx.changed() => {
                    if changed.is_err() || *shutdown_rx.borrow() {
                        break;
                    }
                }
            }
        }
    })
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

async fn serve() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::from_env();
    let listen = config.listen.clone();
    let app = App::new(config)?;
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let sweeper = spawn_sweeper(app.clone(), shutdown_rx);

    let router = build_router(app.clone());
    let listener = TcpListener::bind(&listen).await?;
    eprintln!(
        "universalis-proxy listening on {listen} -> {} (cache {} MiB / {} entries / max entry {} KiB, ttl market={}s history={}s marketable={}s static={}s stale={}s, upstream timeout={}s rps={}/burst={})",
        app.config.upstream,
        app.config.cache_max_bytes / 1024 / 1024,
        app.config.cache_max_entries,
        app.config.cache_max_entry_bytes / 1024,
        app.config.ttl.market.as_secs(),
        app.config.ttl.history.as_secs(),
        app.config.ttl.marketable.as_secs(),
        app.config.ttl.static_data.as_secs(),
        app.config.ttl.stale.as_secs(),
        app.config.upstream_timeout.as_secs(),
        app.config.upstream_rps,
        app.config.upstream_burst,
    );

    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            let _ = shutdown_tx.send(true);
        })
        .await?;
    let _ = sweeper.await;
    Ok(())
}

fn percentile(sorted: &[Duration], ratio: f64) -> Duration {
    if sorted.is_empty() {
        return Duration::ZERO;
    }
    let index = ((sorted.len() - 1) as f64 * ratio).round() as usize;
    sorted[index]
}

async fn bench(
    url: &str,
    total: usize,
    concurrency: usize,
    bust: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let client = reqwest::Client::builder()
        .pool_max_idle_per_host(concurrency.max(4))
        .tcp_keepalive(Duration::from_secs(30))
        .build()?;
    let per_worker = total.div_ceil(concurrency);
    let started = Instant::now();
    let bust_separator = if url.contains('?') { '&' } else { '?' };

    let mut workers = tokio::task::JoinSet::new();
    for worker in 0..concurrency {
        let client = client.clone();
        let url = url.to_owned();
        let mut latencies = Vec::with_capacity(per_worker);
        workers.spawn(async move {
            let mut errors = 0usize;
            let mut bytes = 0usize;
            for index in 0..per_worker {
                // --bust：每个请求带不同查询参数，强制缓存未命中，用来量"最差情况"
                let request_url = if bust {
                    format!("{url}{bust_separator}_={worker}x{index}")
                } else {
                    url.clone()
                };
                let request_started = Instant::now();
                match client.get(&request_url).send().await {
                    Ok(response) if response.status().is_success() => match response.bytes().await {
                        Ok(body) => bytes += body.len(),
                        Err(_) => errors += 1,
                    },
                    Ok(_) => errors += 1,
                    Err(_) => errors += 1,
                }
                latencies.push(request_started.elapsed());
            }
            (latencies, errors, bytes)
        });
    }

    let mut latencies = Vec::with_capacity(total);
    let mut errors = 0usize;
    let mut bytes = 0usize;
    while let Some(result) = workers.join_next().await {
        if let Ok((worker_latencies, worker_errors, worker_bytes)) = result {
            latencies.extend(worker_latencies);
            errors += worker_errors;
            bytes += worker_bytes;
        }
    }
    let elapsed = started.elapsed();
    latencies.sort();
    let mean = latencies.iter().map(|d| d.as_secs_f64()).sum::<f64>()
        / latencies.len().max(1) as f64;
    println!(
        "n={} concurrency={} ok={} err={} {} bytes in {:.2}s = {:.0} req/s\n  mean {:.1}ms  p50 {:.1}ms  p90 {:.1}ms  p99 {:.1}ms  max {:.1}ms",
        latencies.len(),
        concurrency,
        latencies.len() - errors,
        errors,
        bytes,
        elapsed.as_secs_f64(),
        latencies.len() as f64 / elapsed.as_secs_f64(),
        mean * 1000.0,
        percentile(&latencies, 0.50).as_secs_f64() * 1000.0,
        percentile(&latencies, 0.90).as_secs_f64() * 1000.0,
        percentile(&latencies, 0.99).as_secs_f64() * 1000.0,
        latencies.last().copied().unwrap_or_default().as_secs_f64() * 1000.0
    );
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("bench") {
        let url = args.get(2).cloned().unwrap_or_else(|| {
            eprintln!("usage: universalis-proxy bench <url> [n] [concurrency]");
            std::process::exit(2);
        });
        let total = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(200);
        let concurrency = args.get(4).and_then(|v| v.parse().ok()).unwrap_or(8);
        let bust = args.iter().any(|arg| arg == "--bust");
        return bench(&url, total, concurrency, bust).await;
    }
    serve().await
}
